/**
 * mongoService.ts
 * Replaces firebaseService.ts — all data is fetched from our Express/MongoDB backend.
 * Real-time listeners (onSnapshot) are replaced with polling via setInterval.
 */

import { User, ShoutEntry, HighlightPhoto } from '../types';
import { isUserOnline, presenceState } from './presence';
import { formatShoutTime } from '../utils/formatTime';
import { API_TIMEOUT_MS } from '../utils/loadTimeout';
import { readSiteCache, writeSiteCache, clearSiteCache, dedupeInFlight } from './siteCache';
import { getSocket } from './socketService';

// ── Configuration ──────────────────────────────────────────────────────────────
// Priority order for API base URL:
//   1. window.__API_BASE__  — runtime override injected into index.html (best for production)
//   2. VITE_API_BASE        — baked in at Vite build time (set in Vercel env vars)
//   3. http://localhost:5000/api — local dev fallback
//
// To set the production URL without rebuilding, add this to your index.html <head>:
//   <script>window.__API_BASE__ = "https://friendsbd-backend.onrender.com/api";</script>
// (Render backend — the Vercel Serverless Function at /api is broken,
// see vercel.json; Railway is edge-rate-limited.)
//
// Or set VITE_API_BASE in Vercel / Netlify / your CI environment variables.
const rawBase: string =
  (window as any).__API_BASE__ ||
  import.meta.env.VITE_API_BASE ||
  'http://localhost:5000/api';

const isLocalhostBase = rawBase.includes('localhost') || rawBase.includes('127.0.0.1');
const isOnLAN = window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1'
  && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);

// Only swap localhost→LAN IP for local-network access (e.g. phone on same WiFi).
// Never replace localhost with a cloud hostname (Vercel, Railway, etc.).
export const API_BASE: string = (isLocalhostBase && isOnLAN)
  ? rawBase.replace(/localhost|127\.0\.0\.1/, window.location.hostname)
  : rawBase;

// ── HTTP Helpers ──────────────────────────────────────────────────────────────

export function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem('auth_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  // Staff PIN gate: attach the PIN-unlock token (sessionStorage, set by
  // services/staffPin.ts after PIN entry) so admin/mod tool APIs accept
  // the request. Harmless on normal endpoints — the server only reads
  // it on staff tool routes. Read directly here to avoid an import cycle.
  try {
    const pinUnlock = sessionStorage.getItem('staff_pin_unlock');
    if (pinUnlock) headers['X-Staff-Pin-Unlock'] = pinUnlock;
  } catch {
    /* sessionStorage unavailable */
  }
  return headers;
}

// ── Fail-open 401 handling (round-2 session fix, 2026-12-06) ──────────────
// PR #59 made validateSession() fail OPEN on transient /auth/me failures,
// but apiFetch() — the wrapper every page uses — still treated ANY 401
// from ANY endpoint as a dead session: it deleted the token + session and
// hard-navigated to /login. That is the exact bounce seen live three times
// (login OK, Home fully loaded, then a spontaneous jump to /login#/login
// within ~3s, no clicks): a single endpoint's 401 destroyed a valid
// session. A 401 now only ends the session after ONE authoritative check:
// GET /auth/me must also fail with 401/403/404. If /auth/me is 200 the
// token is alive and the 401 was endpoint-specific — keep the session and
// let the caller handle the error (pollers swallow it). A network / 429 /
// 5xx answer from /auth/me also keeps the session (fail open).
type TokenVerdict = 'alive' | 'dead' | 'unknown';
let tokenCheckInFlight: Promise<TokenVerdict> | null = null;
let lastTokenVerdict: TokenVerdict | null = null;
let lastTokenVerdictAt = 0;

export async function handleUnauthorized(path: string): Promise<boolean> {
  const verdict = await checkTokenWithMe();
  console.warn(`[apiFetch] 401 on ${path} — /auth/me verdict: ${verdict} (${verdict === 'dead' ? 'logging out' : 'keeping session'}).`);
  if (verdict !== 'dead') return false;
  clearSiteCache();
  localStorage.removeItem('auth_token');
  localStorage.removeItem('user_session');
  try { sessionStorage.removeItem('staff_pin_unlock'); } catch { /* ignore */ }
  if (!window.location.hash.startsWith('#/login')) window.location.hash = '#/login';
  return true;
}

