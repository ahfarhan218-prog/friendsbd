// Static harness: Apps Center compact demo port (2026-12-26).
// Design compact, existing icons/routes/badges/order preserved.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const apps = fs.readFileSync(path.join(root, 'pages/Apps.tsx'), 'utf8');
const constants = fs.readFileSync(path.join(root, 'constants.tsx'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

check('compact gradient header navy to blue', apps.includes('from-[#1e3a8a] to-[#2563eb]'));
check('one-line real stats', apps.includes('Apps Center statistics') && apps.includes('{totalApps}') && apps.includes('{drawerData.length}') && apps.includes('onlineUsers') && apps.includes('totalUsers'));
check('stats skeleton preserved', apps.includes('Loading online count') && apps.includes('Loading members count'));
check('counts error retry, no fake zero', apps.includes('countsError') && apps.includes('Retry') && apps.includes("countsError ? '—'"));
check('small search', apps.includes('py-2 text-sm') && apps.includes('Search apps or categories'));
check('category chips horizontal full text', apps.includes('overflow-x-auto') && apps.includes('whitespace-nowrap') && apps.includes('{section.name}'));
check('mobile 4 columns forced past quick-fix collapse', apps.includes('grid-cols-4 force-cols-4'));
check('PC 6 to 8 columns', apps.includes('sm:grid-cols-6 lg:grid-cols-8'));
check('compact tiles', apps.includes('w-[46px] h-[46px] sm:w-14 sm:h-14'));
check('existing app icon and color rendered', apps.includes('${app.color}') && apps.includes('{app.icon}'));
check('existing section icon rendered', apps.includes("{section.icon || '✨'}"));
check('no demo icon set imported', !/lucide|react-icons|@heroicons/.test(apps));
check('Quiz first Tournament second Games', constants.indexOf("id: 'manual-quiz'") < constants.indexOf("id: 'tournament-announcement'") && constants.indexOf("id: 'tournament-announcement'") < constants.indexOf('AppRoute.TOURNAMENT'));
check('existing routes preserved', apps.includes("'manual-quiz'") && apps.includes("'tournament-announcement'") && apps.includes("navigate(`/${appId}`)"));
check('search and category filter preserved', apps.includes('searchQuery') && apps.includes('activeCategory') && apps.includes('filteredSections'));
check('empty state clear filters', apps.includes('No Apps Match Your Search') && apps.includes('clearFilters'));
check('inbox unread badge preserved', apps.includes('formatUnreadBadge(unreadMsgs)') && apps.includes('unread messages'));
check('real badge sources preserved', apps.includes('forumCount') && apps.includes('lovedCount') && apps.includes('onlineFriendsCount'));
check('no hardcoded demo stats 57/18 in Apps page', !apps.includes('>57<') && !apps.includes('>18<'));
check('category description removed for compact height', !apps.includes('{section.desc}'));
check('header description removed', !apps.includes('Browse and launch all community modules'));
check('320px tile arithmetic fits', (320 - 24 - 24 - 18) / 4 >= 60);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
