// Game duels (site-features build, 2026-12-06; real server game in
// Apps partial fixes, Group D).
// POST / — challenge an opponent (ludo/cricket/colorball arena label).
// POST /:id/accept | /decline — opponent only. Accepting starts the
//   real server game: hidden number 1–6, best-of-5 rounds (first to 3
//   round wins; both secretly pick, higher number wins the round, a
//   tied round is replayed and does not count).
// POST /:id/move {move} — secretly pick 1–6 for the current round.
//   Pending moves are stripped from EVERY response (serializeDuel);
//   only submitted flags and completed/revealed rounds are sent. The
//   server decides the winner when a player reaches 3 round wins.
// POST /:id/cancel — challenger only, while still pending. Pending
//   challenges expire after 48h (lazy expiry on read/act).
// POST /:id/result {winnerId} — LEGACY self-report, only for duels
//   with no server game (accepted before Group D). Server-game duels
//   answer 409 here; nobody can report themselves the winner.
// Rewards are UNCHANGED (auto RP stays as it was): on completion the
// server awards the winner +20 RP + 10 golden (Elite double), subject
// to the existing economy caps in utils/economyCaps.awardDuelWinner
// (max 3 rewarded wins/day, same pair once/day; a capped duel still
// completes with reward 0 and a clear reason). GET /mine.
const express = require('express');
const router = express.Router();
const Duel = require('../models/Duel');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { notifyUser } = require('../middleware/admin');
const { queueModItem } = require('../utils/moderation');
const { isPremiumActive } = require('../utils/membership');
const { firePush } = require('../utils/pushSender');
const { awardDuelWinner } = require('../utils/economyCaps');

const DUEL_WIN_RP = 20;
const DUEL_WIN_GOLDEN = 10;
// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite duel arena: both duelists must be active Elite, and the winner
// gets DOUBLE prizes (+40 RP + 20 golden). The dispute settlement in
// server/routes/modQueue.js doubles the same way.
const ELITE_DUEL_WIN_RP = 40;
const ELITE_DUEL_WIN_GOLDEN = 20;
const GAMES = ['ludo', 'cricket', 'colorball'];
// Server game: hidden number 1–6, best-of-5 (first to 3 round wins).
const MOVE_MIN = 1;
const MOVE_MAX = 6;
const WINS_NEEDED = 3;
const PENDING_TTL_MS = 48 * 60 * 60 * 1000;

async function awardWinner(duel, winnerId) {
  const elite = duel.eliteOnly === true;
  return awardDuelWinner(duel, winnerId, {
    rp: elite ? ELITE_DUEL_WIN_RP : DUEL_WIN_RP,
    golden: elite ? ELITE_DUEL_WIN_GOLDEN : DUEL_WIN_GOLDEN,
    actorName: 'System',
  });
}

function freshMatch(now) {
  return {
    enabled: true,
    round: 1,
    challengerWins: 0,
    opponentWins: 0,
    pendingMoves: { challenger: null, opponent: null },
    rounds: [],
    startedAt: now || null,
    finishedAt: null,
  };
}

function expiresAtOf(duel) {
  if (duel.expiresAt) return duel.expiresAt;
  return (duel.createdAt || 0) + PENDING_TTL_MS;
}

