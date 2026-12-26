// Approved welcome DM: exact text, clickable internal BBCode, preview
// stripping, external-link policy, and register-only deterministic dedupe.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const { buildWelcomeMessage } = require('../utils/welcomeMessage');
const policy = require('../utils/linkPolicy');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const expected = `🎉 [b]Welcome to FriendsBD, Tania rag![/b]

We're happy to have you in our community. Here's how to get started:

💬 [b]Shout Box[/b] — Share your thoughts and connect with everyone.
📚 [b]Forum[/b] — Join discussions, quizzes and tournaments.
🎮 [b]Games[/b] — Play District Conquest BD, Magic Mystery Castle, Monster Catcher and more.
🎁 [b]Rewards[/b] — Earn points and rewards through your activity.

📜 Before you begin, please read our [rules]Site Rules[/rules].
🌱 New here? Follow the [rules=newbie]Newbie Guide[/rules] to explore FriendsBD step by step.
🧠 For quiz participation, please check the [rules=quiz]Quiz Rules[/rules].
🎧 Need help? [helpown]

Be respectful, stay active and enjoy your journey with FriendsBD! 💙

— [b]FriendsBD Team[/b]`;

const text = buildWelcomeMessage('Tania rag');
ok('exact approved text', text === expected);
ok('name bbcode cannot inject', buildWelcomeMessage('[rules]Bad[/rules]').includes('Welcome to FriendsBD, (rules)Bad(/rules)!'));
ok('welcome support link', text.includes('🎧 Need help? [helpown]'));
ok('external blocker allows welcome tags', !policy.findExternalLink(text));

const auth = read('server/routes/auth.js');
ok('auth uses welcome builder', auth.includes("require('../utils/welcomeMessage')") && auth.includes('buildWelcomeMessage(newUser.name)'));
ok('old welcome text removed', !auth.includes('spin the lucky wheel') && !auth.includes("Here's how to get started:\\n• Shouts"));
ok('deterministic notification id', auth.includes('const notifId = `wel_${newUser.id}`'));
ok('deterministic message id', auth.includes('const msgId = `M_welcome_${newUser.id}`'));
ok('register-only trigger', (auth.match(/await sendWelcomeAutomation\(newUser\)/g) || []).length === 1);
ok('sender preserved', auth.includes("senderId: adminId, senderName: 'System Admin'"));

const inbox = read('pages/Inbox.tsx');
ok('inbox renders bbcode', inbox.includes('<BBCodeParser rawText={msg.displayText || msg.text} inverse={msg.isMe} />'));
ok('inbox preview strips bbcode', inbox.includes('{stripBBCode(conv.lastMessage)}'));
const chat = read('pages/Chat.tsx');
ok('chat preview strips bbcode', chat.includes("import { stripBBCode } from '../utils/textUtils';") && chat.includes("stripBBCode(conv.lastMessage?.replace('🔒 ', '') || '')"));
const parser = read('components/BBCodeParser.tsx');
ok('parser rules tabs clickable', parser.includes("['site', 'quiz', 'winner', 'newbie'].includes(tab)") && parser.includes('`/rules?tab=${tab}`'));
const notifications = read('pages/Notifications.tsx');
ok('notification renders bbcode', notifications.includes('<BBCodeParser rawText={n.message} />'));

console.log(`welcomeMessage ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
