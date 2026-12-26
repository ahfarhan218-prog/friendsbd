// Bandwidth Phase 1 harness (2026-12-26): gzip middleware behaviour,
// lite/count payload byte measurement, poll cadence + hidden-tab +
// socket-refresh wiring, cache policy. Run from repo root:
//   node server/scripts/bandwidthPhase1.harness.js
const fs = require('fs');
const zlib = require('zlib');
const { compression, shouldCompress } = require('../middleware/compression');
const { presenceState, isOnlineNow } = require('../utils/presence');

let n = 0, f = 0;
const t = (name, ok) => { n++; if (!ok) { f++; console.log('FAIL', name); } };
const read = (p) => fs.readFileSync(p, 'utf8');

// ── Representative payloads (50 members) ─────────────────────────────
const usersRoute = read('server/routes/users.js');
const fieldsOf = (name) => {
  const m = usersRoute.match(new RegExp(`const ${name} = \\[([^\\]]+)\\]`));
  return m ? [...m[1].matchAll(/'([a-zA-Z_]+)'/g)].map((x) => x[1]) : [];
};
const PUBLIC = fieldsOf('PUBLIC_FIELDS');
const LITE = fieldsOf('LITE_FIELDS');
t('public fields parsed', PUBLIC.length >= 60);
t('lite fields parsed', LITE.length >= 40 && LITE.length < PUBLIC.length);
for (const required of ['id', 'name', 'username', 'avatar', 'role', 'isPremium', 'premiumUntil',
  'lastInteractionAt', 'lastActiveTime', 'gender', 'userId', 'createdAt', 'points', 'ap',
  'todayAp', 'todayApDate', 'todayXp', 'todayXpDate', 'dailyPoints', 'lastDailyReset',
  'weeklyAp', 'lastWeeklyReset', 'todayOnlineTime', 'lastOnlineDate', 'currentLocation', 'goldenCoins', 'silverPoints', 'colorBalls',
  'weeklyGoldenCoins', 'dailyGoldenCoins', 'weeklySilverPoints', 'dailySilverPoints',
  'weeklyColorBalls', 'dailyColorBalls', 'activeCosmetics', 'fromCountry']) {
  t(`lite keeps ${required}`, LITE.includes(required));
}
for (const dropped of ['bio', 'education', 'work', 'coverPhoto', 'receivedGifts', 'badges',
  'balance_taka', 'dateOfBirth', 'musicStatus', 'rpCosmetics']) {
  t(`lite drops ${dropped}`, !LITE.includes(dropped));
}

// Deterministic pseudo-random values so gzip numbers are not flattered
// by identical repeated strings.
let seed = 42;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const word = () => ['dhaka', 'adda', 'cricket', 'friend', 'quiz', 'golden', 'river', 'school', 'music', 'travel'][Math.floor(rnd() * 10)];
const sampleValue = (field, i) => {
  if (/avatar|cover/i.test(field)) return `https://friendsbd-backend.onrender.com/uploads/${Math.floor(rnd() * 1e16).toString(16)}-${i}.jpg`;
  if (/name|username/i.test(field)) return `${word()} ${word()} ${i}`;
  if (/bio|education|work|status|mood|country|location/i.test(field)) return `${word()} ${word()} ${word()} ${word()} ${i}`;
  if (/cosmetics|gifts|badges/i.test(field)) return { nameColor: '#2563eb', frame: word(), items: [Math.floor(rnd() * 99), Math.floor(rnd() * 99)] };
  if (/^(is|ghost)/i.test(field)) return rnd() > 0.5;
  return Math.floor(rnd() * 100000);
};
const buildUsers = (fields) => Array.from({ length: 50 }, (_, i) =>
  Object.fromEntries(fields.map((field) => [field, sampleValue(field, i)])));
const fullJson = JSON.stringify(buildUsers(PUBLIC));
const liteJson = JSON.stringify(buildUsers(LITE));
const fullGzip = zlib.gzipSync(fullJson, { level: 6 }).length;
const liteGzip = zlib.gzipSync(liteJson, { level: 6 }).length;
t('lite raw smaller than full raw', liteJson.length < fullJson.length * 0.75);
t('gzip cuts full payload >60%', fullGzip < fullJson.length * 0.4);
t('lite+gzip cuts >80% vs full raw', liteGzip < fullJson.length * 0.2);

