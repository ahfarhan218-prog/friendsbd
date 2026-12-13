// Serial User ID display (2026-12-13): the member-facing User ID is the
// numeric serial (`userId`, e.g. #13), never the internal string `id`
// (DB key / URL identifier). A missing or malformed serial is unknown
// and renders as an em dash — it must never fall back to the internal id.
export function formatSerialUserId(serial: unknown): string {
  const n = Number(serial);
  return Number.isInteger(n) && n > 0 ? `#${n}` : '—';
}
