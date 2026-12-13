// ── Elite Member Tools (Phase 2: IDENTITY) ─────────────────────────────
// One shared module for everything Elite-identity: the crown badge, the
// animated nickname (glow + shop name colours), and the fixed profile
// theme set. Every render here gates on the SERVER-provided Elite state
// (isPremium + not expired, via the shared isPremiumActive rule) —
// never on a local flag — so an expired Elite loses the glow, the
// colour and the badge everywhere at once.
//
// Name colours come only from the shop catalog (name_gold /
// name_rainbow); the client never invents a colour — EliteIdentity only
// maps catalog ids to styles, and the server re-validates ownership /
// Elite status on equip.
import React from 'react';
import { isPremiumActive } from '../services/membership';
import { VerifiedTick, VerifiedTickType } from './VerifiedTick';

export type EliteUserLike = {
  isPremium?: boolean;
  premiumExpiry?: number | null;
  premiumUntil?: number | null;
  activeCosmetics?: { nameColor?: string; frame?: string } | null;
  verifiedTick?: VerifiedTickType;
} | null | undefined;

/** True only for a real, currently-active Elite member. */
export function isEliteUser(user: EliteUserLike): boolean {
  return isPremiumActive(user as any);
}

// ── Elite badge ──────────────────────────────────────────────────────────
// The crown shown next to an Elite member's name — on shouts, comments,
// reactions, forum posts, the leaderboard and the members list. One
// component, so the mark can never drift between surfaces.
export const EliteBadge: React.FC<{ title?: string }> = ({ title = 'Elite Member' }) => (
  <span
    title={title}
    aria-label={title}
    data-testid="elite-badge"
    className="text-xs sm:text-sm bg-amber-400/20 text-amber-500 px-1.5 py-0.5 rounded-full font-black shrink-0"
  >
    👑
  </span>
);

// ── Nickname colours (shop catalog ids only) ─────────────────────────────
export const NAME_COLOR_IDS = ['name_gold', 'name_rainbow'] as const;

export function nameColorStyle(nameColorId?: string | null): React.CSSProperties {
  if (nameColorId === 'name_gold') {
    return {
      // backgroundImage (not the `background` shorthand): mixing the
      // shorthand with backgroundClip warns in React on rerender.
      backgroundImage: 'linear-gradient(90deg, #b45309, #f59e0b 45%, #fde68a 55%, #d97706)',
      WebkitBackgroundClip: 'text',
      backgroundClip: 'text',
      color: 'transparent',
    };
  }
  if (nameColorId === 'name_rainbow') {
    // Animated by .elite-name-rainbow in src/index.css; the gradient
    // below is the static fallback (e.g. reduced motion).
    return {
      backgroundImage: 'linear-gradient(90deg, #ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7)',
      WebkitBackgroundClip: 'text',
      backgroundClip: 'text',
      color: 'transparent',
    };
  }
  return {};
}

export function nameColorClassName(nameColorId?: string | null): string {
  if (nameColorId === 'name_gold') return 'elite-name-gold';
  if (nameColorId === 'name_rainbow') return 'elite-name-rainbow';
  return '';
}

// ── Animated nickname ────────────────────────────────────────────────────
// Renders a member's display name with their Elite treatment: the shop
// name colour (when equipped) plus a subtle gold glow — but ONLY when
// the rendered user is active Elite. Non-Elite names render plain, with
// no class and no badge, whatever the caller passes.
interface EliteNameProps {
  user: EliteUserLike;
  name: string;
  className?: string;
  showBadge?: boolean;
}

export const EliteName: React.FC<EliteNameProps> = ({ user, name, className = '', showBadge = false }) => {
  const elite = isEliteUser(user);
  const colorId = elite ? user?.activeCosmetics?.nameColor || '' : '';
  const classes = [
    elite ? 'elite-name-glow' : '',
    nameColorClassName(colorId),
    className,
  ].filter(Boolean).join(' ');
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span className={classes} style={nameColorStyle(colorId)}>{name}</span>
      <VerifiedTick tick={user?.verifiedTick} />
      {elite && showBadge && <EliteBadge />}
    </span>
  );
};

// ── Profile themes (fixed set — mirrors server/utils/validation.js) ──────
// 'default' is the only theme a non-Elite profile ever renders. The
// other four are Elite-only (the server enforces it on set, and the
// render helpers below gate on active Elite too).
export type ProfileThemeId = 'default' | 'ocean' | 'midnight' | 'sunset' | 'royal';

export interface ProfileTheme {
  id: ProfileThemeId;
  label: string;
  desc: string;
  /** Gradient swatch / header treatment. */
  gradient: string;
  /** Accent colour for borders, chips and buttons on the profile. */
  accent: string;
  /** Soft tinted background for themed panels. */
  soft: string;
}

export const PROFILE_THEMES: Record<ProfileThemeId, ProfileTheme> = {
  default: {
    id: 'default', label: 'Default', desc: 'The classic FriendsBD blue.',
    gradient: 'linear-gradient(120deg, #1e3a8a, #2563eb)',
    accent: '#2563eb', soft: '#eff6ff',
  },
  ocean: {
    id: 'ocean', label: 'Ocean', desc: 'Deep teal waves.',
    gradient: 'linear-gradient(120deg, #0c4a6e, #0891b2 55%, #22d3ee)',
    accent: '#0891b2', soft: '#ecfeff',
  },
  midnight: {
    id: 'midnight', label: 'Midnight', desc: 'Dark violet night sky.',
    gradient: 'linear-gradient(120deg, #1e1b4b, #4c1d95 55%, #7c3aed)',
    accent: '#7c3aed', soft: '#f5f3ff',
  },
  sunset: {
    id: 'sunset', label: 'Sunset', desc: 'Warm amber dusk.',
    gradient: 'linear-gradient(120deg, #7c2d12, #ea580c 55%, #fbbf24)',
    accent: '#ea580c', soft: '#fff7ed',
  },
  royal: {
    id: 'royal', label: 'Royal', desc: 'Rich gold on navy.',
    gradient: 'linear-gradient(120deg, #081638, #b45309 55%, #f59e0b)',
    accent: '#b45309', soft: '#fffbeb',
  },
};

export const PROFILE_THEME_IDS = Object.keys(PROFILE_THEMES) as ProfileThemeId[];

/** The theme a profile actually renders: the stored id, but only while
 *  the profile owner is active Elite — otherwise 'default'. */
export function effectiveProfileTheme(user: { profileTheme?: string | null; isPremium?: boolean; premiumExpiry?: number | null; premiumUntil?: number | null } | null | undefined): ProfileTheme {
  if (user && isPremiumActive(user as any)) {
    const id = user.profileTheme as ProfileThemeId;
    if (id && PROFILE_THEMES[id]) return PROFILE_THEMES[id];
  }
  return PROFILE_THEMES.default;
}

// ── Animated cover helpers ───────────────────────────────────────────────
const VIDEO_EXT_RE = /\.(mp4|webm)(\?|#|$)/i;
export function isVideoCoverUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  if (!VIDEO_EXT_RE.test(url)) return false;
  return url.startsWith('/uploads/') || /^https?:\/\/.+/.test(url);
}

/** True when the profile's cover should render as a video: Elite owner,
 *  coverType 'video' and a real video URL. Anything else is static. */
export function hasAnimatedCover(user: { coverType?: string | null; coverPhoto?: string | null; isPremium?: boolean; premiumExpiry?: number | null; premiumUntil?: number | null } | null | undefined): boolean {
  return !!user && user.coverType === 'video' && isVideoCoverUrl(user.coverPhoto) && isPremiumActive(user as any);
}
