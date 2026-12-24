// [rules]/[rule=bnm] must render clickable on every BBCode surface,
// never raw. Screenshot 2026-12-24: shout showed raw tags (pre-deploy
// bundle); audit found raw-content surfaces missing the shared parser.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

// Parser tokenizes the exact screenshot shout, bold + line breaks intact
const parser = read('components/BBCodeParser.tsx');
const TAG_REGEX = eval(parser.match(/const TAG_REGEX = (\/.+\/i);/)[1]);
const shout = '📜 [b]FriendsBD Rules[/b]\n\nSobai rules pore nao:\n\n• [rules]All Rules[/rules]\n• [rules=quiz]Quiz Rules[/rules]\n• [rules=winner]Winner & Rewards[/rules]\n\n[b]Quiz Rules:[/b]\n• [rule=bnm]Break and Make[/rule]\n• [rule=mir]Might is Right[/rule]\n• [rule=dt]Double Trouble[/rule]\n• [rule=btb]Beat the Bet[/rule]\n• [rule=md]Mogoj Dholai[/rule]\n• [rule=rwg]Restricted Words Guide[/rule]';
const tags = [];
let rest = shout;
while (rest) {
  const t = rest.match(TAG_REGEX);
  if (!t) break;
  tags.push(t[0]);
  rest = rest.slice(t.index + t[0].length);
}
ok('screenshot tags all tokenized', tags.length === 11);
ok('rules tag token', tags.includes('[rules]All Rules[/rules]'));
ok('rule bnm token', tags.includes('[rule=bnm]Break and Make[/rule]'));
ok('bold token', tags.includes('[b]FriendsBD Rules[/b]'));
ok('rules handler link', parser.includes("`/rules?tab=${tab}`") && parser.includes('text-blue-600'));
ok('rule handler slug link', parser.includes('/rules?rule=${encodeURIComponent(slug)}'));
ok('line breaks preserved', parser.includes('whitespace-pre-wrap'));
ok('external redacted in parser', parser.includes('redactExternalLinks'));

// Every BBCode surface renders through the shared parser
const surfaces = {
  'components/ShoutCard.tsx': 'rawText={shout.content}',
  'components/PostCard.tsx': 'BBCodeParser',
  'pages/TopicThreadDetails.tsx': 'BBCodeParser',
  'pages/Inbox.tsx': 'rawText={letter.content}',
  'pages/Conference.tsx': 'BBCodeParser',
  'pages/BlogViewer.tsx': 'BBCodeParser',
  'pages/Chat.tsx': 'BBCodeParser',
  'pages/BBCodeDashboard.tsx': 'BBCodeParser',
  'pages/BBCodeEditor.tsx': 'BBCodeParser',
  'pages/Highlights.tsx': 'rawText={s.content}',
  'pages/Groups.tsx': 'rawText={m.text}',
  'pages/RoomDetail.tsx': 'rawText={m.text}',
  'pages/Support.tsx': 'rawText={m.text}',
  'pages/AdminPanel.tsx': 'rawText={m.text}',
  'pages/Gallery.tsx': 'rawText={c.text}',
  'pages/Memories.tsx': 'rawText={item.text}',
  'pages/ScheduledShouts.tsx': 'rawText={item.text}',
  'pages/StaffForum.tsx': 'rawText={post.content}',
  'pages/DistrictConquest.tsx': 'rawText={c.text}',
  'pages/Marketplace.tsx': 'rawText={item.description}',
  'pages/Calendar.tsx': 'rawText={e.description}',
  'pages/UserProfile.tsx': 'rawText={vm.message}',
  'pages/Profile.tsx': 'rawText={profile.status}',
  'pages/Notifications.tsx': 'rawText={n.message}',
  'pages/modtools/contentTools.tsx': 'rawText={s.content}',
  'pages/modtools/taskTools.tsx': 'rawText={s.content}',
};
for (const [f, needle] of Object.entries(surfaces)) ok(`parser ${f}`, read(f).includes(needle));
// No raw shout/message content left on those surfaces
for (const f of ['pages/Highlights.tsx','pages/Groups.tsx','pages/RoomDetail.tsx','pages/Support.tsx','pages/Gallery.tsx','pages/ScheduledShouts.tsx','pages/StaffForum.tsx']) {
  ok(`no raw ${f}`, !/(?<!rawText=)\{(s|m|c|item|post)\.(content|text)\}/.test(read(f)));
}
// One-line previews strip tags instead of showing raw markup
ok('strip helper', read('utils/textUtils.tsx').includes('export const stripBBCode'));
for (const f of ['components/ShoutCard.tsx','pages/Home.tsx','pages/ShoutHistory.tsx','pages/Blog.tsx','pages/Challenges.tsx','pages/Requests.tsx']) {
  ok(`strip preview ${f}`, read(f).includes('stripBBCode('));
}
// SW bump so phones drop pre-rules-tag caches
ok('sw v6', read('public/sw.js').includes("friends-bd-v6"));
console.log(`shoutRulesBbcode ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
