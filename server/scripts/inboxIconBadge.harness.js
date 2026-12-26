// Inbox icon unread badge (2026-12-26 user: "Msg asle Inbox Icon a
// dot or unread msg count hobe" — mobile Home top-right message icon
// had no badge). Every Inbox icon shows the same effective-unread
// count: Home header, desktop sidebar Inbox entry (+ collapsed dot),
// mobile Apps nav, Apps Center Inbox tile.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n); } };

const badge = read('components/InboxUnreadBadge.tsx');
const layout = read('components/Layout.tsx');
const home = read('pages/Home.tsx');
const apps = read('pages/Apps.tsx');
const mongo = read('services/mongoService.ts');
const notifs = read('server/routes/notifications.js');

// Shared single subscription, effective-unread source, socket+poll
ok('one shared store poller', badge.includes('ensureStore') && badge.includes('mongoService.listenNotificationCounts'));
ok('counts socket inbox:message + poll', mongo.includes("'notification:removed', 'inbox:message'") && mongo.includes('15000'));
ok('server unreadMsg effective helper', notifs.includes('total: unreadMsg } = await effectiveUnreadByConv'));
ok('pulse on arrival event', badge.includes('NEW_MESSAGE_ARRIVAL_EVENT') && badge.includes('pulse: storeState.pulse + 1'));
ok('no duplicate counts poller in Layout', !layout.includes('listenNotificationCounts'));
ok('no duplicate counts poller in Apps', !apps.includes('listenNotificationCounts'));
ok('layout uses shared hook', layout.includes('useNotificationCounts(user.id)'));
ok('home uses shared hook', home.includes('useNotificationCounts(activeUser?.id)'));
ok('apps uses shared hook', apps.includes('useNotificationCounts()'));

// Format: zero hidden, 99+ cap (simulation of the shipped rule)
const fmt = c => (!c || c <= 0 ? '' : c > 99 ? '99+' : String(c));
ok('zero hidden', fmt(0) === '' && badge.includes("if (!label) return null"));
ok('count shown', fmt(1) === '1' && fmt(9) === '9' && fmt(99) === '99');
ok('99+ cap', fmt(100) === '99+' && fmt(500) === '99+' && badge.includes("count > 99 ? '99+'"));
ok('aria label unread messages', badge.includes('unread message') && badge.includes('unreadMessagesLabel'));

// Surfaces
ok('home header badge on inbox icon', home.includes('InboxUnreadBadge count={unreadMsgs}')
  && home.includes('aria-label={unreadMessagesLabel(unreadMsgs)}'));
ok('desktop sidebar inbox entry + badge', layout.includes("navigate('/inbox')")
  && layout.includes('nav-label">Inbox') && layout.includes('formatUnreadBadge(unreadMsgs)'));
ok('collapsed sidebar dot', layout.includes('nav-badge-dot') && layout.includes('unreadMessagesLabel(unreadMsgs)'));
ok('mobile apps nav badge 99+ not 9+', layout.includes('mobile-badge') && !layout.includes("unreadMsgs > 9 ? '9+'"));
ok('apps tile badge capped + pulse', apps.includes("formatUnreadBadge(unreadMsgs) || '0'")
  && apps.includes("app.id === 'inbox' ? msgBadgePulse"));
ok('pulse animation class', badge.includes('fbd-badge-pulse') && layout.includes('fbd-badge-pulse'));

console.log(`inboxIconBadge: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
