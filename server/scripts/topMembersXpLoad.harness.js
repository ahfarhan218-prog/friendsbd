// Top Members Today XP load (2026-12-26): bandwidth Phase 1 lite
// projection dropped dailyPoints/lastDailyReset, the two fields
// utils/highlightsToday topMembersToday() reads for xpToday, so Home
// and Highlights Top Members always showed 0 XP. This harness pins
// the lite field list to every XP/AP field its consumers read and
// replays the scoring/ranking over lite-shaped rows (incl. an old
// cache row missing the fields -> 0, never a stuck loading state).
// Run from repo root: node server/scripts/topMembersXpLoad.harness.js
const fs = require('fs');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const read = (p) => fs.readFileSync(p, 'utf8');

const usersRoute = read('server/routes/users.js');
const fieldsOf = (name) => {
  const m = usersRoute.match(new RegExp(`const ${name} = \\[([^\\]]+)\\]`));
  return m ? [...m[1].matchAll(/'([a-zA-Z_]+)'/g)].map((x) => x[1]) : [];
};
const LITE = fieldsOf('LITE_FIELDS');
const PUBLIC = fieldsOf('PUBLIC_FIELDS');

// XP/AP fields read by lite-list consumers:
//  Top Members Today (Home/Highlights): dailyPoints+lastDailyReset (XP),
//    todayAp+todayApDate (AP)
//  AP leaderboard: todayAp/todayApDate, weeklyAp/lastWeeklyReset, totalAp
//  Coin leaderboards: points (badge), daily/weekly coin fields
for (const required of ['dailyPoints', 'lastDailyReset', 'todayAp', 'todayApDate',
  'todayXp', 'todayXpDate', 'weeklyAp', 'lastWeeklyReset', 'points', 'ap', 'totalAp',
  'dailyGoldenCoins', 'weeklyGoldenCoins', 'dailySilverPoints', 'weeklySilverPoints',
  'dailyColorBalls', 'weeklyColorBalls']) {
  t(`lite keeps ${required}`, LITE.includes(required));
}
t('lite still drops profile weight', !LITE.includes('bio') && !LITE.includes('coverPhoto') && LITE.length < PUBLIC.length);

// Source of truth stays dailyPoints (not todayXp) in the helper.
const helper = read('utils/highlightsToday.ts');
t('helper reads dailyPoints gated by lastDailyReset',
  helper.includes('(user as any).lastDailyReset === key ? Number((user as any).dailyPoints) || 0 : 0'));
t('helper reads todayAp gated by todayApDate',
  helper.includes('user.todayApDate === key ? Number(user.todayAp) || 0 : 0'));
t('home renders top member xpToday', read('pages/Home.tsx').includes('topMemberToday.xpToday'));
t('highlights renders top member xpToday', read('pages/Highlights.tsx').includes('topMembers[0].xpToday'));
t('listenUsers polls lite list', read('services/mongoService.ts').includes("'/users?lite=1'"));

// Replay scoring over lite-shaped rows with the helper's exact rules.
const KEY = '2026-12-26';
const liteRow = (u) => Object.fromEntries(Object.entries(u).filter(([k]) => LITE.includes(k) || k === 'id'));
const xpTodayOf = (u) => (u.lastDailyReset === KEY ? Number(u.dailyPoints) || 0 : 0);
const apTodayOf = (u) => (u.todayApDate === KEY ? Number(u.todayAp) || 0 : 0);
const rows = [
  { id: 'a', name: 'Alpha', dailyPoints: 120, lastDailyReset: KEY, todayAp: 30.5, todayApDate: KEY },
  { id: 'b', name: 'Beta', dailyPoints: 200, lastDailyReset: KEY, todayAp: 0, todayApDate: KEY },
  { id: 'c', name: 'Gamma', dailyPoints: 999, lastDailyReset: '2026-12-25', todayAp: 50, todayApDate: '2026-12-25' },
  { id: 'd', name: 'Delta', dailyPoints: 0, lastDailyReset: KEY, todayAp: 0, todayApDate: KEY },
].map(liteRow);
const scored = rows
  .map((u) => ({ name: u.name, xp: xpTodayOf(u), ap: apTodayOf(u), score: xpTodayOf(u) + apTodayOf(u) }))
  .filter((r) => r.score > 0)
  .sort((x, y) => y.score - x.score);
t('lite rows carry real XP today', scored.find((r) => r.name === 'Alpha')?.xp === 120);
t('ranking order by XP+AP today', scored.map((r) => r.name).join(',') === 'Beta,Alpha');
t('yesterday counters do not leak', !scored.some((r) => r.name === 'Gamma'));
t('0 XP row scores 0 (shows 0, no loading)', xpTodayOf(rows[3]) === 0 && apTodayOf(rows[3]) === 0);

// Old cache shape (pre-fix lite row, fields missing) -> 0, not NaN/stuck.
const oldCacheRow = { id: 'x', name: 'Old', todayAp: 10, todayApDate: KEY };
t('missing-field cache row yields 0 XP', xpTodayOf(oldCacheRow) === 0 && Number.isFinite(xpTodayOf(oldCacheRow)));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