// Names are populated at read time (freshest display name), and the
// secret pending moves are stripped here — the ONLY way a duel leaves
// this router. `gameState` is the viewer-safe view of the match.
async function serializeDuel(duel, viewerId, names) {
  if (!duel) return duel;
  let nameMap = names;
  if (!nameMap) {
    const users = await User.find({ id: { $in: [duel.challengerId, duel.opponentId] } })
      .lean().select('id name username');
    nameMap = {};
    for (const u of users) nameMap[u.id] = u.name || u.username || '';
  }
  const { match, ...rest } = duel;
  const out = {
    ...rest,
    challengerName: nameMap[duel.challengerId] || '',
    opponentName: nameMap[duel.opponentId] || '',
    expiresAt: expiresAtOf(duel),
    gameState: null,
  };
  if (match && match.enabled) {
    const pending = match.pendingMoves || {};
    const iAmChallenger = viewerId === duel.challengerId;
    out.gameState = {
      enabled: true,
      round: match.round || 1,
      winsNeeded: WINS_NEEDED,
      challengerWins: match.challengerWins || 0,
      opponentWins: match.opponentWins || 0,
      myMoveSubmitted: (iAmChallenger ? pending.challenger : pending.opponent) != null,
      opponentMoveSubmitted: (iAmChallenger ? pending.opponent : pending.challenger) != null,
      rounds: match.rounds || [],
      startedAt: match.startedAt || null,
      finishedAt: match.finishedAt || null,
    };
  }
  return out;
}

