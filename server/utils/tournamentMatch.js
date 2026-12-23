// Cricket Tournament match rules (server-authoritative).
//
// A tournament match is a paid 1-vs-1 number-cricket match:
//   • Creating an open match charges NOTHING. The entry fee is charged
//     only when a second player joins and the match actually starts
//     (routes/matches.js charges both players at that moment, and
//     refunds the joiner if the creator can no longer pay).
//   • Entry is ENTRY_FEE_GOLDEN golden coins per player; the winner
//     receives PRIZE_GOLDEN (= both entry fees, zero-sum — the server
//     mints nothing, so the match cannot be farmed for new coins).
//     A draw refunds both entry fees.
//   • Each innings both players secretly submit one 6-digit post
//     (digits 1, 2, 3, 4, 6). Player 1 bats in innings 1, player 2
//     bats in innings 2. Ball by ball: if the batter's digit matches
//     the bowler's digit it is a wicket (0 runs), otherwise the batter
//     scores their own digit. The server alone resolves the innings —
//     any winner/score/role a client sends is ignored.
//   • Economy cap: at most DAILY_MATCH_LIMIT paid tournament matches
//     per player per Asia/Dhaka day (same daily-cap style as the
//     arena/duel caps in utils/economyCaps.js), claimed atomically
//     together with the entry deduction.
//   • Each innings has a MOVE_WINDOW_MS deadline. If only one player
//     submitted in time, that player wins by forfeit; if neither did,
//     both entry fees are refunded. Nobody can stall a losing match
//     into a refund after submitting.

const ENTRY_FEE_GOLDEN = 10;
const PRIZE_GOLDEN = ENTRY_FEE_GOLDEN * 2;
const DAILY_MATCH_LIMIT = 5;
const MOVE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes per innings
const WAITING_EXPIRY_MS = 30 * 60 * 1000; // open match nobody joined
const POST_PATTERN = /^[12346]{6}$/;

function isValidPost(post) {
  return typeof post === 'string' && POST_PATTERN.test(post);
}

// Asia/Dhaka calendar day (UTC+6, no DST) — same definition as
// utils/economyCaps.js dhakaDay().
function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

function playedToday(user, now = Date.now()) {
  if (!user || user.tournamentDate !== dhakaDay(now)) return 0;
  return Number(user.tournamentMatchesToday) || 0;
}

// Resolve one innings from the two secret posts. Pure: the same posts
// always produce the same score, whoever asks.
function resolveInnings(batterPost, bowlerPost) {
  const balls = [];
  let runs = 0;
  let wickets = 0;
  for (let i = 0; i < 6; i++) {
    const batter = Number(batterPost[i]);
    const bowler = Number(bowlerPost[i]);
    const wicket = batter === bowler;
    const scored = wicket ? 0 : batter;
    if (wicket) wickets += 1;
    runs += scored;
    balls.push({ ball: i + 1, batter, bowler, runs: scored, wicket });
  }
  return { runs, wickets, balls };
}

// Higher runs wins; equal runs is a draw (both entry fees refunded).
function decideWinner(player1Runs, player2Runs) {
  if (player1Runs > player2Runs) return 'player1';
  if (player2Runs > player1Runs) return 'player2';
  return 'draw';
}

// Who bats/bowls in an innings: player 1 bats first, then they swap.
function inningsRoles(match, innings) {
  const p1 = match.player1 && match.player1.id;
  const p2 = match.player2 && match.player2.id;
  return innings === 1
    ? { batterId: p1, bowlerId: p2 }
    : { batterId: p2, bowlerId: p1 };
}

function isParticipant(match, userId) {
  return !!userId && !!match &&
    ((match.player1 && match.player1.id === userId) ||
     (match.player2 && match.player2.id === userId));
}

// Public view of a match. Secret posts are NEVER included before their
// innings is resolved (the submitter may see their own post); only
// "submitted" flags are exposed, so polling/console cannot read the
// opponent's digits and answer them. Idempotency keys stay server-side.
function publicMatch(match, viewerId) {
  if (!match) return null;
  const m = typeof match.toObject === 'function' ? match.toObject() : match;
  const posts = {};
  for (const key of ['innings1', 'innings2']) {
    const p = (m.posts && m.posts[key]) || null;
    if (!p) continue;
    const resolved = p.resolved === true;
    posts[key] = {
      batterId: p.batterId || null,
      bowlerId: p.bowlerId || null,
      batterSubmitted: !!p.batterPost,
      bowlerSubmitted: !!p.bowlerPost,
      resolved,
      ...(resolved ? {
        batterPost: p.batterPost,
        bowlerPost: p.bowlerPost,
        runs: p.runs || 0,
        wickets: p.wickets || 0,
        balls: p.balls || [],
      } : {}),
      ...(!resolved && viewerId && p.batterId === viewerId && p.batterPost
        ? { yourPost: p.batterPost } : {}),
      ...(!resolved && viewerId && p.bowlerId === viewerId && p.bowlerPost
        ? { yourPost: p.bowlerPost } : {}),
    };
  }
  const roles = m.kind === 'tournament' ? inningsRoles(m, m.innings || 1) : {};
  return {
    id: m.id,
    kind: m.kind || 'forum',
    topicId: m.topicId || null,
    battingTeam: m.battingTeam || '',
    bowlingTeam: m.bowlingTeam || '',
    status: m.status,
    innings: m.innings || 1,
    scores: m.scores || {},
    lineups: m.lineups || {},
    logs: m.logs || [],
    player1: m.player1 || null,
    player2: m.player2 || null,
    entryFeeGolden: m.entryFeeGolden || 0,
    prizeGolden: m.prizeGolden || 0,
    paidBy: m.paidBy || [],
    winnerId: m.winnerId || null,
    resultReason: m.resultReason || null,
    payoutStatus: m.payoutStatus || 'none',
    moveDeadlineAt: m.moveDeadlineAt || null,
    currentOver: {
      activeBatsmanId: roles.batterId || (m.currentOver && m.currentOver.activeBatsmanId) || null,
      bowlerId: roles.bowlerId || (m.currentOver && m.currentOver.bowlerId) || null,
      overStartTime: m.moveDeadlineAt ? m.moveDeadlineAt - MOVE_WINDOW_MS : null,
    },
    posts,
    createdAt: m.createdAt || null,
    updatedAt: m.updatedAt || null,
    completedAt: m.completedAt || null,
  };
}

module.exports = {
  ENTRY_FEE_GOLDEN,
  PRIZE_GOLDEN,
  DAILY_MATCH_LIMIT,
  MOVE_WINDOW_MS,
  WAITING_EXPIRY_MS,
  isValidPost,
  dhakaDay,
  playedToday,
  resolveInnings,
  decideWinner,
  inningsRoles,
  isParticipant,
  publicMatch,
};
