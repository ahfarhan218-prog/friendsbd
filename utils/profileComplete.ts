// Template-match profile helpers (2026-12-07): shared by Profile.tsx,
// UserProfile.tsx and ProfileFeatureCategories so the meter, the
// anniversary chip and the birthday countdown all agree on one source
// of truth. All values come from the real member record — never sample
// data (the preview's 67% / 486 hours / 23-day streak are mock numbers
// and must never be copied here).

export interface CompleteCheck { label: string; done: boolean; }

// Template's meter: Avatar, Cover, Bio, Birthday, Country, Social links.
export function profileCompleteChecks(p: any): CompleteCheck[] {
  return [
    { label: 'Avatar', done: !!p?.avatar },
    { label: 'Cover', done: !!p?.coverPhoto },
    { label: 'Bio', done: !!p?.bio },
    { label: 'Birthday', done: !!p?.dateOfBirth },
    { label: 'Country', done: !!p?.fromCountry },
    { label: 'Social links', done: Array.isArray(p?.socialLinks) && p.socialLinks.length > 0 },
  ];
}

export function profileCompletePct(p: any): number {
  const checks = profileCompleteChecks(p);
  return Math.round((checks.filter((c) => c.done).length / checks.length) * 100);
}

// Full years of membership from createdAt (epoch ms). 0 when unset.
export function membershipYears(createdAt: unknown): number {
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return 0;
  const joined = new Date(createdAt);
  const now = new Date();
  let years = now.getFullYear() - joined.getFullYear();
  const annivThisYear = new Date(now.getFullYear(), joined.getMonth(), joined.getDate()).getTime();
  if (now.getTime() < annivThisYear) years -= 1;
  return Math.max(0, years);
}

function daysUntilNext(month: number, day: number, now: Date): number {
  const thisYear = new Date(now.getFullYear(), month, day).getTime();
  const next = thisYear >= now.getTime() ? thisYear : new Date(now.getFullYear() + 1, month, day).getTime();
  return Math.ceil((next - now.getTime()) / 86400000);
}

// Birthday countdown tag for About Me — template wording: "⏳ N din baki".
// Null when no birthday is set (the row then shows the plain date only).
export function birthdayCountdownText(dateOfBirth: unknown, now: Date = new Date()): string | null {
  if (typeof dateOfBirth !== 'number' || !Number.isFinite(dateOfBirth)) return null;
  const dob = new Date(dateOfBirth);
  const days = daysUntilNext(dob.getMonth(), dob.getDate(), now);
  return days === 0 ? '🎂 Today!' : `⏳ ${days} day${days===1?'':'s'} left`;
}
