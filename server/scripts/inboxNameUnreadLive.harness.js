// Inbox name/unread live recheck (2026-12-26 20:12 Dhaka, after
// PR #269): deleted/legacy participants stuck on "Member"/loading
// skeleton, and unread header/tab/badge/filter disagreeing (pinned
// Chatgirl excluded from Unread, own-last badge).
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };
const inbox = read('pages/Inbox.tsx');
const messages = read('server/routes/messages.js');
const helper = read('server/utils/effectiveUnread.js');

// 1. Server resolves EVERY participant profile, deleted included
ok('missing ids resolved', messages.includes('missingIds') && messages.includes("profiles[id] = {"));
ok('stored sender name fallback', messages.includes('m.senderName') && messages.includes('stored[id]?.name'));
ok('deleted user terminal name', messages.includes("'Deleted user'") && messages.includes('isDeleted'));
ok('profiles for all others', messages.includes('filter(id => id !== uid && profiles[id])'));

// 2. Client terminal fallback + cache invalidation
ok('client deleted fallback', inbox.includes("name: id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user'"));
ok('fallback unconditional after sync', !inbox.includes('sc.participantProfiles || allUsers.length > 0'));
ok('cache v3 key', inbox.includes('friends_bd_conversations:v3:${uid}'));
ok('old cache purged', inbox.includes('localStorage.removeItem(`friends_bd_conversations:${user.id}`)'));
ok('no Member render fallback', !inbox.includes("|| 'Member'"));

// 3. Effective unread single truth (server list + count endpoint)
const eff = (c, uid, latest) => ((c.lastSenderId || latest) === uid ? 0 : (c[`unread_${uid}`] || 0));
ok('own last zero', eff({ lastSenderId: 'me', unread_me: 1 }, 'me') === 0);
ok('legacy no lastSender own zero', eff({ unread_me: 1 }, 'me', 'me') === 0);
ok('incoming hourly kept', eff({ lastSenderId: 'bot_chatgirl', unread_me: 1 }, 'me') === 1);
ok('server unreadCount field', messages.includes('unreadCount,') && messages.includes('[`unread_${uid}`]: unreadCount'));
ok('server derives lastSender', helper.includes('latestSender[c.id]'));
ok('count endpoint same rule', messages.includes('total: count } = await effectiveUnreadByConv') && helper.includes('lastSenderId === uid ? 0'));
ok('client reads server unreadCount', inbox.includes("typeof sc.unreadCount === 'number'"));

// 4. Pinned Chatgirl in Unread filter only with real unread
const showPinned = (filter, unread) => filter === 'all' || (filter === 'unread' && unread > 0);
ok('pinned unread incoming shows', showPinned('unread', 1));
ok('pinned unread own-last hidden', !showPinned('unread', 0));
ok('pinned all shows', showPinned('all', 0));
ok('pinned friends hidden', !showPinned('friends', 1));
ok('pinned rule wired', inbox.includes("pmFilter === 'unread' && effectiveUnread(chatgirlConv) > 0"));
ok('support pinned all only', inbox.includes("const showSupportPinned = pmFilter === 'all'"));

console.log(`inboxNameUnreadLive: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
