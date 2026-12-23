const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const LottoWinner = require('../models/LottoWinner');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const Notification = require('../models/Notification');
const { authenticateToken } = require('../middleware/auth');
const { recordRpHistory } = require('../utils/rpHistory');
const { postSystemShout } = require('../utils/systemShout');

// Security (C-2/H-5): both writes require auth and charge the TOKEN
// holder's goldenCoins. The 15-coin cost is fixed server-side and debited
// with a conditional atomic $inc (filter goldenCoins >= 15), so concurrent
// calls cannot overdraw the balance and no one can spend another user's
// coins. Prizes are computed server-side after the debit succeeds.
const LOTTO_COST = 15;
const LOTTO_DAYS = 7;
const LOTTO_MS = LOTTO_DAYS * 24 * 60 * 60 * 1000;

// Atomically extend lotto_active_until by 7 days from max(now, current).
// A read-then-$set loses one extension when two subscribes/gifts race;
// the aggregation-pipeline update computes from the stored value at
// write time. `extraSet` (pipeline expressions) merges into the $set.
function extendLottoPipeline(now, extraSet) {
  return [{
    $set: {
      lotto_active_until: {
        $add: [{ $max: [now, { $ifNull: ['$lotto_active_until', 0] }] }, LOTTO_MS],
      },
      ...(extraSet || {}),
    },
  }];
}

