import type { User } from '../types';
import { isBotUser, isUserOnline, parseLastActiveTime, presenceState, type PresenceState } from '../services/presence';
import { QUIZ_SYSTEM_HIDDEN } from './quizVisibility';

// Today Active List (2026-12-13).
//
// Activity source: `lastActiveTime`, the server-stamped timestamp updated
// on login, socket connect/disconnect and the presence heartbeat. There
// is no separate last-login timestamp in the public user payload, so this
// is the honest activity field. A member is listed when that timestamp is
// on the current Asia/Dhaka calendar day (from 00:00:00 Dhaka time), or
// when the shared presence rule says they are online right now (live
// socket / Chatgirl's always-online bot rule). The list therefore resets
// at Dhaka midnight and builds again through the next day.
//
// Ghost-mode members are excluded entirely: listing their activity and
// last page would defeat the invisibility they chose. Chatgirl is
// included as always online, matching the approved preview and the
// site-wide bot presence rule.
//
// Last page source: `currentLocation`, the page *label* Layout PATCHes
// while a member browses (the same field Profile "Last Show" displays).
// Only the label is stored, never a URL, so known labels map to their
// route below. Labels whose exact target cannot be known from the label
// alone ("Viewing Profile", "Browsing", "Video Call") stay non-clickable
// rather than guessing a destination.

const DHAKA_TIME_ZONE = 'Asia/Dhaka';

function timeZoneOffsetMs(timeZone: string, timestamp: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const zonedAsUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute,
    values.second,
  );
  return zonedAsUtc - Math.floor(timestamp / 1000) * 1000;
}

/**
 * Epoch milliseconds for 00:00:00 Asia/Dhaka on the Dhaka calendar day
 * containing `now`, independent of the viewer's own timezone.
 */
export function dhakaDayStartMs(now: number = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: DHAKA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now));
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }

  const utcMidnight = Date.UTC(values.year, values.month - 1, values.day);
  let start = utcMidnight - timeZoneOffsetMs(DHAKA_TIME_ZONE, utcMidnight);
  // Re-check at the candidate start so an offset transition near midnight
  // cannot shift the boundary.
  start = utcMidnight - timeZoneOffsetMs(DHAKA_TIME_ZONE, start);
  return start;
}

export interface TodayActiveMember {
  user: User;
  online: boolean;
  presence: PresenceState;
  lastActiveTime: number | null;
  lastPageLabel: string | null;
  lastPageRoute: string | null;
}

const PAGE_ROUTES: Record<string, string> = {
  'home page': '/home',
  home: '/home',
  'shout history': '/shouts',
  shout: '/shouts',
  shouts: '/shouts',
  history: '/shouts',
  'app center': '/apps',
  'apps center': '/apps',
  apps: '/apps',
  'chat room': '/inbox',
  chat: '/inbox',
  'friendsbd elite': '/elite-upgrade',
  elite: '/elite-upgrade',
  'elite tools': '/elite-tools',
  subscribe: '/subscribe',
  settings: '/settings',
  notifications: '/notifications',
  'friends list': '/friends',
  friends: '/friends',
  'golden coin game': '/coin-game',
  'silver rush game': '/silver-game',
  tournaments: '/tournament',
  tournament: '/tournament',
  leaderboard: '/ranks',
  ranks: '/ranks',
  'rewards store': '/rewards',
  rewards: '/rewards',
  'daily missions': '/missions',
  missions: '/missions',
  'quiz area': QUIZ_SYSTEM_HIDDEN ? '/apps' : '/quiz',
  quiz: QUIZ_SYSTEM_HIDDEN ? '/apps' : '/quiz',
  marketplace: '/marketplace',
  inventory: '/inventory',
  blog: '/blog',
  clans: '/clan',
  clan: '/clan',
  wallet: '/wallet',
  referrals: '/referrals',
  events: '/calendar',
  calendar: '/calendar',
  groups: '/groups',
  'live tv': '/live-tv',
  gallery: '/gallery',
  stories: '/stories',
  forum: '/forum',
  forums: '/forum',
  highlights: '/highlights',
  'today active list': '/today-active',
  members: '/members',
  'online members': '/members',
  statistics: '/stats',
  stats: '/stats',
  templates: '/templates',
  inbox: '/inbox',
  messages: '/inbox',
  'monster catcher': '/monster-catcher',
  'color ball': '/colorball',
  challenges: '/challenges',
  timeline: '/timeline',
  requests: '/requests',
  winners: '/winners',
  staff: '/staff',
  saved: '/saved',
  rooms: '/rooms',
  memories: '/memories',
  gifts: '/gifts',
  spin: '/spin',
  scheduled: '/scheduled',
  duels: '/duels',
  'clan wars': '/clan-wars',
  shop: '/shop',
  support: '/support',
  smiley: '/smiley',
};

