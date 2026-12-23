const express = require('express');
const router = express.Router();
const Match = require('../models/Match');
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');
const { recordRewardHistory } = require('../utils/rewardHistory');
const {
  ENTRY_FEE_GOLDEN, PRIZE_GOLDEN, DAILY_MATCH_LIMIT, MOVE_WINDOW_MS,
  WAITING_EXPIRY_MS, isValidPost, dhakaDay, playedToday, resolveInnings,
  decideWinner, inningsRoles, isParticipant, publicMatch,
} = require('../utils/tournamentMatch');

// Cricket Tournament (/tournament) — real, server-decided matches.
//
// The old page could never work: POST /matches/:id/submit-move did not
// exist, the client sent the wrong auth header, and the Match schema
// stripped every field the routes wrote. Now:
//   • POST /tournament/create opens a match and charges NOTHING.
//   • POST /tournament/:id/join starts the match: only then are both
//     players charged the entry fee (atomic conditional deductions,
//     daily cap claimed in the same update). If either player cannot
//     pay, nobody keeps a charge — the joiner is refunded and the
//     match goes back to waiting.
//   • POST /:matchId/submit-move accepts only the 6-digit post. Role,
//     score and winner are derived server-side from the two secret
//     posts; client-sent winner/score/role fields are ignored. Posts
//     stay hidden from the opponent until the innings resolves.
//   • The winner is paid both entry fees exactly once (atomic
//     payoutStatus claim before the credit), with a deterministic-id
//     WalletTransaction row and a RewardHistory row. A draw or a
//     no-move timeout refunds both players the same way. Retries of
//     join/submit/claim-timeout/state can finish a pending payout but
//     can never pay twice.
//   • Admin forum matches (kind 'forum', created below) are official
//     records only: no entry fee, no moves, no payout, and the admin
//     PATCH cannot touch a paid tournament match at all.

async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function playerCard(user) {
  return {
    id: user.id,
    name: user.name || user.username || 'Player',
    username: user.username || '',
    avatar: user.avatar || '',
  };
}

async function balanceOf(userId) {
  const user = await User.findOne({ id: userId }).lean();
  return user ? (Number(user.goldenCoins) || 0) : 0;
}

