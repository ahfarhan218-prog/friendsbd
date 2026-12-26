// Welcome DM link contrast on blue own-bubbles + long-message scroll:
// initial top for tall/unread, bottom for short, polling no-jump,
// near-bottom / own-message auto-scroll only.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

// --- Pure scroll decisions, executed from the real TS source ---
const ts = require(path.join(root, 'node_modules', 'typescript'));
const src = read('utils/messageScroll.ts');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
const fakeRequire = (id) => {
  if (id === 'react') return { useCallback: (fn) => fn, useEffect: () => {}, useRef: (v) => ({ current: v }) };
  throw new Error('unexpected require ' + id);
};
new Function('module', 'exports', 'require', js)(mod, mod.exports, fakeRequire);
const { decideInitialScroll, isNearBottom, shouldAutoScrollOnNewMessages } = mod.exports;

// Long welcome taller than viewport -> top of message (minus 12px pad).
let d = decideInitialScroll({ clientHeight: 600, scrollHeight: 1400, targetTop: 500, targetHeight: 900, hasUnread: true });
ok('long unread opens at top', d.mode === 'top' && d.scrollTop === 488);
// Long latest already-read message -> still top, readable downward.
d = decideInitialScroll({ clientHeight: 600, scrollHeight: 1400, targetTop: 500, targetHeight: 900, hasUnread: false });
ok('long latest opens at top', d.mode === 'top' && d.scrollTop === 488);
// Short latest, no unread -> bottom.
d = decideInitialScroll({ clientHeight: 600, scrollHeight: 1400, targetTop: 1300, targetHeight: 60, hasUnread: false });
ok('short latest opens at bottom', d.mode === 'bottom' && d.scrollTop === 1400);
// Short unread that fits in bottom viewport -> bottom.
d = decideInitialScroll({ clientHeight: 600, scrollHeight: 1400, targetTop: 1250, targetHeight: 60, hasUnread: true });
ok('short unread fitting viewport opens at bottom', d.mode === 'bottom');
// Unread block starting above bottom viewport -> its top.
d = decideInitialScroll({ clientHeight: 600, scrollHeight: 2000, targetTop: 900, targetHeight: 200, hasUnread: true });
ok('unread block above viewport opens at unread top', d.mode === 'top' && d.scrollTop === 888);
// Whole conversation fits -> bottom (no negative scroll).
d = decideInitialScroll({ clientHeight: 600, scrollHeight: 400, targetTop: 300, targetHeight: 60, hasUnread: true });
ok('short conversation bottom', d.mode === 'bottom');

ok('near bottom true', isNearBottom(1300, 600, 2000) === true);
ok('near bottom false while reading top', isNearBottom(488, 600, 2000) === false);
ok('polling no new messages no autoscroll', shouldAutoScrollOnNewMessages([], true) === false);
ok('new incoming near bottom autoscrolls', shouldAutoScrollOnNewMessages([{ id: '2' }], true) === true);
ok('new incoming while reading up does not jump', shouldAutoScrollOnNewMessages([{ id: '2' }], false) === false);
ok('own sent message autoscrolls', shouldAutoScrollOnNewMessages([{ id: '3', isMe: true }], false) === true);

// --- Hook wiring: same ids = no jump, manual position preserved ---
ok('hook ignores polling same ids', src.includes('if (!newMessages.length) return;'));
ok('hook first unread target', src.includes("msgs.find((m) => !m.isMe && !m.isRead)"));
ok('hook data-message-id lookup', src.includes('data-message-id='));
ok('hook user scroll cancels delayed reposition', src.includes('if (!stateRef.current.userMoved) positionInitial(snapshot)'));

// --- Link contrast ---
const parser = read('components/BBCodeParser.tsx');
ok('parser inverse prop', parser.includes('inverse?: boolean'));
ok('inverse link white underlined', parser.includes("'text-white font-extrabold underline decoration-white/80 decoration-2 underline-offset-2"));
ok('default link stays blue', parser.includes(": 'text-blue-600 font-bold hover:underline hover:text-blue-700 transition-all'"));
ok('rules link uses shared linkClass', (parser.match(/className=\{linkClass\}/g) || []).length >= 4);
ok('no hardcoded blue rules link left', !parser.includes('className="text-blue-600 hover:underline font-bold transition-all"'));
ok('bold readable inverse', parser.includes("inverse ? 'text-white' : 'text-slate-900'"));

const inbox = read('pages/Inbox.tsx');
ok('inbox own bubble inverse, other default', inbox.includes('inverse={msg.isMe}'));
ok('inbox bbcode detects rules tags', inbox.includes('rules|rule|user|mention|topic'));
ok('inbox shared scroll hook', inbox.includes('useMessageScroll(chat.id, messages)') && inbox.includes('data-message-id={msg.id}'));
ok('inbox old always-bottom scroll removed', !inbox.includes('messagesEndRef'));

const chat = read('pages/Chat.tsx');
ok('chat own bubble inverse, other default', chat.includes('inverse={m.isMe}'));
ok('chat shared scroll hook', chat.includes('useMessageScroll(activeChat?.id, messages)') && chat.includes('data-message-id={m.id}'));
ok('chat old always-bottom scroll removed', !chat.includes('scrollRef.current?.scrollIntoView'));

for (const [file, needle] of [
  ['pages/Groups.tsx', 'inverse={mine}'],
  ['pages/RoomDetail.tsx', 'inverse={mine}'],
  ['pages/StaffForum.tsx', 'inverse={isMe && !post.is_deleted}'],
  ['pages/Support.tsx', "inverse={m.senderRole !== 'staff'}"],
  ['pages/Support.tsx', "inverse={m.role === 'user'}"],
  ['pages/AdminPanel.tsx', "inverse={m.senderRole === 'staff'}"],
]) ok(`${file} blue bubble inverse`, read(file).includes(needle));

const notifications = read('pages/Notifications.tsx');
ok('notification light surface keeps default links', notifications.includes('<BBCodeParser rawText={n.message} />'));

const welcome = read('server/utils/welcomeMessage.js');
ok('welcome wording unchanged links present',
  welcome.includes('[rules]Site Rules[/rules]') &&
  welcome.includes('[rules=newbie]Newbie Guide[/rules]') &&
  welcome.includes('[rules=quiz]Quiz Rules[/rules]'));

console.log(`inboxLinkScroll ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
