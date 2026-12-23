const express = require('express');
const router = express.Router();
const LottoWinner = require('../models/LottoWinner');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { recordRpHistory } = require('../utils/rpHistory');

// Security (C-2/H-5): both writes require auth and charge the TOKEN
// holder's goldenCoins. The 15-coin cost is fixed server-side and debited
// with a conditional atomic $inc (filter goldenCoins >= 15), so concurrent
// calls cannot overdraw the balance and no one can spend another user's
// coins. Prizes are computed server-side after the debit succeeds.
const LOTTO_COST = 15;
const LOTTO_DAYS = 7;
const LOTTO_MS = LOTTO_DAYS * 24 * 60 * 60 * 1000;

// GET recent winners
router.get('/winners', async (req, res) => {
  try {
    const winners = await LottoWinner.find({}).sort({ created_at: -1 }).limit(20).lean();
    res.json(winners);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST subscribe to lotto
router.post('/subscribe', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    // Atomic conditional debit: fails if the balance dropped below 15.
    const debited = await User.findOneAndUpdate(
      { id: userId, goldenCoins: { $gte: LOTTO_COST } },
      { $inc: { goldenCoins: -LOTTO_COST } },
      { new: true }
    );
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.status(400).json({ error: 'Insufficient Golden Coins' });
    }
    const user = debited.toObject ? debited.toObject() : debited;

    const rand = Math.random();
    let prizeWon = '';
    const setFields = {};
    let incFields = null;

    if (rand < 0.30) {
      prizeWon = '7 Days Premium';
      const currentPrem = Math.max(Date.now(), user.premiumExpiry || 0);
      setFields.premiumExpiry = currentPrem + LOTTO_MS;
      setFields.isPremium = true;
    } else if (rand < 0.65) {
      prizeWon = '5 Reputation Points (RP)';
      incFields = { reputation_points: 5, total_rp: 5 };
    } else {
      prizeWon = '250 Plusses';
      incFields = { plusses: 250 };
    }

    const currentLotto = user.lotto_active_until || 0;
    const lottoExpiry = Math.max(Date.now(), currentLotto) + LOTTO_MS;
    setFields.lotto_active_until = lottoExpiry;

    const updateDoc = { $set: setFields };
    if (incFields) updateDoc.$inc = incFields;
    const updated = await User.findOneAndUpdate({ id: userId }, updateDoc, { new: true }).lean();
    if (!updated) {
      // Wallet audit E16: the prize update failed (user vanished after
      // the debit) — refund the 15 goldenCoins, never keep the money.
      await User.findOneAndUpdate({ id: userId }, { $inc: { goldenCoins: LOTTO_COST } });
      return res.status(404).json({ error: 'User not found; entry fee refunded.' });
    }

    const winnerId = `winner_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    // Best-effort winner row: a failure here must not 500 a subscribe
    // whose debit + prize already landed.
    await LottoWinner.findOneAndUpdate(
      { id: winnerId },
      { $set: { id: winnerId, uid: userId, username: user.username || user.name || 'anonymous', prize_won: prizeWon, created_at: Date.now() } },
      { upsert: true }
    ).catch(() => {});
    if (incFields && incFields.reputation_points) {
      await recordRpHistory({
        userId, amount: incFields.reputation_points, sourceType: 'lotto_prize',
        reason: 'Lotto prize: 5 Reputation Points (RP)', actorName: 'System',
        balanceAfter: updated.reputation_points, referenceId: winnerId,
        idempotencyKey: `lotto:${winnerId}:rp`,
      });
    }

    // Wallet audit F5/#14: return the SERVER-credited values alongside
    // the prize label, so the client never computes the grant from the
    // label string (premium/RP/plusses were client-derived before).
    res.json({
      prize: prizeWon,
      newCoins: updated.goldenCoins,
      lottoExpiry,
      reputation_points: updated.reputation_points || 0,
      total_rp: updated.total_rp || 0,
      plusses: updated.plusses || 0,
      isPremium: updated.isPremium || false,
      premiumExpiry: updated.premiumExpiry || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST gift lotto subscription (sender = token holder, pays 15 goldenCoins)
router.post('/gift', authenticateToken, async (req, res) => {
  try {
    const senderId = req.user.id;
    const { receiverUsername } = req.body;
    if (!receiverUsername || typeof receiverUsername !== 'string') {
      return res.status(400).json({ error: 'receiverUsername required.' });
    }
    const receiver = await User.findOne({ username: receiverUsername }).lean();
    if (!receiver) return res.status(404).json({ error: 'Receiver not found' });
    if (receiver.id === senderId) return res.status(400).json({ error: 'Use subscribe to extend your own lotto.' });

    // Atomic conditional debit of the sender.
    const debited = await User.findOneAndUpdate(
      { id: senderId, goldenCoins: { $gte: LOTTO_COST } },
      { $inc: { goldenCoins: -LOTTO_COST } },
      { new: true }
    );
    if (!debited) {
      const exists = await User.findOne({ id: senderId }).lean();
      if (!exists) return res.status(404).json({ error: 'Sender not found' });
      return res.status(400).json({ error: 'Insufficient Golden Coins' });
    }

    const currentLotto = receiver.lotto_active_until || 0;
    const lottoExpiry = Math.max(Date.now(), currentLotto) + LOTTO_MS;
    await User.findOneAndUpdate({ id: receiver.id }, { $set: { lotto_active_until: lottoExpiry } });

    res.json({ newCoins: debited.goldenCoins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
