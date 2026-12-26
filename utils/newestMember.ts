// utils/newestMember.ts
// Home Highlights "Newest Member" must be derived from registration
// data, never from array position: GET /users has no sort contract, so
// usersList[usersList.length - 1] can stay stale/wrong. The label is
// likewise derived from createdAt at render time — a permanent
// "Just joined!" made a days-old newest member look brand new forever.

export interface NewestMemberCandidate {
  createdAt?: number | string | null;
  userId?: number | string | null;
  isBot?: boolean;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// Small client/server clock skew still counts as "just joined"; a
// timestamp far in the future is bad data, not a fresh registration.
const FUTURE_SKEW_MS = 5 * MINUTE_MS;

export function joinedAtMs(createdAt?: number | string | null): number | null {
  if (createdAt == null || createdAt === '') return null;
  const ms = typeof createdAt === 'number'
    ? (createdAt < 10_000_000_000 ? createdAt * 1000 : createdAt)
    : Date.parse(createdAt);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function serialOf(user: NewestMemberCandidate): number {
  const serial = Number(user.userId);
  return Number.isFinite(serial) && serial > 0 ? serial : 0;
}

// Real newest registered human member. Primary key is createdAt;
// the registration serial (userId) breaks ties and is the fallback
// when createdAt is missing. Bots (Chatgirl) are never the newest
// member. Returns null for an empty/bot-only list.
export function selectNewestMember<T extends NewestMemberCandidate>(users: T[]): T | null {
  let newest: T | null = null;
  let newestJoined = -1;
  let newestSerial = -1;
  for (const user of users || []) {
    if (!user || user.isBot) continue;
    const joined = joinedAtMs(user.createdAt) ?? -1;
    const serial = serialOf(user);
    if (joined > newestJoined || (joined === newestJoined && serial > newestSerial)) {
      newest = user;
      newestJoined = joined;
      newestSerial = serial;
    }
  }
  return newest;
}

// Asia/Dhaka calendar-day number, so "yesterday" follows the site's
// day boundary rather than a rolling 24h window.
function dhakaDayNumber(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value || 0);
  return Math.floor(Date.UTC(get('year'), get('month') - 1, get('day')) / DAY_MS);
}

export function joinedAgoLabel(createdAt?: number | string | null, now: number = Date.now()): string {
  const joined = joinedAtMs(createdAt);
  if (joined == null) return 'Joined recently';
  const age = now - joined;
  if (age < -FUTURE_SKEW_MS) return 'Joined recently';
  if (age < MINUTE_MS) return 'Just joined!';
  if (age < HOUR_MS) return `Joined ${Math.floor(age / MINUTE_MS)}m ago`;
  if (age < DAY_MS) return `Joined ${Math.floor(age / HOUR_MS)}h ago`;
  const calendarDays = dhakaDayNumber(now) - dhakaDayNumber(joined);
  if (calendarDays <= 1) return 'Joined yesterday';
  if (calendarDays < 7) return `Joined ${calendarDays}d ago`;
  const date = new Date(joined).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric',
  });
  return `Joined ${date}`;
}
