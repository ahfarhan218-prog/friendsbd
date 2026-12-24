// Highlights redesign (2026-12-23): hero, champions podium, 5 tabs with
// counts, online tab, skeleton (no zero flash), PC 2-column.
const fs = require('fs');
const page = fs.readFileSync('pages/Highlights.tsx', 'utf8');
const home = fs.readFileSync('pages/Home.tsx', 'utf8');
const app = fs.readFileSync('App.tsx', 'utf8');
const today = fs.readFileSync('pages/TodayActiveList.tsx', 'utf8');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

t('gradient hero 24H + Dhaka date + reset countdown', page.includes('Highlights 24H') && page.includes('dhakaDateLabel(now)') && page.includes('resetCountdownLabel(now)') && page.includes('Resets at 11:59 PM (Dhaka time)'));
t('hero stats real counts', page.includes('memberShouts(todayShouts).length} shouts today') && page.includes('activeMembers.length} active today') && page.includes('todayPhotos.length} new photos'));
t('champions podium real #1s', page.includes("Today's Champions") && page.includes('shouters[0].count') && page.includes('topMembers[0].xpToday') && page.includes('formatTotalOnlineTime(topOnline[0].onlineSecondsToday)'));
t('champion clicks preserved', page.includes("setActiveTab('shouter')") && page.includes("setActiveTab('top-member')") && page.includes("navigate('/highlights/top-online')"));
t('5 tabs one line with count badges', ['shouter','top-member','online','photos','active'].every(id => page.includes(`id: '${id}'`)) && page.includes('tab.count') && page.includes('overflow-x-auto'));
t('tab counts real', page.includes('count: shouters.length') && page.includes('count: topMembers.length') && page.includes('count: topOnline.length') && page.includes('count: todayPhotos.length') && page.includes('count: activeMembers.length'));
t('url tab param preserved + invalid fallback', page.includes("next.set('tab', activeTab)") && page.includes('VALID_TABS.includes(tabParam)'));
t('online tab ranked list + full ranking', page.includes("activeTab === 'online'") && page.includes('topOnline.slice(0, 20).map') && page.includes('Full Ranking'));
t('skeleton no zero flash', page.includes('HighlightsSkeleton') && page.includes('loading ? <HighlightsSkeleton />') && page.includes('shoutsLoaded') && page.includes('photosLoaded'));
t('skeleton fallback timeout', page.includes('12000'));
t('rank cards medal avatar score', page.includes('🥇') && page.includes('row.user.avatar') && page.includes('formatAp(row.apToday)'));
t('active last visit link only no label', !page.includes('Last page:') && page.includes('📄 {m.lastPageLabel} →') && page.includes('navigate(m.lastPageRoute!)'));
t('highlights active offline replaces page link', page.includes("{m.presence !== 'offline' ? (") && page.includes('🔴 Offline'));
t('today active name status no clip', today.includes('flex flex-wrap items-center') && today.includes('shrink-0 whitespace-nowrap text-[10px]') && !today.includes('Last page:') && today.includes('📄 {member.lastPageLabel} →'));
t('today active offline replaces page link', today.includes("{member.presence !== 'offline' ? (") && today.includes('🔴 Offline'));
t('gallery grid + upload preserved', page.includes('grid-cols-2 md:grid-cols-3 lg:grid-cols-4') && page.includes('handlePhotoUpload'));
t('pc 2 column lists', (page.match(/lg:grid-cols-2/g) || []).length >= 4);
t('existing helpers used', page.includes('shouterStats(todayShouts)') && page.includes('topMembersToday(users') && page.includes('activeTodayDhaka(users, now)'));
t('home highlights links correct', home.includes("navigate('/highlights?tab=shouter')") && home.includes("navigate('/highlights?tab=top-member')") && home.includes("navigate('/highlights/top-online')") && home.includes("navigate('/highlights?tab=photos')") && home.includes("navigate('/today-active')"));
t('home newest member profile encoded + fallback', home.includes('encodeURIComponent(newestUser.username || newestUser.id)'));
t('routes exist for every home highlights link', app.includes('path="/highlights"') && app.includes('path="/highlights/top-online"') && app.includes('path="/today-active"') && app.includes('path="/profile/:userId"'));
t('login-prefix hash url normalized', app.includes("hash.startsWith('#/')") && app.includes('history.replaceState'));
console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
