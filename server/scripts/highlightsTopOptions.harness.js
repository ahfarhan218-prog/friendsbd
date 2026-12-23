// Highlights Top Members / Top Online today options (2026-12-23):
// below Top Shouters, #1 name shown, click opens ranked list.
const fs = require('fs');
const read = (f) => fs.readFileSync(f, 'utf8');
const page = read('pages/Highlights.tsx');
const util = read('utils/highlightsToday.ts');
const rankingPage = read('pages/TopOnlineToday.tsx');
const app = read('App.tsx');
const home = read('pages/Home.tsx');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

// topOnlineToday behaviour mirror (Dhaka-day guard, bots out, desc sort)
const today = '2026-12-23';
const rows = [
  { name: 'A', lastOnlineDate: today, todayOnlineTime: 3600 },
  { name: 'B', lastOnlineDate: today, todayOnlineTime: 7200 },
  { name: 'C', lastOnlineDate: '2026-12-22', todayOnlineTime: 99999 },
  { name: 'D', lastOnlineDate: today, todayOnlineTime: 0 },
  { name: 'Bot', lastOnlineDate: today, todayOnlineTime: 50000, isBot: true },
  { name: 'E', todayOnlineTime: 5000 },
].filter(u => !u.isBot && u.lastOnlineDate === today && Math.max(0, Math.floor(Number(u.todayOnlineTime) || 0)) > 0)
 .sort((a, b) => b.todayOnlineTime - a.todayOnlineTime);
t('top online ranked desc, #1 is B', rows.length === 2 && rows[0].name === 'B' && rows[1].name === 'A');
t('yesterday/zero/bot/no-date excluded', !rows.some(u => ['C', 'D', 'Bot', 'E'].includes(u.name)));
t('util guards Dhaka date + bot + >0', util.includes("lastOnlineDate !== key") && util.includes('(user as any).isBot') && util.includes('secs <= 0'));
t('util sorts by seconds desc', util.includes('b.onlineSecondsToday - a.onlineSecondsToday'));

// Champions podium above tab content (redesign): member + online #1 cards
const champIdx = page.indexOf("Today's Champions");
const cardIdx = page.indexOf('Top Members Today');
const onlineCardIdx = page.indexOf('Top Online Today');
const broadcastIdx = page.indexOf("Today's Shared Broadcasts");
t('champions podium with member+online cards above broadcasts', champIdx > -1 && cardIdx > champIdx && onlineCardIdx > cardIdx && broadcastIdx > onlineCardIdx);
t('#1 member name+score shown', page.includes('topMembers[0].user.name') && page.includes('topMembers[0].xpToday'));
t('#1 online name+time shown', page.includes('topOnline[0].user.name') && page.includes('formatTotalOnlineTime(topOnline[0].onlineSecondsToday)'));
t('click opens top members list tab', page.includes("onClick={() => setActiveTab('top-member')}"));
t('click opens dedicated top online ranking page', page.includes("navigate('/highlights/top-online')") && app.includes('path="/highlights/top-online"') && app.includes('TopOnlineToday'));
t('ranking page ranked rows + podium + profile tap', rankingPage.includes('rows.slice(0, 50).map') && rankingPage.includes('podiumOrder') && rankingPage.includes('Ranking by online time today'));
t('back navigation both lists', page.includes('Back to Highlights') && rankingPage.includes("navigate('/highlights')"));
t('loading + empty states', page.includes('usersLoaded') && page.includes('No online time yet today') && page.includes('No activity yet today'));
t('mobile no-break cards', page.includes('grid grid-cols-3') && page.includes('truncate text-xs sm:text-sm font-black'));
t('no View top list text, whole card is button with chevron', !page.includes('View top list') && page.includes('aria-label="Open Top Members Today list"') && page.includes('aria-label="Open Top Online Today ranking"'));
t('english labels', rankingPage.includes('Top Online Today') && rankingPage.includes('online today'));

// Home HIGHLIGHTS 24H card rows below Top Shouter (screenshot fix)
const hShouter = home.indexOf("label: 'Top Shouter'");
const hMembers = home.indexOf("label: 'Top Members Today'");
const hOnline = home.indexOf("label: 'Top Online Today'");
const hNewest = home.indexOf("label: 'Newest Member'");
t('home highlights: both options below Top Shouter, existing rows kept', hShouter > -1 && hMembers > hShouter && hOnline > hMembers && hNewest > hOnline && home.includes("label: 'Gallery'") && home.includes("label: 'Today Active List'"));
t('home #1 name+score/time real helpers', home.includes('topMembersToday(usersList, filterTodayDhaka(shouts, nowMs)') && home.includes('topOnlineToday(usersList, nowMs)') && home.includes('topMemberToday.xpToday') && home.includes('formatTotalOnlineTime(topOnlineTodayRow.onlineSecondsToday)'));
t('home whole-row click opens list/ranking, no View top list', home.includes("navigate('/highlights?tab=top-member')") && home.includes("navigate('/highlights/top-online')") && !home.includes('View top list'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
