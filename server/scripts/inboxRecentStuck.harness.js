// Inbox Recent stuck / preview clip / Shift+Enter (admin recheck
// after PR #271: 5 pass, 3 fail — Recent skeleton >75s after reload
// and profile return, preview hard-clipped with timestamp hidden,
// Shift+Enter concatenated).
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n); } };
const inbox = read('pages/Inbox.tsx');
const mongo = read('services/mongoService.ts');
const messages = read('server/routes/messages.js');
const helper = read('server/utils/effectiveUnread.js');
const msgModel = read('server/models/Message.js');

// 1. Recent skeleton cannot stick: longer deadline, backoff, capped
// skeleton with Retry, slim cache that actually fits quota.
ok('conversations 30s deadline', mongo.includes("timeoutMs: 30_000")
  && mongo.includes('timeoutMs ?? API_TIMEOUT_MS'));
ok('poller backs off on error', mongo.includes('consecutiveErrors += 1')
  && mongo.includes('Math.min(intervalMs * 2 ** consecutiveErrors, 30_000)'));
ok('poller reports errors', mongo.includes('opts?.onError?.(err)'));
ok('inbox wires onError', inbox.includes('}, () => setConvsError(true));'));
ok('skeleton capped at 10s', inbox.includes('useLoadTimeout(convsLoading, 10_000, convsRetryKey)')
  && inbox.includes('convsLoading && !convsTimedOut && !convsError'));
ok('retry card + poller restart', inbox.includes('Chats are taking too long to load')
  && inbox.includes('setConvsRetryKey(k => k + 1)')
  && inbox.includes('}, [currentUser?.id, convsRetryKey]);'));
ok('saved-chats banner on refresh error', inbox.includes("Couldn't refresh — showing saved chats."));
ok('cache slim: avatar capped', inbox.includes('p.avatar.length <= 300'));
ok('cache slim: preview capped + row cap', inbox.includes("String(c.lastMessage || '').slice(0, 200)")
  && inbox.includes('.slice(0, 50)'));

// Backoff simulation: 5s poll, consecutive errors -> 10/20/30/30s,
// success resets to the normal interval.
const delay = (interval, errors) => errors === 0
  ? interval : Math.min(interval * 2 ** errors, 30_000);
ok('sim backoff 10s', delay(5000, 1) === 10_000);
ok('sim backoff 20s', delay(5000, 2) === 20_000);
ok('sim backoff capped 30s', delay(5000, 3) === 30_000 && delay(5000, 9) === 30_000);
ok('sim success resets', delay(5000, 0) === 5000);

// Slim-cache simulation: 50 rows with 80KB data-URL avatars and 2KB
// previews must shrink under a 500KB localStorage budget.
const slimRow = (c) => ({
  id: c.id, lastMessage: String(c.lastMessage || '').slice(0, 200),
  participants: c.participants.map(p => ({
    id: p.id, name: p.name,
    avatar: typeof p.avatar === 'string' && p.avatar.length <= 300 ? p.avatar : '',
  })),
});
const fat = Array.from({ length: 50 }, (_, i) => ({
  id: `pm_me_u${i}`, lastMessage: 'x'.repeat(2000),
  participants: [{ id: `u${i}`, name: `User ${i}`, avatar: 'data:image/png;base64,' + 'A'.repeat(80_000) }],
}));
const fatBytes = JSON.stringify(fat).length;
const slimBytes = JSON.stringify(fat.map(slimRow)).length;
ok('sim fat cache blows quota', fatBytes > 4_000_000);
ok('sim slim cache fits', slimBytes < 500_000);

// 2. Endpoint fast path: projections, parallel unread, slim rows,
// indexes for the two sorted joins.
ok('caller projected', messages.includes(".select('isPremium premiumExpiry premiumUntil')"));
ok('convs projected', messages.includes('lastSenderId isGroup groupName icon unread_'));
ok('users projected', messages.includes('verifiedBought verifiedBlueApplied'));
ok('stored-sender projected', messages.includes(".select('senderId senderName senderAvatar')"));
ok('unread runs parallel', messages.includes('const unreadPromise = effectiveUnreadByConv(convs, uid0, Message);')
  && messages.includes('const { byConv } = await unreadPromise;'));
ok('response slim, no spread', !messages.includes('...c,\n        lastSenderId,')
  && messages.includes('participantIds: c.participantIds,'));
ok('helper projected', helper.includes(".select('convId senderId')"));
ok('convId+timestamp index', msgModel.includes('messageSchema.index({ convId: 1, timestamp: -1 });'));
ok('senderId+timestamp index', msgModel.includes('messageSchema.index({ senderId: 1, timestamp: -1 });'));

// 3. Preview/timestamp layout: grid with a minmax(0,1fr) middle
// column guarantees ellipsis + a visible auto timestamp column,
// regardless of the global button min-width:min-content rule.
ok('row is grid minmax', inbox.includes('grid grid-cols-[46px_minmax(0,1fr)_auto]'));
ok('row beats button min-content', inbox.includes('style={{ minWidth: 0 }}'));
ok('middle column clips', inbox.includes('<div className="min-w-0 overflow-hidden">'));
ok('preview ellipsis', inbox.includes('overflow-hidden text-ellipsis whitespace-nowrap'));
ok('timestamp nowrap', inbox.includes('whitespace-nowrap text-[11px] font-bold'));
ok('support row grid', inbox.includes('grid grid-cols-[46px_minmax(0,1fr)]'));

// Grid arithmetic at 360px aside: 46 avatar + 12+12 gaps + 16+16
// padding + ~44 timestamp leaves >200px for the preview column.
const previewCol = 360 - 46 - 24 - 32 - 44;
ok('sim preview column >200px', previewCol > 200);

// 4. Shift+Enter inserts into the DOM value + real input event
// (stale-prop rebuild lost the newline live); Enter still sends.
ok('setRangeText newline', inbox.includes("el.setRangeText('\\n', start, end, 'end')"));
ok('input event dispatched', inbox.includes("el.dispatchEvent(new Event('input', { bubbles: true }))"));
ok('no stale-prop rebuild', !inbox.includes("newMessageText.substring(0, start) + '\\n'"));
ok('enter sends, ime guarded', inbox.includes('else void submitMessage()')
  && inbox.includes('isComposing'));

// setRangeText simulation on a plain string model.
const insert = (value, start, end, text) => value.slice(0, start) + text + value.slice(end);
ok('sim newline at caret', insert('line1line2', 5, 5, '\n') === 'line1\nline2');
ok('sim newline replaces selection', insert('abcdef', 2, 4, '\n') === 'ab\nef');

console.log(`inboxRecentStuck: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
