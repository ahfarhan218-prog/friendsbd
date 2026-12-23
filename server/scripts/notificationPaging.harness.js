// Notification paging harness (2026-12-23): full history reachable,
// first page 50, following pages 10 each.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const paging = require('../utils/notificationPaging');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}

// 50/10/10 offset math
check('page1 size 50 offset 0', paging.pageSize(1) === 50 && paging.pageOffset(1) === 0);
check('page2 size 10 offset 50', paging.pageSize(2) === 10 && paging.pageOffset(2) === 50);
check('page3 offset 60', paging.pageOffset(3) === 60);
check('total 0/50 -> 1 page', paging.totalPages(0) === 1 && paging.totalPages(50) === 1);
check('total 51/60 -> 2 pages', paging.totalPages(51) === 2 && paging.totalPages(60) === 2);
check('total 123 -> 9 pages', paging.totalPages(123) === 9);
const last = paging.resolvePaging({ page: 9 }, 123);
check('last page partial 3 left, no hasMore', last.offset === 120 && 123 - last.offset === 3 && last.hasMore === false);
check('page beyond end clamps', paging.resolvePaging({ page: 99 }, 123).page === 9);
check('bad page clamps to 1', paging.resolvePaging({ page: 'x' }, 10).page === 1);
check('every notification reachable', (() => {
  const total = 237; let covered = 0;
  for (let p = 1; p <= paging.totalPages(total); p++) {
    covered += Math.min(paging.pageSize(p), total - paging.pageOffset(p));
  }
  return covered === total;
})());
// Generic limit/offset mode
const gen = paging.resolvePaging({ limit: 999, offset: 20 }, 80);
check('generic limit clamped 50, offset kept', gen.limit === 50 && gen.offset === 20 && gen.hasMore === true);

// Category partition + search match
const allTypes = Object.values(paging.CATEGORY_TYPES).flat();
check('categories partition, no duplicates', new Set(allTypes).size === allTypes.length);
check('unread filter match', paging.buildMatch('u1', 'UNREAD', '').isRead === false);
check('mentions types', JSON.stringify(paging.buildMatch('u1', 'MENTIONS', '').type.$in) === JSON.stringify(['MENTION', 'REPLY']));
check('search regex escaped', paging.buildMatch('u1', 'ALL', 'a.b').$or[0].message.$regex === 'a\\.b');
check('unknown filter -> ALL', !paging.buildMatch('u1', 'NOPE', '').type);
check('paged request detection', paging.isPagedRequest({ page: '2' }) && !paging.isPagedRequest({}));

// Server wiring
const route = fs.readFileSync(path.join(root, 'server/routes/notifications.js'), 'utf8');
check('legacy no-params array limit 60 kept', route.includes('if (!paging.isPagedRequest(req.query))') && route.includes('.limit(60)'));
check('paged returns total/totalPages/counts/overall', route.includes('totalPages: p.totalPages') && route.includes('counts,') && route.includes('overall:'));
check('counts over full history', route.includes("Notification.countDocuments({ userId, isRead: false })"));
check('stable sort + skip/limit', route.includes('.sort({ timestamp: -1, id: -1 })') && route.includes('.skip(p.offset).limit(p.limit)'));
check('mark-all full history', route.includes('all === true') && route.includes('{ userId: req.params.userId, isRead: false }'));

// Client wiring
const page = fs.readFileSync(path.join(root, 'pages/Notifications.tsx'), 'utf8');
const svc = fs.readFileSync(path.join(root, 'services/mongoService.ts'), 'utf8');
check('client fetches paged endpoint', svc.includes('fetchNotificationsPage') && page.includes('fetchNotificationsPage(userId'));
check('pager Prev/Next + numbers', page.includes('← Prev') && page.includes('Next →') && page.includes('pageWindow(page, totalPages)'));
check('live poll page1 only', page.includes('if (cur.page !== 1) return;'));
check('filter/search reset page 1', page.includes("setFilter(f.key); setPage(1);") && page.includes('setSearchQuery(e.target.value); setPage(1);'));
check('mark all sends full-history', page.includes('markAllNotificationsRead(userId)') && svc.includes('{ all: true }'));
check('range footer 50/10 aware', page.includes('50 + (page - 2) * 10 + 1'));

console.log(`\nnotificationPaging: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