async function checkTokenWithMe(): Promise<TokenVerdict> {
  const now = Date.now();
  // Home mount fires ~6 apiFetch calls in the first second, so one bad
  // token would otherwise trigger one /auth/me check per call. Coalesce
  // concurrent checks into a single in-flight request and reuse a fresh
  // verdict for 10s.
  if (lastTokenVerdict !== null && now - lastTokenVerdictAt < 10_000) {
    return lastTokenVerdict;
  }
  if (!tokenCheckInFlight) {
    tokenCheckInFlight = (async (): Promise<TokenVerdict> => {
      try {
        const token = localStorage.getItem('auth_token');
        const res = await fetch(`${API_BASE}/auth/me`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (res.status === 200) return 'alive';
        if (res.status === 401 || res.status === 403 || res.status === 404) return 'dead';
        return 'unknown';
      } catch {
        return 'unknown';
      } finally {
        tokenCheckInFlight = null;
      }
    })();
  }
  const verdict = await tokenCheckInFlight;
  lastTokenVerdict = verdict;
  lastTokenVerdictAt = Date.now();
  return verdict;
}

async function apiFetchOnce<T>(path: string, options?: RequestInit & { timeoutMs?: number }): Promise<T> {
  let res: Response;
  // FIX-21: GETs get a deadline (default 8s). A hung request (cold Render
  // backend) used to stall createPoller's run() forever, so the first
  // callback never fired and pages sat on their skeleton indefinitely.
  // Mutations are NOT timed out: aborting a slow write that already
  // landed server-side risks duplicate actions. A caller-supplied
  // signal (Friends / quiz deck) wins and no timer is set.
  // timeoutMs overrides the deadline for endpoints that legitimately
  // take longer on a cold backend (Inbox conversations, 2026-12-26:
  // the 8s abort killed every attempt while Render woke, so Recent
  // sat on its skeleton for 75s+ and each retry re-hammered it).
  const { timeoutMs, ...fetchOptions } = options || {};
  const isGet = !fetchOptions.method || fetchOptions.method === 'GET';
  const controller = new AbortController();
  const timer = isGet && !fetchOptions.signal ? setTimeout(() => controller.abort(), timeoutMs ?? API_TIMEOUT_MS) : null;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: getAuthHeaders(),
      ...fetchOptions,
      signal: fetchOptions.signal ?? controller.signal
    });
  } catch (err: any) {
    // Network-level failure (server unreachable, CORS preflight blocked, DNS error, etc.)
    throw new Error(`Network error on ${path}: ${err?.message || 'Failed to fetch'}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 401) {
    // A 401 from ONE endpoint no longer nukes the session on its own:
    // verify the token once via /auth/me first. Only a 'dead' verdict
    // (401/403/404 there too) clears the session and redirects; 'alive'
    // or 'unknown' (transient) keeps the token and throws for the caller.
    // Diagnostic breadcrumb: the next live repro will show in the console
    // WHICH endpoint 401'd and whether the token was alive — that is how
    // the underlying trigger gets identified.
    await handleUnauthorized(path);
    throw new Error('Session expired. Please log in again.');
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`API Error [${res.status}] ${path}: ${errText}`);
  }
  const responseText = await res.text();
  if (!responseText) {
    return {} as T;
  }
  return JSON.parse(responseText) as T;
}


// Identical concurrent GETs share one network request (Home mount
// fires the same /users + /shouts reads from several components).
// Mutations are never deduped. The auth identity is part of the
// in-memory key only — nothing here is persisted.
async function apiFetch<T>(path: string, options?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const isGet = !options?.method || options.method === 'GET';
  if (!isGet || options?.signal) return apiFetchOnce<T>(path, options);
  let identity = 'anon';
  try { identity = localStorage.getItem('auth_token') || 'anon'; } catch { /* ignore */ }
  return dedupeInFlight(`GET ${path} ${identity}`, () => apiFetchOnce<T>(path, options));
}

const get = <T>(path: string) => apiFetch<T>(path, { method: 'GET' });
const post = <T>(path: string, body: any) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
const patch = <T>(path: string, body: any) => apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
const del = <T>(path: string) => apiFetch<T>(path, { method: 'DELETE' });
const put = <T>(path: string, body: any) => apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) });

// ── Fake-ID detection types (2026-12-09) ───────────────────────────────
// Shapes mirror server/routes/users.js exactly: linked-accounts returns
// { user, links: [{ user, reasons, strength }] } (strongest first, cap
// 20); login-history returns { userId, loginHistory: [{ at, ip, device,
// userAgent }] } (newest first, cap 20). `ip` is rendered exactly as the
// server returns it — full for admins, masked for moderators.
export interface LinkedAccountUser {
  id: string;
  userId: number;
  username: string;
  avatar: string;
  createdAt: number | string;
  lastActiveTime?: number | string;
  isBanned: boolean;
  isVerified: boolean;
}

export interface LinkedAccount {
  user: LinkedAccountUser;
  reasons: string[];
  strength: 'strong' | 'medium' | 'weak';
}

export interface LoginHistoryEntry {
  at: number;
  ip: string;
  device: string;
  userAgent: string;
}

// ── Polling Helper ────────────────────────────────────────────────────────────
// Returns an "unsubscribe" function similar to Firebase's onSnapshot

// Bandwidth Phase 1 (2026-12-26): pollers pause while the tab is
// hidden (background tabs / screen-off were burning Render bandwidth
// for nobody) and fetch immediately when the tab becomes visible
// again, so returning to the page always shows fresh data. Optional
// socketEvents trigger an immediate debounced refresh, letting the
// reconcile interval stay long without losing live updates.
function createPoller<T>(
  fetchFn: () => Promise<T>,
  callback: (data: T) => void,
  intervalMs: number,
  opts?: { socketEvents?: string[]; onError?: (err: any) => void }
): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let rerunQueued = false;
  let consecutiveErrors = 0;
  let socketAttached: any = null;
  const isHidden = () => typeof document !== 'undefined' && document.hidden;

  const schedule = (delayMs = intervalMs) => {
    if (!active || isHidden()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, delayMs);
  };

  const attachSocket = () => {
    if (!opts?.socketEvents?.length || socketAttached) return;
    try {
      const socket = getSocket();
      if (!socket) return;
      socketAttached = socket;
      for (const ev of opts.socketEvents) socket.on(ev, onSocketEvent);
    } catch { /* socket is an optimisation; polling still works */ }
  };

  const onSocketEvent = () => {
    if (!active || isHidden()) return;
    if (timer) { clearTimeout(timer); timer = null; }
    // Small debounce: a burst of socket events = one refresh.
    timer = setTimeout(run, 250);
  };

  const onVisibility = () => {
    if (!active) return;
    if (isHidden()) {
      if (timer) { clearTimeout(timer); timer = null; }
    } else {
      if (timer) { clearTimeout(timer); timer = null; }
      run(); // fresh data the moment the user returns
    }
  };

  const run = async () => {
    if (!active || isHidden()) return;
    if (running) { rerunQueued = true; return; }
    running = true;
    attachSocket();
    let failed = false;
    try {
      const data = await fetchFn();
      consecutiveErrors = 0;
      if (active) callback(data);
    } catch (err) {
      // Non-fatal, but back off: retrying a waking/slow backend at the
      // normal interval kept every attempt in the abort window and
      // the page on its skeleton (Inbox Recent, 2026-12-26). Pages
      // that care get onError so they can swap skeleton -> retry UI.
      failed = true;
      consecutiveErrors += 1;
      if (active) { try { opts?.onError?.(err); } catch { /* page handler */ } }
    } finally {
      running = false;
    }
    if (!active) return;
    if (rerunQueued) { rerunQueued = false; run(); return; }
    schedule(failed
      ? Math.min(intervalMs * 2 ** consecutiveErrors, 30_000)
      : intervalMs);
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  run(); // immediate first call (no-op while hidden; visibility resumes)
  return () => {
    active = false;
    if (timer) clearTimeout(timer);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (socketAttached && opts?.socketEvents) {
      for (const ev of opts.socketEvents) {
        try { socketAttached.off(ev, onSocketEvent); } catch { /* ignore */ }
      }
    }
  };
}


// Stale-while-revalidate poller for allow-listed public payloads:
// paint the sanitized cache instantly, then ALWAYS fetch fresh and
// replace it. Sensitive routes (admin/wallet/inbox/notifications/
// leaderboards) never paint from cache — balances and private data
// are server-fresh only.
const NO_CACHE_PAINT = ['/admin', '/wallet', '/converter', '/shop', '/inbox', '/notifications', 'leaderboard', '/manage'];
function cachePaintAllowed(): boolean {
  try {
    const route = `${window.location.pathname}${window.location.hash}`.toLowerCase();
    return !NO_CACHE_PAINT.some((r) => route.includes(r));
  } catch { return false; }
}

function createCachedPoller<T>(
  path: string,
  ttlMs: number,
  callback: (data: T) => void,
  intervalMs: number,
  transform: (data: any) => T = (d) => d as T,
  allowPaint: () => boolean = cachePaintAllowed,
  socketEvents?: string[],
  opts?: { timeoutMs?: number; onError?: (err: any) => void },
): () => void {
  if (allowPaint()) {
    const cached = readSiteCache<any>(path, ttlMs);
    if (cached != null) {
      try { callback(transform(cached)); } catch { /* fresh fetch follows */ }
    }
  }
  return createPoller(
    async () => {
      const fresh = opts?.timeoutMs ? await apiFetch<any>(path, { method: 'GET', timeoutMs: opts.timeoutMs }) : await get<any>(path);
      if (fresh != null) writeSiteCache(path, fresh);
      return fresh;
    },
    (data) => callback(transform(data)),
    intervalMs,
    { ...(socketEvents ? { socketEvents } : {}), ...(opts?.onError ? { onError: opts.onError } : {}) },
  );
}

const CACHE_TTL = { users: 30 * 60_000, shouts: 30 * 60_000, photos: 60 * 60_000, activities: 30 * 60_000, profile: 30 * 60_000 };
const normalizeUsers = (users: any): User[] => {
  const now = Date.now();
  return (Array.isArray(users) ? users : []).map((u: User) => ({ ...u, isOnline: isUserOnline(u, now), presenceState: presenceState(u, now) }));
};
const normalizeShouts = (shouts: any): ShoutEntry[] => {
  const now = Date.now();
  return (Array.isArray(shouts) ? shouts : []).map((sh: any) => ({ ...sh, time: formatShoutTime(sh?.timestamp, now) }));
};

// ── Seed / Init ───────────────────────────────────────────────────────────────

export async function seedIfEmpty(): Promise<void> {
  // Seeding is handled server-side on startup
  console.log('MongoDB backend connected — seeding handled by server.');
}

// ── User ID Counter ───────────────────────────────────────────────────────────

async function getNextUserId(): Promise<number> {
  const data = await get<{ nextId: number }>('/users/meta/next-user-id');
  return data.nextId;
}

// ── Main Service Object ────────────────────────────────────────────────────────


// Hourly online reward is server-paid from todayOnlineTime buckets.
// Any heartbeat/online-time response may carry a grant: sync the local
// session balances (App refreshes the session; no toast/notification —
// Chatgirl inbox message only). No client timer claims reward.
function syncHourlyReward(data: any): void {
  if (!data || typeof data !== 'object') return;
  try {
    const saved = localStorage.getItem('user_session');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (typeof data.todayOnlineTime === 'number') parsed.todayOnlineTime = data.todayOnlineTime;
      if (data.lastOnlineDate) parsed.lastOnlineDate = data.lastOnlineDate;
      if (data.hourly) { parsed.onlineHourGrantsToday = data.hourly.grantsToday; parsed.onlineHourGrantDay = data.hourly.day; }
      if (data.balances) {
        parsed.ap = data.balances.ap; parsed.balance_ap = data.balances.ap;
        parsed.plusses = data.balances.plusses; parsed.points = data.balances.points;
      }
      localStorage.setItem('user_session', JSON.stringify(parsed));
      window.dispatchEvent(new Event('storage'));
    }
  } catch { /* sync is best-effort */ }
  if (data.hourlyReward) window.dispatchEvent(new CustomEvent('hourly-online-reward', { detail: data.hourlyReward }));
}

export const mongoService = {
  // ── Sync Listeners (polling-based) ───────────────────────────────────────

  // Every poll normalises `isOnline` with the ONE shared presence rule
  // (services/presence.ts): stored flag true AND lastActiveTime within
  // 5 minutes — a missing/old timestamp means OFFLINE. Two bugs fixed
  // here (2026-12-01, offline users showed as online):
  //   • `now` used to be captured ONCE at subscribe time, so the 30-min
  //     expiry was checked against the page-load timestamp forever and
  //     nobody ever aged out while the page stayed open. It is now
  //     recomputed on EVERY poll.
  //   • The Chatgirl bot used to be force-marked online with a fake fresh
  //     lastActiveTime on every poll. That was removed in PR #8 — and
  //     replaced (2026-12-01) with the explicit always-online bot rule
  //     in services/presence.ts (isBotUser): bot accounts are always
  //     online by product rule, with no faked timestamp or heartbeat.
  //     Human users are still subject to the strict 5-minute rule.
  // Consumers (Home, Members, leaderboards, Inbox, Profile) all read
  // this normalised flag, so every filter/count in the app agrees.
  // Bandwidth Phase 1: lite projection + 15s reconcile (was full
  // ~65-field list every 5s). Presence stays live via the socket set
  // (Home/Members) and the 5-minute rule tolerates 15s easily.
  listenUsers: (callback: (users: User[]) => void): (() => void) => {
    return createCachedPoller<User[]>('/users?lite=1', CACHE_TTL.users, callback, 15000, normalizeUsers);
  },

  // Full user list for the Admin Panel only (ban/premium/balance
  // fields the lite projection drops). Still 15s + hidden-tab pause.
  listenUsersFull: (callback: (users: User[]) => void): (() => void) => {
    return createPoller(
      async () => normalizeUsers(await get<any[]>('/users')),
      callback,
      15000
    );
  },

  // Instant-paint snapshot for one-shot pages (Apps header counts).
  // Sanitized public data only; the caller still fetches fresh.
  peekCachedUsers: (): User[] | null => {
    if (!cachePaintAllowed()) return null;
    const cached = readSiteCache<any>('/users?lite=1', CACHE_TTL.users);
    return cached == null ? null : normalizeUsers(cached);
  },

  // Live Socket.io presence set from the server (GET /users/online):
  // the ids whose socket is connected to the Render server right now.
  // The source of truth for "truly online"; [] on any error (e.g. the
  // Vercel serverless function has no socket server), in which case the
  // 5-minute recency rule above is the fallback.
  getOnlineUserIds: async (): Promise<string[]> => {
    try {
      const data = await get<{ userIds: string[] }>('/users/online');
      return Array.isArray(data?.userIds) ? data.userIds : [];
    } catch {
      return [];
    }
  },

  // FIX-11: presence heartbeat — POST /users/:id/heartbeat. The old
  // heartbeats PATCHed { isOnline, lastActiveTime } via updateUser, but
  // the PATCH allow-list (C-3 / H-9) silently drops both fields, so
  // every heartbeat was a no-op and nobody ever counted as online.
  // The server stamps lastActiveTime itself (never client-set) and
  // stamps presence server-side (ghost presence is real). Fire-and-forget like
  // updateUser: a failed beat must never surface as an error.
  heartbeat: async (userId: string, activeInteraction = false): Promise<void> => {
    try {
      syncHourlyReward(await post(`/users/${userId}/heartbeat`, { activeInteraction }));
    } catch (err: any) {
      console.warn(`[heartbeat] Failed for user ${userId}:`, err?.message || err);
    }
  },

  // FIX-11: clean disconnect (beforeunload / logout). Socket disconnect
  // also clears isOnline server-side; this covers the no-socket path.
  markOffline: async (userId: string): Promise<void> => {
    try {
      await post(`/users/${userId}/heartbeat`, { offline: true });
    } catch {
      // Best-effort only — the 5-minute window expires the user anyway.
    }
  },

  // FIX-11: authenticated one-shot user list (same data as listenUsers).
  // Layout's sidebar count used to fetch GET /users with NO auth header;
  // that route requires authenticateToken (H-7), so it always 401'd and
  // the sidebar count was always 0.
  getUsers: async (): Promise<User[]> => {
    try {
      const users = await get<User[]>('/users?lite=1');
      writeSiteCache('/users?lite=1', users);
      const now = Date.now();
      return (Array.isArray(users) ? users : []).map((u: User) => ({ ...u, isOnline: isUserOnline(u, now), presenceState: presenceState(u, now) }));
    } catch {
      return [];
    }
  },

  // Bandwidth Phase 1: head counts without the full user list
  // (Layout sidebar, Apps + Statistics headers).
  getOnlineCount: async (): Promise<{ online: number; total: number; onlineFriends: number; following: number }> => {
    try {
      const data = await get<any>('/users/online-count');
      return {
        online: Number(data?.online) || 0,
        total: Number(data?.total) || 0,
        onlineFriends: Number(data?.onlineFriends) || 0,
        following: Number(data?.following) || 0,
      };
    } catch {
      return { online: 0, total: 0, onlineFriends: 0, following: 0 };
    }
  },

  // FIX-03: the authoritative shout total (GET /api/shouts/count). The
  // list endpoint is capped at the latest 50, so the Shouts page header
  // must not use shouts.length as the total.
  getShoutCount: async (): Promise<number> => {
    try {
      const data = await get<{ total: number }>('/shouts/count');
      return typeof data?.total === 'number' ? data.total : 0;
    } catch {
      return 0;
    }
  },

  // Today's Top Shouters (2026-12-26): server-authoritative counts
  // over ALL of today's shouts — the latest-50 feed window undercounts
  // once 50+ shouts exist today. Null on failure so callers can fall
  // back to the local window count during a deploy gap.
  getTodayTopShouters: async (): Promise<{ total: number; shouters: any[] } | null> => {
    try {
      const data = await get<any>('/shouts/today-top');
      if (!data || !Array.isArray(data.shouters)) return null;
      return { total: Number(data.total) || 0, shouters: data.shouters };
    } catch {
      return null;
    }
  },

  // All of one member's eligible shouts today (click-through list);
  // length always equals their Top Shouter count.
  getTodayShoutsByUser: async (userId: string): Promise<ShoutEntry[] | null> => {
    try {
      const data = await get<any>(`/shouts/today-top/${encodeURIComponent(userId)}/shouts`);
      if (!data || !Array.isArray(data.shouts)) return null;
      return normalizeShouts(data.shouts);
    } catch {
      return null;
    }
  },

  // Shout History paging (2026-12-23): page 1 = latest 50, every
  // following page = 10, all older shouts reachable. Server computes
  // limit/offset/totalPages and applies filter + search + blocked
  // exclusion, so counts match the list exactly.
  getShoutsPage: async (page: number, filter: string, q: string): Promise<{
    shouts: ShoutEntry[]; total: number; page: number; limit: number;
    offset: number; totalPages: number; hasMore: boolean;
    counts: { all: number; mine: number; pinned: number; quiz: number };
  }> => {
    const params = new URLSearchParams({ paged: '1', page: String(page), filter });
    if (q.trim()) params.set('q', q.trim());
    const data = await get<any>(`/shouts?${params.toString()}`);
    const now = Date.now();
    return {
      ...data,
      shouts: (Array.isArray(data?.shouts) ? data.shouts : []).map((sh: ShoutEntry) => ({
        ...sh,
        time: formatShoutTime((sh as any).timestamp, now),
      })),
    };
  },

  listenUser: (userId: string, callback: (user: User | null) => void): (() => void) => {
    const path = `/users/${userId}`;
    let isOwn = false;
    try { isOwn = JSON.parse(localStorage.getItem('user_session') || '{}').id === userId; } catch { /* ignore */ }
    if (isOwn) {
      // Own profile/wallet/converter/shop: balances always server-fresh.
      return createPoller(
        () => get<User>(path).catch(() => null as any),
        (user) => callback(user ? { ...user, isOnline: isUserOnline(user, Date.now()), presenceState: presenceState(user, Date.now()) } : null),
        15000
      );
    }
    return createCachedPoller<User | null>(
      path, CACHE_TTL.profile,
      (user) => callback(user ? { ...user, isOnline: isUserOnline(user, Date.now()), presenceState: presenceState(user, Date.now()) } : null),
      15000,
      (user) => user ?? null,
    );
  },

  getUser: async (userId: string): Promise<User | null> => {
    try {
      return await get<User>(`/users/${userId}`);
    } catch {
      return null;
    }
  },

  // FIX-13 (2026-12-04): every shout timestamp read "Just now" in Admin
  // (and the feed). Root cause: `Shout.time` is a display string frozen
  // at creation — the client posts `time: 'Just now'` and the server
  // stored it verbatim — while the real time always sat in `timestamp`.
  // Same pattern as listenUsers above: normalise on EVERY poll, deriving
  // the label from `timestamp` ("Xm ago" under an hour, real date/time
  // after that), so the label stays correct as a shout ages and every
  // consumer (Home, Highlights, ShoutHistory, Admin) agrees.
  // Bandwidth Phase 1: socket events refresh instantly; the poll is
  // only a 30s reconcile (was a full latest-50 fetch every 3s).
  listenShouts: (callback: (shouts: ShoutEntry[]) => void, onError?: (err: any) => void): (() => void) => {
    // Cold Render can exceed the normal 8s GET deadline; shouts get
    // the same 30s window as Inbox conversations, and Home receives
    // onError for an in-place retry instead of a stuck spinner.
    return createCachedPoller<ShoutEntry[]>('/shouts', CACHE_TTL.shouts, callback, 30000, normalizeShouts,
      cachePaintAllowed,
      ['shout:updated', 'shout:deleted', 'shout:reacted', 'shout:reply-reacted', 'shout:created'],
      { timeoutMs: 30000, onError });
  },

  listenPhotos: (callback: (photos: HighlightPhoto[]) => void): (() => void) => {
    return createCachedPoller<HighlightPhoto[]>('/photos', CACHE_TTL.photos, callback, 30000,
      (photos) => (Array.isArray(photos) ? photos : []));
  },

  listenActivities: (callback: (activities: any[]) => void): (() => void) => {
    return createCachedPoller<any[]>('/activities', CACHE_TTL.activities, callback, 15000,
      (acts) => (Array.isArray(acts) ? acts : []));
  },

  getUserActivities: async (username: string): Promise<any[]> => {
    try {
      return await get<any[]>(`/activities/user/${encodeURIComponent(username)}`);
    } catch {
      return [];
    }
  },


  // ── Write Actions ─────────────────────────────────────────────────────────

  addUser: async (u: User): Promise<void> => {
    await post('/users', u);
  },

  getNextUserId,

  // ── Admin Actions (H-8) ─────────────────────────────────────────────
  // Admin-only updates MUST go through POST /users/:id/admin-update
  // (DB-role-checked server-side, with an audit log). The old path —
  // mongoService.updateUser → PATCH /users/:id — is self-only and its
  // allow-list excludes `role`, so admin role/premium/ban changes from
  // the panel silently did nothing. post() sends the Authorization
  // header via apiFetch/getAuthHeaders. Throws on failure so callers
  // must only toast success after this resolves; returns the updated
  // user on success (ManageUser renders it). The admin's identity comes
  // from the JWT — adminId/adminName are accepted for the ManageUser
  // call site but are not sent (the server derives the actor from the
  // token and audit-logs from the DB record).
  adminUpdateUser: async (userId: string, updates: Record<string, unknown>, reason: string, _adminId?: string, _adminName?: string): Promise<any> => {
    return post(`/users/${userId}/admin-update`, { reason, updates });
  },

  // Returns false (instead of throwing) when the PATCH fails, so
  // fire-and-forget callers (presence, heartbeat) stay silent — but
  // callers that toast success MUST check the return: a false means the
  // save did not land (Profile avatar upload used to toast "updated"
  // even when this PATCH failed, and the photo vanished on reload).
  updateUser: async (userId: string, data: Partial<User>): Promise<boolean> => {
    if (Object.keys(data).length === 0) return true;
    try {
      await patch(`/users/${userId}`, data);
      return true;
    } catch (err: any) {
      // Swallow network errors (server unreachable, CORS, etc.) so fire-and-forget
      // callers (presence, heartbeat, etc.) never surface as uncaught promise rejections
      console.warn(`[updateUser] Failed to update user ${userId}:`, err?.message || err);
      return false;
    }
  },

  deleteUser: async (userId: string): Promise<void> => {
    await del(`/users/${userId}`);
  },

  incrementUserOnlineTime: async (userId: string, seconds: number, dateStr: string): Promise<void> => {
    try {
      syncHourlyReward(await patch(`/users/${userId}/online-time`, { seconds, dateStr }));
    } catch (err) {
      console.warn('Failed to increment user online time:', err);
    }
  },

  addShout: async (s: ShoutEntry): Promise<void> => {
    try {
      await post('/shouts', s);
    } catch (err: any) {
      // Blocked by the word filter — the server stored nothing. Re-throw
      // ONLY this error so composers can roll back the optimistic shout
      // instead of claiming it is live; every other failure stays
      // swallowed (fire-and-forget, as before).
      if (String(err?.message || '').includes('blocked-word')) throw err;
      console.error('[addShout] Failed to save shout:', err?.message || err);
    }
  },


  // Forum redesign (2026-12-13) Share-to-Shout: strict variant of
  // addShout for callers that must report the HONEST outcome. Returns the
  // parsed response body ({success, status:'pending', held:true} when the
  // shout is held for review) and throws an Error carrying .status/.body
  // on any non-2xx (409 duplicate, 429 rate limit, 400 blocked-word, …).
  // addShout above is unchanged for its existing fire-and-forget callers.
  addShoutStrict: async (s: ShoutEntry): Promise<any> => {
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/shouts`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(s),
      });
    } catch (err: any) {
      const e: any = new Error(err?.message || 'Network error while posting the shout.');
      e.status = 0;
      throw e;
    }
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!res.ok) {
      const e: any = new Error(body?.error || body?.message || `Shout failed (${res.status}).`);
      e.status = res.status;
      e.body = body;
      throw e;
    }
    return body ?? { success: true };
  },

  deleteShout: async (shoutId: string): Promise<void> => {
    await del(`/shouts/${shoutId}`);
  },

  addAdminLog: async (log: any): Promise<void> => {
    await post('/admin-logs', log);
  },

  addPhoto: async (ph: HighlightPhoto): Promise<void> => {
    await post('/photos', ph);
  },

  addActivity: async (act: any): Promise<void> => {
    try {
      await post('/activities', act);
    } catch (err: any) {
      // Same pattern as addShout: a failed activity write used to fail
      // silently (fire-and-forget), which hid the frozen feed for days.
      console.error('[addActivity] Failed to save activity:', err?.message || err);
    }
  },

  // ── Notifications ─────────────────────────────────────────────────────────

  listenUserNotifications: (userId: string, callback: (notifs: any[]) => void): (() => void) => {
    return createPoller(
      () => get<any[]>(`/notifications/${userId}`),
      callback,
      15000,
      { socketEvents: ['notification:new', 'notification:removed'] }
    );
  },

  // Bandwidth Phase 1: badge counts only (~40 bytes) for Layout/Apps.
  // Socket notification:new refreshes instantly (toast unchanged);
  // 15s poll reconciles read-state changes made elsewhere.
  listenNotificationCounts: (userId: string, callback: (counts: { unread: number; unreadMsg: number }) => void): (() => void) => {
    return createPoller(
      async () => {
        const data = await get<any>(`/notifications/${userId}/counts`);
        return { unread: Number(data?.unread) || 0, unreadMsg: Number(data?.unreadMsg) || 0 };
      },
      callback,
      15000,
      { socketEvents: ['notification:new', 'notification:removed', 'inbox:message'] }
    );
  },

  // Full notification history: first page 50, following pages 10.
  fetchNotificationsPage: async (
    userId: string,
    opts: { page?: number; filter?: string; q?: string } = {}
  ): Promise<any> => {
    const params = new URLSearchParams();
    params.set('page', String(opts.page || 1));
    if (opts.filter && opts.filter !== 'ALL') params.set('filter', opts.filter);
    if (opts.q && opts.q.trim()) params.set('q', opts.q.trim());
    return get<any>(`/notifications/${userId}?${params.toString()}`);
  },

  addNotification: async (userId: string, notif: any): Promise<void> => {
    try {
      await post(`/notifications/${userId}`, notif);
    } catch (err) {
      console.warn('addNotification error:', err);
    }
  },

  markNotificationRead: async (userId: string, notifId: string): Promise<void> => {
    try {
      await patch(`/notifications/${userId}/${notifId}/read`, {});
    } catch (err) {
      console.warn('markNotificationRead error:', err);
    }
  },

  markAllNotificationsRead: async (userId: string, notifIds?: string[]): Promise<void> => {
    try {
      // No id list = mark the full history read (paged UI).
      await patch(`/notifications/${userId}/read-all`,
        notifIds ? { notifIds } : { all: true });
    } catch (err) {
      console.warn('markAllRead error:', err);
    }
  },

  deleteNotification: async (userId: string, notifId: string): Promise<void> => {
    try {
      await del(`/notifications/${userId}/${notifId}`);
    } catch (err) {
      console.warn('deleteNotification error:', err);
    }
  },

  deleteAllNotifications: async (userId: string): Promise<void> => {
    try {
      await del(`/notifications/${userId}/all`);
    } catch (err) {
      console.warn('deleteAllNotifications error:', err);
    }
  },

  // ── Messages ──────────────────────────────────────────────────────────────

  sendMessage: async (convId: string, message: any): Promise<void> => {
    try {
      await post(`/messages/conv/${convId}/messages`, message);
    } catch (err) {
      console.warn('sendMessage error:', err);
    }
  },

  listenMessages: (convId: string, callback: (msgs: any[]) => void): (() => void) => {
    return createPoller(
      () => get<any[]>(`/messages/conv/${convId}/messages`),
      callback,
      2000
    );
  },

  markMessageRead: async (convId: string, msgId: string): Promise<void> => {
    try {
      await patch(`/messages/conv/${convId}/messages/${msgId}/read`, {});
    } catch (err) {
      console.warn('markMessageRead error:', err);
    }
  },

  saveConversation: async (convId: string, data: any): Promise<void> => {
    try {
      await post('/messages/conversations', { id: convId, ...data });
    } catch (err) {
      console.warn('saveConversation error:', err);
    }
  },

  listenConversations: (userId: string, callback: (convs: any[]) => void, onError?: (err: any) => void): (() => void) => {
    return createPoller(
      // 30s deadline: a cold Render backend + profile/unread joins
      // legitimately exceed the default 8s GET abort; aborting every
      // attempt left Recent on its skeleton for 75s+ live.
      () => apiFetch<any[]>(`/messages/conversations/${userId}`, { method: 'GET', timeoutMs: 30_000 }),
      callback,
      5000,
      { socketEvents: ['inbox:message'], onError }
    );
  },

  sendMessageNotification: async (
    recipientId: string,
    senderId: string,
    senderName: string,
    senderAvatar: string,
    messageText: string,
    convId: string
  ): Promise<void> => {
    try {
      await post('/messages/message-notification', {
        recipientId, senderId, senderName, senderAvatar, messageText, convId
      });
    } catch (err) {
      console.warn('sendMessageNotification error:', err);
    }
  },

  listenUnreadMessageCount: (userId: string, callback: (count: number) => void): (() => void) => {
    return createPoller(
      () => get<{ count: number }>(`/messages/conversations/${userId}/unread-count`).then(d => d.count),
      callback,
      5000
    );
  },

  // --- Leaderboard ---
  getLeaderboard: (period: 'alltime' | 'daily' | 'weekly' = 'alltime') => get<{ period: string; users: any[] }>(`/leaderboard?period=${period}`),
  // AUDIT-B4: server-validated mission completion. POST /missions/:id/complete
  // verifies the requirement server-side (claim/message records) and awards
  // the fixed reward atomically. Returns null on network/transport failure.
  // Callers must toast ONLY when the response says completed && !alreadyCompleted.
  completeMission: async (missionId: string): Promise<{ success: boolean; completed?: boolean; alreadyCompleted?: boolean; verified?: boolean; mission?: { id: string; rewardType: string; rewardAmount: number }; reason?: string; user?: User } | null> => {
    try {
      return await post(`/missions/${missionId}/complete`, {});
    } catch (err: any) {
      console.warn(`[completeMission] Failed for ${missionId}:`, err?.message || err);
      return null;
    }
  },

  // POST /users/:id/award-points requires { points, reason } (C-3 final
  // sweep: the old call sent points only and 400'd on the missing reason).
  awardPoints: async (points: number, reason: string = 'Activity reward'): Promise<boolean> => {
    try {
      const session = JSON.parse(localStorage.getItem('user_session') || 'null');
      if (!session) return false;
      const headers = getAuthHeaders();
      const res = await fetch(`${API_BASE}/users/${session.id}/award-points`, { method: 'POST', headers, body: JSON.stringify({ points, reason }) });
      return res.ok;
    } catch { return false; }
  },

  // --- Statistics ---
  getStatsOverview: () => get<any>('/stats/overview'),
  getStatsList: (type: string, limit: number = 20, skip: number = 0) => get<any>(`/stats/list?type=${type}&limit=${limit}&skip=${skip}`),
  // Community activity time series for the Statistics chart:
  // { range, buckets: [{ start, label, shouts, members }] }.
  getStatsActivity: (range: 'today' | 'week' | 'month' | 'alltime' = 'today') =>
    get<any>(`/stats/activity?range=${range}`),

  // --- Live TV ---
  getChannels: () => get<any>('/channels'),
  getChannelStream: (channelId: string) => get<{streamUrl: string}>(`/channels/${channelId}/stream`),
  toggleFavoriteChannel: (channelId: string) => post<any>(`/channels/${channelId}/favorite`, {}),

  forceLogoutUser: async (targetId: string, reason: string, adminId: string, adminName: string): Promise<boolean> => {
    try {
      const res = await fetch(`${API_BASE}/users/${targetId}/force-logout`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason, adminId, adminName })
      });
      return res.ok;
    } catch (err) {
      console.error(err);
      return false;
    }
  },

  // Phase 1: issue one strike via POST /users/:id/strike (admin only).
  // Server increments strikes, auto-bans at 3 (revoking sessions),
  // logs to adminLogs and notifies the user. Returns { strikes, banned }.
  issueStrike: async (targetId: string, reason: string): Promise<{ strikes: number; banned: boolean } | null> => {
    try {
      const res = await fetch(`${API_BASE}/users/${targetId}/strike`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason })
      });
      if (!res.ok) throw new Error('Failed to issue strike');
      return await res.json();
    } catch (err) {
      console.error(err);
      return null;
    }
  },

  getUserAuditLogs: async (targetId: string): Promise<any[]> => {
    try {
      // GET /users/:id/audit requires auth + admin (M4) — send the Bearer token.
      const res = await fetch(`${API_BASE}/users/${targetId}/audit`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Failed to fetch audit logs');
      return await res.json();
    } catch (err) {
      console.error(err);
      return [];
    }
  },

  // ── Fake-ID detection (2026-12-09) ──────────────────────────────────
  // Server is the enforcer (admin/mod only, 403 otherwise); these thin
  // wrappers just call the routes in the same style as the other admin
  // calls above. apiFetch throws `API Error [403] ...` on a 403, so
  // callers can hide staff-only UI instead of showing an error.
  // NOTE: login-history returns { userId, loginHistory: [...] } — a
  // wrapped object, not a bare array. IPs are rendered exactly as the
  // server returns them (full for admins, masked for moderators).
  getLinkedAccounts: async (targetId: string): Promise<{ user: { id: string; userId: number; username: string }; links: LinkedAccount[] }> => {
    return get<{ user: { id: string; userId: number; username: string }; links: LinkedAccount[] }>(`/users/${targetId}/linked-accounts`);
  },

  getLoginHistory: async (targetId: string): Promise<LoginHistoryEntry[]> => {
    const data = await get<{ userId: string; loginHistory: LoginHistoryEntry[] }>(`/users/${targetId}/login-history`);
    return Array.isArray(data?.loginHistory) ? data.loginHistory : [];
  },

  dismissLink: async (targetId: string, linkUserId: string): Promise<void> => {
    await post(`/users/${targetId}/dismiss-link`, { targetUserId: linkUserId });
  },

  // Single-account ban — the existing dedicated ban endpoint
  // (POST /users/:id/ban, { reason, isBanned }), which notifies the user,
  // writes the admin log and revokes sessions. ManageUser's Full Ban
  // toggle instead goes through admin-update; this route is the one that
  // takes a reason, so linked-account bans use it.
  banUser: async (targetId: string, reason: string): Promise<{ success: boolean; userId: string; isBanned: boolean }> => {
    return post<{ success: boolean; userId: string; isBanned: boolean }>(`/users/${targetId}/ban`, { reason, isBanned: true });
  },

  // Bulk ban — admin only. Bans the viewed account AND all its current
  // linked accounts (server-side list, dismissed excluded); staff and
  // already-banned accounts are skipped, never banned.
  bulkBanLinked: async (targetId: string, reason?: string): Promise<{ banned: string[]; skipped: string[] }> => {
    return post<{ banned: string[]; skipped: string[] }>(`/users/${targetId}/bulk-ban`, { reason });
  },

  sendSystemNotice: async (targetId: string, message: string): Promise<boolean> => {
    try {
      const payload = {
        id: `sys_${Date.now()}_${Math.floor(Math.random()*1000)}`,
        userId: targetId,
        senderId: 'system',
        senderName: 'System Admin',
        senderAvatar: 'https://picsum.photos/seed/admin/200',
        type: 'SYSTEM',
        message: message,
        timestamp: Date.now(),
        isRead: false
      };
      // Targeted notice: POST /notifications/:userId matches the existing
      // server route (server/routes/notifications.js). There is no bare
      // POST /notifications route, so the old call always 404'd.
      // Uses the shared post() helper so the auth header is attached too.
      await post(`/notifications/${encodeURIComponent(targetId)}`, payload);
      return true;
    } catch (err) {
      console.error(err);
      return false;
    }
  }
};

// ── Backward-compatibility alias removed — use mongoService directly ─────────
