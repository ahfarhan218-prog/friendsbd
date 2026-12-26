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
//      That was removed in PR #8 (the bot then showed Offline, since it
//      never logs in). 2026-12-01 the user asked for the bot to be
//      ALWAYS online instead — implemented below as an explicit,
//      labelled bot-only rule (isBotUser), NOT by faking a timestamp or
//      heartbeat: a bot has no login session to go stale, so its
//      "online" state is a product property, not activity data.
//   5. Socket connect forced isOnline=true even for ghost-mode users,
//      while the REST heartbeat respected ghostMode.
//
// The new rule — "online" means TRULY online right now:
//   • Bot accounts (Chatgirl) are ALWAYS online — see isBotUser() below.
//     This is an explicit product rule for bots only; it never applies
//     to a human user, and it fakes no timestamp or heartbeat.
//   • Ghost mode (2026-12-16 rule) hides ONLY which page the user is
//     visiting — online/offline/idle presence is real, like anyone else.
//   • Last real interaction <5 min = Online; 5–30 min = Idle;
//     >30 min = Offline. A live socket alone does not fake interaction
//     when a timestamp exists (it only covers a missing timestamp).
//   • Heartbeat/poll refreshes lastActiveTime for online-time credit,
//     but only real interaction refreshes lastInteractionAt.
// Every consumer (Members filters, Online Now, card badges, Home count,
// sidebar count, Admin metrics) must use this helper — or the
// `isOnline` flag already normalised by mongoService.listenUsers —
// never the raw stored flag on its own.
import { User } from '../types';

// User rule 2026-12-26: Online for the first 5 minutes after the last
// real interaction; Idle starts at 5 minutes and lasts through 30
// minutes; Offline after 30 minutes. Heartbeat/poll alone must not
// refresh lastInteractionAt.
export const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
export const IDLE_WINDOW_MS = 30 * 60 * 1000;
// Present (online or idle) window; online counts use ACTIVE_WINDOW_MS.
export const ONLINE_WINDOW_MS = IDLE_WINDOW_MS;
export type PresenceState = 'online' | 'idle' | 'offline';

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

// ── Bot accounts ───────────────────────────────────────────────────────────
// Chatgirl is the community assistant bot. It has no login session, so it
// can never be "truly online" by socket or heartbeat — and it can never
// go offline either: it is a service, always available. The user asked
// for it to ALWAYS show as online, so the shared rule treats bot
// accounts as always online. This is deliberately explicit and narrow:
//   • It matches the `isBot` flag (User.isBot / server User.isBot), with
//     the legacy identifiers as fallback (id 'bot_chatgirl', username
//     'chatgirl', seeded userId 1) — the same identifiers the MemberCard
//     and ShoutCard Bot badges already use.
//   • It applies to BOT ACCOUNTS ONLY. No human user can match it, and
//     it fakes no lastActiveTime / heartbeat — `lastSeenLabel()` still
//     reports the bot's real (stale/absent) last activity, so nothing
//     downstream can mistake "always online" for "recently active".
//   • Because every consumer (Members, Home count, sidebar count, Admin)
//     reads isUserOnline() / the normalised isOnline flag, the bot shows
//     online consistently everywhere — including the header online count.
export function isBotUser(u: Partial<User> | any): boolean {
  if (!u) return false;
  if ((u as any).isBot === true) return true;
  if ((u as any).id === 'bot_chatgirl') return true;
  if (typeof (u as any).username === 'string' && (u as any).username.toLowerCase() === 'chatgirl') return true;
  if ((u as any).userId === 1) return true;
  return false;
}

export function parseLastInteractionTime(u: Partial<User> | any): number | null { return parseLastActiveTime({ lastActiveTime: (u as any)?.lastInteractionAt ?? (u as any)?.lastActiveTime }); }
export function presenceState(u: Partial<User> | any, now: number = Date.now(), socketOnlineIds?: Set<string> | null): PresenceState {
  if (!u) return 'offline';
  if (isBotUser(u)) return 'online';
  const last = parseLastInteractionTime(u);
  if (last === null) return socketOnlineIds?.has(String((u as any).id)) ? 'online' : 'offline';
  const age = now - last;
  if (age < ACTIVE_WINDOW_MS) return 'online';
  if (age <= IDLE_WINDOW_MS) return 'idle';
  return 'offline';
}
export function presenceLabel(u: Partial<User> | any, now: number = Date.now(), socketOnlineIds?: Set<string> | null): string {
  if (isBotUser(u)) return 'Always online';
  const state = presenceState(u, now, socketOnlineIds);
  return state === 'online' ? 'Online now' : state === 'idle' ? 'Idle' : 'Offline';
}
export function isUserOnline(u: Partial<User> | any, now: number = Date.now(), socketOnlineIds?: Set<string> | null): boolean {
  return presenceState(u, now, socketOnlineIds) === 'online';
}
export function isUserPresent(u: Partial<User> | any, now: number = Date.now(), socketOnlineIds?: Set<string> | null): boolean {
  return presenceState(u, now, socketOnlineIds) !== 'offline';
}

// "3m ago" / "2h ago" / "4d ago" — null when last seen is unknown.
export function lastSeenLabel(u: Partial<User> | any, now: number = Date.now()): string | null {
  const last = parseLastInteractionTime(u);
  if (last === null) return null;
  const s = Math.floor((now - last) / 1000);
  if (s < ACTIVE_WINDOW_MS / 1000) return 'Active now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Idle time for the profile "Last Show" box (2026-12-14 user order):
// how long since the member was last active, in words — "3 min ago",
// "2 hours ago", "1 day ago". Ghost members show their real idle time
// too (2026-12-16 rule: ghost hides only the visited page); the bot
// is always online so it is never idle. Under the 2026-12-26 rule a
// member is Online/Active now for 5 minutes after last interaction;
// Idle minutes are shown from 5 minutes onward. No usable
// timestamp → "—", nothing invented.
export function idleTimeLabel(u: Partial<User> | any, now: number = Date.now()): string {
  if (!u) return '—';
  if (isBotUser(u)) return 'Active now';
  const last = parseLastInteractionTime(u);
  if (last === null) return '—';
  const s = Math.floor((now - last) / 1000);
  if (s < ACTIVE_WINDOW_MS / 1000) return 'Active now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return d === 1 ? '1 day ago' : `${d} days ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return mo === 1 ? '1 month ago' : `${mo} months ago`;
  const y = Math.floor(mo / 12);
  return y === 1 ? '1 year ago' : `${y} years ago`;
}

export function countOnline(
  users: (Partial<User> | any)[],
  now: number = Date.now(),
  socketOnlineIds?: Set<string> | null
): number {
  return users.filter(u => isUserOnline(u, now, socketOnlineIds)).length;
}
