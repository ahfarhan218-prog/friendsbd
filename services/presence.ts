// ── Presence (online status) — ONE shared rule for the whole app ─────────────
// Bug fixed 2026-12-01: the Members page showed offline people as online.
// Root causes, all proven against the live Render DB:
//   1. `isOnline` in MongoDB is a STALE flag. Login / socket-connect set it
//      true, but nothing reliably clears it: there is no logout endpoint,
//      socket disconnect only fires when a socket was connected to THIS
//      process (a Render restart wipes the in-memory socket map but leaves
//      the DB flags true), and tab-close marking is best-effort. Live
//      example: user `farhan` had isOnline=true with a lastActiveTime 75
//      days old; `shahriar` had isOnline=true with NO lastActiveTime at
//      all (seeded that way).
//   2. The old rule treated a MISSING lastActiveTime as online
//      (`!u.lastActiveTime → online`) in CommunityMembers.tsx and Home.tsx,
//      and `listenUsers` skipped its expiry check when lastActiveTime was
//      missing — so `shahriar` showed online forever.
//   3. The old rule used a 30-minute window, and `listenUsers` captured
//      `Date.now()` ONCE at subscribe time, so a user who was online at
//      page load stayed "online" for the whole session — the 5s poll
//      re-fetched server data but re-checked recency against the frozen
//      page-load timestamp, so nobody ever aged out without a reload.
//   4. `listenUsers` FORCE-marked the Chatgirl bot online on every poll
//      (fresh fake lastActiveTime), so the bot always showed "Active now".
//   5. Socket connect forced isOnline=true even for ghost-mode users,
//      while the REST heartbeat respected ghostMode.
//
// The new rule — "online" means TRULY online right now:
//   • Ghost-mode users are never online.
//   • A user whose socket is currently connected to the server (the live
//     set from GET /users/online) IS online.
//   • Otherwise: stored isOnline must be true AND lastActiveTime must be
//     a real timestamp within ONLINE_WINDOW_MS (5 min). The Home/Members
//     heartbeat refreshes lastActiveTime every 60s, so a genuinely active
//     user always stays inside the window; a missing, invalid or old
//     timestamp means OFFLINE — never online by default.
// Every consumer (Members filters, Online Now, card badges, Home count,
// sidebar count, Admin metrics) must use this helper — or the
// `isOnline` flag already normalised by mongoService.listenUsers —
// never the raw stored flag on its own.
import { User } from '../types';

// 5 minutes. Heartbeat is every 60s, poll every 5s, so a live user is
// always well inside the window; 5 min tolerates a missed beat / slow
// poll without letting someone idle for half an hour count as online.
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

// Accepts a numeric epoch-ms timestamp, a numeric string, or a date
// string. Returns null when there is no usable timestamp — and a null
// timestamp NEVER counts as online (see header).
export function parseLastActiveTime(u: Partial<User> | any): number | null {
  const v = (u as any)?.lastActiveTime;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
    const d = Date.parse(v);
    if (Number.isFinite(d) && d > 0) return d;
  }
  return null;
}

export function isUserOnline(
  u: Partial<User> | any,
  now: number = Date.now(),
  socketOnlineIds?: Set<string> | null
): boolean {
  if (!u) return false;
  // Ghost mode: the user chose to be invisible — never show them online,
  // even if their socket is connected or their stored flag is stale-true.
  if ((u as any).ghostMode) return false;
  // Live socket connection = truly connected right now. This is the
  // primary source of truth when the page has the socket set.
  if (socketOnlineIds && socketOnlineIds.has(String((u as any).id))) return true;
  // Fallback (no socket data): the stored flag AND a fresh timestamp.
  // A missing/invalid/old timestamp means offline — never online.
  const last = parseLastActiveTime(u);
  if ((u as any).isOnline !== true || last === null) return false;
  return now - last <= ONLINE_WINDOW_MS;
}

// "3m ago" / "2h ago" / "4d ago" — null when last seen is unknown.
export function lastSeenLabel(u: Partial<User> | any, now: number = Date.now()): string | null {
  const last = parseLastActiveTime(u);
  if (last === null) return null;
  const s = Math.floor((now - last) / 1000);
  if (s < 60) return 'Active now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function countOnline(
  users: (Partial<User> | any)[],
  now: number = Date.now(),
  socketOnlineIds?: Set<string> | null
): number {
  return users.filter(u => isUserOnline(u, now, socketOnlineIds)).length;
}