const notif60 = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({
  id: `n${i}`, userId: 'u1', senderId: 'u2', senderName: 'Member', senderAvatar: 'https://x/y.jpg',
  type: 'SYSTEM', message: 'You earned a reward for your activity today', timestamp: 1700000000000 + i, isRead: i % 2 === 0,
})));
const countsJson = JSON.stringify({ unread: 3, unreadMsg: 1 });
t('counts payload tiny vs 60-list', countsJson.length < notif60.length * 0.02);

// Per-hour stream estimate for one open Home tab (body bytes only).
const perHour = (bytes, intervalMs) => bytes * (3600000 / intervalMs);
const shoutJson = JSON.stringify(Array.from({ length: 50 }, (_, i) => ({
  id: `s${i}`, user: 'Member', username: 'member', avatar: 'https://x/y.jpg',
  text: `Assalamu alaikum everyone ${i}, ajke ${['cricket', 'quiz', 'adda', 'movie', 'exam'][i % 5]} niye kotha hobe naki?`, timestamp: 1700000000000 + i,
  reactions: { like: ['a', 'b'] }, replies: [],
})));
const shoutGzip = zlib.gzipSync(shoutJson, { level: 6 }).length;
const gamesJson = JSON.stringify([{ id: 'golden_coin', active: false }, { id: 'silver_coin', active: false }, { id: 'color_ball', active: false }]);
const beforePerHour =
  perHour(fullJson.length, 5000) +      // users full 5s
  perHour(notif60.length, 5000) +       // notifications 60-list 5s
  perHour(shoutJson.length, 3000) +     // shouts 3s
  perHour(gamesJson.length, 1500);      // coin poll 1.5s
const afterPerHour =
  perHour(liteGzip, 15000) +            // users lite+gzip 15s
  perHour(countsJson.length, 15000) +   // badge counts 15s
  perHour(shoutGzip, 30000) +           // shouts gzip 30s reconcile
  perHour(gamesJson.length, 60000);     // coin closed 60s
t('home-tab stream cut >90%', afterPerHour < beforePerHour * 0.1);
console.log(`bytes: users full=${fullJson.length} fullGzip=${fullGzip} lite=${liteJson.length} liteGzip=${liteGzip}`);
console.log(`bytes: notif60=${notif60.length} counts=${countsJson.length} shouts50=${shoutJson.length} shoutsGzip=${shoutGzip}`);
console.log(`per open-tab hour: before=${Math.round(beforePerHour / 1024)}KB after=${Math.round(afterPerHour / 1024)}KB (${(100 - afterPerHour / beforePerHour * 100).toFixed(1)}% cut, body bytes)`);

