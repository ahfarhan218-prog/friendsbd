// Apps partial fixes Group C harness (2026-12-23): Leaderboard Dhaka
// period keys + effective stale=0 ranking, AP Board daily/weekly,
// Rewards real rates, Winners global tabs endpoint, Gift Shop tiles.
// Run: node server/scripts/appsPartialC.harness.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

// ── 1 Period keys: correct Dhaka day/week at boundary instants ──────
const { dhakaDay, dhakaWeekKey, dhakaWeekStartMs, effectivePeriodValue, rankByPeriod } = require('../utils/periodKeys');
// Monday 2026-12-21 01:00 Dhaka = Sunday 19:00 UTC (old copy gave last Monday).
const monEarly = Date.parse('2026-12-20T19:00:00Z');
ok('dhaka day Monday early', dhakaDay(monEarly) === '2026-12-21');
ok('week key Monday early = today', dhakaWeekKey(monEarly) === '2026-12-21');
// Tuesday 2026-12-22 02:00 Dhaka = Monday 20:00 UTC (old copy gave Tuesday).
ok('week key Tuesday early = Monday', dhakaWeekKey(Date.parse('2026-12-21T20:00:00Z')) === '2026-12-21');
// Sunday 2026-12-27 23:00 Dhaka still belongs to week of Mon 21st.
ok('week key Sunday late', dhakaWeekKey(Date.parse('2026-12-27T17:00:00Z')) === '2026-12-21');
// Monday 2026-12-28 00:30 Dhaka starts the new week.
ok('week key next Monday', dhakaWeekKey(Date.parse('2026-12-27T18:30:00Z')) === '2026-12-28');
ok('week start ms = Monday 00:00 Dhaka', dhakaWeekStartMs(monEarly) === Date.parse('2026-12-21T00:00:00+06:00'));

// ── 2 Effective stale=0, sort before limit, competition rank ────────
const now = Date.parse('2026-12-23T12:00:00Z'); // Wed 18:00 Dhaka; day 23rd, week Mon 21st
ok('stale daily = 0', effectivePeriodValue({ dailyPoints: 999, lastDailyReset: '2026-12-22' }, 'daily', now) === 0);
ok('current daily kept', effectivePeriodValue({ dailyPoints: 7, lastDailyReset: '2026-12-23' }, 'daily', now) === 7);
ok('stale weekly = 0', effectivePeriodValue({ weeklyPoints: 999, lastWeeklyReset: '2026-12-14' }, 'weekly', now) === 0);
ok('current weekly kept', effectivePeriodValue({ weeklyPoints: 9, lastWeeklyReset: '2026-12-21' }, 'weekly', now) === 9);
const many = [];
for (let i = 0; i < 105; i++) many.push({ id: `stale${i}`, dailyPoints: 500 + i, lastDailyReset: '2026-12-22', createdAt: i });
many.push({ id: 'fresh', dailyPoints: 3, lastDailyReset: '2026-12-23', createdAt: 9999 });
many.push({ id: 'fresh2', dailyPoints: 3, lastDailyReset: '2026-12-23', createdAt: 10000 });
const ranked = rankByPeriod(many, 'daily', now, 100);
ok('limit after effective sort (fresh earner in top)', ranked[0].id === 'fresh' && ranked[0].periodPoints === 3 && ranked[0].dailyPoints === 3);
ok('tie shares rank, next skipped', ranked[0].rank === 1 && ranked[1].rank === 1 && ranked[2].rank === 3);
ok('stale rows read 0 in output', ranked.slice(2).every((u) => u.periodPoints === 0 && u.dailyPoints === 0));
ok('limit applied', ranked.length === 100);

const lb = read('server/routes/leaderboard.js');
ok('leaderboard no raw sort/limit', !lb.includes(".sort({ [sortField]") && lb.includes('rankByPeriod(users, period, now, 100)'));
ok('leaderboard selects reset stamps + periodKey', lb.includes('lastDailyReset lastWeeklyReset') && lb.includes('periodKey'));
const lbPage = read('pages/Leaderboard.tsx');
ok('leaderboard page uses periodPoints', lbPage.includes('periodPts') && !lbPage.includes('getPointsKey'));

