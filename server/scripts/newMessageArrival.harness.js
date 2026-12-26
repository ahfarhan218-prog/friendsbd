// New-message arrival toast (2026-12-26): modern grouped toast,
// old circular popup + old MESSAGE toast removed, quick reply,
// system navy variant, badge pulse, row highlight, thread pill.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const exists = f => fs.existsSync(path.join(root, f));
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };

const { stripBBCode, arrivalPreview, buildInboxArrival } = require('../utils/inboxArrival');

// Server payload contract (real util)
ok('bbcode stripped preview', stripBBCode('[b]Hello[/b] [rules]Site Rules[/rules]') === 'Hello Site Rules');
ok('helpown preview label', stripBBCode('Open help [helpown]') === 'Open help 🎧 Support');
ok('encrypted preview hides text', arrivalPreview({ text: 'cipher', isEncrypted: true }) === '🔒 Encrypted message');
ok('photo attachment label', arrivalPreview({ attachment: { mimeType: 'image/png', originalName: 'a.png' }, text: 'hi' }) === '📷 Photo · hi');
ok('file attachment label', arrivalPreview({ attachmentName: 'doc.pdf', attachmentType: 'application/pdf' }) === '📎 doc.pdf');
const member = buildInboxArrival({
  messageId: 'm1', sender: { id: 'u2', name: 'Robin', avatar: 'a.png', verifiedBlueApplied: true, lastInteractionAt: Date.now() },
  convId: 'pm_u1_u2', timestamp: 123, text: '[b]Assalamu alaikum[/b]',
});
ok('member payload identity tick presence', member.senderName === 'Robin' && member.senderTick === 'blue' && member.senderPresence === 'online' && member.preview === 'Assalamu alaikum' && !member.isSystem);
const support = buildInboxArrival({
  messageId: 'm2', senderId: 'bot_chatgirl', senderName: 'Support', convId: 'pm_bot_u1',
  text: 'Support replied [helpown]', systemKind: 'support', actionLink: '/support?tab=mine&ticket=sup_1', ticketId: 'sup_1',
});
ok('support payload navy routing', support.isSystem && support.systemKind === 'support' && support.senderPresence === 'online' && support.actionLink.includes('ticket=sup_1') && support.preview.includes('🎧 Support'));

// Old toast removal — exactly what was removed
ok('old circular popup file deleted', !exists('components/InboxCircularPopup.tsx'));
const layout = read('components/Layout.tsx');
ok('layout uses new arrival toast', layout.includes("import NewMessageArrivalToast") && layout.includes('<NewMessageArrivalToast'));
ok('layout no circular popup', !layout.includes('InboxCircularPopup'));
ok('layout suppresses MESSAGE old toast', layout.includes("notif.type === 'MESSAGE'"));
const toast = read('components/NotificationToast.tsx');
ok('generic toast ignores MESSAGE', toast.includes("type === 'MESSAGE'") && toast.includes('NewMessageArrivalToast'));
ok('old blue banner style gone', !toast.includes('bg-blue-300') && !toast.includes('rounded-[2rem]') && toast.includes('rounded-[20px]'));
ok('success error toast api kept', toast.includes('export const triggerToast') && toast.includes('friends-bd-toast'));

// Arrival toast behavior
const arrival = read('components/NewMessageArrivalToast.tsx');
const logic = read('utils/newMessageArrival.ts');
ok('grouped stack max 3', logic.includes('groupArrival') && arrival.includes('groupArrival(prev, arrival, 3)'));
ok('dedupe by message id', logic.includes('arrivalDedupeKey') && arrival.includes('seenRef'));
ok('own message no toast', logic.includes('senderId === currentUserId'));
ok('active thread no redundant toast', logic.includes('shouldShowArrivalToast') && logic.includes('activeConvId === arrival.convId'));
ok('avatar presence tick preview time unread', arrival.includes('<Avatar') && arrival.includes('senderPresence') && arrival.includes('<VerifiedTick') && arrival.includes('group.preview') && arrival.includes('arrivalTimeLabel') && arrival.includes('unread'));
ok('quick reply view dismiss', arrival.includes('↩ Reply') && arrival.includes('>View</button>') && arrival.includes('Dismiss message notification'));
ok('dismiss does not mark read', !arrival.includes('markMessageRead') && !arrival.includes('unread_'));
ok('auto hide progress pause', arrival.includes('AUTO_HIDE_MS') && arrival.includes('fbd-arrival-progress') && arrival.includes('animationPlayState'));
ok('system navy variant', arrival.includes("bg-[#1e3a8a]") && arrival.includes("systemKind === 'support'") && arrival.includes('🎧'));
ok('mobile top pc corner', arrival.includes('top-[76px]') && arrival.includes('sm:bottom-5') && arrival.includes('sm:w-[380px]'));
ok('sound setting + mute + vibrate', arrival.includes('soundEffects') && arrival.includes('inbox_popup_muted') && arrival.includes('navigator.vibrate'));
ok('quick reply encrypted parity', arrival.includes('encryptMessage') && arrival.includes('e2ePublicKey') && arrival.includes('msg_display_'));
ok('quick reply support ticket endpoint', arrival.includes('/support/tickets/') && arrival.includes('/reply'));
ok('view exact thread deep link', arrival.includes('&conv=') && arrival.includes('group.actionLink'));

// Badge / row / thread
ok('badge pulse once event', read('components/InboxUnreadBadge.tsx').includes('NEW_MESSAGE_ARRIVAL_EVENT') && layout.includes('fbd-badge-pulse') && layout.includes('msgBadgePulse'));
const inbox = read('pages/Inbox.tsx');
ok('row highlight unread bump', inbox.includes('highlightConvId') && inbox.includes('unreadCount: (c.unreadCount || 0) + 1') && inbox.includes('data-conv-id'));
ok('active thread registry', inbox.includes('setActiveInboxConvId(activeChat?.id'));
ok('exact conv deep link', inbox.includes("searchParams.get('conv')"));
ok('incoming bubble animation', inbox.includes('fbd-incoming') && inbox.includes('freshIncomingId'));
ok('new message pill', inbox.includes('New message') && inbox.includes('newBelowCount') && inbox.includes('scrollToBottom'));
const scroll = read('utils/messageScroll.ts');
ok('scroll pill count logic', scroll.includes('newBelowCount') && scroll.includes('shouldAutoScrollOnNewMessages') && scroll.includes('preserve position'));

// Server emitters all on the new contract
for (const f of ['server/routes/messages.js', 'server/utils/chatgirlMessage.js', 'server/utils/staffPinNotify.js', 'server/utils/magicMysteryCastle.js']) {
  const src = read(f);
  ok(`${f} arrival contract`, src.includes('buildInboxArrival') && src.includes('emitInboxArrival') && !src.includes('circular popup') && !src.includes('Circular popup'));
}
ok('support arrival options', read('server/routes/support.js').includes("systemKind: 'support'") && read('server/routes/support.js').includes('ticketId: ticket.id'));
ok('socket only no extra polling', arrival.includes("socket.on('inbox:message'") && !arrival.includes('setInterval'));

console.log(`newMessageArrival ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
