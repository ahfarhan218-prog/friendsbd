// Shout History paging (2026-12-23): page 1 shows the latest 50
// shouts, every following page shows 10. Shared math — the client
// mirror lives in utils/shoutPaging.ts; keep both in step (the
// harness checks they agree).
const FIRST_PAGE_SIZE = 50;
const PAGE_SIZE = 10;
const MAX_LIMIT = 50;

function clampPage(page) {
  const p = Math.floor(Number(page));
  return Number.isFinite(p) && p >= 1 ? p : 1;
}
function pageSize(page) {
  return clampPage(page) === 1 ? FIRST_PAGE_SIZE : PAGE_SIZE;
}
function pageOffset(page) {
  const p = clampPage(page);
  return p === 1 ? 0 : FIRST_PAGE_SIZE + (p - 2) * PAGE_SIZE;
}
function totalPages(total) {
  const t = Math.max(0, Math.floor(Number(total)) || 0);
  if (t <= FIRST_PAGE_SIZE) return 1;
  return 1 + Math.ceil((t - FIRST_PAGE_SIZE) / PAGE_SIZE);
}
// Generic limit/offset clamp for API callers that pass them directly.
function clampLimit(limit, fallback = PAGE_SIZE) {
  const n = Math.floor(Number(limit));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, MAX_LIMIT);
}
function clampOffset(offset) {
  const n = Math.floor(Number(offset));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// Resolve a request into { page, limit, offset, total, totalPages,
// hasMore } with the page clamped into range for the given total.
function resolvePaging({ page, limit, offset } = {}, total = 0) {
  const t = Math.max(0, Math.floor(Number(total)) || 0);
  const pages = totalPages(t);
  if (page !== undefined && page !== null && page !== '') {
    const p = Math.min(clampPage(page), pages);
    const lim = pageSize(p);
    const off = pageOffset(p);
    return { page: p, limit: lim, offset: off, total: t, totalPages: pages, hasMore: off + lim < t };
  }
  const lim = clampLimit(limit);
  const off = clampOffset(offset);
  return { page: null, limit: lim, offset: off, total: t, totalPages: pages, hasMore: off + lim < t };
}

module.exports = {
  FIRST_PAGE_SIZE, PAGE_SIZE, MAX_LIMIT,
  clampPage, pageSize, pageOffset, totalPages,
  clampLimit, clampOffset, resolvePaging,
};
