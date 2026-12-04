// ── Shout / activity timestamps — ONE formatter ─────────────────────────────
// FIX-13 (2026-12-04): every admin shout timestamp read "Just now".
// Root cause: `Shout.time` is a display string frozen at creation — the
// client posts `time: 'Just now'` and the server stored it verbatim, so
// the Admin panel (which rendered `shout.time`) showed "Just now" for
// shouts hours/days old. The real time was always in `timestamp`
// (epoch ms), it just was never rendered.
//
// Rule (per the fix list): under an hour, a relative label ("Just now",
// "Xm ago"); from the first hour on, a real date/time. The label is
// always DERIVED from `timestamp` at render/poll time — never read from
// the stored `time` string — so it stays correct as a shout ages.
// mongoService.listenShouts normalises `time` through this on every poll.
export function formatShoutTime(timestamp?: number | null, now: number = Date.now()): string {
  if (!timestamp || typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return '—';
  const diffMs = now - timestamp;
  if (diffMs < 0) return formatShoutDateTime(timestamp);
  const s = Math.floor(diffMs / 1000);
  if (s < 60) return 'Just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return formatShoutDateTime(timestamp);
}

// "4 Dec, 2:30 PM" — with the year when it is not the current year.
export function formatShoutDateTime(timestamp?: number | null): string {
  if (!timestamp || typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return '—';
  const d = new Date(timestamp);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  if (new Date().getFullYear() !== d.getFullYear()) opts.year = 'numeric';
  return d.toLocaleString([], opts);
}
