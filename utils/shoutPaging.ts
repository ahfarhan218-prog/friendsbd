// Shout History paging (2026-12-23): page 1 shows the latest 50
// shouts, every following page shows 10. Client mirror of
// server/utils/shoutPaging.js — keep both in step (harness-checked).
export const FIRST_PAGE_SIZE = 50;
export const PAGE_SIZE = 10;

export function clampPage(page: unknown): number {
  const p = Math.floor(Number(page));
  return Number.isFinite(p) && p >= 1 ? p : 1;
}
export function pageSize(page: number): number {
  return clampPage(page) === 1 ? FIRST_PAGE_SIZE : PAGE_SIZE;
}
export function pageOffset(page: number): number {
  const p = clampPage(page);
  return p === 1 ? 0 : FIRST_PAGE_SIZE + (p - 2) * PAGE_SIZE;
}
export function totalPages(total: number): number {
  const t = Math.max(0, Math.floor(Number(total)) || 0);
  if (t <= FIRST_PAGE_SIZE) return 1;
  return 1 + Math.ceil((t - FIRST_PAGE_SIZE) / PAGE_SIZE);
}
// Page-number window for the pager: always 1, last, and current ±1,
// with '…' gaps. Small totals list every page.
export function pageWindow(page: number, pages: number): (number | '…')[] {
  const p = Math.min(clampPage(page), Math.max(1, pages));
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const keep = new Set([1, pages, p - 1, p, p + 1].filter(n => n >= 1 && n <= pages));
  const out: (number | '…')[] = [];
  let prev = 0;
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (prev && n - prev > 1) out.push('…');
    out.push(n);
    prev = n;
  }
  return out;
}
