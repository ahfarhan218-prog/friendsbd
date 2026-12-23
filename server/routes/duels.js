// Game duels (site-features build, 2026-12-06).
// POST / — challenge an opponent (ludo/cricket/colorball).
// POST /:id/accept | /decline — opponent only.
// POST /:id/result {winnerId} — either participant may report; if both
// report differently the duel becomes 'disputed' and an admin decides
// via the mod queue. On an agreed result the server awards the winner
// +20 RP + 10 golden (loser 0) — never client-supplied. GET /mine.
const express = require('express');
const router = express.Router();
const Duel = require('../models/Duel');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { logAdminAction, notifyUser } = require('../middleware/admin');
const { queueModItem } = require('../utils/moderation');
const { isPremiumActive } = require('../utils/membership');
const { firePush } = require('../utils/pushSender');
const { recordRpHistory } = require('../utils/rpHistory');

const DUEL_WIN_RP = 20;
const DUEL_WIN_GOLDEN = 10;
// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite duel arena: both duelists must be active Elite, and the winner
// gets DOUBLE prizes (+40 RP + 20 golden). The dispute settlement in
// server/routes/modQueue.js doubles the same way.
const ELITE_DUEL_WIN_RP = 40;
const ELITE_DUEL_WIN_GOLDEN = 20;
const GAMES = ['ludo', 'cricket', 'colorball'];