// Week-key copies replaced with the shared util.
for (const f of ['server/routes/activities.js', 'server/routes/ap.js', 'server/routes/forum.js',
  'server/routes/quizzes.js', 'server/routes/monster.js', 'server/routes/users.js',
  'server/routes/shouts.js', 'server/utils/hourlyOnlineReward.js', 'server/index.js',
  'server/utils/digest.js', 'server/routes/featured.js', 'server/routes/missions.js']) {
  const src = read(f);
  ok(`no week-key copy in ${f}`, !/const (weekKey|bossWeekKey) = \(\(\) =>/.test(src) && src.includes('periodKeys'));
}

// ── 3 AP Board ───────────────────────────────────────────────────────
const ap = read('pages/APLeaderboard.tsx');
ok('AP daily = todayAp date-guarded', ap.includes('u.todayApDate === dhakaDateKey()') && ap.includes('Number(u.todayAp)'));
ok('AP daily not balance', !ap.includes("mode === 'daily' ? (u.ap") && !ap.includes("(a.ap || 0)"));
ok('AP weekly stale-guarded', ap.includes('u.lastWeeklyReset === dhakaWeekKey()'));
ok('AP only >0 listed', ap.includes('.filter((u) => scoreOf(u) > 0)'));
ok('AP empty states', ap.includes('No AP earned yet today') && ap.includes('No AP earned yet this week'));
ok('AP real avatar fallback', ap.includes('<Avatar src={displayUser.avatar}') && ap.includes('<Avatar src={rank.avatar}'));
const users = read('server/routes/users.js');
ok('weeklyAp+lastWeeklyReset public', users.includes("'weeklyAp', 'lastWeeklyReset'"));
ok('client dhakaWeekKey exists', read('utils/highlightsToday.ts').includes('export function dhakaWeekKey'));

// ── 4 Rewards real rates ─────────────────────────────────────────────
const rewards = read('pages/Rewards.tsx');
ok('fake tasks removed', !rewards.includes('earnTasks') && !rewards.includes('Go Premium') && !rewards.includes('Add a Friend') && !rewards.includes('pts: 15'));
ok('real rates shown', rewards.includes("rate: '+2 XP'") && rewards.includes("'+15 AP · +1 XP'") && rewards.includes("'+2 AP · +1 XP'") && rewards.includes("'+5 XP/hr'"));
ok('missions link', rewards.includes("navigate('/missions')") && rewards.includes('Daily & Weekly Missions'));
ok('checkin XP label', rewards.includes('CLAIM DAILY +20 XP') && !rewards.includes('+20 COINS'));

// ── 5 Winners global endpoint + tabs ─────────────────────────────────
const rewardsRoute = require('../routes/rewards');
const qQuiz = rewardsRoute.placementWinnerQuery('quiz');
const qForum = rewardsRoute.placementWinnerQuery('forum');
ok('quiz query approved placement only', qQuiz.status === 'Approved' && qQuiz.bonusType === null && qQuiz.position.$ne === null && qQuiz.quiz_id.$ne === '');
ok('forum query approved placement only', qForum.status === 'Approved' && qForum.bonusType === null && qForum.forum_thread_id.$type === 'string');
const shaped = rewardsRoute.shapePlacementWinner(
  { id: 'w1', position: 1, target_user_id: 'u1', target_username: 'old', quiz_title: 'Morning Quiz', reason: '1st Winner', rp_amount: 50, plusses_amount: 0, actioned_at: 123 },
  'quiz', { username: 'real', name: 'Real Name', avatar: 'https://x/a.jpg' });
ok('placement shape real avatar', shaped.avatar === 'https://x/a.jpg' && shaped.username === 'real' && shaped.position === 1 && shaped.rp === 50);
ok('placement shape no certificate', !('certificate' in shaped) && !('canViewCertificate' in shaped));
const shapedNoUser = rewardsRoute.shapePlacementWinner({ id: 'w2', position: 2, target_user_id: 'gone', target_username: 'gone', forum_thread_title: 'Topic' }, 'forum', null);
ok('missing user avatar empty (no stock photo)', shapedNoUser.avatar === '' && shapedNoUser.title === 'Topic');
const lotto = rewardsRoute.shapeLottoWinner({ id: 'l1', uid: 'u9', username: 'snap', prize_won: '250 Plusses', created_at: 5 }, { username: 'live', name: 'Live', avatar: 'https://x/b.jpg' });
ok('lotto shape real avatar+prize', lotto.avatar === 'https://x/b.jpg' && lotto.prize === '250 Plusses' && !('certificate' in lotto));
const rewardsSrc = read('server/routes/rewards.js');
ok('winners endpoint mounted in rewards router', rewardsSrc.includes("router.get('/winners'") && rewardsSrc.includes("['quiz', 'forum', 'lotto']"));
const winners = read('pages/Winners.tsx');
ok('winners tabs quiz/forum/lotto', winners.includes("key: 'quiz'") && winners.includes("key: 'forum'") && winners.includes("key: 'lotto'"));
ok('winners uses global endpoint', winners.includes('/rewards/winners?source=${source}'));
ok('winners no picsum/cert field', !winners.includes('picsum') && !winners.includes('.certificate') && !winners.includes('canViewCertificate'));
ok('winners real avatar component', winners.includes('<Avatar src={w.avatar}'));

// ── 6 Gift Shop tiles ────────────────────────────────────────────────
const constants = read('constants.tsx');
ok('Profile Shop tile /shop', constants.includes("{ id: AppRoute.SHOP, name: 'Profile Shop'"));
ok('Gift Shop tile /gifts', constants.includes("{ id: 'gifts', name: 'Gift Shop'"));
ok('no Gift Shop label on /shop', !constants.includes("AppRoute.SHOP, name: 'Gift Shop'"));
const apps = read('pages/Apps.tsx');
ok('apps routes shop+gifts valid', apps.includes("'shop',") && apps.includes("'gifts',"));

console.log(`appsPartialC harness: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
