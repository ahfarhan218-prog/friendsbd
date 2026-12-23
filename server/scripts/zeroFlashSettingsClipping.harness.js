// Zero-flash + Settings clipping (login check 2026-12-23): unknown
// counts render a skeleton, never 0; real 0 only after load settles.
// Settings menu/row descriptions wrap instead of clipping under the
// chevron on mobile and PC.
const fs = require('fs');
const read = (f) => fs.readFileSync(f, 'utf8');
const home = read('pages/Home.tsx');
const card = read('components/HomeProfileCard.tsx');
const apps = read('pages/Apps.tsx');
const profile = read('pages/Profile.tsx');
const activity = read('components/ProfileActivity.tsx');
const support = read('pages/Support.tsx');
const settings = read('pages/Settings.tsx');
const skeleton = read('components/LoadingSkeleton.tsx');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

t('shared skeleton pulses with status role', skeleton.includes('animate-pulse') && skeleton.includes('role="status"') && skeleton.includes('data-loading-skeleton'));
t('home users unknown until first poll', home.includes('const [usersLoaded, setUsersLoaded] = useState(false)') && home.includes('setUsersLoaded(true)'));
t('home header online skeleton not 0', home.includes('usersLoaded ? `${totalOnline} online now`') && home.includes('label="Loading online count"'));
t('home 5 online cards skeleton', home.includes('usersLoaded ? <span') && home.includes('label={`Loading ${s.label}`}'));
t('home cards real value after load', home.includes('>{s.value}</span>'));
t('profile stats skeleton until server record', home.includes('const [profileStatsLoaded, setProfileStatsLoaded] = useState(false)') && home.includes('loading={!profileStatsLoaded}'));
t('card XP/AP/online skeleton pills', ['Loading XP', 'Loading today AP', 'Loading today online time'].every((x) => card.includes(x)));
t('card real values after load', card.includes(': xp}') && card.includes(': todayAp}') && card.includes(': onlineLabel}'));
t('apps header counts skeleton until settle', apps.includes('const [countsLoaded, setCountsLoaded] = useState(false)') && apps.includes('finally { setCountsLoaded(true); }'));
t('apps online/members skeleton then real', apps.includes('countsLoaded ? onlineUsers') && apps.includes('countsLoaded ? totalUsers'));
t('visitors unknown initially', profile.includes('useState(true); // zero-flash'));
t('visitors settles non-own/non-premium', (profile.match(/setVisitorsLoading\(false\)/g) || []).length >= 3);
t('visitors count skeleton hero+tab+total', (activity.match(/Loading visitors count/g) || []).length === 2 && activity.includes('Loading activity total'));
t('visitors body skeleton cards', activity.includes('aria-label="Loading visitors"') && activity.includes('data-loading-skeleton'));
t('my tickets skeleton before empty state', support.includes('aria-label="Loading tickets"') && support.indexOf('Loading tickets') < support.indexOf('No tickets yet.'));
t('my tickets empty only after load', support.includes('{ticketsLoaded && tickets.length === 0 && ('));
t('settings menu desc wraps not truncate', settings.includes('leading-snug text-slate-500 break-words">{sec.desc}') && !settings.includes('text-slate-500 truncate">{sec.desc}'));
t('settings chevron shrink-0', settings.includes('className="shrink-0 text-slate-400 font-black"'));
t('settings row desc wraps, no flex-wrap chevron drop', settings.includes('flex flex-nowrap items-center') && settings.includes('leading-snug text-slate-500 font-medium break-words">{desc}'));
t('settings toggle desc wraps', settings.includes('leading-snug text-slate-500 break-words">{desc}'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
