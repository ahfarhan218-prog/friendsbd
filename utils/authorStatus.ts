/**
 * authorStatus.ts — derive a forum author's actual profile status badge
 * from the server-enriched post fields (GET /forum/posts):
 *   authorRole      — auth role (admin | moderator | user | …) or null
 *   authorUserRole  — display tier (user_role) or null
 *   authorUsername  — real username or null (null = account gone)
 *
 * User rule (2026-12-13): no "OP" badge — the author's real status shows
 * next to their name, whatever it is. Unknown/deleted authors (both roles
 * null and no username) get NO badge rather than a fabricated one.
 */

export type AuthorStatusFamily = 'admin' | 'moderator' | 'premium' | 'staff' | 'member';

export interface AuthorStatus {
  label: string;
  family: AuthorStatusFamily;
  /** Full literal Tailwind classes (content-scanned, never built dynamically). */
  className: string;
}

const FAMILY_CLASS: Record<AuthorStatusFamily, string> = {
  admin:
    'bg-gradient-to-r from-rose-500 to-[#1e3a8a] text-white border-rose-400/60 shadow-[0_8px_18px_-8px_rgba(225,29,72,0.8)]',
  moderator:
    'bg-gradient-to-r from-violet-500 to-[#2563eb] text-white border-violet-400/60 shadow-[0_8px_18px_-8px_rgba(124,58,237,0.8)]',
  premium:
    'bg-gradient-to-r from-amber-400 to-[#2563eb] text-white border-amber-300/70 shadow-[0_8px_18px_-8px_rgba(245,158,11,0.8)]',
  staff:
    'bg-gradient-to-r from-sky-100 to-blue-100 text-[#1e3a8a] border-[#93b8ec]',
  member:
    'bg-gradient-to-r from-slate-100 to-[#f0f7ff] text-slate-600 border-[#cfe0f5]',
};

const MODERATOR_TIERS: Record<string, string> = {
  head_moderator: 'Head Moderator',
  senior_moderator: 'Senior Moderator',
  moderator: 'Moderator',
  junior_moderator: 'Junior Moderator',
};

const USER_ROLE_LABELS: Record<string, { label: string; family: AuthorStatusFamily }> = {
  trusted_member: { label: 'Trusted Member', family: 'member' },
  veteran_member: { label: 'Veteran Member', family: 'member' },
  premium: { label: 'Premium', family: 'premium' },
  elite_vip: { label: 'Elite VIP', family: 'premium' },
  content_creator: { label: 'Content Creator', family: 'staff' },
  event_organizer: { label: 'Event Organizer', family: 'staff' },
  support_staff: { label: 'Support Staff', family: 'staff' },
  system_bot: { label: 'System Bot', family: 'staff' },
  staff: { label: 'Staff', family: 'staff' },
  starter: { label: 'Starter', family: 'member' },
};

/** "elite_vip" / "elite-vip" → "Elite Vip"-style prettified label. */
export function prettifyRole(value: string): string {
  return value
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

const norm = (v?: string | null): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export function deriveAuthorStatus(
  authorRole?: string | null,
  authorUserRole?: string | null,
  authorUsername?: string | null,
): AuthorStatus | null {
  const role = norm(authorRole);
  const userRole = norm(authorUserRole);
  const username = typeof authorUsername === 'string' ? authorUsername.trim() : '';

  // Unknown / deleted author — no badge, never a fabricated status.
  if (!role && !userRole && !username) return null;

  const make = (label: string, family: AuthorStatusFamily): AuthorStatus => ({
    label,
    family,
    className: FAMILY_CLASS[family],
  });

  // Admin wins from either field.
  if (role === 'admin' || userRole === 'admin') return make('Admin', 'admin');

  // Moderation tier (display tier first so Head/Senior/Junior survive),
  // then the plain moderator auth role.
  if (MODERATOR_TIERS[userRole]) return make(MODERATOR_TIERS[userRole], 'moderator');
  if (role === 'moderator') return make('Moderator', 'moderator');
  if (MODERATOR_TIERS[role]) return make(MODERATOR_TIERS[role], 'moderator');

  // Real display tier; unknown tiers are prettified, never dropped.
  if (userRole && userRole !== 'user' && userRole !== 'member') {
    const known = USER_ROLE_LABELS[userRole];
    if (known) return make(known.label, known.family);
    return make(prettifyRole(userRole), 'member');
  }

  // No display tier but a non-plain auth role (e.g. staff) — show it.
  if (role && role !== 'user' && role !== 'member') {
    const known = USER_ROLE_LABELS[role];
    if (known) return make(known.label, known.family);
    return make(prettifyRole(role), 'member');
  }

  return make('Member', 'member');
}

/**
 * The separate ⭐ Premium chip only shows when the status badge does not
 * already say Premium / Elite VIP (no double premium labelling).
 */
export function shouldShowPremiumChip(
  status: AuthorStatus | null,
  authorIsPremium?: boolean,
): boolean {
  if (!authorIsPremium) return false;
  if (status && (status.label === 'Premium' || status.label === 'Elite VIP')) return false;
  return true;
}
