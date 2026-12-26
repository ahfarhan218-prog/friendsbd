// Inbox live-check findings (2026-12-26, desktop 1920; phone viewport
// could not be set in browser — mobile proof still owed):
// 1 unread badge race nav1 vs Unread tab0, 2 Shift+Enter concatenated,
// 3 pinned-only ~1min before RECENT, 4 previews clipped/timestamps hidden.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n); } };
const inbox = read('pages/Inbox.tsx');
const mongo = read('services/mongoService.ts');
const messages = read('server/routes/messages.js');
const notifs = read('server/routes/notifications.js');
const helper = read('server/utils/effectiveUnread.js');

// 1. One effective-unread source everywhere
ok('helper zeroes own-last', helper.includes('lastSenderId === uid ? 0'));
ok('helper derives legacy sender', helper.includes('latestSender[m.convId]'));
ok('list uses helper', messages.includes('effectiveUnreadByConv(convs, uid0, Message)'));
ok('count endpoint uses helper', messages.includes('total: count } = await effectiveUnreadByConv'));
ok('nav counts use helper not MESSAGE notifs', notifs.includes('total: unreadMsg } = await effectiveUnreadByConv')
  && !notifs.includes("type: 'MESSAGE' })"));
ok('counts refresh on inbox:message', mongo.includes("'notification:removed', 'inbox:message'"));
ok('conversations refresh on inbox:message', mongo.includes("{ socketEvents: ['inbox:message'], onError }"));
ok('pinned in unread filter', inbox.includes("pmFilter === 'unread' && effectiveUnread(chatgirlConv) > 0"));

// Helper simulation: own-last stale counter 0, incoming counts, legacy derived
const sim = (convs, uid, latest) => convs.reduce((t, c) => {
  const sender = c.lastSenderId || latest[c.id] || null;
  return t + (sender === uid ? 0 : (c[`unread_${uid}`] || 0));
}, 0);
ok('sim own-last zero', sim([{ id: 'a', lastSenderId: 'me', unread_me: 1 }], 'me', {}) === 0);
ok('sim incoming counts', sim([{ id: 'a', lastSenderId: 'bot_chatgirl', unread_me: 1 }], 'me', {}) === 1);
ok('sim legacy derived own', sim([{ id: 'a', unread_me: 2 }], 'me', { a: 'me' }) === 0);
ok('sim legacy derived incoming', sim([{ id: 'a', unread_me: 2 }], 'me', { a: 'x' }) === 2);

// 2. Shift+Enter explicit newline, Enter sends, IME guarded
ok('shift newline at caret', inbox.includes("if (e.shiftKey)") && inbox.includes("el.setRangeText('\\n', start, end, 'end')"));
ok('caret restored after newline', inbox.includes("new Event('input', { bubbles: true })"));
ok('enter sends', inbox.includes('else void submitMessage()'));
ok('ime composing guarded', inbox.includes('isComposing'));

// 3. No pinned-only minute: poller decoupled from allUsers + skeleton
ok('allUsers via ref in sync', inbox.includes('allUsersRef.current.find'));
ok('sync effect not dependent on allUsers', inbox.includes('}, [currentUser?.id, convsRetryKey]);')
  && !inbox.includes('}, [currentUser?.id, allUsers]);'));
ok('convs loading state', inbox.includes('convsLoading') && inbox.includes('setConvsLoading(false)'));
ok('recent skeleton shown', inbox.includes('Loading conversations'));
ok('cache paint skips skeleton', inbox.includes('if (own.length) setConvsLoading(false)'));

// 4. Row truncation / timestamp guards
ok('row overflow hidden min-w-0', inbox.includes('grid grid-cols-[46px_minmax(0,1fr)_auto]'));
ok('preview ellipsis nowrap', inbox.includes('overflow-hidden text-ellipsis whitespace-nowrap'));
ok('timestamp nowrap shrink column', inbox.includes('whitespace-nowrap text-[11px] font-bold')
  && inbox.includes('shrink-0 flex flex-col items-end'));
ok('aside/list overflow-x hidden', inbox.includes('overflow-x-hidden no-scrollbar'));

console.log(`inboxMobileLiveCheck: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
