// Economy caps harness (group A, 2026-12-23): arena 5/day + 1h cooldown
// + 10 AP win, old Mystery Castle removed, duel reward caps (3/day,
// same pair once/day). Pure state math + source assertions for the
// atomic-claim wiring (no DB in harness, same style as other harnesses).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only';
const fs = require('fs'); const path = require('path');
const e = require('../utils/economyCaps');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const exists = (f) => fs.existsSync(path.join(__dirname, '..', '..', f));

// ── Constants ──
ok('arena limit 5/day', e.ARENA_DAILY_LIMIT === 5);
ok('arena cooldown 1h', e.ARENA_COOLDOWN_MS === 3600000);
ok('arena win 10 AP (was 50)', e.ARENA_WIN_AP === 10);
ok('duel rewarded wins 3/day', e.DUEL_REWARDED_WINS_PER_DAY === 3);

// ── Arena state math (fixed clock: 2026-12-23 12:00 Dhaka = 06:00Z) ──
const noon = Date.UTC(2026, 11, 23, 6, 0, 0);
ok('dhaka day', e.dhakaDay(noon) === '2026-12-23');
ok('dhaka day rolls at 18:00Z', e.dhakaDay(Date.UTC(2026, 11, 23, 18, 0, 1)) === '2026-12-24');
ok('next dhaka midnight', e.nextDhakaMidnight(noon) === Date.UTC(2026, 11, 23, 18, 0, 0));
const fresh = e.arenaState({}, noon);
ok('fresh user can battle, 5 left', fresh.canBattle && fresh.remaining === 5 && fresh.used === 0);
const cooling = e.arenaState({ arenaBattlesDate: '2026-12-23', arenaBattlesToday: 1, lastArenaBattleAt: noon - 30 * 60000 }, noon);
ok('30m after battle: cooldown blocks', !cooling.canBattle && cooling.reason === 'cooldown' && cooling.cooldownRemainingMs === 30 * 60000 && cooling.remaining === 4);
const cooled = e.arenaState({ arenaBattlesDate: '2026-12-23', arenaBattlesToday: 1, lastArenaBattleAt: noon - 3600000 }, noon);
ok('exactly 1h after: can battle', cooled.canBattle);
const capped = e.arenaState({ arenaBattlesDate: '2026-12-23', arenaBattlesToday: 5, lastArenaBattleAt: noon - 2 * 3600000 }, noon);
ok('5 used: daily limit blocks', !capped.canBattle && capped.reason === 'daily-limit' && capped.remaining === 0);
ok('daily-limit next battle = midnight', capped.nextBattleAt === Date.UTC(2026, 11, 23, 18, 0, 0));
const yesterday = e.arenaState({ arenaBattlesDate: '2026-12-22', arenaBattlesToday: 5, lastArenaBattleAt: noon - 2 * 3600000 }, noon);
ok('new Dhaka day resets count', yesterday.canBattle && yesterday.remaining === 5);

// ── Duel reward state math ──
ok('pair key order-independent', e.duelPairKey('b', 'a') === e.duelPairKey('a', 'b'));
const dFresh = e.duelRewardState({}, 'a|b', noon);
ok('fresh winner can be rewarded', dFresh.canReward && dFresh.remainingRewardedWins === 3);
const dPair = e.duelRewardState({ duelRewardDate: '2026-12-23', duelRewardedWins: 1, duelRewardedPairs: ['a|b'] }, 'a|b', noon);
ok('same pair again today: blocked', !dPair.canReward && dPair.reason === 'pair-already-rewarded');
const dOtherPair = e.duelRewardState({ duelRewardDate: '2026-12-23', duelRewardedWins: 1, duelRewardedPairs: ['a|b'] }, 'a|c', noon);
ok('different pair same day: allowed', dOtherPair.canReward && dOtherPair.remainingRewardedWins === 2);
const dCap = e.duelRewardState({ duelRewardDate: '2026-12-23', duelRewardedWins: 3, duelRewardedPairs: ['a|b', 'a|c', 'a|d'] }, 'a|e', noon);
ok('3 rewarded wins: daily cap blocks', !dCap.canReward && dCap.reason === 'daily-cap' && dCap.remainingRewardedWins === 0);
const dYesterday = e.duelRewardState({ duelRewardDate: '2026-12-22', duelRewardedWins: 3, duelRewardedPairs: ['a|b'] }, 'a|b', noon);
ok('new Dhaka day resets duel caps', dYesterday.canReward && dYesterday.remainingRewardedWins === 3);
ok('cap messages clear', e.DUEL_CAP_MESSAGES['daily-cap'].includes('3 rewarded wins/day') && e.DUEL_CAP_MESSAGES['pair-already-rewarded'].includes('once/day'));

