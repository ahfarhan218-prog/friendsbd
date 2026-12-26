// Today's Top Shouters — server-authoritative counts (2026-12-26 fix).
//
// Root cause of "17-18 shouts but top list shows 7": Home/Highlights
// counted from GET /shouts, which returns only the latest 50 shouts
// (boosted first). Once more than 50 shouts exist today, a member's
// earlier shouts fall out of that window and the count drops. The
// aggregate below counts ALL of today's eligible shouts in Mongo, so
// the number never depends on the feed window.
//
// Eligible = member shouts only: pending/held excluded, system
// (Chatgirl District/winner) excluded, anonymous excluded (crediting
// anonAuthorId would leak the hidden author), replies are embedded
// in a shout and never counted as shouts. Deleted shouts are gone
// from the collection, so they cannot count.

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Asia/Dhaka = UTC+6, no DST

/** [start, end) epoch ms of the Asia/Dhaka calendar day containing now. */
function dhakaDayRange(now = Date.now()) {
  const dhaka = new Date(now + DHAKA_OFFSET_MS);
  const start = Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate()) - DHAKA_OFFSET_MS;
  return { start, end: start + 24 * 60 * 60 * 1000 };
}

/** Mongo match for today's eligible member shouts. */
function todayShouterMatch(now = Date.now(), blockedIds = []) {
  const { start, end } = dhakaDayRange(now);
  const excluded = ['anonymous', 'bot_chatgirl', 'system', ...(blockedIds || [])];
  return {
    timestamp: { $gte: start, $lt: end },
    status: { $ne: 'pending' },
    isSystem: { $ne: true },
    isAnonymous: { $ne: true },
    userId: { $nin: excluded },
    id: { $not: /^(dcshout_|sysshout_)/ },
  };
}

/** Aggregate: one row per author with exact count + latest snapshot. */
function todayShouterPipeline(now = Date.now(), blockedIds = []) {
  return [
    { $match: todayShouterMatch(now, blockedIds) },
    { $sort: { timestamp: -1 } },
    {
      $group: {
        _id: '$userId',
        count: { $sum: 1 },
        user: { $first: '$user' },
        username: { $first: '$username' },
        avatar: { $first: '$avatar' },
        isPremium: { $first: '$isPremium' },
      },
    },
    { $sort: { count: -1, user: 1 } },
  ];
}

/**
 * Shape aggregate rows into the client ShouterStat list. Live user
 * record (name/username/avatar/premium) wins over the shout snapshot
 * so a renamed member is one row with the current name — grouping is
 * by userId, never by display name.
 */
function shapeTodayShouters(rows, usersById = new Map(), isPremiumActive = () => false) {
  const list = Array.isArray(rows) ? rows : [];
  const total = list.reduce((sum, r) => sum + (Number(r.count) || 0), 0);
  const shouters = list.map((r) => {
    const live = usersById.get(r._id);
    const count = Number(r.count) || 0;
    return {
      userId: r._id,
      user: live?.name || r.user || 'Unknown',
      username: live?.username || r.username || undefined,
      avatar: live?.avatar || r.avatar || '',
      isPremium: live ? !!isPremiumActive(live) : !!r.isPremium,
      count,
      percent: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
      shouts: [],
    };
  });
  shouters.sort((a, b) => b.count - a.count || String(a.user).localeCompare(String(b.user)));
  return { total, shouters };
}

module.exports = { dhakaDayRange, todayShouterMatch, todayShouterPipeline, shapeTodayShouters };
