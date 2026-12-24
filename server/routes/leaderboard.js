// GET /api/leaderboard — FIX-08 (2026-12-04).
//
// Two bugs made the Leaderboard disagree with Admin Users:
//   1. Bots were excluded (`isBot: { $ne: true }`), so Chatgirl — 9,999
//      points in Admin Users — never appeared, while a human with fewer
//      points was shown as #1. The Leaderboard now ranks EVERY user in
//      the same source Admin Users reads (GET /users, no bot filter), so
//      the #1 on the Leaderboard is the #1 by points anywhere.
//   2. Ranks were derived on the client from the row index (podium
//      hardcoded 1st/2nd/3rd, list rows numbered index+4), so equal
//      points got different ranks and nothing defined a tie. The rank
//      is now computed HERE, once, and the client renders it verbatim.
//
// Tie rule — COMPETITION ranking ("1224"): users with equal points
// share one rank, and the next rank is skipped (two users tied at #1,
// the next user is #3). Sort is deterministic: points desc, then
// earliest registration first, then id — so a tie can never shuffle
// the order between polls.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { premiumQuery } = require('../utils/membership');
const { dhakaDay, dhakaWeekKey, rankByPeriod } = require('../utils/periodKeys');

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// GET /api/leaderboard/elite — the Elite-only leaderboard: ACTIVE
// Elite members only (live isPremium + unexpired premiumExpiry), ranked
// by points with the SAME competition ranking ("1224", same tie rule
// and deterministic sort) as the main board, plus a Hall of Fame:
// the all-time top 3 Elite (champions) and the members holding the
// elite_anniversary badge (veterans — one year of continuous Elite).
// Real data only; an empty Elite set returns empty lists.
router.get('/elite', async (req, res) => {
  try {
    const now = Date.now();
    const users = await User.find({ ...premiumQuery(now) })
      .sort({ points: -1, createdAt: 1, id: 1 })
      .limit(100)
      .select('id name username avatar level points role isVerified createdAt isPremium premiumExpiry premiumUntil activeCosmetics badges isBot lastInteractionAt lastActiveTime')
      .lean();

    let rank = 0;
    let prevPoints = null;
    const ranked = users.map((u, i) => {
      const pts = typeof u.points === 'number' ? u.points : 0;
      if (prevPoints === null || pts !== prevPoints) rank = i + 1;
      prevPoints = pts;
      return { ...u, rank };
    });

    const champions = ranked.slice(0, 3);
    const veterans = ranked
      .filter((u) => Array.isArray(u.badges) && u.badges.includes('elite_anniversary'))
      .slice(0, 10);

    res.json({
      users: ranked,
      hallOfFame: { champions, veterans },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', async (req, res) => {
  try {
    const period = ['daily', 'weekly'].includes(req.query.period) ? req.query.period : 'alltime';
    const now = Date.now();
    // Effective period values (Apps partial C): a daily/weekly counter
    // counts only when its reset stamp is the CURRENT Dhaka day/week —
    // a stale stamp reads as 0, never as last period's total. The whole
    // set is sorted by the effective value BEFORE the top-100 limit, so
    // stale high counters cannot crowd out current earners (the old
    // route sorted+limited on the raw stored counter in Mongo).
    const users = await User.find({})
      .select('id name username avatar level points dailyPoints weeklyPoints lastDailyReset lastWeeklyReset role isVerified isBot createdAt isPremium premiumExpiry activeCosmetics lastInteractionAt lastActiveTime')
      .lean();
    const ranked = rankByPeriod(users, period, now, 100);
    const periodKey = period === 'daily' ? dhakaDay(now) : period === 'weekly' ? dhakaWeekKey(now) : null;
    res.json({ period, periodKey, users: ranked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