// ── Atomic wiring (source) ──
const caps = read('server/utils/economyCaps.js');
ok('arena claim is conditional $expr update', caps.includes('claimArenaBattle') && caps.includes("arenaBattlesToday") && caps.includes('lastArenaBattleAt: now'));
ok('duel credit filter checks cap+pair atomically', caps.includes('duelRewardedPairs') && caps.includes('$concatArrays') && caps.includes('DUEL_REWARDED_WINS_PER_DAY'));
ok('duel award idempotent via rewardClaimed flip', caps.includes("rewardClaimed: { $ne: true }"));

const monster = read('server/routes/monster.js');
ok('arena claims slot before battle', monster.indexOf('claimArenaBattle(userId, now)') > -1 && monster.indexOf('claimArenaBattle(userId, now)') < monster.indexOf('Generate Boss'));
ok('arena no +50 AP left', !monster.includes("bossRound2('ap', 50)") && !monster.includes('earned +50'));
ok('arena response paid/balance/remaining', monster.includes('paid, rewardAp: paid, balance, remaining'));
ok('arena 429 on cap/cooldown', monster.includes('ARENA_DAILY_LIMIT') && monster.includes('ARENA_COOLDOWN'));
ok('arena team deduped, max 3', monster.includes('new Set(teamIds)') && monster.includes('teamIds.length > 3'));

const mc = read('pages/MonsterCatcher.tsx');
ok('arena UI text 10 AP + limits', mc.includes('Winning grants +10 AP! Max 5 battles per day, with a 1 hour cooldown') && !mc.includes('+50 AP'));

// ── Old Mystery Castle removed ──
ok('MysteryCastle page deleted', !exists('pages/MysteryCastle.tsx'));
const app = read('App.tsx');
ok('App no MysteryCastle import', !app.includes("from './pages/MysteryCastle'"));
ok('/castle redirects to magic', app.includes('<Route path="/castle"') && app.includes('Navigate to="/magic-mystery-castle"'));
ok('magic castle route untouched', app.includes('path="/magic-mystery-castle"') && exists('pages/MagicMysteryCastle.tsx'));
const games = read('server/routes/games.js');
ok('castle resolve 410 gone', games.includes("router.all('/castle/resolve'") && games.includes('res.status(410)'));
ok('castle silver reward path gone', !games.includes('CASTLE_WIN_SILVER') && !games.includes('CASTLE_TRAP_POINTS') && !games.includes('silverPoints: outcome'));
ok('Apps tile/valid-route castle gone', !read('constants.tsx').includes('AppRoute.CASTLE') && !read('pages/Apps.tsx').includes("'castle',"));
ok('types castle gone', !read('types.ts').includes('CastleState') && !read('types.ts').includes("CASTLE = 'castle'"));
const timeline = read('pages/Timeline.tsx');
ok('Timeline castle links go to magic', timeline.includes("if (m.includes('Mystery Castle')) return '/magic-mystery-castle';") && timeline.includes("stored === '/castle') return '/magic-mystery-castle'"));

// ── Duel paths share capped award ──
const duels = read('server/routes/duels.js');
ok('duels use awardDuelWinner', duels.includes('awardDuelWinner(duel, winnerId'));
ok('duels no direct uncapped credit', !duels.includes('$inc: { reputation_points'));
ok('duels capped notify + reward in response', duels.includes('No reward this time') && duels.includes('winnerId, reward'));
const modQueue = read('server/routes/modQueue.js');
ok('modQueue settlement uses awardDuelWinner', modQueue.includes('awardDuelWinner(duel, winnerId'));
ok('modQueue no direct uncapped duel credit', !modQueue.includes('$inc: { reputation_points: settleRp'));
ok('modQueue capped notify', modQueue.includes('No reward this time'));
const userModel = read('server/models/User.js');
ok('user cap fields present', ['arenaBattlesToday', 'lastArenaBattleAt', 'duelRewardedWins', 'duelRewardedPairs'].every(f => userModel.includes(f)));
ok('duel reward fields present', read('server/models/Duel.js').includes('rewardClaimed'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
