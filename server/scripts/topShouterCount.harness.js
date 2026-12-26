// Top Shouter count harness (2026-12-26): user gave 17-18 shouts,
// top list showed 7 because Home/Highlights counted only the
// latest-50 feed window. Server aggregate must count all of today.
const fs = require('fs');
const path = require('path');
const { dhakaDayRange, todayShouterMatch, todayShouterPipeline, shapeTodayShouters } =
  require('../utils/todayShouters');

let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

// 2026-12-26 19:24 Asia/Dhaka = 13:24 UTC.
const now = Date.UTC(2026, 11, 26, 13, 24);
const { start, end } = dhakaDayRange(now);
t('dhaka start = Dec25 18:00 UTC', start === Date.UTC(2026, 11, 25, 18, 0));
t('dhaka end = Dec26 18:00 UTC', end === Date.UTC(2026, 11, 26, 18, 0));

// In-memory interpreter for the match object the route sends Mongo.
function matches(s, m) {
  if (!(s.timestamp >= m.timestamp.$gte && s.timestamp < m.timestamp.$lt)) return false;
  if (s.status === m.status.$ne) return false;
  if (s.isSystem === m.isSystem.$ne && s.isSystem === true) return false;
  if (s.isAnonymous === true) return false;
  if (m.userId.$nin.includes(s.userId)) return false;
  if (m.id.$not.test(String(s.id))) return false;
  return true;
}
function aggregate(shouts, blocked = []) {
  const m = todayShouterMatch(now, blocked);
  const by = new Map();
  for (const s of shouts.filter(x => matches(x, m)).sort((a, b) => b.timestamp - a.timestamp)) {
    const row = by.get(s.userId) || { _id: s.userId, count: 0, user: s.user, username: s.username, avatar: s.avatar, isPremium: s.isPremium };
    row.count += 1;
    by.set(s.userId, row);
  }
  return [...by.values()];
}

// Scenario: Hasu 18 shouts today (11 early, 7 latest), then 60 shouts
// by others after the early ones — latest-50 window holds only 7 of his.
const shouts = [];
for (let i = 0; i < 11; i++) shouts.push({ id: `h${i}`, userId: 'u_hasu', user: 'ShahRiaR Hasu', username: 'admin', timestamp: start + (i + 1) * 60000 });
for (let i = 0; i < 60; i++) shouts.push({ id: `o${i}`, userId: `u_${i % 10}`, user: `Member ${i % 10}`, timestamp: start + 3600000 + i * 60000 });
for (let i = 11; i < 18; i++) shouts.push({ id: `h${i}`, userId: 'u_hasu', user: 'ShahRiaR Hasu', username: 'admin', timestamp: start + 7200000 + i * 60000 });

const window50 = [...shouts].sort((a, b) => b.timestamp - a.timestamp).slice(0, 50);
t('old window count = 7 (bug reproduced)', window50.filter(s => s.userId === 'u_hasu').length === 7);
const rows = aggregate(shouts);
t('server count = 18 (all today)', rows.find(r => r._id === 'u_hasu').count === 18);
const shaped = shapeTodayShouters(rows, new Map(), () => false);
t('total = 78', shaped.total === 78);
t('top is Hasu 18', shaped.shouters[0].userId === 'u_hasu' && shaped.shouters[0].count === 18);
t('percent 23.1', shaped.shouters[0].percent === 23.1);

// Exclusions: pending, system, Chatgirl, anonymous, dcshout/sysshout,
// yesterday, tomorrow, blocked author; replies never add count.
const extra = [
  { id: 'x1', userId: 'u_hasu', user: 'H', timestamp: start + 1000, status: 'pending' },
  { id: 'x2', userId: 'bot_chatgirl', user: 'Chatgirl', timestamp: start + 1000, isSystem: true },
  { id: 'dcshout_1', userId: 'bot_chatgirl', user: 'Chatgirl', timestamp: start + 1000 },
  { id: 'sysshout_1', userId: 'system', user: 'System', timestamp: start + 1000 },
  { id: 'x3', userId: 'anonymous', user: 'Anonymous', timestamp: start + 1000, anonAuthorId: 'u_hasu' },
  { id: 'x4', userId: 'u_hasu', user: 'H', timestamp: start - 1 },
  { id: 'x5', userId: 'u_hasu', user: 'H', timestamp: end },
  { id: 'x6', userId: 'u_blocked', user: 'Blocked', timestamp: start + 1000 },
  { id: 'x7', userId: 'u_hasu', user: 'H', timestamp: start + 2000, replies: [{ id: 'r1' }, { id: 'r2' }] },
];
const rows2 = aggregate([...shouts, ...extra], ['u_blocked']);
t('exclusions keep Hasu at 19 (only x7 counts, replies ignored)',
  rows2.find(r => r._id === 'u_hasu').count === 19);
t('blocked author excluded', !rows2.some(r => r._id === 'u_blocked'));
t('no system/anon rows', !rows2.some(r => ['bot_chatgirl', 'system', 'anonymous'].includes(r._id)));

// Boundary instants: exactly midnight Dhaka counts, 23:59:59 counts.
const boundary = aggregate([
  { id: 'b1', userId: 'u_a', user: 'A', timestamp: start },
  { id: 'b2', userId: 'u_a', user: 'A', timestamp: end - 1000 },
]);
t('midnight + 23:59:59 both count', boundary[0].count === 2);

// Author variants: same userId, old/new display name = one row,
// live user record name wins.
const renamed = shapeTodayShouters(
  [{ _id: 'u_1', count: 5, user: 'Old Name', username: 'old', avatar: 'a1' }],
  new Map([['u_1', { id: 'u_1', name: 'New Name', username: 'new', avatar: 'a2', isPremium: true }]]),
  () => true,
);
t('renamed author one row, live name/avatar/premium',
  renamed.shouters.length === 1 && renamed.shouters[0].user === 'New Name'
  && renamed.shouters[0].avatar === 'a2' && renamed.shouters[0].isPremium === true);

// Pipeline shape pins.
const pipe = todayShouterPipeline(now, []);
t('pipeline match+sort+group+sort', pipe.length === 4 && pipe[2].$group.count.$sum === 1);

// Wiring pins.
const route = read('server/routes/shouts.js');
t('today-top route registered', route.includes("router.get('/today-top', optionalAuth"));
t('today-top list route registered', route.includes("router.get('/today-top/:userId/shouts', optionalAuth"));
t('route before create POST', route.indexOf('/today-top') < route.indexOf("router.post('/', authenticateToken"));
const svc = read('services/mongoService.ts');
t('client getTodayTopShouters', svc.includes("get<any>('/shouts/today-top')"));
t('client getTodayShoutsByUser', svc.includes('/shouts/today-top/${encodeURIComponent(userId)}/shouts'));
const hl = read('pages/Highlights.tsx');
t('highlights server counts win', hl.includes('serverTop ? serverTop.shouters : localShouters'));
t('highlights click fetches full list', hl.includes('getTodayShoutsByUser(sh.userId)') && hl.includes('count: list.length'));
t('highlights header total server', hl.includes('shoutsTodayTotal'));
const home = read('pages/Home.tsx');
t('home server top wins', home.includes('serverTopShouter') && home.includes('getTodayTopShouters'));
t('home no local-midnight/name count', !home.includes('counts[s.user]') && !home.includes('midnight.setHours'));
const util = read('utils/highlightsToday.ts');
t('topMembers server counts param', util.includes('serverShoutCounts'));

console.log(`topShouterCount: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
