// ── Membership (premium / staff) — ONE shared definition, server side ─────
// FIX-09 / FIX-10 (2026-12-04). Mirror of services/membership.ts — keep the
// two files in sync. See that file for the full history of the conflicting
// definitions this replaces.
//
//   PREMIUM — `isPremium === true` AND not expired. premiumExpiry missing /
//     null / 0 means "never expires" (legacy and seeded premium accounts,
//     which AdminPanel already displays as "expires never"). A present
//     expiry must be in the future.
//   STAFF — the AdminPanel role set, checked against BOTH `role` (the real
//     auth role) and `user_role` (the display tier). Either field holding
//     a staff tier makes the account staff.
const STAFF_ROLES = [
  'admin',
  'staff',
  'head_moderator',
  'senior_moderator',
  'moderator',
  'junior_moderator',
  'support_staff',
  'event_organizer',
  'system_bot',
];

function isStaffUser(u) {
  if (!u) return false;
  return STAFF_ROLES.includes(u.role) || STAFF_ROLES.includes(u.user_role);
}

// Mongo query matching isStaffUser() — both fields, either one staff.
function staffQuery() {
  return {
    $or: [
      { role: { $in: STAFF_ROLES } },
      { user_role: { $in: STAFF_ROLES } },
    ],
  };
}

function isPremiumActive(u, now = Date.now()) {
  if (!u) return false;
  // VIP day pass (site-features): premiumUntil in the future grants
  // premium on its own, even when isPremium is false.
  const until = u.premiumUntil;
  if (until !== undefined && until !== null && until !== 0) {
    const n = typeof until === 'number' ? until : Number(until);
    if (Number.isFinite(n) && n > now) return true;
  }
  if (u.isPremium !== true) return false;
  const exp = u.premiumExpiry;
  if (exp === undefined || exp === null || exp === 0) return true;
  const n = typeof exp === 'number' ? exp : Number(exp);
  if (!Number.isFinite(n) || n <= 0) return true;
  return n > now;
}

// Mongo query matching isPremiumActive() at `now` (epoch ms).
function premiumQuery(now = Date.now()) {
  return {
    $or: [
      { premiumUntil: { $gt: now } },
      {
        isPremium: true,
        $or: [
          { premiumExpiry: { $exists: false } },
          { premiumExpiry: null },
          { premiumExpiry: 0 },
          { premiumExpiry: { $gt: now } },
        ],
      },
    ],
  };
}

module.exports = { STAFF_ROLES, isStaffUser, staffQuery, isPremiumActive, premiumQuery };
