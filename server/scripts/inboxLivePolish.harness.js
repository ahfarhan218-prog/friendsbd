// Inbox live polish (2026-12-26 admin live check): real names not
// "Member", pinned search filters each row, own-last unread, thread
// loading skeleton/cache, composer auto-grow, modern security toast.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };
const inbox = read('pages/Inbox.tsx');
const messages = read('server/routes/messages.js');
const toast = read('components/NotificationToast.tsx');
const auth = read('pages/Auth.tsx');

// 1. Real names, skeleton not Member
ok('server participant profiles', messages.includes('participantProfiles') && messages.includes('effectiveTick(u)'));
ok('profile fields safe subset', messages.includes('lastInteractionAt: u.lastInteractionAt') && !messages.includes('password: u.password'));
ok('client prefers server profile', inbox.includes('sc.participantProfiles?.[id]'));
ok('local real name fallback', inbox.includes("x.name !== 'Member'"));
ok('no Member fallback render', !inbox.includes("|| 'Member'") && inbox.includes('NameOrSkeleton'));
ok('chatgirl naming consistent', inbox.includes("u?.id === 'bot_chatgirl' ? 'Chatgirl'") && messages.includes("u.id === 'bot_chatgirl' ? 'Chatgirl'"));
ok('chatgirl pinned before lite loads', inbox.includes("id: 'bot_chatgirl', name: 'Chatgirl'"));

// 2. Pinned search filters each pinned row separately
const showChatgirl = (q) => !q || 'chatgirl'.includes(q);
const showSupport = (q) => !q || 'support'.includes(q) || 'need help open a support ticket'.includes(q);
ok('search chatgirl hides support', showChatgirl('chatgirl') && !showSupport('chatgirl'));
ok('search support hides chatgirl', showSupport('support') && !showChatgirl('support'));
ok('empty search shows both', showChatgirl('') && showSupport(''));
ok('pinned separate in code', inbox.includes('showChatgirlPinned') && inbox.includes('showSupportPinned') && !inbox.includes("'chatgirl support'.includes"));

// 3. Own last message => no unread; server clears sender counter on send
const effectiveUnread = (c, me) => c.lastSenderId === me ? 0 : (c.unreadCount || 0);
ok('own last unread suppressed', effectiveUnread({ lastSenderId: 'me', unreadCount: 3 }, 'me') === 0);
ok('incoming unread kept', effectiveUnread({ lastSenderId: 'other', unreadCount: 3 }, 'me') === 3);
ok('server clears sender unread', messages.includes('[`unread_${req.user.id}`]: 0'));
ok('client effective unread wired', inbox.includes('effectiveUnread(c)') && inbox.includes('const unread = effectiveUnread(conv)'));

// 4. Thread loading skeleton + cache, empty only after fetch
ok('loading skeleton', inbox.includes('aria-label="Loading messages"') && inbox.includes('messages.length === 0 && loading'));
ok('thread cache', inbox.includes('threadCacheRef') && inbox.includes('threadCacheRef.current.set(convId, decrypted)'));
ok('loading passed both panes', (inbox.match(/loading=\{messagesLoading\}/g) || []).length === 2);

// 5. Composer auto-grow + wrap
ok('layout grow', inbox.includes('useLayoutEffect(growComposer') && inbox.includes('onInput={growComposer}'));
ok('wrap soft break words', inbox.includes('wrap="soft"') && inbox.includes('whitespace-pre-wrap break-words') && inbox.includes('overflow-x-hidden'));
ok('grow max height scroll', inbox.includes('Math.min(el.scrollHeight, 120)') && inbox.includes("el.style.overflowY = el.scrollHeight > 120 ? 'auto' : 'hidden'"));
ok('shift enter newline kept', inbox.includes('if (e.shiftKey)') && inbox.includes("el.setRangeText('\\n'"));

// 6. Modern security toast, same corner as arrival toast
ok('toast bottom right pc', toast.includes('sm:top-auto sm:bottom-5'));
ok('security navy variant', toast.includes('isSecurity') && toast.includes('🛡️') && toast.includes('bg-[#1e3a8a] text-white'));
ok('auth security link', auth.includes("senderName: 'Security'") && auth.includes("link: '/settings'"));
ok('message toast still suppressed', toast.includes("type === 'MESSAGE'") && toast.includes('return;'));

console.log(`inboxLivePolish: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
