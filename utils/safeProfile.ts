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
  // Round 2 (live crash still open 2026-12-07 14:52): Profile.tsx renders
  // role.charAt(0) (line 585) — an object role throws TypeError.
  'role',
];

const NUMBER_FIELDS = [
  'level', 'points', 'ap', 'totalAp', 'balance_ap', 'balance_taka',
  'goldenCoins', 'silverPoints', 'colorBalls', 'goldenBalls', 'plusses',
  'total_plusses', 'reputation_points', 'total_rp', 'totalOnlineTime',
  'todayOnlineTime', 'todayAp', 'dailyStreakCount', 'userId',
  'followersCount', 'followingCount',
];

const DATE_FIELDS = ['dateOfBirth', 'createdAt', 'lastActiveTime'];

const ARRAY_FIELDS = ['followers', 'following', 'badges', 'receivedGifts'];

// Best-effort text from an unknown value: prefer a human label if the
// value is an object ({label} / {name} / {text} / {title} / {icon}), else String(v).
export function safeText(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    const o = v as any;
    if (typeof o.label === 'string') return o.label;
    if (typeof o.name === 'string') return o.name;
    if (typeof o.text === 'string') return o.text;
    if (typeof o.title === 'string') return o.title;
    if (typeof o.icon === 'string') return o.icon;
    return '';
  }
  return '';
}

export function safeNum(v: unknown): number {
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
      out[f] = safeNum(out[f]);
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
  // Template-match (2026-12-07): About Me renders Social links +
  // Interests chips when the record carries them. No such fields exist
  // in the User model yet — coerce defensively so a future write can
  // never crash the render (an object in a mapped array throws #310).
  if (out.socialLinks !== undefined && out.socialLinks !== null) {
    if (Array.isArray(out.socialLinks)) {
      out.socialLinks = out.socialLinks.map((x: any) => {
        if (typeof x === 'string') return safeText(x);
        if (x && typeof x === 'object') return { platform: safeText(x.platform), url: safeText(x.url) };
        return '';
      }).filter(Boolean);
    } else {
      out.socialLinks = [];
    }
  }
  if (out.interests !== undefined && out.interests !== null) {
    out.interests = Array.isArray(out.interests)
      ? out.interests.map((x: any) => safeText(x)).filter(Boolean)
      : [];
  }
  // Round 2: the "Listening to" row renders profile.musicStatus.track /
  // .artist directly (Profile.tsx:659-662, UserProfile.tsx:579) — an
  // object track/artist throws React #310. musicStatus itself is NOT in
  // TEXT_FIELDS (it is an object by design); coerce its string leaves.
  // A non-object musicStatus (bare string) is already safe: .track on a
  // string is undefined, so the row stays hidden — leave it alone.
  if (out.musicStatus && typeof out.musicStatus === 'object' && !Array.isArray(out.musicStatus)) {
    const ms = { ...out.musicStatus };
    if (ms.track !== undefined && ms.track !== null && typeof ms.track !== 'string') {
      ms.track = safeText(ms.track);
    }
    if (ms.artist !== undefined && ms.artist !== null && typeof ms.artist !== 'string') {
      ms.artist = safeText(ms.artist);
    }
    out.musicStatus = ms;
  }
  return out as T;
}

// ── Round 2 (2026-12-07): sub-resource records the profile pages render ──
// PR #82 normalised only the top-level user record. The lists below are
// fetched separately (gifts / visitors / tagged photos / guestbook are
// auth-gated, so their live values could never be probed) and rendered
// field-by-field in JSX — an object in any rendered field throws React
// #310 (or a TypeError on .replace/.includes/.charAt). Each normaliser
// coerces ONLY the fields its render site touches, leaves everything else
// (ids, timestamps, reaction maps) alone, and never throws. Apply at the
// setState call site so every downstream render (tabs, preview rows,
// FeatureCategories) sees clean data.

/** Array guard + map in one: non-arrays become []. */
export function safeList<T>(v: unknown, fn: (x: any) => T): T[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => {
    try { return fn(x); } catch { return x as T; }
  });
}

function coerceTextFields(out: any, fields: string[]): void {
  for (const f of fields) {
    if (out[f] !== undefined && out[f] !== null && typeof out[f] !== 'string') {
      out[f] = safeText(out[f]);
    }
  }
}

function coerceNumFields(out: any, fields: string[]): void {
  for (const f of fields) {
    if (out[f] !== undefined && out[f] !== null && typeof out[f] !== 'number') {
      out[f] = safeNum(out[f]);
    }
  }
}

