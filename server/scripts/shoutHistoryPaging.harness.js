// Shout History paging harness (2026-12-23): page 1 = 50 shouts,
// every following page = 10, all older shouts reachable.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const paging = require('../utils/shoutPaging');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}

// Offset math 50/10/10…
check('page1 size 50 offset 0', paging.pageSize(1) === 50 && paging.pageOffset(1) === 0);
check('page2 size 10 offset 50', paging.pageSize(2) === 10 && paging.pageOffset(2) === 50);
check('page3 size 10 offset 60', paging.pageSize(3) === 10 && paging.pageOffset(3) === 60);
check('page11 offset 140', paging.pageOffset(11) === 140);
check('bad page clamps to 1', paging.clampPage(0) === 1 && paging.clampPage('x') === 1 && paging.clampPage(-4) === 1);

// Total pages + last page partial
check('total 0 -> 1 page', paging.totalPages(0) === 1);
check('total 50 -> 1 page', paging.totalPages(50) === 1);
check('total 51 -> 2 pages', paging.totalPages(51) === 2);
check('total 60 -> 2 pages', paging.totalPages(60) === 2);
check('total 61 -> 3 pages', paging.totalPages(61) === 3);
check('total 123 -> 9 pages (50 + 7x10 + 3)', paging.totalPages(123) === 9);
const last = paging.resolvePaging({ page: 9 }, 123);
check('last page partial: offset 120, 3 left, no hasMore',
  last.offset === 120 && last.limit === 10 && 123 - last.offset === 3 && last.hasMore === false);
const p2 = paging.resolvePaging({ page: 2 }, 123);
check('page2 hasMore', p2.hasMore === true && p2.totalPages === 9 && p2.page === 2);
check('page beyond end clamps to last', paging.resolvePaging({ page: 99 }, 123).page === 9);
check('every shout reachable: pages tile the total', (() => {
  const total = 237; const pages = paging.totalPages(total); let covered = 0;
  for (let p = 1; p <= pages; p++) covered += Math.min(paging.pageSize(p), total - paging.pageOffset(p));
  return covered === total;
})());

// API limit/offset clamp
check('limit clamp max 50', paging.clampLimit(500) === 50);
check('limit clamp min/fallback', paging.clampLimit(0) === 10 && paging.clampLimit('x') === 10 && paging.clampLimit(7) === 7);
check('offset clamp', paging.clampOffset(-5) === 0 && paging.clampOffset('x') === 0 && paging.clampOffset(42) === 42);
const generic = paging.resolvePaging({ limit: 999, offset: -1 }, 80);
check('generic limit/offset resolved clamped', generic.limit === 50 && generic.offset === 0 && generic.hasMore === true);

// Client mirror agrees (constants in utils/shoutPaging.ts)
const client = fs.readFileSync(path.join(root, 'utils/shoutPaging.ts'), 'utf8');
check('client FIRST_PAGE_SIZE 50 / PAGE_SIZE 10',
  /FIRST_PAGE_SIZE = 50/.test(client) && /PAGE_SIZE = 10/.test(client));
check('client offset math mirrors server',
  client.includes('FIRST_PAGE_SIZE + (p - 2) * PAGE_SIZE'));

// Server route wiring
const route = fs.readFileSync(path.join(root, 'server/routes/shouts.js'), 'utf8');
check('paged mode returns total/totalPages/hasMore/counts',
  route.includes('totalPages: paging.totalPages') && route.includes('hasMore: paging.hasMore') && route.includes('counts'));
check('pending excluded + blocked excluded in paged match',
  route.includes("status: { $ne: 'pending' }") && route.includes('$nin: [...hidden]'));
check('stable order boosted/timestamp/id + skip/limit',
  route.includes("{ $sort: { _boosted: -1, timestamp: -1, id: -1 } }")
  && route.includes('{ $skip: paging.offset }') && route.includes('{ $limit: paging.limit }'));
check('filter + search server-side',
  route.includes("filter === 'mine'") && route.includes("filter === 'pinned'") && route.includes("filter === 'quiz'") && route.includes('req.query.q'));
check('legacy no-params feed unchanged (array, slice 50)',
  route.includes('if (!paged)') && route.includes('.slice(0, 50)'));
check('anonAuthorId stripped from feed rows', route.includes('anonAuthorId: undefined'));

// Client wiring
const page = fs.readFileSync(path.join(root, 'pages/ShoutHistory.tsx'), 'utf8');
check('page from URL ?page=', page.includes("clampPage(searchParams.get('page'))"));
check('pager Prev/Next + page numbers 44px',
  page.includes('← Prev') && page.includes('Next →') && page.includes('pageWindow(page, pageCount)')
  && page.includes('min-h-[44px] min-w-[44px]'));
check('Most Loved page 1 only', page.includes('{page === 1 && <TopReactedShoutCard'));
check('live poll page1/all/no-search only',
  page.includes("if (page !== 1 || filter !== 'all' || debouncedQuery) return;"));
check('filter/search reset to page 1',
  page.includes("setFilter(f.id); if (page !== 1) goPage(1);")
  && page.includes('setSearchQuery(e.target.value); if (page !== 1) goPage(1);'));
check('loading + error retry states', page.includes('Loading page {page}') && page.includes('Could not load shouts.'));
check('scroll top on page change', page.includes("window.scrollTo({ top: 0, behavior: 'smooth' })"));
const svc = fs.readFileSync(path.join(root, 'services/mongoService.ts'), 'utf8');
check('getShoutsPage service', svc.includes('getShoutsPage') && svc.includes("paged: '1'"));

console.log(`\nshoutHistoryPaging harness: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