// Lazy expiry: a pending challenge older than 48h becomes 'expired'
// atomically (only the first observer flips it). Returns the duel to
// use from here on.
async function expireIfStale(duel, now = Date.now()) {
  if (!duel || duel.status !== 'pending' || expiresAtOf(duel) > now) return duel;
  const updated = await Duel.findOneAndUpdate(
    { id: duel.id, status: 'pending' },
    { $set: { status: 'expired', expiredAt: now } },
    { new: true }
  ).lean();
  return updated || Duel.findOne({ id: duel.id }).lean();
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
    const challenger = await User.findOne({ id: req.user.id }).lean();
    if (wantsElite && (!isPremiumActive(challenger) || !isPremiumActive(opponent))) {
      return res.status(403).json({ error: 'Elite duels are for active Elite members — both duelists must be Elite.' });
    }
    let existing = await Duel.findOne({
      $or: [
        { challengerId: req.user.id, opponentId, game },
        { challengerId: opponentId, opponentId: req.user.id, game },
      ],
      status: { $in: ['pending', 'accepted'] },
    }).lean();
    if (existing) existing = await expireIfStale(existing);
    if (existing && ['pending', 'accepted'].includes(existing.status)) {
      return res.status(409).json({
        error: 'An open duel with this opponent already exists.',
        duel: await serializeDuel(existing, req.user.id),
      });
    }
    const now = Date.now();
    const id = `duel_${now}_${Math.random().toString(36).substr(2, 6)}`;
    const duel = await Duel.findOneAndUpdate(
      { id },
      {
        $set: {
          id, challengerId: req.user.id, opponentId, game, eliteOnly: wantsElite,
          status: 'pending', reports: [], createdAt: now,
          expiresAt: now + PENDING_TTL_MS, match: freshMatch(null),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await notifyUser(opponentId, `${challenger?.name || challenger?.username || 'Someone'} challenged you to a ${wantsElite ? '👑 Elite ' : ''}${game} duel!`);
    // Browser push (fire-and-forget; the opponent's pref gates it).
    firePush(opponentId, 'duel-challenge', {
      title: `${challenger?.name || challenger?.username || 'Someone'} challenged you to a ${wantsElite ? '👑 Elite ' : ''}${game} duel!`,
      body: 'Accept the duel from your Duels page.',
      url: '/duels',
      tag: `friendsbd:duel:${duel.id}`,
      actions: [{ action: 'open', title: 'View duel' }],
    });
    res.json({ success: true, duel: await serializeDuel(duel, req.user.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    // Expire my stale pending challenges first (incl. legacy rows with
    // no expiresAt, derived from createdAt + 48h).
    await Duel.updateMany(
      {
        $and: [
          { $or: [{ challengerId: req.user.id }, { opponentId: req.user.id }] },
          { status: 'pending' },
          {
            $or: [
              { expiresAt: { $lte: now } },
              { expiresAt: { $exists: false }, createdAt: { $lte: now - PENDING_TTL_MS } },
              { expiresAt: null, createdAt: { $lte: now - PENDING_TTL_MS } },
            ],
          },
        ],
      },
      { $set: { status: 'expired', expiredAt: now } }
    );
    const duels = await Duel.find({
      $or: [{ challengerId: req.user.id }, { opponentId: req.user.id }],
    }).sort({ createdAt: -1 }).limit(100).lean();
    const ids = [...new Set(duels.flatMap(d => [d.challengerId, d.opponentId]))];
    const users = await User.find({ id: { $in: ids } }).lean().select('id name username');
    const names = {};
    for (const u of users) names[u.id] = u.name || u.username || '';
    res.json(await Promise.all(duels.map(d => serializeDuel(d, req.user.id, names))));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/accept', authenticateToken, async (req, res) => {
  try {
    let duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (duel.opponentId !== req.user.id) {
      return res.status(403).json({ error: 'Only the challenged opponent can accept.' });
    }
    duel = await expireIfStale(duel);
    if (duel.status !== 'pending') return res.status(409).json({ error: `Duel is already ${duel.status}.` });
    const now = Date.now();
    const set = { status: 'accepted' };
    // Start the server game. A legacy pending duel (no match yet) gets
    // one now; only duels already accepted before Group D stay legacy.
    if (!duel.match || !duel.match.enabled) set.match = freshMatch(now);
    else set['match.startedAt'] = now;
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'pending' },
      { $set: set },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Duel was already settled.' });
    await notifyUser(duel.challengerId, 'Your duel challenge was accepted. Pick your hidden number (1–6) — first to win 3 rounds takes the duel! 🎮');
    res.json({ success: true, duel: await serializeDuel(updated, req.user.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/decline', authenticateToken, async (req, res) => {
  try {
    let duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (duel.opponentId !== req.user.id) {
      return res.status(403).json({ error: 'Only the challenged opponent can decline.' });
    }
    duel = await expireIfStale(duel);
    if (duel.status !== 'pending') return res.status(409).json({ error: `Duel is already ${duel.status}.` });
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'pending' },
      { $set: { status: 'declined' } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Duel was already settled.' });
    await notifyUser(duel.challengerId, 'Your duel challenge was declined.');
    res.json({ success: true, duel: await serializeDuel(updated, req.user.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Challenger withdraws a still-pending challenge.
router.post('/:id/cancel', authenticateToken, async (req, res) => {
  try {
    let duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (duel.challengerId !== req.user.id) {
      return res.status(403).json({ error: 'Only the challenger can cancel this duel.' });
    }
    duel = await expireIfStale(duel);
    if (duel.status !== 'pending') {
      return res.status(409).json({ error: `Duel is already ${duel.status} — only a pending challenge can be cancelled.` });
    }
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'pending', challengerId: req.user.id },
      { $set: { status: 'cancelled', cancelledAt: Date.now() } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Duel was already settled.' });
    await notifyUser(duel.opponentId, 'A duel challenge to you was cancelled by the challenger.');
    res.json({ success: true, duel: await serializeDuel(updated, req.user.id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Secret move for the current round. The move value is stored
// server-side only; responses carry submitted flags, never the number,
// until the round closes and both numbers are revealed in history.
router.post('/:id/move', authenticateToken, async (req, res) => {
  try {
    const move = req.body ? req.body.move : undefined;
    if (!Number.isInteger(move) || move < MOVE_MIN || move > MOVE_MAX) {
      return res.status(400).json({ error: `move must be a whole number from ${MOVE_MIN} to ${MOVE_MAX}.` });
    }
    let duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (![duel.challengerId, duel.opponentId].includes(req.user.id)) {
      return res.status(403).json({ error: 'Only the two duelists can play this duel.' });
    }
    duel = await expireIfStale(duel);
    if (duel.status !== 'accepted') {
      return res.status(409).json({ error: `Duel is ${duel.status} — moves need an accepted duel.` });
    }
    if (!duel.match || !duel.match.enabled) {
      return res.status(409).json({ error: 'This is a legacy duel with no server game — report the result instead.' });
    }
    const side = req.user.id === duel.challengerId ? 'challenger' : 'opponent';
    // Atomically claim my empty slot for this round (a second submit,
    // or a race with myself, cannot change a locked-in number).
    const claimed = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'accepted', [`match.pendingMoves.${side}`]: null },
      { $set: { [`match.pendingMoves.${side}`]: move } },
      { new: true }
    ).lean();
    if (!claimed) {
      const current = await Duel.findOne({ id: duel.id }).lean();
      if (current && current.status === 'accepted') {
        return res.status(409).json({ error: 'Your number for this round is already locked in.' });
      }
      return res.status(409).json({ error: 'Duel was already settled.' });
    }
    duel = claimed;
    const pending = (duel.match && duel.match.pendingMoves) || {};
    if (pending.challenger == null || pending.opponent == null) {
      return res.json({
        success: true,
        duel: await serializeDuel(duel, req.user.id),
        awaitingOpponent: true,
        roundResult: null,
      });
    }
    // Both numbers are in — resolve the round. The claim filter pins
    // the exact round + both moves, so a concurrent resolver (the
    // other player's request) can never double-count or double-pay.
    const round = duel.match.round || 1;
    const cm = pending.challenger;
    const om = pending.opponent;
    const roundWinnerId = cm === om ? null : (cm > om ? duel.challengerId : duel.opponentId);
    const challengerWins = (duel.match.challengerWins || 0) + (roundWinnerId === duel.challengerId ? 1 : 0);
    const opponentWins = (duel.match.opponentWins || 0) + (roundWinnerId === duel.opponentId ? 1 : 0);
    const winnerId = challengerWins >= WINS_NEEDED ? duel.challengerId
      : opponentWins >= WINS_NEEDED ? duel.opponentId : null;
    const now = Date.now();
    const set = {
      'match.pendingMoves.challenger': null,
      'match.pendingMoves.opponent': null,
      'match.challengerWins': challengerWins,
      'match.opponentWins': opponentWins,
      // A tied round is replayed: same round number, no win counted.
      'match.round': roundWinnerId ? round + 1 : round,
    };
    if (winnerId) {
      set.status = 'completed';
      set.winnerId = winnerId;
      set.completedAt = now;
      set['match.finishedAt'] = now;
    }
    const resolved = await Duel.findOneAndUpdate(
      {
        id: duel.id, status: 'accepted', 'match.round': round,
        'match.pendingMoves.challenger': cm, 'match.pendingMoves.opponent': om,
      },
      {
        $set: set,
        $push: { 'match.rounds': { round, challengerMove: cm, opponentMove: om, winnerId: roundWinnerId, at: now } },
      },
      { new: true }
    ).lean();
    if (!resolved) {
      // The other request resolved this round first — return fresh state.
      const current = await Duel.findOne({ id: duel.id }).lean();
      return res.json({ success: true, duel: await serializeDuel(current, req.user.id), roundResult: null });
    }
    const roundResult = { round, challengerMove: cm, opponentMove: om, winnerId: roundWinnerId, tie: !roundWinnerId };
    const otherId = req.user.id === duel.challengerId ? duel.opponentId : duel.challengerId;
    if (winnerId) {
      // Server-decided winner; reward path/caps exactly as before.
      const reward = await awardWinner(resolved, winnerId);
      const elite = duel.eliteOnly === true;
      if (reward.awarded) {
        await notifyUser(winnerId, `You won the ${elite ? '👑 Elite ' : ''}${duel.game} duel ${challengerWins}–${opponentWins}! +${reward.rp} RP, +${reward.golden} golden. 🏆`);
      } else {
        await notifyUser(winnerId, `You won the ${elite ? '👑 Elite ' : ''}${duel.game} duel ${challengerWins}–${opponentWins}! 🏆 No reward this time — ${reward.message || 'daily duel reward limit reached'}. The win still counts.`);
      }
      const loserId = winnerId === duel.challengerId ? duel.opponentId : duel.challengerId;
      await notifyUser(loserId, `You lost the ${duel.game} duel ${challengerWins}–${opponentWins}. Better luck next time!`);
      return res.json({
        success: true,
        duel: await serializeDuel(resolved, req.user.id),
        roundResult, winnerId, reward,
      });
    }
    await notifyUser(otherId, roundWinnerId
      ? `Duel round ${round} is done (${cm} vs ${om}) — score ${challengerWins}–${opponentWins}. Pick your next hidden number!`
      : `Duel round ${round} tied (${cm} vs ${om}) — pick again to replay the round!`);
    return res.json({
      success: true,
      duel: await serializeDuel(resolved, req.user.id),
      roundResult,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Legacy self-report — ONLY for duels with no server game (accepted
// before Group D). Server-game duels are decided by /move alone.
router.post('/:id/result', authenticateToken, async (req, res) => {
  try {
    const { winnerId } = req.body || {};
    let duel = await Duel.findOne({ id: req.params.id }).lean();
    if (!duel) return res.status(404).json({ error: 'Duel not found.' });
    if (![duel.challengerId, duel.opponentId].includes(req.user.id)) {
      return res.status(403).json({ error: 'Only the two duelists can report a result.' });
    }
    if (duel.match && duel.match.enabled) {
      return res.status(409).json({ error: 'This duel is decided by the server game (hidden number 1–6, best of 5) — results cannot be self-reported.' });
    }
    duel = await expireIfStale(duel);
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
      return res.json({ success: true, duel: await serializeDuel(duel, req.user.id), awaitingOpponent: true });
    }
    const reports = [...(duel.reports || []).filter(r => r.userId !== req.user.id), { userId: req.user.id, winnerId, at: Date.now() }];
    if (other && other.winnerId !== winnerId) {
      // Both reported differently -> disputed, admin decides.
      const updated = await Duel.findOneAndUpdate(
        { id: duel.id, status: 'accepted' },
        { $set: { status: 'disputed', reports } },
        { new: true }
      ).lean();
      if (!updated) return res.status(409).json({ error: 'Duel was already settled.' });
      await queueModItem('dispute', duel.id, `Duel result disputed (${duel.game}): both players reported different winners`, { authorId: req.user.id, source: 'duel', reports });
      res.json({ success: true, duel: await serializeDuel(updated, req.user.id), disputed: true });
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
      const reward = await awardWinner(duel, winnerId);
      const elite = duel.eliteOnly === true;
      if (reward.awarded) {
        await notifyUser(winnerId, `You won the ${elite ? '👑 Elite ' : ''}${duel.game} duel! +${reward.rp} RP, +${reward.golden} golden. 🏆`);
      } else {
        // Capped: the win counts, the reward is 0 — say exactly why.
        await notifyUser(winnerId, `You won the ${elite ? '👑 Elite ' : ''}${duel.game} duel! 🏆 No reward this time — ${reward.message || 'daily duel reward limit reached'}. The win still counts.`);
      }
      const loserId = winnerId === duel.challengerId ? duel.opponentId : duel.challengerId;
      await notifyUser(loserId, `You lost the ${duel.game} duel. Better luck next time!`);
      res.json({ success: true, duel: await serializeDuel(updated, req.user.id), winnerId, reward });
      return;
    }
    // First report — wait for the opponent to confirm.
    const updated = await Duel.findOneAndUpdate(
      { id: duel.id, status: 'accepted' },
      { $set: { reports } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Duel was already settled.' });
    res.json({ success: true, duel: await serializeDuel(updated, req.user.id), awaitingOpponent: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.DUEL_WIN_RP = DUEL_WIN_RP;
module.exports.DUEL_WIN_GOLDEN = DUEL_WIN_GOLDEN;
module.exports.ELITE_DUEL_WIN_RP = ELITE_DUEL_WIN_RP;
module.exports.ELITE_DUEL_WIN_GOLDEN = ELITE_DUEL_WIN_GOLDEN;
module.exports.serializeDuel = serializeDuel;
module.exports.WINS_NEEDED = WINS_NEEDED;
module.exports.PENDING_TTL_MS = PENDING_TTL_MS;