// ── Compression middleware behaviour ─────────────────────────────────
function mockExchange({ headers = {}, contentType = 'application/json; charset=utf-8', statusCode = 200 } = {}) {
  const req = { method: 'GET', headers };
  const res = {
    statusCode,
    headers: {},
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    removeHeader(k) { delete this.headers[k.toLowerCase()]; },
    send(body) { this.body = body; return this; },
  };
  if (contentType) res.setHeader('Content-Type', contentType);
  return { req, res };
}
async function runCompression(opts, body) {
  const { req, res } = mockExchange(opts);
  await new Promise((resolve) => compression(req, res, resolve));
  res.send(body);
  await new Promise((r) => setTimeout(r, 30));
  return res;
}
(async () => {
  const big = JSON.stringify({ data: 'x'.repeat(5000) });
  let res = await runCompression({ headers: { 'accept-encoding': 'gzip, deflate' } }, big);
  t('gzip applied to big JSON', res.getHeader('content-encoding') === 'gzip');
  t('gzip body round-trips', zlib.gunzipSync(res.body).toString() === big);
  t('gzip vary set', /accept-encoding/i.test(String(res.getHeader('vary') || '')));
  t('gzip smaller', res.body.length < big.length * 0.2);

  res = await runCompression({ headers: {} }, big);
  t('no accept-encoding = raw', !res.getHeader('content-encoding') && res.body === big);

  res = await runCompression({ headers: { 'accept-encoding': 'gzip' } }, '{"ok":true}');
  t('small body not compressed', !res.getHeader('content-encoding'));

  res = await runCompression({ headers: { 'accept-encoding': 'gzip', 'x-no-compression': '1' } }, big);
  t('x-no-compression honoured', !res.getHeader('content-encoding'));

  const { req, res: res2 } = mockExchange({ headers: { 'accept-encoding': 'gzip' }, contentType: 'image/png' });
  t('images not compressed', !shouldCompress(req, res2, Buffer.alloc(5000)));

  // ── Presence parity for online-count ───────────────────────────────
  const now = Date.now();
  t('count rule online <5m', isOnlineNow({ lastInteractionAt: now - 4 * 60000 }, null, now));
  t('count rule idle 5m not online', !isOnlineNow({ lastInteractionAt: now - 5 * 60000 }, null, now));
  t('count rule bot always', isOnlineNow({ isBot: true }, null, now));
  t('count rule chatgirl serial bot', isOnlineNow({ userId: 1 }, null, now));
  t('count rule socket missing-ts', presenceState({ id: 'a' }, new Set(['a']), now) === 'online');

  // ── Wiring assertions ──────────────────────────────────────────────
  const index = read('server/index.js');
  t('gzip mounted on /api', index.includes("app.use('/api', require('./middleware/compression').compression)"));
  t('revalidate allowlist private no-cache', index.includes("'private, no-cache'"));
  t('private data no-store', index.includes("'private, no-store'"));
  t('uploads immutable cache', index.includes('public, max-age=31536000, immutable'));

  const mongo = read('services/mongoService.ts');
  t('poller pauses hidden', mongo.includes('document.hidden') && mongo.includes("addEventListener('visibilitychange'"));
  t('poller fresh on visible', mongo.includes('fresh data the moment the user returns'));
  t('users lite 15s', mongo.includes("'/users?lite=1', CACHE_TTL.users, callback, 15000"));
  t('users full variant exists', mongo.includes('listenUsersFull'));
  t('shouts 30s + socket', mongo.includes("callback, 30000, normalizeShouts") && mongo.includes("'shout:updated'"));
  t('notification counts listener', mongo.includes('listenNotificationCounts') && mongo.includes('/counts'));
  t('online count helper', mongo.includes("get<any>('/users/online-count')"));

  const game = read('services/gameService.ts');
  t('coin closed 60s', game.includes('return 60000'));
  t('coin page 2s window 5s', game.includes('onCoinPage() ? 2000 : 5000'));
  t('coin socket drop instant', game.includes("socket.on('coin-dropped'"));
  t('coin hidden pause', game.includes("addEventListener('visibilitychange'"));
  t('coin flat 1.5s gone', !game.includes('setInterval(pollGameStates, 1500)'));

  const layout = read('components/Layout.tsx');
  t('layout badge counts', layout.includes('listenNotificationCounts'));
  t('layout online count endpoint', layout.includes('getOnlineCount'));
  t('layout no full users count', !layout.includes('mongoService.getUsers()'));
  t('heartbeat cadence untouched', layout.includes('accumulatedSeconds >= 10') && layout.includes('mongoService.heartbeat(user.id'));

  const apps = read('pages/Apps.tsx');
  t('apps counts endpoint', apps.includes('getOnlineCount') && apps.includes('listenNotificationCounts'));
  t('apps forum count mode', apps.includes('/forum/threads?count=1'));
  t('admin full list', read('pages/AdminPanel.tsx').includes('listenUsersFull(setUsersList)'));
  t('statistics count endpoint', read('pages/Statistics.tsx').includes('getOnlineCount'));
  t('match poller hidden pause', read('services/matchService.ts').includes('document.hidden'));

  const notifRoute = read('server/routes/notifications.js');
  t('counts route self-only', notifRoute.includes("'/:userId/counts', authenticateToken, requireSelf"));
  t('users lite branch', usersRoute.includes("req.query.lite === '1'"));
  t('online-count route auth', usersRoute.includes("'/online-count', authenticateToken"));
  t('forum count mode', read('server/routes/forum.js').includes("req.query.count === '1'"));

  console.log(`bandwidthPhase1 ${n - f}/${n}`);
  process.exit(f ? 1 : 0);
})();
