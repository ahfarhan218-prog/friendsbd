import { genderKind } from './gender';

// One fixed default avatar per gender (2026-12-26 user rule): every
// Male profile without a photo shows the SAME male avatar, every
// Female the SAME female avatar, Other/unknown the neutral one.
// No random picsum seed, no name-hash initials colour.
export const DEFAULT_AVATARS = {
  male: '/avatars/default-male.svg',
  female: '/avatars/default-female.svg',
  unknown: '/avatars/default-neutral.svg',
} as const;

export function defaultAvatarUrl(gender?: string | null): string {
  return DEFAULT_AVATARS[genderKind(gender)];
}

// Stored avatars that were never a real upload: picsum seed URLs were
// written as placeholders by old code paths. Treat them as "no photo"
// so the fixed gender default shows instead of a random picture.
export function isPlaceholderAvatar(src?: string | null): boolean {
  if (!src) return true;
  const s = String(src).trim();
  if (!s) return true;
  if (/picsum\.photos\/seed\//i.test(s)) return true;
  if (/ui-avatars\.com/i.test(s)) return true;
  if (/robohash\.org/i.test(s)) return true;
  if (/\/avatars\/default-(male|female|neutral)\.svg(?:[?#].*)?$/i.test(s)) return true;
  return false;
}

export function avatarSrc(src?: string | null, gender?: string | null): string {
  return isPlaceholderAvatar(src) ? defaultAvatarUrl(gender) : String(src);
}

// Real uploaded photo wins over a placeholder/empty server value.
// ImgBB (i.ibb.co) and any other non-placeholder URL is preserved.
export function preferRealAvatar(primary?: string | null, fallback?: string | null): string {
  if (!isPlaceholderAvatar(primary)) return String(primary);
  if (!isPlaceholderAvatar(fallback)) return String(fallback);
  return primary ? String(primary) : (fallback ? String(fallback) : '');
}

// Gender accent identity. Layout/structure is identical for everyone;
// only the accent + default cover gradient differ.
export interface ProfileGenderTheme {
  kind: 'male' | 'female' | 'unknown';
  label: string;
  symbol: string;
  accent: string;
  accentDark: string;
  soft: string;
  border: string;
  coverGradient: string;
  chipBg: string;
  chipText: string;
}

export function profileGenderTheme(gender?: string | null): ProfileGenderTheme {
  const kind = genderKind(gender);
  if (kind === 'female') {
    return {
      kind, label: 'Female', symbol: '♀',
      accent: '#db2777', accentDark: '#9d174d', soft: '#fdf2f8', border: '#fbcfe8',
      coverGradient: 'linear-gradient(135deg,#9d174d 0%,#db2777 55%,#a855f7 100%)',
      chipBg: 'rgba(219,39,119,0.12)', chipText: '#be185d',
    };
  }
  if (kind === 'male') {
    return {
      kind, label: 'Male', symbol: '♂',
      accent: '#2563eb', accentDark: '#1e3a8a', soft: '#eff6ff', border: '#bfdbfe',
      coverGradient: 'linear-gradient(135deg,#172f6e 0%,#1e3a8a 55%,#2563eb 100%)',
      chipBg: 'rgba(37,99,235,0.12)', chipText: '#1d4ed8',
    };
  }
  return {
    kind, label: 'Member', symbol: '👤',
    accent: '#2563eb', accentDark: '#1e3a8a', soft: '#f0f7ff', border: '#dbeafe',
    coverGradient: 'linear-gradient(135deg,#1e3a8a 0%,#2563eb 60%,#0ea5e9 100%)',
    chipBg: 'rgba(37,99,235,0.10)', chipText: '#2563eb',
  };
}


export interface AvatarFields {
  avatar?: string | null;
  avatarThumb?: string | null;
  avatarCandidates?: Array<string | null | undefined>;
  gender?: string | null;
}

/** One ordered real-photo candidate chain for every avatar surface. */
export function avatarCandidates(...sources: Array<AvatarFields | string | null | undefined>): string[] {
  const values: Array<string | null | undefined> = [];
  for (const source of sources) {
    if (!source) continue;
    if (typeof source === 'string') values.push(source);
    else values.push(source.avatar, source.avatarThumb, ...(source.avatarCandidates || []));
  }
  return values
    .filter((v): v is string => !isPlaceholderAvatar(v))
    .map(String)
    .filter((v, i, a) => a.indexOf(v) === i);
}

export function hasRealAvatar(...sources: Array<AvatarFields | string | null | undefined>): boolean {
  return avatarCandidates(...sources).length > 0;
}

/**
 * Merge a fresh server record over a session snapshot without letting
 * an empty/placeholder server avatar erase a real session photo.
 * This is the one merge rule for App/Home/Profile/sidebar/composer.
 */
export function mergeAvatarFields<T extends AvatarFields>(server: T, session?: AvatarFields | null): T {
  const candidates = avatarCandidates(server, session || undefined);
  return {
    ...server,
    avatar: preferRealAvatar(server?.avatar, session?.avatar),
    avatarThumb: preferRealAvatar(server?.avatarThumb, session?.avatarThumb),
    avatarCandidates: candidates,
    gender: server?.gender || session?.gender,
  };
}
