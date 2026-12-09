// System Admin account identity — Admin ID gating (2026-12-10).
//
// The seeded System Admin account (@admin, User #10) is identified by its
// stable internal id — the same id the server itself uses
// (server/routes/auth.js: `const adminId = 'admin_user'`, and the seed in
// server/index.js). Never match on the display name: names can change, the
// id cannot. Other admins (e.g. Shahriar, User #11) keep their own id and
// are NOT matched here — only the System Admin account's serial number is
// hidden, never any other member's.
export function isSystemAdminAccount(
  profile: { id?: unknown } | null | undefined,
): boolean {
  return !!profile && profile.id === 'admin_user';
}
