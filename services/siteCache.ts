/**
 * Safe stale-while-revalidate site cache (2026-12-23).
 *
 * Only an explicit allow-list of public/read-only GET payloads may be
 * stored. Cached data is used for instant paint only; callers always
 * fetch fresh server data immediately afterwards. Passwords, tokens,
 * private inbox/notification/reward-history/admin data and spendable
 * balances are never written to this cache.
 */

declare const __FBD_BUILD_ID__: string | undefined;

const PREFIX = 'fbd_site_cache:';
const MAX_ENTRY_BYTES = 1_500_000;

export const SITE_CACHE_BUILD_ID: string =
  typeof __FBD_BUILD_ID__ !== 'undefined' && __FBD_BUILD_ID__
    ? String(__FBD_BUILD_ID__)
    : 'dev';

const CACHEABLE_EXACT = new Set([
  '/users',
  '/shouts',
  '/photos',
  '/activities',
  '/forum/threads',
  '/forum/posts',
]);

const NEVER_CACHE = [
  '/auth', '/admin', '/messages', '/inbox', '/notifications',
  '/rewards', '/wallet', '/staff', '/support', '/users/online',
  '/district-conquest', '/mmc',
];

// Keys removed recursively before anything is persisted. This is a
// second line of defence: even an allow-listed public payload cannot
// leave credentials, contact details, permissions or spendable
// balances behind on a shared device.
const DENIED_KEYS = new Set([
  'password', 'passwordhash', 'token', 'authtoken', 'accesstoken',
  'refreshtoken', 'sessiontoken', 'sessionexpiry', 'staffpin',
  'staffpinunlock', 'pin', 'otp', 'secret', 'email', 'phone',
  'phonenumber', 'ip', 'ipaddress', 'loginhistory', 'permissions',
  'mustchangepassword', 'twofactorsecret', 'e2eprivatekey',
  // Spendable balances / reward state: always fresh from the server.
  'ap', 'balanceap', 'balancetaka', 'taka', 'plusses', 'totalplusses',
  'goldencoins', 'goldcoins', 'silverpoints', 'silvercoins',
  'colorballs', 'goldenballs', 'points', 'rp', 'reputationpoints',
  'totalrp', 'claimedrewards', 'dailymissions', 'lottoactiveuntil',
  'dailygrabs', 'dailysilverpoints', 'dailycolorballs',
  'goldenrevealuntil', 'subscriptionstatus', 'receivedgifts',
]);

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function sanitizeForCache(value: any): any {
  if (Array.isArray(value)) return value.map(sanitizeForCache);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, any> = {};
  for (const [key, child] of Object.entries(value)) {
    if (DENIED_KEYS.has(normalizedKey(key))) continue;
    out[key] = sanitizeForCache(child);
  }
  return out;
}

export function isCacheablePath(path: string): boolean {
  // Author-scoped profile posts are Only Me/admin — never cached.
  if (/[?&]authorId=/.test(String(path || ''))) return false;
  const clean = String(path || '').split('?')[0];
  if (NEVER_CACHE.some((p) => clean === p || clean.startsWith(`${p}/`))) return false;
  if (CACHEABLE_EXACT.has(clean)) return true;
  // Public profile only: /users/:id (not /users/:id/<private-action>).
  return /^\/users\/[^/]+$/.test(clean);
}

function storage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

function cacheKey(path: string): string {
  return `${PREFIX}${SITE_CACHE_BUILD_ID}:${path.split('?')[0]}`;
}

function removeOldBuildEntries(store: Storage): void {
  const current = `${PREFIX}${SITE_CACHE_BUILD_ID}:`;
  for (let i = store.length - 1; i >= 0; i--) {
    const key = store.key(i);
    if (key && key.startsWith(PREFIX) && !key.startsWith(current)) store.removeItem(key);
  }
}

export function readSiteCache<T>(path: string, ttlMs: number): T | null {
  if (!isCacheablePath(path)) return null;
  const store = storage();
  if (!store) return null;
  try {
    removeOldBuildEntries(store);
    const raw = store.getItem(cacheKey(path));
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || entry.build !== SITE_CACHE_BUILD_ID || typeof entry.savedAt !== 'number') {
      store.removeItem(cacheKey(path));
      return null;
    }
    if (Date.now() - entry.savedAt > ttlMs) {
      store.removeItem(cacheKey(path));
      return null;
    }
    return entry.data as T;
  } catch {
    return null;
  }
}

export function writeSiteCache(path: string, data: any): boolean {
  if (!isCacheablePath(path) || data == null) return false;
  const store = storage();
  if (!store) return false;
  try {
    removeOldBuildEntries(store);
    const raw = JSON.stringify({
      build: SITE_CACHE_BUILD_ID,
      savedAt: Date.now(),
      data: sanitizeForCache(data),
    });
    if (raw.length > MAX_ENTRY_BYTES) return false;
    store.setItem(cacheKey(path), raw);
    return true;
  } catch {
    // Quota/private-mode failure must never break the page. Drop the
    // whole site cache and continue with fresh network data only.
    clearSiteCache();
    return false;
  }
}

export function clearSiteCache(): void {
  const store = storage();
  if (!store) return;
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key && key.startsWith(PREFIX)) store.removeItem(key);
    }
  } catch { /* best effort */ }
}

const inFlight = new Map<string, Promise<any>>();

/** Coalesce identical concurrent GETs into one network request. */
export function dedupeInFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = Promise.resolve().then(run).finally(() => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}
