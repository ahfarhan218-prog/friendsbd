// Today's Highlights (2026-12-14 redesign).
//
// "Today" is the Asia/Dhaka calendar day for every tab: the window opens
// at 00:00:00 Dhaka time and resets at 11:59:59 PM Dhaka time, whatever
// timezone the viewer's device is in. Pure helpers so the boundary, the
// shouter counts and the top-member scoring are harness-testable.

import type { ShoutEntry, User } from '../types';
import { isUserOnline, parseLastActiveTime, presenceState, type PresenceState } from '../services/presence';
import { normalizeLastPageLabel, routeForLastPage } from './todayActive';

export const DHAKA_TZ = 'Asia/Dhaka';

/** Dhaka wall-clock parts for an instant. */
function dhakaParts(now: number): { y: number; m: number; d: number; hh: number; mm: number; ss: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(now))) parts[p.type] = p.value;
  return {
    y: Number(parts.year), m: Number(parts.month), d: Number(parts.day),
    hh: Number(parts.hour) % 24, mm: Number(parts.minute), ss: Number(parts.second),
  };
}

/** 'YYYY-MM-DD' in Asia/Dhaka — matches server bd/todayApDate/lastDailyReset. */
export function dhakaDateKey(now: number = Date.now()): string {
  const { y, m, d } = dhakaParts(now);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' of the Monday starting the current Asia/Dhaka week —
 * matches the server lastWeeklyReset stamp (utils/periodKeys). */
export function dhakaWeekKey(now: number = Date.now()): string {
  const d = new Date(`${dhakaDateKey(now)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Epoch ms of 00:00:00 Asia/Dhaka today (Dhaka is UTC+6, no DST). */
export function dhakaDayStart(now: number = Date.now()): number {
  const { y, m, d } = dhakaParts(now);
  return Date.UTC(y, m - 1, d) - 6 * 60 * 60 * 1000;
}

export function dhakaDayEnd(now: number = Date.now()): number {
  return dhakaDayStart(now) + 24 * 60 * 60 * 1000;
}

export function msUntilDhakaMidnight(now: number = Date.now()): number {
  return Math.max(0, dhakaDayEnd(now) - now);
}

/** "Resets in 5h 12m" / "Resets in 42m" / "Resets in 30s". */
export function resetCountdownLabel(now: number = Date.now()): string {
  const ms = msUntilDhakaMidnight(now);
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `Resets in ${h}h ${m}m`;
  if (m > 0) return `Resets in ${m}m ${s}s`;
  return `Resets in ${s}s`;
}

/** "Monday, 14 December 2026" in Dhaka time. */
export function dhakaDateLabel(now: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DHAKA_TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(now));
}

/** Time-of-day in Dhaka, e.g. "9:38 PM". */
export function dhakaTimeLabel(ts: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: DHAKA_TZ, hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(ts));
}

export function isTodayDhaka(ts: number, now: number = Date.now()): boolean {
  return typeof ts === 'number' && ts >= dhakaDayStart(now) && ts < dhakaDayEnd(now);
}

export function filterTodayDhaka<T extends { timestamp: number }>(items: T[], now: number = Date.now()): T[] {
  const start = dhakaDayStart(now);
  const end = start + 24 * 60 * 60 * 1000;
  return (Array.isArray(items) ? items : []).filter(
    (i) => i && typeof i.timestamp === 'number' && i.timestamp >= start && i.timestamp < end,
  );
}

export interface ShouterStat {
  userId: string;
  user: string;
  username?: string;
  avatar: string;
  isPremium: boolean;
  count: number;
  /** % of all shouts today, 0–100, one decimal. */
  percent: number;
  /** All of this user's shouts today, newest first. length === count. */
  shouts: ShoutEntry[];
}

/** System shouts (District/winner, Chatgirl author) never count. */
export function isSystemShout(s: any): boolean {
  if (!s) return false;
  if (s.isSystem === true) return true;
  const id = String(s.id || '');
  if (id.startsWith('dcshout_') || id.startsWith('sysshout_')) return true;
  return s.userId === 'system' && /^🎉 .* finished .* — .* RP!$/.test(String(s.content || ''));
}
export function memberShouts<T extends object>(list: T[]): T[] {
  return (Array.isArray(list) ? list : []).filter((s) => !isSystemShout(s));
}

export function shouterStats(todayShouts: ShoutEntry[]): ShouterStat[] {
  const byUser = new Map<string, ShouterStat>();
  const list = memberShouts(Array.isArray(todayShouts) ? todayShouts : []);
  for (const s of list) {
    const key = s.userId || s.user || 'unknown';
    let stat = byUser.get(key);
    if (!stat) {
      stat = {
        userId: key, user: s.user, username: s.username, avatar: s.avatar,
        isPremium: !!s.isPremium, count: 0, percent: 0, shouts: [],
      };
      byUser.set(key, stat);
    }
    stat.shouts.push(s);
    stat.count += 1;
  }
  const total = list.length;
  const stats = [...byUser.values()];
  for (const stat of stats) {
    stat.shouts.sort((a, b) => b.timestamp - a.timestamp);
    stat.percent = total > 0 ? Math.round((stat.count / total) * 1000) / 10 : 0;
  }
  stats.sort((a, b) => b.count - a.count || a.user.localeCompare(b.user));
  return stats;
}

export interface TopMemberToday {
  user: User;
  /** Real XP earned today (server dailyPoints, Dhaka day). */
  xpToday: number;
  /** Real AP earned today (server todayAp, Dhaka day). */
  apToday: number;
  shoutsToday: number;
  photosToday: number;
  score: number;
}

/**
 * Top members today from real server counters only — no invented XP.
 * dailyPoints counts only when lastDailyReset is today (Dhaka); todayAp
 * only when todayApDate is today. Score = XP + AP today; shouts/photos
 * are shown as activity detail and break ties.
 */
export function topMembersToday(
  users: User[],
  todayShouts: ShoutEntry[],
  todayPhotos: { uploadedBy: string }[],
  now: number = Date.now(),
  // Server-authoritative today shout counts by userId (GET
  // /shouts/today-top). When present they replace counting the
  // latest-50 feed window, which undercounts past 50 shouts today.
  serverShoutCounts?: Map<string, number> | null,
): TopMemberToday[] {
  const key = dhakaDateKey(now);
  const shoutCount = new Map<string, number>();
  if (serverShoutCounts) {
    for (const [uid, n] of serverShoutCounts) shoutCount.set(uid, Number(n) || 0);
  } else {
    for (const s of memberShouts(todayShouts || [])) shoutCount.set(s.userId, (shoutCount.get(s.userId) || 0) + 1);
  }
  const photoCount = new Map<string, number>();
  for (const p of todayPhotos) photoCount.set(p.uploadedBy, (photoCount.get(p.uploadedBy) || 0) + 1);

  const rows: TopMemberToday[] = [];
  for (const user of Array.isArray(users) ? users : []) {
    if (!user || typeof user !== 'object') continue;
    const xpToday = (user as any).lastDailyReset === key ? Number((user as any).dailyPoints) || 0 : 0;
    const apToday = user.todayApDate === key ? Number(user.todayAp) || 0 : 0;
    const shoutsToday = shoutCount.get(user.id) || 0;
    const photosToday = (photoCount.get(user.username) || 0) + (photoCount.get(user.name) || 0);
    const score = xpToday + apToday;
    if (score <= 0 && shoutsToday === 0 && photosToday === 0) continue;
    rows.push({ user, xpToday, apToday, shoutsToday, photosToday, score });
  }
  rows.sort((a, b) =>
    b.score - a.score ||
    b.shoutsToday - a.shoutsToday ||
    b.photosToday - a.photosToday ||
    String(a.user.name || '').localeCompare(String(b.user.name || '')),
  );
  return rows;
}

export interface ActiveTodayMember {
  user: User;
  online: boolean;
  presence: PresenceState;
  lastActiveTime: number | null;
  lastPageLabel: string | null;
  lastPageRoute: string | null;
}

/**
 * Active today = online now, or lastActiveTime inside the Dhaka calendar
 * day. Ghost members included with real presence, page hidden; Chatgirl always online.
 * Online first, then most recently active.
 */
export function activeTodayDhaka(users: User[], now: number = Date.now()): ActiveTodayMember[] {
  const start = dhakaDayStart(now);
  const members: ActiveTodayMember[] = [];
  for (const user of Array.isArray(users) ? users : []) {
    if (!user || typeof user !== 'object') continue;
    const lastActiveTime = parseLastActiveTime(user);
    const online = isUserOnline(user, now);
    const activeToday = lastActiveTime !== null && lastActiveTime >= start && lastActiveTime <= now + 5 * 60 * 1000;
    if (!online && !activeToday) continue;
    const lastPageLabel = (user as any).ghostMode ? null : normalizeLastPageLabel((user as any).currentLocation);
    members.push({
      user, online, presence: presenceState(user, now), lastActiveTime, lastPageLabel,
      lastPageRoute: routeForLastPage(lastPageLabel, user.username),
    });
  }
  members.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    const byTime = (b.lastActiveTime ?? 0) - (a.lastActiveTime ?? 0);
    if (byTime !== 0) return byTime;
    return String(a.user.name || '').localeCompare(String(b.user.name || ''));
  });
  return members;
}

export interface TopOnlineToday {
  user: User;
  /** Real seconds online today (server todayOnlineTime, Dhaka day). */
  onlineSecondsToday: number;
  online: boolean;
  presence: PresenceState;
}

/**
 * Top online today from the real server counter only: todayOnlineTime
 * counts only when lastOnlineDate is today (Asia/Dhaka), so yesterday's
 * figure never leaks into today's list. Bots excluded (always-online
 * presence is not earned online time).
 */
export function topOnlineToday(users: User[], now: number = Date.now()): TopOnlineToday[] {
  const key = dhakaDateKey(now);
  const rows: TopOnlineToday[] = [];
  for (const user of Array.isArray(users) ? users : []) {
    if (!user || typeof user !== 'object' || (user as any).isBot) continue;
    if ((user as any).lastOnlineDate !== key) continue;
    const secs = Math.max(0, Math.floor(Number(user.todayOnlineTime) || 0));
    if (secs <= 0) continue;
    rows.push({ user, onlineSecondsToday: secs, online: isUserOnline(user, now), presence: presenceState(user, now) });
  }
  rows.sort((a, b) =>
    b.onlineSecondsToday - a.onlineSecondsToday ||
    String(a.user.name || '').localeCompare(String(b.user.name || '')),
  );
  return rows;
}