/** Shout rows: ProfileFeatureCategories.shoutPreview does
 *  (s.content || '').replace(...) and the shouts tab renders the same
 *  preview — an object content throws TypeError. userReactions is NOT
 *  touched: profile renders only Object.keys() counts, and ShoutCard
 *  already normalises the legacy-string / {reaction, at}-object shapes. */
export function normalizeShout<T extends Record<string, any>>(s: T): T {
  if (!s || typeof s !== 'object') return s;
  const out: any = { ...s };
  coerceTextFields(out, ['content']);
  return out as T;
}

/** Forum threads: the topics tab (default) renders {t.title},
 *  {t.replyCount || 0} and {t.viewCount} directly. */
export function normalizeThread<T extends Record<string, any>>(t: T): T {
  if (!t || typeof t !== 'object') return t;
  const out: any = { ...t };
  coerceTextFields(out, ['title']);
  coerceNumFields(out, ['replyCount', 'viewCount']);
  // Legacy rows can carry replyCount -1 (pre-clamp OP delete); never render negative.
  if (typeof out.replyCount === 'number') out.replyCount = Math.max(0, out.replyCount);
  return out as T;
}

/** Forum posts: the posts tab does (p.content || '').replace(...). */
export function normalizePost<T extends Record<string, any>>(p: T): T {
  if (!p || typeof p !== 'object') return p;
  const out: any = { ...p };
  coerceTextFields(out, ['content']);
  return out as T;
}

/** Received gifts: the always-rendered card shows {g.emoji} and
 *  {g.giftName || g.giftId} (Profile.tsx:1035-1036). */
export function normalizeGift<T extends Record<string, any>>(g: T): T {
  if (!g || typeof g !== 'object') return g;
  const out: any = { ...g };
  coerceTextFields(out, ['giftName', 'giftId', 'emoji', 'fromUsername', 'fromUserId']);
  return out as T;
}

/** Profile visitors: the visitors tab renders {v.name || v.username},
 *  @{v.username} and Avatar name={v.name || v.username}. */
export function normalizeVisitor<T extends Record<string, any>>(v: T): T {
  if (!v || typeof v !== 'object') return v;
  const out: any = { ...v };
  coerceTextFields(out, ['name', 'username', 'avatar']);
  return out as T;
}

/** Tagged photos: the tagged tab renders {p.caption || 'Tagged photo'}. */
export function normalizeTaggedPhoto<T extends Record<string, any>>(p: T): T {
  if (!p || typeof p !== 'object') return p;
  const out: any = { ...p };
  coerceTextFields(out, ['caption', 'image', 'url']);
  return out as T;
}

/** Guestbook: UserProfile renders {vm.authorName} and {vm.message}, and
 *  Avatar name={vm.authorName} (which calls .trim() when the image fails). */
export function normalizeVisitorMessage<T extends Record<string, any>>(vm: T): T {
  if (!vm || typeof vm !== 'object') return vm;
  const out: any = { ...vm };
  coerceTextFields(out, ['authorName', 'message', 'authorAvatar']);
  return out as T;
}

/** RP profile header (PublicRewardHistoryTab): the server passes
 *  user.reputation_points / rpSeason / rpStreak / rpWins / rpTitles /
 *  rpByCategory through raw — an object in any of them throws #310
 *  ({totalRp}) or TypeError (titles.map). */
export function normalizeRpProfile<T extends Record<string, any>>(p: T): T {
  if (!p || typeof p !== 'object') return p;
  const out: any = { ...p };
  coerceNumFields(out, ['totalRp', 'seasonRp', 'streak', 'wins']);
  if (out.titles !== undefined && out.titles !== null) {
    out.titles = Array.isArray(out.titles) ? out.titles.map((t: any) => safeText(t)) : [];
  }
  if (out.byCategory && typeof out.byCategory === 'object' && !Array.isArray(out.byCategory)) {
    const bc: any = {};
    for (const [k, v] of Object.entries(out.byCategory)) bc[k] = safeNum(v);
    out.byCategory = bc;
  } else if (out.byCategory !== undefined && out.byCategory !== null) {
    out.byCategory = {};
  }
  return out as T;
}

/** RP reward rows: the tab renders {item.quiz_title}, {status},
 *  {item.reason}, +{item.rp_amount} RP and positionLabel(item.position). */
export function normalizeRpRewardRow<T extends Record<string, any>>(r: T): T {
  if (!r || typeof r !== 'object') return r;
  const out: any = { ...r };
  coerceTextFields(out, ['quiz_title', 'reason', 'status', 'approved_by_username', 'requested_by_username', 'target_username', 'quiz_link']);
  coerceNumFields(out, ['rp_amount', 'position']);
  return out as T;
}
