// Total Online Time tile format (2026-12-13): lifetime seconds →
// "45m", "12h 30m", "3d 5h". Unknown (missing/non-numeric) renders
// "—", never a fake zero; a real stored 0 renders "0m".
export function formatTotalOnlineTime(seconds?: number | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMins = Math.floor(seconds / 60);
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  if (hours < 24) return `${hours}h ${totalMins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}
