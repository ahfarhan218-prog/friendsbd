// Dhaka period keys + effective leaderboard values (Apps partial C).
//
// The old week-key copies computed the weekday from the SERVER's local
// date (`new Date().getDay()`) and only formatted the result in
// Asia/Dhaka. On a UTC server that is wrong for the first 6 hours of
// every Dhaka day: e.g. Monday 01:00 Dhaka is still Sunday UTC, so the
// copy produced LAST Monday, and Tuesday 02:00 Dhaka (Monday 20:00 UTC)
// produced "Tuesday" as the week key. Counters stamped with those keys
// then looked stale (or current) on the wrong days.
//
// Correct rule, same as missions.js: take the Dhaka calendar date
// first, then do weekday arithmetic on THAT date (parsed as UTC so no
// local timezone can shift it). Week starts Monday; the key is the
// Monday's YYYY-MM-DD.

function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

function dhakaWeekKey(now = Date.now()) {
  const day = dhakaDay(now);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 Sun .. 6 Sat, for the Dhaka date
  d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// Epoch ms of Monday 00:00 Asia/Dhaka for the week containing `now`.
function dhakaWeekStartMs(now = Date.now()) {
  return Date.parse(`${dhakaWeekKey(now)}T00:00:00+06:00`);
}

const PERIOD_FIELDS = { daily: 'dailyPoints', weekly: 'weeklyPoints', alltime: 'points' };

// A period counter only counts when its reset stamp is the CURRENT
// Dhaka period; a stale stamp means the stored value belongs to an
// old day/week and the effective value is 0 (the lazy reset on the
// next grant would zero it anyway — reads must not show it as current).
function effectivePeriodValue(user, period, now = Date.now()) {
  if (!user) return 0;
  if (period === 'daily') {
    return user.lastDailyReset === dhakaDay(now) ? (Number(user.dailyPoints) || 0) : 0;
  }
  if (period === 'weekly') {
    return user.lastWeeklyReset === dhakaWeekKey(now) ? (Number(user.weeklyPoints) || 0) : 0;
  }
  return Number(user.points) || 0;
}

function createdMs(u) {
  const c = u && u.createdAt;
  if (typeof c === 'number') return c;
  const t = Date.parse(c);
  return Number.isFinite(t) ? t : 0;
}

// Rank by EFFECTIVE value: sort the whole set first, limit after —
// limiting on the raw stored counter first (the old route) let stale
// high counters from a previous period crowd out current earners.
// Competition ranking ("1224"), deterministic tie order: earliest
// registration, then id. The period field is overwritten with the
// effective value so existing clients render the ranked number.
function rankByPeriod(users, period, now = Date.now(), limit = 100) {
  const field = PERIOD_FIELDS[period] || 'points';
  const rows = (Array.isArray(users) ? users : []).map((u) => ({
    ...u,
    [field]: effectivePeriodValue(u, period, now),
    periodPoints: effectivePeriodValue(u, period, now),
  }));
  rows.sort((a, b) =>
    (b.periodPoints - a.periodPoints) ||
    (createdMs(a) - createdMs(b)) ||
    String(a.id || '').localeCompare(String(b.id || '')));
  const top = rows.slice(0, limit);
  let rank = 0;
  let prev = null;
  return top.map((u, i) => {
    if (prev === null || u.periodPoints !== prev) rank = i + 1;
    prev = u.periodPoints;
    return { ...u, rank };
  });
}

module.exports = { dhakaDay, dhakaWeekKey, dhakaWeekStartMs, effectivePeriodValue, rankByPeriod, PERIOD_FIELDS };
