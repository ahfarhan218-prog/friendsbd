// ── Membership (premium / staff) — ONE shared definition ───────────────────
// FIX-09 / FIX-10 (2026-12-04): premium and staff were each defined several
// different ways, so the same account counted differently per page:
//
//   PREMIUM — three definitions:
//     • Stats + Admin counts + GET /users/premium: `isPremium === true`
//       (flag only) → 4 premium at exploration (admin, smsumon, taaj, mahim).
//     • Profile / UserProfile: `isPremium && premiumExpiry && expiry > now`
//       → 0, because the seeded premium accounts have NO premiumExpiry.
//     • ManageUser: flag only again.
//   STAFF — three definitions:
//     • Stats API: role in {admin, moderator} OR user_role in {admin, staff}.
//     • AdminPanel: STAFF_ROLES checked against `user_role || role` — the
//       `||` meant a truthy user_role (default 'user') hid `role` entirely,
//       so an admin whose user_role was still 'user' did NOT count.
//     • Home / Members / Profile: `role` only — a head_moderator whose
//       server role is still 'user' did NOT count.
//   Home's "Staff" tile also showed staff ONLINE only, while Admin/Stats
//   showed TOTAL staff, under the same bare "Staff" label (1 vs 2 at
//   exploration: the admin was online, shahriar was not).
//
// The ONE rule below (mirrored server-side in server/utils/membership.js —
// keep the two files in sync) is now used by every count, filter, badge
// and broadcast audience:
//
//   PREMIUM — `isPremium === true` AND the premium has not expired:
//     premiumExpiry missing / null / 0 means "never expires" (legacy and
//     seeded premium, which AdminPanel itself already displays as
//     "expires never"). A present expiry must be in the future. Clients
//     that only see the public projection (GET /users for non-admins)
//     never receive premiumExpiry, so a missing expiry MUST count as
//     active — otherwise those pages could never show a premium badge.
//   STAFF — the AdminPanel role set, checked against BOTH fields:
//     role in {admin, moderator} OR user_role in STAFF_ROLES. `role` is
//     the server's real auth role (admin/moderator/user); `user_role` is
//     the display tier (head_moderator, senior_moderator, …). Either one
//     being a staff tier makes the account staff — the old `||` fallback
//     and the old role-only checks both dropped real staff.
export const STAFF_ROLES = [
  'admin',
  'staff',
  'head_moderator',
  'senior_moderator',
  'moderator',
  'junior_moderator',
  'support_staff',
  'event_organizer',
  'system_bot',
] as const;

// The AdminPanel set, plus the legacy generic 'staff' tier (a valid
// user_role enum value that Stats and UserProfile already counted).
export function isStaffUser(u: { role?: string; user_role?: string } | any): boolean {
  if (!u) return false;
  const role = (u as any).role;
  const tier = (u as any).user_role;
  return (
    (STAFF_ROLES as readonly string[]).includes(role) ||
    (STAFF_ROLES as readonly string[]).includes(tier)
  );
}

// Premium is active when the flag is set and the premium has not expired.
// A missing/zero expiry means "never expires" — see the header.
export function isPremiumActive(
  u: { isPremium?: boolean; premiumExpiry?: number | null } | any,
  now: number = Date.now()
): boolean {
  if (!u || (u as any).isPremium !== true) return false;
  const exp = (u as any).premiumExpiry;
  if (exp === undefined || exp === null || exp === 0) return true;
  const n = typeof exp === 'number' ? exp : Number(exp);
  if (!Number.isFinite(n) || n <= 0) return true;
  return n > now;
}

// True only when the flag is set AND a present expiry is already past.
// (Flag set with no expiry is never "expired".)
export function isPremiumExpired(
  u: { isPremium?: boolean; premiumExpiry?: number | null } | any,
  now: number = Date.now()
): boolean {
  if (!u || (u as any).isPremium !== true) return false;
  const exp = (u as any).premiumExpiry;
  if (exp === undefined || exp === null || exp === 0) return false;
  const n = typeof exp === 'number' ? exp : Number(exp);
  return Number.isFinite(n) && n > 0 && n <= now;
}