async function awardWinner(duel, winnerId) {
  const elite = duel.eliteOnly === true;
  const rp = elite ? ELITE_DUEL_WIN_RP : DUEL_WIN_RP;
  const golden = elite ? ELITE_DUEL_WIN_GOLDEN : DUEL_WIN_GOLDEN;
  const credited = await User.findOneAndUpdate(
    { id: winnerId },
    { $inc: { reputation_points: rp, goldenCoins: golden } },
    { new: true }
  ).lean();
  await recordRpHistory({
    userId: winnerId, amount: rp, sourceType: 'duel_win',
    reason: `${elite ? 'Elite ' : ''}${duel.game} duel win`,
    actorName: 'System', balanceAfter: credited?.reputation_points,
    referenceId: duel.id, idempotencyKey: `duel:${duel.id}:award`,
  });
  await logAdminAction({
    byId: 'system', byName: 'System',
    action: 'Duel Result Awarded', targetId: duel.id, targetType: 'duel',
    details: `${duel.game}${elite ? ' (Elite)' : ''}: winner ${winnerId} +${rp} RP, +${golden} golden`,
  });
}

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { opponentId, game, eliteOnly } = req.body || {};
    if (!GAMES.includes(game)) {
      return res.status(400).json({ error: "game must be 'ludo', 'cricket' or 'colorball'." });
    }
    if (!opponentId || typeof opponentId !== 'string') {
      return res.status(400).json({ error: 'opponentId is required.' });
    }
    if (opponentId === req.user.id) {
      return res.status(400).json({ error: 'You cannot duel yourself.' });
    }
    const opponent = await User.findOne({ id: opponentId }).lean();
    if (!opponent) return res.status(404).json({ error: 'Opponent not found.' });
    // Elite duel arena: BOTH duelists must be active Elite (live DB
    // status, never the JWT claim). A forged eliteOnly flag from a
    // non-Elite challenger — or against a non-Elite opponent — is a 403.
    const wantsElite = eliteOnly === true;
    if (wantsElite) {
      const challenger = await User.findOne({ id: req.user.id }).lean();
      if (!isPremiumActive(challenger) || !isPremiumActive(opponent)) {
        return res.status(403).json({ error: 'Elite duels are for active Elite members — both duelists must be Elite.' });
      }
    }
    const existing = await Duel.findOne({
      $or: [
        { challengerId: req.user.id, opponentId, game },
        { challengerId: opponentId, opponentId: req.user.id, game },
      ],
      status: { $in: ['pending', 'accepted'] },
    }).lean();
    if (existing) return res.status(409).json({ error: 'An open duel with this opponent already exists.', duel: existing });
    const id = `duel_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const duel = await Duel.findOneAndUpdate(
      { id },
      { $set: { id, challengerId: req.user.id, opponentId, game, eliteOnly: wantsElite, status: 'pending', reports: [], createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    const challenger = await User.findOne({ id: req.user.id }).lean();
    await notifyUser(opponentId, `${challenger?.name || challenger?.username || 'Someone'} challenged you to a ${wantsElite ? '👑 Elite ' : ''}${game} duel!`);
    // Browser push (fire-and-forget; the opponent's pref gates it).
    firePush(opponentId, 'duel-challenge', {
      title: `${challenger?.name || challenger?.username || 'Someone'} challenged you to a ${wantsElite ? '👑 Elite ' : ''}${game} duel!`,
      body: 'Accept the duel from your Duels page.',
      url: '/duels',
      tag: `friendsbd:duel:${duel.id}`,
      actions: [{ action: 'open', title: 'View duel' }],
    });
    res.json({ success: true, duel });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const duels = await Duel.find({
      $or: [{ challengerId: req.user.id }, { opponentId: req.user.id }],
    }).sort({ createdAt: -1 }).limit(100).lean();
    res.json(duels);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/accept', authenticateToken, async (req, res) => {
  try {
    const duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (duel.opponentId !== req.user.id) {
      return res.status(403).json({ error: 'Only the challenged opponent can accept.' });
    }
    if (duel.status !== 'pending') return res.status(409).json({ error: `Duel is already ${duel.status}.` });
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'pending' },
      { $set: { status: 'accepted' } },
      { new: true }
    ).lean();
    await notifyUser(duel.challengerId, 'Your duel challenge was accepted. Good luck! 🎮');
    res.json({ success: true, duel: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/decline', authenticateToken, async (req, res) => {
  try {
    const duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (duel.opponentId !== req.user.id) {
      return res.status(403).json({ error: 'Only the challenged opponent can decline.' });
    }
    if (duel.status !== 'pending') return res.status(409).json({ error: `Duel is already ${duel.status}.` });
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'pending' },
      { $set: { status: 'declined' } },
      { new: true }
    ).lean();
    await notifyUser(duel.challengerId, 'Your duel challenge was declined.');
    res.json({ success: true, duel: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/result', authenticateToken, async (req, res) => {
  try {
    const { winnerId } = req.body || {};
    const duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (![duel.challengerId, duel.opponentId].includes(req.user.id)) {
      return res.status(403).json({ error: 'Only the two duelists can report a result.' });
    }
    if (duel.status !== 'accepted') {
      return res.status(409).json({ error: `Duel is ${duel.status} — results can only be reported on an accepted duel.` });
    }
    if (![duel.challengerId, duel.opponentId].includes(winnerId)) {
      return res.status(400).json({ error: 'winnerId must be one of the two duelists.' });
    }
    const prior = (duel.reports || []).find(r => r.userId === req.user.id);
    const other = (duel.reports || []).find(r => r.userId !== req.user.id);
    // Same reporter, same winner: idempotent.
    if (prior && prior.winnerId === winnerId && !other) {
      return res.json({ success: true, duel, awaitingOpponent: true });
    }
    const reports = [...(duel.reports || []).filter(r => r.userId !== req.user.id), { userId: req.user.id, winnerId, at: Date.now() }];
    if (other && other.winnerId !== winnerId) {
      // Both reported differently -> disputed, admin decides.
      const updated = await Duel.findOneAndUpdate(
        { id: duel.id },
        { $set: { status: 'disputed', reports } },
        { new: true }
      ).lean();
      await queueModItem('dispute', duel.id, `Duel result disputed (${duel.game}): both players reported different winners`, { authorId: req.user.id, source: 'duel', reports });
      res.json({ success: true, duel: updated, disputed: true });
      return;
    }
    if (other && other.winnerId === winnerId) {
      // Agreed result -> complete + award the winner server-side.
      // Wallet audit E21: the flip carries a status:'accepted' filter,
      // so a concurrent double-report cannot complete (and award) twice.
      const updated = await Duel.findOneAndUpdate(
        { id: duel.id, status: 'accepted' },
        { $set: { status: 'completed', winnerId, reports, completedAt: Date.now() } },
        { new: true }
      ).lean();
      if (!updated) {
        return res.status(409).json({ error: 'Duel was already settled.' });
      }
      await awardWinner(duel, winnerId);
      const elite = duel.eliteOnly === true;
      const rp = elite ? ELITE_DUEL_WIN_RP : DUEL_WIN_RP;
      const golden = elite ? ELITE_DUEL_WIN_GOLDEN : DUEL_WIN_GOLDEN;
      await notifyUser(winnerId, `You won the ${elite ? '👑 Elite ' : ''}${duel.game} duel! +${rp} RP, +${golden} golden. 🏆`);
      const loserId = winnerId === duel.challengerId ? duel.opponentId : duel.challengerId;
      await notifyUser(loserId, `You lost the ${duel.game} duel. Better luck next time!`);
      res.json({ success: true, duel: updated, winnerId });
      return;
    }
    // First report — wait for the opponent to confirm.
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id },
      { $set: { reports } },
      { new: true }
    ).lean();
    res.json({ success: true, duel: updated, awaitingOpponent: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.DUEL_WIN_RP = DUEL_WIN_RP;
module.exports.DUEL_WIN_GOLDEN = DUEL_WIN_GOLDEN;
module.exports.ELITE_DUEL_WIN_RP = ELITE_DUEL_WIN_RP;
module.exports.ELITE_DUEL_WIN_GOLDEN = ELITE_DUEL_WIN_GOLDEN;
