// XP badge titles — Level is gone (user rule 2026-12-14).
// Thresholds double (2x) starting at 300 XP. Keep in sync with
// server/utils/xpBadge.js.
export const XP_BADGES = [
  { threshold: 0, name: 'Newbie' },
  { threshold: 300, name: 'Member' },
  { threshold: 600, name: 'Active Member' },
  { threshold: 1200, name: 'Veteran' },
  { threshold: 2400, name: 'Regular' },
  { threshold: 4800, name: 'Senior Member' },
  { threshold: 9600, name: 'Pro Member' },
  { threshold: 19200, name: 'Expert' },
  { threshold: 38400, name: 'Star Member' },
  { threshold: 76800, name: 'Elite Star' },
  { threshold: 153600, name: 'Legend' },
  { threshold: 307200, name: 'Rich Kid' },
  { threshold: 614400, name: 'Grand Legend' },
] as const;

export interface XpBadgeInfo {
  index: number;
  name: string;
  threshold: number;
  nextName: string | null;
  nextThreshold: number | null;
  /** XP still needed for the next badge (0 at the top badge). */
  remaining: number;
  /** 0–100 progress from current threshold to the next (100 at top). */
  progress: number;
}

export function xpBadgeForPoints(points: number | null | undefined): XpBadgeInfo {
  const xp = Math.max(0, Number(points) || 0);
  let index = 0;
  for (let i = 0; i < XP_BADGES.length; i++) {
    if (xp >= XP_BADGES[i].threshold) index = i;
  }
  const current = XP_BADGES[index];
  const next = XP_BADGES[index + 1] || null;
  const progress = next
    ? Math.min(100, Math.max(0, ((xp - current.threshold) / (next.threshold - current.threshold)) * 100))
    : 100;
  return {
    index,
    name: current.name,
    threshold: current.threshold,
    nextName: next ? next.name : null,
    nextThreshold: next ? next.threshold : null,
    remaining: next ? Math.max(0, next.threshold - xp) : 0,
    progress,
  };
}

export const xpBadgeName = (points: number | null | undefined): string =>
  xpBadgeForPoints(points).name;
