// Full notification history paging (2026-12-23): every notification is
// reachable, 10 per page. Pure helpers so the harness can test the math
// and the category/search match without a database.
const FIRST_PAGE_SIZE = 50;
const PAGE_SIZE = 10;
const MAX_LIMIT = 50;

// Category partition: every known type in exactly one category
// (UNREAD is a cross-cutting state filter, not a category).
const CATEGORY_TYPES = {
  MENTIONS: ['MENTION', 'REPLY'],
  SOCIAL: ['LIKE', 'REACTION', 'FRIEND_REQ', 'MESSAGE', 'FOLLOW', 'GIFT', 'TAG'],
  GAMES: ['GAME_ALERT', 'DUEL'],
  REWARDS: ['REWARD', 'LEVEL_UP'],
  SYSTEM: ['SYSTEM', 'LOGIN_ALERT', 'WELCOME', 'MASS', 'VERIFICATION', 'KEYWORD_ALERT'],
};
const FILTERS = ['ALL', 'UNREAD', ...Object.keys(CATEGORY_TYPES)];

function clampPage(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
function clampLimit(v) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1) return PAGE_SIZE;
  return Math.min(n, MAX_LIMIT);
}
function pageSize(page) { return clampPage(page) === 1 ? FIRST_PAGE_SIZE : PAGE_SIZE; }
function pageOffset(page) {
  const p = clampPage(page);
  return p === 1 ? 0 : FIRST_PAGE_SIZE + (p - 2) * PAGE_SIZE;
}
function totalPages(total) {
  if (!total || total <= FIRST_PAGE_SIZE) return 1;
  return 1 + Math.ceil((total - FIRST_PAGE_SIZE) / PAGE_SIZE);
}
function clampOffset(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function resolvePaging(query, total) {
  query = query || {};
  // Generic limit/offset mode (explicit offset): uniform pages.
  if (query.offset !== undefined) {
    const limit = clampLimit(query.limit);
    const offset = Math.min(clampOffset(query.offset), Math.max(0, total - 1));
    const pages = Math.max(1, Math.ceil((total || 0) / limit));
    return { page: Math.floor(offset / limit) + 1, limit, offset, total, totalPages: pages, hasMore: offset + limit < total };
  }
  // Page mode: first page 50, following pages 10 each.
  const pages = totalPages(total);
  const page = Math.min(clampPage(query.page), pages);
  const limit = pageSize(page);
  const offset = pageOffset(page);
  return { page, limit, offset, total, totalPages: pages, hasMore: offset + limit < total };
}
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
// Mongo match for one user + optional filter category + search text.
function buildMatch(userId, filter, q) {
  const match = { userId };
  const f = FILTERS.includes(filter) ? filter : 'ALL';
  if (f === 'UNREAD') match.isRead = false;
  else if (CATEGORY_TYPES[f]) match.type = { $in: CATEGORY_TYPES[f] };
  const query = typeof q === 'string' ? q.trim() : '';
  if (query) {
    const rx = { $regex: escapeRegExp(query), $options: 'i' };
    match.$or = [{ message: rx }, { senderName: rx }];
  }
  return match;
}
// Search-scoped match (no category) — filter-tab counts are computed
// over this so they always agree with the searched list.
function buildSearchMatch(userId, q) {
  return buildMatch(userId, 'ALL', q);
}
function isPagedRequest(query) {
  if (!query) return false;
  return ['page', 'limit', 'offset', 'filter', 'q'].some(k => query[k] !== undefined);
}

module.exports = {
  FIRST_PAGE_SIZE, PAGE_SIZE, MAX_LIMIT, CATEGORY_TYPES, FILTERS,
  clampPage, clampLimit, clampOffset, pageSize, pageOffset, totalPages, resolvePaging,
  escapeRegExp, buildMatch, buildSearchMatch, isPagedRequest,
};
