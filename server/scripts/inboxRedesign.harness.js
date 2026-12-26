// Inbox redesign (2026-12-26): demo layout, Letters/Invites removed,
// private real attachments, privacy/BBCode/scroll preserved.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };
const inbox = read('pages/Inbox.tsx');
const messages = read('server/routes/messages.js');
const { validateAttachment, attachmentPreview, MAX_ATTACHMENT_SIZE } = require('../utils/inboxAttachment');

// Layout / demo
ok('PC 360 list', inbox.includes('md:w-[360px]'));
ok('palette', inbox.includes('bg-[#f0f7ff]') && inbox.includes('bg-[#2563eb]') && inbox.includes('text-[#1e3a8a]'));
ok('compact header unread', inbox.includes('{totalUnread} unread') && inbox.includes('aria-label="New message"'));
ok('search conversations', inbox.includes('placeholder="Search conversations"'));
ok('one filter row', inbox.includes("(['all', 'unread', 'friends'] as const)") && inbox.includes('aria-label="Chat filter"'));
ok('pinned chatgirl support', inbox.includes('📌 Pinned') && inbox.includes('System · Always online') && inbox.includes("navigate('/support')") && inbox.includes('Support · Help desk'));
ok('row tick status presence unread', inbox.includes('<VerifiedTick') && inbox.includes('statusLabel(other)') && inbox.includes('otherPresence') && inbox.includes('bg-[#eaf2ff]'));
ok('preview stripped own prefix', inbox.includes('stripBBCode(conv.lastMessage)') && inbox.includes('You: '));
ok('empty state', inbox.includes('No conversations found') && inbox.includes('Try a different name or clear the search.'));
ok('mobile thread back', inbox.includes('showChatMobile') && inbox.includes('onBack={() => setActiveChat(null)}'));
ok('thread overflow duel inside', inbox.includes('aria-label="Chat options"') && inbox.includes('Challenge to a Duel') && inbox.includes('View Profile'));
ok('no fake call buttons', !inbox.includes('Voice calls') && !inbox.includes('Video calls') && !inbox.includes('coming soon'));
ok('date separators', inbox.includes('dateLabel(msg.timestamp)') && inbox.includes("'Today'") && inbox.includes("'Yesterday'"));
ok('typing seen sent', inbox.includes('is typing…') && inbox.includes('✓✓ Seen') && inbox.includes('✓ Sent'));
ok('composer emoji attach B textarea send', inbox.includes('aria-label="Emoji"') && inbox.includes('aria-label="Attach a file"') && inbox.includes('[B]') && inbox.includes('<textarea') && inbox.includes('max-h-[120px]') && inbox.includes('aria-label="Send message"'));
ok('enter send shift newline', inbox.includes('if (e.shiftKey)') && inbox.includes('else void submitMessage()'));
ok('attachment preview remove error', inbox.includes('Attachment preview') && inbox.includes('Remove attachment') && inbox.includes('attachmentError'));
ok('image resize bandwidth', inbox.includes('prepareAttachment') && inbox.includes('1600') && inbox.includes("image/webp"));

// Letters / Invites removed from Inbox only
ok('no letters invites tabs', !inbox.includes('📬 Letters') && !inbox.includes('👥 Invites') && !inbox.includes('activeTab'));
ok('legacy fake letters purged', inbox.includes("localStorage.removeItem('friends_bd_letters')"));
ok('requests page still exists', read('pages/Requests.tsx').includes('Inbox Requests') && read('App.tsx').includes('path="/requests"'));
ok('friend req backend untouched', read('server/routes/notifications.js').includes("['FRIEND_REQ', 'SYSTEM']"));

// Preservation
ok('privacy per-user cache', inbox.includes('convCacheKey') && inbox.includes('convBelongsToUser'));
ok('server own conversations only', messages.includes('req.params.userId !== req.user.id') && messages.includes('admin exception removed'));
ok('bbcode inverse links', inbox.includes('inverse={msg.isMe}') && inbox.includes('rules|rule|user|mention|topic'));
ok('long message scroll hook', inbox.includes('useMessageScroll(chat.id, messages)') && inbox.includes('data-message-id={msg.id}'));
ok('typing socket preserved', inbox.includes('subscribeToConv(activeChat.id)') && inbox.includes("socket.on('chat:typing'"));
ok('support help link', inbox.includes('/support?tab=new&category=Other&subject=Inbox%20help'));

// Attachment validation (real util)
const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(32)]);
ok('png accepted', validateAttachment({ originalname: 'photo.png', buffer: png }).mimeType === 'image/png');
ok('pdf accepted', validateAttachment({ originalname: 'doc.pdf', buffer: Buffer.from('%PDF-1.7 hello') }).mimeType === 'application/pdf');
ok('txt accepted', validateAttachment({ originalname: 'note.txt', buffer: Buffer.from('hello') }).mimeType === 'text/plain');
ok('html rejected', !!validateAttachment({ originalname: 'x.html', buffer: Buffer.from('<html>') }).error);
ok('fake png rejected', !!validateAttachment({ originalname: 'x.png', buffer: Buffer.from('not a png at all') }).error);
ok('oversize rejected', !!validateAttachment({ originalname: 'x.png', buffer: Buffer.alloc(MAX_ATTACHMENT_SIZE + 1) }).error);
ok('preview photo', attachmentPreview({ mimeType: 'image/png', originalName: 'a.png' }, '') === '📷 Photo');
ok('preview file text', attachmentPreview({ mimeType: 'application/pdf', originalName: 'a.pdf' }, 'see this').includes('📎 a.pdf'));

// Private attachment server contract
ok('upload participant checked', messages.includes("router.post('/conv/:convId/attachments', authenticateToken") && messages.includes('isParticipant(req.params.convId, req.user.id)'));
ok('download participant checked', messages.includes("router.get('/conv/:convId/messages/:msgId/attachment', authenticateToken") && messages.includes("Cache-Control', 'private, no-store'"));
ok('bytes outside public uploads', messages.includes("'private-uploads', 'inbox'") && !messages.includes("path.join(__dirname, '..', 'uploads')"));
ok('attachment owner conv validated on send', messages.includes('ownerId: req.user.id') && messages.includes('Please upload the attachment again.'));
ok('attachment quota', messages.includes('Daily attachment limit reached'));
ok('message attachment fields', read('server/models/Message.js').includes('attachmentId') && read('server/models/InboxAttachment.js').includes('ownerId'));
ok('attachment display download', inbox.includes('AttachmentView') && inbox.includes('/attachment') && inbox.includes('Download'));

console.log(`inboxRedesign ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