export function normalizeLastPageLabel(value: unknown): string | null {
  const raw =
    typeof value === 'string'
      ? value
      : value && typeof (value as any).label === 'string'
        ? (value as any).label
        : null;
  if (!raw) return null;
  const label = raw.trim().replace(/\s+/g, ' ');
  return label ? label : null;
}

export function routeForLastPage(label: string | null, username?: string | null): string | null {
  if (!label) return null;
  const key = label.trim().toLowerCase();
  // "My Profile" is that member's own profile — link to their profile,
  // not the viewer's /profile page.
  if (key === 'my profile' || key === 'profile') {
    return username ? `/profile/${encodeURIComponent(username)}` : null;
  }
  return PAGE_ROUTES[key] ?? null;
}

export function selectTodayActive(
  users: User[],
  now: number = Date.now(),
  socketOnlineIds?: Set<string> | null,
): TodayActiveMember[] {
  const cutoff = dhakaDayStartMs(now);
  const members: TodayActiveMember[] = [];

  for (const user of Array.isArray(users) ? users : []) {
    if (!user || typeof user !== 'object') continue;

    const lastActiveTime = parseLastActiveTime(user);
    const online = isUserOnline(user, now, socketOnlineIds);
    const activeInWindow =
      lastActiveTime !== null &&
      lastActiveTime >= cutoff &&
      lastActiveTime <= now + 5 * 60 * 1000; // tolerate small clock skew only
    if (!online && !activeInWindow) continue;

    // Ghost (2026-12-16): listed with real presence, page hidden.
    const lastPageLabel = (user as any).ghostMode ? null : normalizeLastPageLabel((user as any).currentLocation);
    members.push({
      user,
      online,
      presence: presenceState(user, now, socketOnlineIds),
      lastActiveTime,
      lastPageLabel,
      lastPageRoute: routeForLastPage(lastPageLabel, user.username),
    });
  }

  // Online first, then most recently active. Deterministic tie-breaks so
  // the Home count and the list page always agree on the same ordering.
  members.sort((a, b) => {
    const rank = (m: TodayActiveMember) => m.presence === 'online' ? 0 : m.presence === 'idle' ? 1 : 2;
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const byTime = (b.lastActiveTime ?? 0) - (a.lastActiveTime ?? 0);
    if (byTime !== 0) return byTime;
    const byName = String(a.user.name || '').localeCompare(String(b.user.name || ''));
    if (byName !== 0) return byName;
    return String(a.user.id || '').localeCompare(String(b.user.id || ''));
  });

  return members;
}

export function todayActiveTimeLabel(member: TodayActiveMember, now: number = Date.now()): string {
  if (isBotUser(member.user)) return 'Always online';
  if (member.presence === 'online') return 'Online now';
  if (member.presence === 'idle') return '🟡 Idle';
  if (member.lastActiveTime === null) return '—';
  const seconds = Math.max(0, Math.floor((now - member.lastActiveTime) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