// Wallet + reward history for one money movement. Deterministic ids:
// a retry upserts the same rows instead of duplicating them. The
// canonical RewardHistory row and the wallet row share reference +
// amount, and buildRewardHistory shows the movement once.
async function logMoney(userId, match, kind, amount, balanceAfter, note, attempt) {
  const suffix = attempt ? `${kind}${attempt}` : kind;
  const txId = `tournament_${match.id}_${suffix}_${userId}`;
  try {
    await WalletTransaction.findOneAndUpdate(
      { id: txId },
      {
        $setOnInsert: {
          id: txId, userId,
          type: amount < 0 ? 'purchase' : 'reward',
          method: 'system', amount, currency: 'goldenCoins',
          status: 'completed', reference: match.id,
          senderName: 'Cricket Tournament', note,
          balanceAfter, createdAt: Date.now(),
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  } catch (e) {
    console.warn('Tournament wallet log failed (non-fatal):', e.message);
  }
  await recordRewardHistory({
    userId, currency: 'gold', amount,
    sourceType: `tournament_${kind}`,
    sourceLabel: 'Cricket Tournament',
    reason: note, actorName: 'System', balanceAfter,
    referenceId: match.id,
    idempotencyKey: `tournament:${match.id}:${suffix}:${userId}`,
  });
}

// Charge the entry fee + claim one of today's match slots in a single
// conditional update: balance >= fee AND under the daily cap, or the
// filter does not match and nothing moves. Returns updated user/null.
async function chargeEntry(userId, match, attempt, now = Date.now()) {
  const today = dhakaDay(now);
  const updated = await User.findOneAndUpdate(
    {
      id: userId,
      goldenCoins: { $gte: ENTRY_FEE_GOLDEN },
      $expr: {
        $or: [
          { $ne: ['$tournamentDate', today] },
          { $lt: [{ $ifNull: ['$tournamentMatchesToday', 0] }, DAILY_MATCH_LIMIT] },
        ],
      },
    },
    [{
      $set: {
        goldenCoins: { $add: [{ $ifNull: ['$goldenCoins', 0] }, -ENTRY_FEE_GOLDEN] },
        tournamentDate: today,
        tournamentMatchesToday: {
          $cond: [
            { $eq: ['$tournamentDate', today] },
            { $add: [{ $ifNull: ['$tournamentMatchesToday', 0] }, 1] },
            1,
          ],
        },
      },
    }],
    { new: true }
  ).lean();
  if (updated) {
    await logMoney(userId, match, 'entry', -ENTRY_FEE_GOLDEN, updated.goldenCoins,
      'Cricket Tournament entry fee', attempt);
  }
  return updated;
}

// Undo a charge for a match that never started (the other player
// could not pay / the start flip failed): money back, daily slot back.
async function refundEntryCharge(userId, match, attempt, now = Date.now()) {
  const today = dhakaDay(now);
  const updated = await User.findOneAndUpdate(
    { id: userId },
    [{
      $set: {
        goldenCoins: { $add: [{ $ifNull: ['$goldenCoins', 0] }, ENTRY_FEE_GOLDEN] },
        tournamentMatchesToday: {
          $cond: [
            { $eq: ['$tournamentDate', today] },
            { $max: [{ $add: [{ $ifNull: ['$tournamentMatchesToday', 0] }, -1] }, 0] },
            { $ifNull: ['$tournamentMatchesToday', 0] },
          ],
        },
      },
    }],
    { new: true }
  ).lean();
  if (updated) {
    await logMoney(userId, match, 'refund', ENTRY_FEE_GOLDEN, updated.goldenCoins,
      'Cricket Tournament entry refund — match did not start', attempt);
  }
  return updated;
}

async function creditGolden(userId, amount) {
  return User.findOneAndUpdate(
    { id: userId },
    { $inc: { goldenCoins: amount } },
    { new: true }
  ).lean();
}

// Pay the winner exactly once: the pending -> paid flip is claimed
// atomically BEFORE the credit, so concurrent/repeated settlement
// attempts lose the flip and pay nothing. A failed credit releases
// the claim so a later retry can still pay.
async function settlePayout(match, now = Date.now()) {
  if (!match || match.payoutStatus === 'paid') return match;
  const claimed = await Match.findOneAndUpdate(
    { id: match.id, payoutStatus: 'pending', winnerId: match.winnerId },
    { $set: { payoutStatus: 'paid', settledAt: now, updatedAt: now }, $inc: { version: 1 } },
    { new: true }
  ).lean();
  if (!claimed) return Match.findOne({ id: match.id }).lean();
  try {
    const credited = await creditGolden(claimed.winnerId, PRIZE_GOLDEN);
    if (!credited) throw new Error('Winner account not found.');
    await logMoney(claimed.winnerId, claimed, 'payout', PRIZE_GOLDEN, credited.goldenCoins,
      'Cricket Tournament prize — you won the match');
    return claimed;
  } catch (err) {
    await Match.findOneAndUpdate(
      { id: match.id, payoutStatus: 'paid', settledAt: now },
      { $set: { payoutStatus: 'pending', updatedAt: Date.now() }, $inc: { version: 1 } }
    ).catch(() => {});
    throw err;
  }
}

// Refund both entry fees (draw / no moves), each player claimed
// individually so a retry after a partial failure refunds only who
// is still owed.
async function settleRefunds(match, now = Date.now()) {
  let current = match;
  for (const slot of ['player1', 'player2']) {
    const player = current[slot];
    if (!player || !player.id) continue;
    if (current.refunds && current.refunds[slot]) continue;
    const claimed = await Match.findOneAndUpdate(
      { id: current.id, [`refunds.${slot}`]: { $ne: true } },
      { $set: { [`refunds.${slot}`]: true, updatedAt: now }, $inc: { version: 1 } },
      { new: true }
    ).lean();
    if (!claimed) {
      current = await Match.findOne({ id: current.id }).lean();
      continue;
    }
    current = claimed;
    try {
      const credited = await creditGolden(player.id, ENTRY_FEE_GOLDEN);
      if (!credited) throw new Error('Player account not found.');
      await logMoney(player.id, current, 'refund', ENTRY_FEE_GOLDEN, credited.goldenCoins,
        current.resultReason === 'draw'
          ? 'Cricket Tournament entry refund — match drawn'
          : 'Cricket Tournament entry refund — no moves submitted');
    } catch (err) {
      await Match.findOneAndUpdate(
        { id: current.id },
        { $set: { [`refunds.${slot}`]: false, updatedAt: Date.now() }, $inc: { version: 1 } }
      ).catch(() => {});
      throw err;
    }
  }
  const done = await Match.findOneAndUpdate(
    { id: current.id, payoutStatus: 'pending' },
    { $set: { payoutStatus: 'refunded', settledAt: Date.now(), updatedAt: Date.now() }, $inc: { version: 1 } },
    { new: true }
  ).lean();
  return done || Match.findOne({ id: current.id }).lean();
}

// Finish any money a decided match still owes. Best-effort: a failure
// leaves payoutStatus 'pending' for the next state/submit/timeout
// call to retry — the result itself is already final.
async function settleMoney(match, now = Date.now()) {
  if (!match || match.payoutStatus !== 'pending') return match;
  try {
    return match.winnerId ? await settlePayout(match, now) : await settleRefunds(match, now);
  } catch (err) {
    console.warn('Tournament settlement pending retry:', err.message);
    return Match.findOne({ id: match.id }).lean();
  }
}

// Resolve the current innings once both secret posts are in. The
// version compare-and-swap means exactly one concurrent caller
// resolves (and, for innings 2, decides the winner + payout).
async function resolveIfReady(match, now = Date.now()) {
  if (!match || match.status !== 'LIVE') return match;
  const innings = match.innings || 1;
  const key = `innings${innings}`;
  const posts = (match.posts && match.posts[key]) || {};
  if (!posts.batterPost || !posts.bowlerPost || posts.resolved) return match;

  const result = resolveInnings(posts.batterPost, posts.bowlerPost);
  const battingSlot = innings === 1 ? 'player1' : 'player2';
  const scores = {
    player1: (match.scores && match.scores.player1) || { runs: 0, wickets: 0 },
    player2: (match.scores && match.scores.player2) || { runs: 0, wickets: 0 },
  };
  scores[battingSlot] = { runs: result.runs, wickets: result.wickets };
  const batterName = (match[battingSlot] && match[battingSlot].name) || battingSlot;
  const log = {
    timestamp: now,
    message: `Innings ${innings}: ${batterName} scored ${result.runs}/${result.wickets}.`,
  };
  const set = {
    [`posts.${key}.resolved`]: true,
    [`posts.${key}.runs`]: result.runs,
    [`posts.${key}.wickets`]: result.wickets,
    [`posts.${key}.balls`]: result.balls,
    scores,
    updatedAt: now,
  };
  if (innings === 1) {
    const roles = inningsRoles(match, 2);
    set.innings = 2;
    set['posts.innings2'] = { batterId: roles.batterId, bowlerId: roles.bowlerId };
    set.moveDeadlineAt = now + MOVE_WINDOW_MS;
  } else {
    const outcome = decideWinner(scores.player1.runs, scores.player2.runs);
    set.status = 'COMPLETED';
    set.winnerId = outcome === 'draw' ? null : match[outcome].id;
    set.resultReason = outcome === 'draw' ? 'draw' : 'score';
    set.payoutStatus = 'pending';
    set.completedAt = now;
    set.moveDeadlineAt = null;
  }
  const updated = await Match.findOneAndUpdate(
    { id: match.id, status: 'LIVE', innings, version: match.version || 0 },
    { $set: set, $push: { logs: log }, $inc: { version: 1 } },
    { new: true }
  ).lean();
  if (!updated) return Match.findOne({ id: match.id }).lean();
  return settleMoney(updated, now);
}

// Deadline passed with the innings unresolved: the one player who
// submitted wins by forfeit; if neither submitted, both are refunded.
// Version CAS so a last-second submit and a timeout claim cannot both
// decide the match.
async function settleTimeout(match, now = Date.now()) {
  if (!match || match.status !== 'LIVE') return settleMoney(match, now);
  if (!match.moveDeadlineAt || now <= match.moveDeadlineAt) return match;
  const innings = match.innings || 1;
  const posts = (match.posts && match.posts[`innings${innings}`]) || {};
  if (posts.batterPost && posts.bowlerPost) return resolveIfReady(match, now);

  const roles = inningsRoles(match, innings);
  const submitterId = posts.batterPost ? roles.batterId
    : posts.bowlerPost ? roles.bowlerId : null;
  const set = submitterId
    ? {
      status: 'COMPLETED', winnerId: submitterId, resultReason: 'forfeit',
      payoutStatus: 'pending', completedAt: now, moveDeadlineAt: null, updatedAt: now,
    }
    : {
      status: 'REFUNDED', winnerId: null, resultReason: 'no_moves',
      payoutStatus: 'pending', completedAt: now, moveDeadlineAt: null, updatedAt: now,
    };
  const updated = await Match.findOneAndUpdate(
    { id: match.id, status: 'LIVE', innings, version: match.version || 0 },
    {
      $set: set,
      $push: {
        logs: {
          timestamp: now,
          message: submitterId
            ? 'Opponent did not submit in time — win by forfeit.'
            : 'No moves submitted in time — entry fees refunded.',
        },
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  if (!updated) {
    const fresh = await Match.findOne({ id: match.id }).lean();
    return fresh && fresh.status === 'LIVE' ? resolveIfReady(fresh, now) : settleMoney(fresh, now);
  }
  return settleMoney(updated, now);
}

// An open match nobody joined expires with no charge to anyone.
async function expireWaiting(match, now = Date.now()) {
  if (!match || match.kind !== 'tournament' || match.status !== 'WAITING') return match;
  if (now - (match.createdAt || 0) <= WAITING_EXPIRY_MS) return match;
  const updated = await Match.findOneAndUpdate(
    { id: match.id, status: 'WAITING', version: match.version || 0 },
    {
      $set: { status: 'CANCELLED', resultReason: 'expired', updatedAt: now },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  return updated || Match.findOne({ id: match.id }).lean();
}

// Recover a match stuck in STARTING (server died mid-join, after the
// slot claim but before the LIVE flip). The deterministic entry /
// refund wallet rows say exactly who was charged: both charged ->
// start the match; otherwise refund whoever paid and reopen it. A
// fee is never left sitting on a match that cannot be played.
async function settleStarting(match, now = Date.now()) {
  if (!match || match.status !== 'STARTING') return match;
  if (now - (match.updatedAt || 0) < 5 * 60 * 1000) return match;
  const attempt = match.joinAttempt || 0;
  const players = [match.player1, match.player2].filter((pl) => pl && pl.id);
  const charged = [];
  for (const pl of players) {
    const entry = await WalletTransaction.findOne(
      { id: `tournament_${match.id}_entry${attempt}_${pl.id}` }).lean();
    const refund = await WalletTransaction.findOne(
      { id: `tournament_${match.id}_refund${attempt}_${pl.id}` }).lean();
    if (entry && !refund) charged.push(pl.id);
  }
  if (charged.length === 2) {
    const roles = inningsRoles(match, 1);
    const live = await Match.findOneAndUpdate(
      { id: match.id, status: 'STARTING', version: match.version || 0 },
      {
        $set: {
          status: 'LIVE', innings: 1, paidBy: charged,
          posts: { innings1: { batterId: roles.batterId, bowlerId: roles.bowlerId } },
          moveDeadlineAt: now + MOVE_WINDOW_MS, updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true }
    ).lean();
    return live || Match.findOne({ id: match.id }).lean();
  }
  const reopened = await Match.findOneAndUpdate(
    { id: match.id, status: 'STARTING', version: match.version || 0 },
    {
      $set: { status: 'WAITING', player2: null, bowlingTeam: 'Waiting for opponent', updatedAt: now },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();
  if (!reopened) return Match.findOne({ id: match.id }).lean();
  for (const userId of charged) await refundEntryCharge(userId, reopened, attempt, now);
  return reopened;
}

// Lazily finish my matches (timeout / pending payout / expiry) so a
// page poll is enough to settle everything — no cron required.
async function touchMatch(match, now = Date.now()) {
  if (!match || match.kind !== 'tournament') return match;
  let current = await expireWaiting(match, now);
  current = await settleStarting(current, now);
  current = await settleTimeout(current, now);
  return settleMoney(current, now);
}

function matchResponse(res, match, viewerId, extra = {}) {
  return res.json({
    success: true,
    match: publicMatch(match, viewerId),
    entryFeeGolden: ENTRY_FEE_GOLDEN,
    prizeGolden: PRIZE_GOLDEN,
    ...extra,
  });
}

// GET all matches (public scoreboard data; secret posts stripped).
router.get('/', async (req, res) => {
  try {
    const matches = await Match.find({}).sort({ createdAt: -1 }).limit(100).lean();
    res.json(matches.map((m) => publicMatch(m, null)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET match by topicId
router.get('/by-topic/:topicId', async (req, res) => {
  try {
    const match = await Match.findOne({ topicId: req.params.topicId }).lean();
    res.json(match ? publicMatch(match, null) : null);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /tournament/state — everything the /tournament page needs:
// my balance, today's remaining matches, my matches (settled lazily),
// and open matches I can join.
router.get('/tournament/state', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'Account not found.' });
    const mine = await Match.find({
      kind: 'tournament',
      $or: [{ 'player1.id': req.user.id }, { 'player2.id': req.user.id }],
    }).sort({ createdAt: -1 }).limit(20).lean();
    const myMatches = [];
    for (const m of mine) myMatches.push(publicMatch(await touchMatch(m, now), req.user.id));

    const open = await Match.find({ kind: 'tournament', status: 'WAITING' })
      .sort({ createdAt: -1 }).limit(50).lean();
    const openMatches = [];
    for (const m of open) {
      const current = await expireWaiting(m, now);
      if (current.status === 'WAITING' && current.player1 && current.player1.id !== req.user.id) {
        openMatches.push(publicMatch(current, req.user.id));
      }
    }
    const played = playedToday(me, now);
    res.json({
      success: true,
      entryFeeGolden: ENTRY_FEE_GOLDEN,
      prizeGolden: PRIZE_GOLDEN,
      dailyLimit: DAILY_MATCH_LIMIT,
      playedToday: played,
      remainingToday: Math.max(0, DAILY_MATCH_LIMIT - played),
      balanceGolden: Number(me.goldenCoins) || 0,
      moveWindowMinutes: MOVE_WINDOW_MS / 60000,
      myMatches,
      openMatches,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /tournament/create — open a match. Charges NOTHING; the entry
// fee is taken only when an opponent joins and the match starts.
router.post('/tournament/create', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'Account not found.' });
    const balanceGolden = Number(me.goldenCoins) || 0;
    if (balanceGolden < ENTRY_FEE_GOLDEN) {
      return res.status(400).json({
        error: `Entry fee is ${ENTRY_FEE_GOLDEN} golden coins. Your balance is ${balanceGolden}. Nothing was charged.`,
        charged: 0, balanceGolden,
      });
    }
    if (playedToday(me, now) >= DAILY_MATCH_LIMIT) {
      return res.status(429).json({
        error: `Daily tournament limit reached (max ${DAILY_MATCH_LIMIT} paid matches per day). Nothing was charged.`,
        charged: 0, balanceGolden,
      });
    }
    // One open match per player: a repeat create returns the same match.
    const existing = await Match.find({
      kind: 'tournament', status: 'WAITING', 'player1.id': req.user.id,
    }).sort({ createdAt: -1 }).limit(5).lean();
    for (const m of existing) {
      const current = await expireWaiting(m, now);
      if (current.status === 'WAITING') {
        return matchResponse(res, current, req.user.id, {
          charged: 0, balanceGolden, alreadyCreated: true,
          message: 'Your open match is already waiting for an opponent. No entry fee charged yet.',
        });
      }
    }
    const id = `tournament_${now}_${Math.random().toString(36).substr(2, 8)}`;
    const card = playerCard(me);
    const created = await Match.findOneAndUpdate(
      { id },
      {
        $setOnInsert: {
          id, kind: 'tournament', status: 'WAITING', innings: 1,
          battingTeam: card.name, bowlingTeam: 'Waiting for opponent',
          player1: card, entryFeeGolden: ENTRY_FEE_GOLDEN,
          prizeGolden: PRIZE_GOLDEN, paidBy: [], posts: {},
          scores: { player1: { runs: 0, wickets: 0 }, player2: { runs: 0, wickets: 0 } },
          lineups: {}, currentOver: {}, logs: [],
          payoutStatus: 'none', refunds: {}, joinAttempt: 0, version: 0,
          createKey: typeof req.body?.idempotencyKey === 'string'
            ? req.body.idempotencyKey.slice(0, 80) : undefined,
          createdAt: now, updatedAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return matchResponse(res, created, req.user.id, {
      charged: 0, balanceGolden,
      message: `Match created. No entry fee charged yet — ${ENTRY_FEE_GOLDEN} golden coins are charged only when an opponent joins and the match starts.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /tournament/:id/join — start the match and charge BOTH entry
// fees. If either charge fails, the other is refunded in full and
// the match returns to waiting: a fee is never kept for a match that
// cannot be played to a payout.
router.post('/tournament/:id/join', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'Account not found.' });
    let match = await Match.findOne({ id: req.params.id }).lean();
    if (!match || match.kind !== 'tournament') {
      return res.status(404).json({ error: 'Tournament match not found. Nothing was charged.', charged: 0 });
    }
    // Idempotent retry: I already joined (and paid) — never charge again.
    if (match.player2 && match.player2.id === req.user.id &&
        ['LIVE', 'COMPLETED', 'REFUNDED'].includes(match.status)) {
      match = await touchMatch(match, now);
      return matchResponse(res, match, req.user.id, {
        paid: ENTRY_FEE_GOLDEN, alreadyJoined: true,
        balanceGolden: await balanceOf(req.user.id),
        message: 'You already joined this match. No extra entry fee was charged.',
      });
    }
    if (match.player1 && match.player1.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot join your own match. Nothing was charged.', charged: 0 });
    }
    match = await expireWaiting(match, now);
    if (match.status !== 'WAITING') {
      return res.status(409).json({
        error: match.status === 'STARTING'
          ? 'This match is starting. Please refresh — no extra entry fee was charged.'
          : 'This match is no longer open. Nothing was charged.',
        charged: 0, match: publicMatch(match, req.user.id),
      });
    }
    // Claim the opponent slot first, so two joiners cannot both pay.
    const card = playerCard(me);
    const claimed = await Match.findOneAndUpdate(
      { id: match.id, status: 'WAITING', version: match.version || 0 },
      {
        $set: {
          status: 'STARTING', player2: card, bowlingTeam: card.name,
          joinAttempt: (match.joinAttempt || 0) + 1, updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true }
    ).lean();
    if (!claimed) {
      return res.status(409).json({ error: 'Another player just joined this match. Nothing was charged.', charged: 0 });
    }
    const attempt = claimed.joinAttempt;
    const revertToWaiting = () => Match.findOneAndUpdate(
      { id: claimed.id, status: 'STARTING', version: claimed.version },
      {
        $set: { status: 'WAITING', player2: null, bowlingTeam: 'Waiting for opponent', updatedAt: Date.now() },
        $inc: { version: 1 },
      },
      { new: true }
    ).lean();

    const joinerCharged = await chargeEntry(req.user.id, claimed, attempt, now);
    if (!joinerCharged) {
      await revertToWaiting();
      const fresh = await User.findOne({ id: req.user.id }).lean();
      const balanceGolden = Number(fresh?.goldenCoins) || 0;
      const capped = playedToday(fresh, now) >= DAILY_MATCH_LIMIT;
      return res.status(capped ? 429 : 400).json({
        error: capped
          ? `Daily tournament limit reached (max ${DAILY_MATCH_LIMIT} paid matches per day). Nothing was charged.`
          : `Entry fee is ${ENTRY_FEE_GOLDEN} golden coins. Your balance is ${balanceGolden}. Nothing was charged.`,
        charged: 0, balanceGolden,
      });
    }
    const creatorCharged = await chargeEntry(claimed.player1.id, claimed, attempt, now);
    if (!creatorCharged) {
      const refunded = await refundEntryCharge(req.user.id, claimed, attempt, now);
      await revertToWaiting();
      return res.status(409).json({
        error: 'The match creator can no longer pay the entry fee, so the match did not start. Your entry fee was refunded in full.',
        charged: 0, refunded: ENTRY_FEE_GOLDEN,
        balanceGolden: refunded ? refunded.goldenCoins : await balanceOf(req.user.id),
      });
    }
    const roles = inningsRoles(claimed, 1);
    const live = await Match.findOneAndUpdate(
      { id: claimed.id, status: 'STARTING', version: claimed.version },
      {
        $set: {
          status: 'LIVE', innings: 1,
          paidBy: [claimed.player1.id, req.user.id],
          posts: { innings1: { batterId: roles.batterId, bowlerId: roles.bowlerId } },
          moveDeadlineAt: now + MOVE_WINDOW_MS, updatedAt: now,
        },
        $push: {
          logs: {
            timestamp: now,
            message: `Match started. Both players paid ${ENTRY_FEE_GOLDEN} golden coins. Winner receives ${PRIZE_GOLDEN}.`,
          },
        },
        $inc: { version: 1 },
      },
      { new: true }
    ).lean();
    if (!live) {
      const current = await Match.findOne({ id: claimed.id }).lean();
      if (current && current.status === 'LIVE') {
        return matchResponse(res, current, req.user.id, {
          paid: ENTRY_FEE_GOLDEN, balanceGolden: await balanceOf(req.user.id),
          message: `Match started. You paid ${ENTRY_FEE_GOLDEN} golden coins. Winner receives ${PRIZE_GOLDEN} golden coins.`,
        });
      }
      await refundEntryCharge(req.user.id, claimed, attempt, now);
      await refundEntryCharge(claimed.player1.id, claimed, attempt, now);
      return res.status(500).json({
        error: 'The match could not start. Both entry fees were refunded in full.',
        charged: 0, refunded: ENTRY_FEE_GOLDEN,
        balanceGolden: await balanceOf(req.user.id),
      });
    }
    return matchResponse(res, live, req.user.id, {
      paid: ENTRY_FEE_GOLDEN,
      balanceGolden: joinerCharged.goldenCoins,
      message: `Match started. You paid ${ENTRY_FEE_GOLDEN} golden coins. Winner receives ${PRIZE_GOLDEN} golden coins.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /tournament/:id/cancel — creator cancels a waiting match.
// No fee was charged, so no refund is needed. A live match cannot be
// cancelled (that would dodge a loss).
router.post('/tournament/:id/cancel', authenticateToken, async (req, res) => {
  try {
    const match = await Match.findOne({ id: req.params.id }).lean();
    if (!match || match.kind !== 'tournament') {
      return res.status(404).json({ error: 'Tournament match not found.' });
    }
    if (!match.player1 || match.player1.id !== req.user.id) {
      return res.status(403).json({ error: 'Only the match creator can cancel this match.' });
    }
    if (match.status === 'CANCELLED') {
      return matchResponse(res, match, req.user.id, { charged: 0, alreadyCancelled: true });
    }
    const cancelled = await Match.findOneAndUpdate(
      { id: match.id, status: 'WAITING', version: match.version || 0 },
      {
        $set: { status: 'CANCELLED', resultReason: 'cancelled', updatedAt: Date.now() },
        $inc: { version: 1 },
      },
      { new: true }
    ).lean();
    if (!cancelled) {
      return res.status(409).json({ error: 'This match has already started and cannot be cancelled.' });
    }
    return matchResponse(res, cancelled, req.user.id, {
      charged: 0, balanceGolden: await balanceOf(req.user.id),
      message: 'Match cancelled. No entry fee was charged.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /tournament/:id/claim-timeout — settle a match whose move
// deadline passed (forfeit win or full refund), or finish a pending
// payout. Idempotent: claiming twice never pays twice.
router.post('/tournament/:id/claim-timeout', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    let match = await Match.findOne({ id: req.params.id }).lean();
    if (!match || match.kind !== 'tournament') {
      return res.status(404).json({ error: 'Tournament match not found.' });
    }
    if (!isParticipant(match, req.user.id)) {
      return res.status(403).json({ error: 'You are not a player in this match.' });
    }
    if (match.status === 'LIVE' && match.moveDeadlineAt && now <= match.moveDeadlineAt) {
      return res.status(409).json({
        error: 'The move deadline has not passed yet.',
        match: publicMatch(match, req.user.id),
      });
    }
    match = await touchMatch(match, now);
    return matchResponse(res, match, req.user.id, {
      paid: (match.paidBy || []).includes(req.user.id) ? ENTRY_FEE_GOLDEN : 0,
      balanceGolden: await balanceOf(req.user.id),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /:matchId/submit-move — submit my secret 6-digit post for the
// current innings. Only `post` is read: role/score/winner sent by a
// client are ignored, the server derives everything from the two
// stored posts. Re-submitting the same post is idempotent; trying to
// change a submitted post is rejected.
router.post('/:matchId/submit-move', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const rawPost = Array.isArray(req.body?.post) ? req.body.post.join('') : req.body?.post;
    const post = typeof rawPost === 'string' ? rawPost.trim() : '';
    if (!isValidPost(post)) {
      return res.status(400).json({ error: 'Enter exactly 6 digits, using only 1, 2, 3, 4 and 6.' });
    }
    let match = await Match.findOne({ id: req.params.matchId }).lean();
    if (!match) return res.status(404).json({ error: 'Match not found.' });
    if (match.kind !== 'tournament') {
      return res.status(400).json({ error: 'This is an official forum match record. Moves are played in a tournament match.' });
    }
    if (!isParticipant(match, req.user.id)) {
      return res.status(403).json({ error: 'You are not a player in this match.' });
    }
    if (match.status === 'COMPLETED' || match.status === 'REFUNDED') {
      match = await settleMoney(match, now);
      return matchResponse(res, match, req.user.id, {
        paid: ENTRY_FEE_GOLDEN, alreadyCompleted: true,
        balanceGolden: await balanceOf(req.user.id),
        message: 'This match is already decided. No extra charge or payout was made.',
      });
    }
    if (match.status !== 'LIVE') {
      return res.status(409).json({ error: 'This match is not live yet. No move was accepted.' });
    }

    const innings = match.innings || 1;
    const key = `innings${innings}`;
    const roles = inningsRoles(match, innings);
    const slot = roles.batterId === req.user.id ? 'batter' : 'bowler';
    const existing = match.posts && match.posts[key] && match.posts[key][`${slot}Post`];
    if (existing && existing !== post) {
      return res.status(409).json({
        error: 'You already submitted your move for this innings. It cannot be changed.',
        match: publicMatch(match, req.user.id),
      });
    }
    if (!existing && match.moveDeadlineAt && now > match.moveDeadlineAt) {
      match = await settleTimeout(match, now);
      return res.status(409).json({
        error: 'The move deadline has passed, so this move was not accepted. The server has settled the match.',
        match: publicMatch(match, req.user.id),
        balanceGolden: await balanceOf(req.user.id),
      });
    }

    if (!existing) {
      // Atomic slot claim with a short CAS retry: the opponent may
      // submit at the same moment and bump the version first.
      let submitted = null;
      for (let attempt = 0; attempt < 3 && !submitted; attempt++) {
        submitted = await Match.findOneAndUpdate(
          {
            id: match.id, status: 'LIVE', innings,
            version: match.version || 0,
            [`posts.${key}.${slot}Post`]: { $exists: false },
          },
          {
            $set: {
              [`posts.${key}.${slot}Post`]: post,
              [`posts.${key}.${slot}SubmittedAt`]: now,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true }
        ).lean();
        if (!submitted) {
          match = await Match.findOne({ id: match.id }).lean();
          const mine = match.posts && match.posts[key] && match.posts[key][`${slot}Post`];
          if (mine === post) { submitted = match; break; }
          if (mine) {
            return res.status(409).json({
              error: 'You already submitted your move for this innings. It cannot be changed.',
              match: publicMatch(match, req.user.id),
            });
          }
          if (match.status !== 'LIVE' || (match.innings || 1) !== innings) break;
        }
      }
      if (!submitted) {
        return res.status(409).json({
          error: 'The match state just changed. Please refresh and try again.',
          match: publicMatch(match, req.user.id),
        });
      }
      match = submitted;
    }

    match = await resolveIfReady(match, now);
    const decided = match.status === 'COMPLETED' || match.status === 'REFUNDED';
    return matchResponse(res, match, req.user.id, {
      paid: ENTRY_FEE_GOLDEN,
      balanceGolden: await balanceOf(req.user.id),
      message: decided
        ? (match.winnerId === req.user.id
          ? `You won the match and received ${PRIZE_GOLDEN} golden coins.`
          : match.winnerId
            ? 'Match decided by the server. Your opponent won.'
            : `Match drawn or refunded. Your ${ENTRY_FEE_GOLDEN} golden coin entry fee was returned.`)
        : 'Move submitted. Waiting for your opponent — their digits stay hidden until both moves are in.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create official forum match (admin only, no entry fee/payout)
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { topicId, teamA, teamB } = req.body;
    if (!topicId || !teamA || !teamB) {
      return res.status(400).json({ error: 'topicId, teamA and teamB are required.' });
    }
    const id = `match_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const newMatch = {
      id,
      kind: 'forum',
      topicId: String(topicId).slice(0, 100),
      battingTeam: String(teamA).slice(0, 100),
      bowlingTeam: String(teamB).slice(0, 100),
      status: 'WAITING',
      innings: 1,
      scores: {
        [teamA]: { runs: 0, wickets: 0, ballsBowled: 0, extras: 0, oversBowled: 0 },
        [teamB]: { runs: 0, wickets: 0, ballsBowled: 0, extras: 0, oversBowled: 0 },
      },
      lineups: {
        [teamA]: { captain: '', players: [], backupBowler: '' },
        [teamB]: { captain: '', players: [], backupBowler: '' },
      },
      currentOver: {
        bowlerId: null, activeBatsmanId: null, ballsBowled: 0,
        overStartTime: null, batsmanPost: null, bowlerPost: null,
        batsmanPostTime: null, bowlerPostTime: null,
      },
      logs: [],
      payoutStatus: 'none',
      version: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await Match.findOneAndUpdate(
      { id },
      { $setOnInsert: newMatch },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update official forum match (admin only, explicit allow-list).
// Paid tournament matches are refused here: their score, winner and
// payout are decided only by the submit-move settlement above, so no
// admin/client write can fake a result or a payout.
const MATCH_PATCH_FIELDS = ['status', 'innings', 'scores', 'lineups', 'currentOver', 'logs', 'battingTeam', 'bowlingTeam'];

function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

router.patch('/:matchId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const existing = await Match.findOne({ id: req.params.matchId }).lean();
    if (!existing) return res.status(404).json({ error: 'Match not found.' });
    if (existing.kind === 'tournament') {
      return res.status(409).json({
        error: 'Paid tournament matches cannot be edited. The server decides the result from submitted moves.',
      });
    }
    const updates = pick(req.body, MATCH_PATCH_FIELDS);
    if (updates.status !== undefined && !['WAITING', 'LIVE', 'COMPLETED'].includes(updates.status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    await Match.findOneAndUpdate(
      { id: req.params.matchId },
      { $set: { ...updates, updatedAt: Date.now() }, $inc: { version: 1 } },
      { new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
