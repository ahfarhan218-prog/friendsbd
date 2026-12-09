// utils/isNewAccount.ts
// Fake-ID detection (2026-12-09): shared "new account" rule — an account
// counts as NEW while it was created within the last 7 days. Used by the
// NewBadge component on profile headers and member cards.
export const NEW_ACCOUNT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

function toMs(createdAt: number | string | Date): number {
  if (createdAt instanceof Date) return createdAt.getTime();
  if (typeof createdAt === 'number') {
    // A seconds-epoch timestamp (< 10^10) is normalised to milliseconds;
    // the app stores ms epochs everywhere else.
    return createdAt < 10_000_000_000 ? createdAt * 1000 : createdAt;
  }
  return Date.parse(createdAt);
}

export function isNewAccount(
  createdAt?: number | string | Date | null,
  now: number = Date.now()
): boolean {
  if (createdAt == null) return false;
  const ms = toMs(createdAt);
  if (!Number.isFinite(ms)) return false;
  const age = now - ms;
  return age >= 0 && age < NEW_ACCOUNT_WINDOW_MS;
}
