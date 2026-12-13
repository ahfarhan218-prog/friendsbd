// XP badge titles — Level is gone (user rule 2026-12-14).
// Thresholds double (2x) starting at 300 XP. Keep in sync with
// utils/xpBadge.ts (client).
const XP_BADGES = [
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
];

function xpBadgeForPoints(points) {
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

const xpBadgeName = (points) => xpBadgeForPoints(points).name;

module.exports = { XP_BADGES, xpBadgeForPoints, xpBadgeName };