async function logWalletTx(doc) {
  // Deterministic id + upsert: retrying the same gift never duplicates
  // its history rows. Best-effort — a log failure must not undo a gift
  // whose debit + extension already landed; the next retry re-upserts.
  await WalletTransaction.findOneAndUpdate(
    { id: doc.id },
    { $set: doc },
    { upsert: true, setDefaultsOnInsert: true }
  ).catch(() => {});
}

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

    const updateDoc = { $set: setFields };
    if (incFields) updateDoc.$inc = incFields;
    let updated = await User.findOneAndUpdate({ id: userId }, updateDoc, { new: true }).lean();
    if (updated) {
      // Extend the lotto entry atomically from the stored expiry.
      updated = await User.findOneAndUpdate(
        { id: userId }, extendLottoPipeline(Date.now()), { new: true }
      ).lean();
    }
    if (!updated) {
      // Wallet audit E16: the prize update failed (user vanished after
      // the debit) — refund the 15 goldenCoins, never keep the money.
      await User.findOneAndUpdate({ id: userId }, { $inc: { goldenCoins: LOTTO_COST } });
      return res.status(404).json({ error: 'User not found; entry fee refunded.' });
    }
    const lottoExpiry = updated.lotto_active_until;

    const winnerId = `winner_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    // Best-effort winner row: a failure here must not 500 a subscribe
    // whose debit + prize already landed.
    await LottoWinner.findOneAndUpdate(
      { id: winnerId },
      { $set: { id: winnerId, uid: userId, username: user.username || user.name || 'anonymous', prize_won: prizeWon, created_at: Date.now() } },
      { upsert: true }
    ).catch(() => {});
    // Winner-list system shout (Chatgirl author, no Top Shouter count).
    await postSystemShout({
      content: `🏆 Winner: ${user.name || user.username || 'A member'} won the Lotto prize: ${prizeWon}!`,
      source: 'winner', subjectId: userId, dedupeKey: `winner:lotto:${winnerId}`,
    }).catch(() => {});
    await logWalletTx({
      id: `lotto_sub_${winnerId}`, userId, type: 'purchase', method: 'system',
      amount: -LOTTO_COST, currency: 'goldenCoins', status: 'completed',
      reference: winnerId, balanceAfter: updated.goldenCoins, lottoExpiry,
      note: `Lotto subscription (7 days) + Magic Box prize: ${prizeWon}`,
      createdAt: Date.now(),
    });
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

// POST gift lotto subscription (sender = token holder, pays 15 goldenCoins).
// Economy B: the old UI called a non-existent /extras/gift-lotto (404, no
// auth header) and this route credited nothing visible — no history, no
// notification, and lotto_active_until was missing from the User schema
// so the extension was silently dropped. Now:
//  - idempotencyKey is required; the gift id derives from sender+key.
//    The sender debit and the receiver extension each filter on the key
//    being absent from lottoGiftKeys, so a retry (double tap, network
//    retry, crash between steps) resumes instead of double-charging or
//    double-extending.
//  - receiver gets +7 days stacked on max(now, current expiry) — the
//    same lotto_active_until subscribe extends. A gift does NOT roll
//    the Magic Box prize; it is subscription time only.
//  - both sides get a WalletTransaction row and the receiver gets a
//    notification, all with deterministic ids (retry-safe upserts).
router.post('/gift', authenticateToken, async (req, res) => {
  try {
    const senderId = req.user.id;
    const { receiverUsername, idempotencyKey } = req.body || {};
    if (!receiverUsername || typeof receiverUsername !== 'string') {
      return res.status(400).json({ error: 'receiverUsername required.' });
    }
    if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return res.status(400).json({ error: 'idempotencyKey required (8-128 chars).' });
    }
    const giftId = 'lotto_gift_' + crypto.createHash('sha256')
      .update(`${senderId}:${idempotencyKey}`).digest('hex').slice(0, 32);

    const receiver = await User.findOne({ username: receiverUsername.trim() }).lean();
    if (!receiver) return res.status(404).json({ error: 'Receiver not found' });
    if (receiver.id === senderId) return res.status(400).json({ error: 'Use subscribe to extend your own lotto.' });
    const sender = await User.findOne({ id: senderId }).lean();
    if (!sender) return res.status(404).json({ error: 'Sender not found' });

    // A retry for a DIFFERENT receiver with the same key is a client bug;
    // the original gift row names the receiver it paid for.
    const priorTx = await WalletTransaction.findOne({ id: `${giftId}_sender` }).lean();
    if (priorTx && priorTx.receiverId && priorTx.receiverId !== receiver.id) {
      return res.status(409).json({ error: 'This gift key was already used for another receiver.' });
    }

    // 1) Atomic conditional debit, once per gift key.
    let debited = await User.findOneAndUpdate(
      { id: senderId, goldenCoins: { $gte: LOTTO_COST }, lottoGiftKeys: { $ne: giftId } },
      { $inc: { goldenCoins: -LOTTO_COST }, $push: { lottoGiftKeys: { $each: [giftId], $slice: -100 } } },
      { new: true }
    ).lean();
    let alreadyPaid = false;
    if (!debited) {
      const fresh = await User.findOne({ id: senderId }).lean();
      if (fresh && (fresh.lottoGiftKeys || []).includes(giftId)) {
        debited = fresh; // retry after the debit already landed
        alreadyPaid = true;
      } else {
        return res.status(400).json({ error: 'Insufficient Golden Coins' });
      }
    }

    // 2) Atomic +7-day extension for the receiver, once per gift key.
    let credited = await User.findOneAndUpdate(
      { id: receiver.id, lottoGiftKeys: { $ne: giftId } },
      extendLottoPipeline(Date.now(), {
        lottoGiftKeys: {
          $slice: [{ $concatArrays: [{ $ifNull: ['$lottoGiftKeys', []] }, [giftId]] }, -100],
        },
      }),
      { new: true }
    ).lean();
    if (!credited) {
      const fresh = await User.findOne({ id: receiver.id }).lean();
      if (fresh && (fresh.lottoGiftKeys || []).includes(giftId)) {
        credited = fresh; // retry after the extension already landed
      } else {
        // Receiver vanished after the debit: refund and release the key
        // so the sender can retry the same gift later.
        await User.findOneAndUpdate(
          { id: senderId },
          { $inc: { goldenCoins: LOTTO_COST }, $pull: { lottoGiftKeys: giftId } }
        );
        return res.status(404).json({ error: 'Receiver not found; gift refunded.' });
      }
    }
    const lottoExpiry = credited.lotto_active_until;
    const senderName = sender.username || sender.name || 'Someone';
    const receiverName = receiver.username || receiver.name || receiverUsername.trim();
    const now = Date.now();

    // 3) History for both sides + receiver notification (deterministic
    // ids, so retries upsert the same rows).
    await logWalletTx({
      id: `${giftId}_sender`, userId: senderId, type: 'purchase', method: 'gift',
      amount: -LOTTO_COST, currency: 'goldenCoins', status: 'completed',
      reference: giftId, senderId, senderName, receiverId: receiver.id, receiverName,
      balanceAfter: debited.goldenCoins, lottoExpiry,
      note: `Gifted 7-day lotto subscription to @${receiverName}`,
      createdAt: priorTx ? priorTx.createdAt : now,
    });
    await logWalletTx({
      id: `${giftId}_receiver`, userId: receiver.id, type: 'reward', method: 'gift',
      amount: 0, currency: 'goldenCoins', status: 'completed',
      reference: giftId, senderId, senderName, receiverId: receiver.id, receiverName,
      lottoExpiry,
      note: `Received 7-day lotto subscription gift from @${senderName} (active until ${new Date(lottoExpiry).toISOString().slice(0, 10)})`,
      createdAt: now,
    });
    await Notification.findOneAndUpdate(
      { id: giftId },
      {
        $setOnInsert: {
          id: giftId, userId: receiver.id, senderId, senderName,
          senderAvatar: sender.avatar || '', type: 'GIFT',
          message: `@${senderName} gifted you a 7-day lotto subscription! Active until ${new Date(lottoExpiry).toLocaleDateString('en-GB')}.`,
          timestamp: now, isRead: false, link: '/lotto',
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    ).catch(() => {});

    res.json({
      success: true,
      giftId,
      alreadyPaid,
      newCoins: debited.goldenCoins,
      receiverUsername: receiverName,
      lottoExpiry,
      daysAdded: LOTTO_DAYS,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /lotto/gift-history — the caller's own lotto gifts, sent + received,
// newest first. (Replaces the non-existent /extras/gift-history the UI
// used to call with someone else's uid in the query string.)
router.get('/gift-history', authenticateToken, async (req, res) => {
  try {
    const rows = await WalletTransaction.find({
      userId: req.user.id, method: 'gift', reference: /^lotto_gift_/,
    }).sort({ createdAt: -1 }).limit(20).lean();
    res.json(rows.map(r => ({
      id: r.reference,
      sender_uid: r.senderId,
      sender_username: r.senderName,
      receiver_uid: r.receiverId,
      receiver_username: r.receiverName,
      coins_spent: Math.abs(r.amount || 0),
      lottoExpiry: r.lottoExpiry || null,
      timestamp: r.createdAt,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports._test = { LOTTO_COST, LOTTO_MS, extendLottoPipeline };
