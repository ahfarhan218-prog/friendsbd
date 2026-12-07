// utils/safeProfile.ts
// React error #310 guard (live crash 2026-12-07): the profile pages render
// many user-record fields directly ({profile.name}, wallet values,
// ProfileLastShow's currentLocation). The Mongoose model types them as
// String/Number, but the live DB can hold a non-conforming value (written
// by older code / raw updates), and an object in any rendered field throws
// "Objects are not valid as a React child" and takes down the whole page
// (the /profile ErrorBoundary shows "Something went wrong here").
// normalizeProfile() coerces the rendered fields back to their declared
// types at the point API/session data enters profile state, so the render
// tree can never see an object. It never throws and never invents data:
// uncoercible values fall back to the field's empty value ('', 0, []).

const TEXT_FIELDS = [
  'name', 'username', 'avatar', 'coverPhoto', 'bio', 'fromCountry', 'country',
  'gender', 'education', 'work', 'customStatus', 'status', 'mood', 'currentLocation',
];

const NUMBER_FIELDS = [
  'level', 'points', 'ap', 'totalAp', 'balance_ap', 'balance_taka',
  'goldenCoins', 'silverPoints', 'colorBalls', 'magicPoints', 'plusses',
  'total_plusses', 'reputation_points', 'total_rp', 'totalOnlineTime',
  'todayOnlineTime', 'dailyStreakCount', 'userId',
];

const DATE_FIELDS = ['dateOfBirth', 'createdAt', 'lastActiveTime'];

const ARRAY_FIELDS = ['followers', 'following', 'badges', 'receivedGifts'];

// Best-effort text from an unknown value: prefer a human label if the
// value is an object ({label} / {name} / {text}), else String(v).
export function safeText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    const o = v as any;
    if (typeof o.label === 'string') return o.label;
    if (typeof o.name === 'string') return o.name;
    if (typeof o.text === 'string') return o.text;
    return '';
  }
  return '';
}

function safeNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v === undefined || v === null) return 0;
  if (typeof v === 'object') {
    const o = v as any;
    if (typeof o.value === 'number') return o.value;
    if (typeof o.n === 'number') return o.n;
    return 0;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function safeDate(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'object') {
    const o = v as any;
    if (typeof o.ms === 'number') return o.ms;
    if (typeof o.value === 'number') return o.value;
    return undefined;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function normalizeProfile<T extends Record<string, any> | null | undefined>(user: T): T {
  if (!user || typeof user !== 'object') return user;
  const out: any = { ...user };
  for (const f of TEXT_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && typeof out[f] !== 'string') {
      out[f] = safeText(out[f]);
    }
  }
  for (const f of NUMBER_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && typeof out[f] !== 'number') {
      out[f] = safeNumber(out[f]);
    }
  }
  for (const f of DATE_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && typeof out[f] !== 'number') {
      const d = safeDate(out[f]);
      if (d === undefined) delete out[f];
      else out[f] = d;
    }
  }
  for (const f of ARRAY_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && !Array.isArray(out[f])) {
      out[f] = [];
    }
  }
  // Avatar Frame row renders activeCosmetics.frame directly.
  if (out.activeCosmetics && typeof out.activeCosmetics === 'object' && !Array.isArray(out.activeCosmetics)) {
    const ac = { ...out.activeCosmetics };
    if (ac.frame !== undefined && ac.frame !== null && typeof ac.frame !== 'string') {
      ac.frame = safeText(ac.frame) || 'none';
    }
    out.activeCosmetics = ac;
  }
  return out as T;
}
