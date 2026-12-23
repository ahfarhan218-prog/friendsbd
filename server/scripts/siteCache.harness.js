// Site cache harness (2026-12-23): safe SWR cache — allow-list only,
// balances/credentials never persisted, TTL + build invalidation,
// logout clear, in-flight GET dedupe.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const root = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}

// Load the real TS module with a mock localStorage + fixed build id.
const store = new Map();
global.localStorage = {
  get length() { return store.size; },
  key: (i) => [...store.keys()][i] ?? null,
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
global.__FBD_BUILD_ID__ = 'build-123';
const src = fs.readFileSync(path.join(root, 'services/siteCache.ts'), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
const cache = mod.exports;

// Allow-list
for (const p of ['/users', '/shouts', '/photos', '/activities', '/forum/threads', '/users/u42']) {
  check(`cacheable ${p}`, cache.isCacheablePath(p) === true);
}
for (const p of ['/notifications/u1', '/messages/u1', '/inbox', '/rewards/history', '/admin/users',
  '/auth/me', '/wallet', '/support/tickets', '/users/online', '/users/u1/heartbeat', '/mmc/status', '/district-conquest/state']) {
  check(`never cache ${p}`, cache.isCacheablePath(p) === false);
}

// Sanitize: credentials/balances stripped recursively, public kept
const dirty = [{
  id: 'u1', name: 'Farhan', username: 'farhan', avatar: 'a.png', todayAp: 12,
  password: 'x', auth_token: 't', sessionToken: 's', email: 'e@x', phone: '01',
  permissions: ['a'], ap: 99, balance_ap: 99, plusses: 5, goldenCoins: 3,
  colorBalls: 2, balance_taka: 50, total_rp: 7, points: 100,
  nested: { token: 't', bio: 'hi', silverPoints: 4 },
}];
check('write users cache', cache.writeSiteCache('/users', dirty) === true);
const raw = [...store.values()].join(' ');
for (const bad of ['password', 'auth_token', 'sessionToken', 'e@x', 'balance_ap', 'goldenCoins', 'balance_taka', 'total_rp', 'silverPoints']) {
  check(`cache has no ${bad}`, !raw.includes(bad));
}
const read = cache.readSiteCache('/users', 60_000);
check('read back public fields', read && read[0].name === 'Farhan' && read[0].todayAp === 12 && read[0].nested.bio === 'hi');
check('read back no balances', read && !('ap' in read[0]) && !('plusses' in read[0]) && !('points' in read[0]));

// Denied path write refused
check('write notifications refused', cache.writeSiteCache('/notifications/u1', [{ id: 1 }]) === false);
check('read notifications null', cache.readSiteCache('/notifications/u1', 60_000) === null);

// TTL expiry
const key = [...store.keys()].find((k) => k.endsWith(':/users'));
const entry = JSON.parse(store.get(key));
entry.savedAt = Date.now() - 10 * 60_000;
store.set(key, JSON.stringify(entry));
check('expired TTL returns null + evicts', cache.readSiteCache('/users', 60_000) === null && !store.has(key));

// Old build entries dropped on read/write
store.set('fbd_site_cache:old-build:/shouts', JSON.stringify({ build: 'old-build', savedAt: Date.now(), data: [] }));
cache.writeSiteCache('/shouts', [{ id: 's1', text: 'hello' }]);
check('old build entry removed', ![...store.keys()].some((k) => k.includes('old-build')));
check('current build entry kept', cache.readSiteCache('/shouts', 60_000)?.[0]?.text === 'hello');

// Logout clear removes every cache entry, leaves other keys
store.set('user_session', '{}');
cache.clearSiteCache();
check('clearSiteCache empties cache only', ![...store.keys()].some((k) => k.startsWith('fbd_site_cache:')) && store.has('user_session'));

// In-flight dedupe: one run for concurrent identical GETs
(async () => {
  let runs = 0;
  const run = () => new Promise((r) => setTimeout(() => { runs++; r(42); }, 20));
  const [a, b, c] = await Promise.all([
    cache.dedupeInFlight('GET /users x', run),
    cache.dedupeInFlight('GET /users x', run),
    cache.dedupeInFlight('GET /users x', run),
  ]);
  check('dedupe one network run', runs === 1 && a === 42 && b === 42 && c === 42);
  await cache.dedupeInFlight('GET /users x', run);
  check('dedupe releases after settle', runs === 2);

  // Wiring
  const mongo = fs.readFileSync(path.join(root, 'services/mongoService.ts'), 'utf8');
  check('SWR poller paints cache then fresh fetch', mongo.includes('createCachedPoller') && mongo.includes('readSiteCache') && mongo.includes('writeSiteCache(path, fresh)'));
  check('home/highlights listeners cached', ['listenUsers', 'listenShouts', 'listenPhotos', 'listenActivities'].every((n) => mongo.includes(n)));
  check('own profile never cache-painted', mongo.includes('isOwn') && mongo.includes('balances always server-fresh'));
  check('sensitive routes no cache paint', mongo.includes("'/admin', '/wallet', '/converter', '/shop', '/inbox', '/notifications'"));
  check('GET dedupe, mutations not deduped', mongo.includes('dedupeInFlight(`GET ${path}') && mongo.includes('if (!isGet || options?.signal) return apiFetchOnce'));
  check('notifications listener not cached', !/listenUserNotifications[\s\S]{0,200}createCachedPoller/.test(mongo));
  const session = fs.readFileSync(path.join(root, 'services/sessionService.ts'), 'utf8');
  check('logout clears site cache', session.includes('clearSiteCache()'));
  const vite = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  check('build id invalidation wired', vite.includes('__FBD_BUILD_ID__') && vite.includes('VERCEL_GIT_COMMIT_SHA'));
  const apps = fs.readFileSync(path.join(root, 'pages/Apps.tsx'), 'utf8');
  check('apps instant paint from cache', apps.includes('peekCachedUsers()'));

  console.log(`\nsiteCache: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
