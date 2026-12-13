// ── Combined User Rank (2026-12-13, user decision) ────────────────────
//
// One overall User Rank per member, combining every point system with
// weights (formula delegated to us by the user):
//
//   score = RP×10 + Total AP×1 + Plusses×0.5 + XP×0.1
//         + Total Online Time (hours)×2
//
// Canonical fields: reputation_points (RP), totalAp (lifetime AP),
// plusses, points (XP — level = floor(points/150)+1), totalOnlineTime
// (lifetime seconds, server heartbeat). A missing/non-numeric field
// counts as 0 in the score; nothing is invented.
//
// User rule: "Same Rank Dui ba Akadik Thakbe na" — NO two users share
// a rank. Unlike the points Leaderboard (competition "1224" ranking),
// ranks here are unique positions 1..N. Ties in score break
// deterministically: earlier join date first, then serial userId,
// then internal id — so the order can never shuffle between polls.
//
// Population matches the existing Leaderboard (server/routes/
// leaderboard.js, FIX-08): EVERY user in the same source, bot and
// banned included — the #1 User Rank is the #1 by combined score
// anywhere. Computed server-side only; clients never derive rank
// from a partial list.

const RANK_SCORE_FIELDS = 'id reputation_points totalAp plusses points totalOnlineTime createdAt userId';

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function userRankScore(user) {
  if (!user) return 0;
  return (
    num(user.reputation_points) * 10 +
    num(user.totalAp) * 1 +
    num(user.plusses) * 0.5 +
    num(user.points) * 0.1 +
    (num(user.totalOnlineTime) / 3600) * 2
  );
}

// users: array of lean user docs (at least RANK_SCORE_FIELDS).
// Returns Map<id, { rank, score, total }> with unique ranks 1..N.
function computeUserRanks(users) {
  const list = (Array.isArray(users) ? users : []).filter((u) => u && u.id !== undefined);
  const scored = list.map((u) => ({ u, score: userRankScore(u) }));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ca = typeof a.u.createdAt === 'number' ? a.u.createdAt : Number.POSITIVE_INFINITY;
    const cb = typeof b.u.createdAt === 'number' ? b.u.createdAt : Number.POSITIVE_INFINITY;
    if (ca !== cb) return ca - cb;
    const ia = typeof a.u.userId === 'number' ? a.u.userId : Number.POSITIVE_INFINITY;
    const ib = typeof b.u.userId === 'number' ? b.u.userId : Number.POSITIVE_INFINITY;
    if (ia !== ib) return ia - ib;
    const sa = String(a.u.id);
    const sb = String(b.u.id);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  const ranks = new Map();
  scored.forEach((entry, i) => {
    ranks.set(entry.u.id, {
      rank: i + 1,
      score: Math.round(entry.score * 100) / 100,
      total: scored.length,
    });
  });
  return ranks;
}

// Attach rank fields to a profile/list view object (mutates + returns).
// Unknown user (not in the population) leaves the view untouched so the
// client renders "—", never a fake rank.
function attachUserRank(view, ranks) {
  if (!view || !ranks) return view;
  const info = ranks.get(view.id);
  if (info) {
    view.userRank = info.rank;
    view.userRankScore = info.score;
    view.userRankTotal = info.total;
  }
  return view;
}

// Fetch the whole population's score fields and compute ranks.
// User model is passed in to avoid a require cycle.
async function rankMapForAllUsers(User) {
  const users = await User.find({}).select(RANK_SCORE_FIELDS).lean();
  return computeUserRanks(users);
}

module.exports = {
  RANK_SCORE_FIELDS,
  userRankScore,
  computeUserRanks,
  attachUserRank,
  rankMapForAllUsers,
};
