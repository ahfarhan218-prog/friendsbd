// All Games Closed State harness (2026-12-26): demo compact-card rule
// across the 13 approved games. Source/state checks only; no DB/network.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const has = (p, ...parts) => { const s = read(p); return parts.every((x) => s.includes(x)); };

const card = read('components/GameClosedCard.tsx');
check('shared card demo palette + compact size',
  ['#f0f7ff', '#2563eb', '#1e3a8a', '#16294f', '#5b6b8c', '#d7e5fb', 'rounded-[14px]', 'h-11 w-11', 'text-[9.5px]'].every((x) => card.includes(x)));
check('shared card one action + countdown + Dhaka helpers',
  has('components/GameClosedCard.tsx', 'data-game-closed-card', 'countdownLabel', 'actionLabel', 'formatDhakaDateTime', 'formatCountdownMs', 'msUntilDhakaMidnight', "timeZone: 'Asia/Dhaka'"));
check('shared page is card-only wrapper', card.includes('GameClosedPage') && card.includes('overflow-x-hidden'));

check('Silver closed + daily-limit compact page',
  has('pages/SilverCoinGame.tsx', 'GameClosedPage', "name=\"Silver Rush\"", "pill={limitReached ? 'Daily Limit' : 'Closed'}", 'Daily 10:00 AM – 3:00 PM BDT', 'nextOpeningDay', '/silver-leaderboard'));
check('Golden closed + daily-limit compact page',
  has('pages/GoldenCoinGame.tsx', 'GameClosedPage', "name=\"Golden Coin\"", 'Daily 5:00 PM – 12:00 AM BDT', 'nextOpeningLabel', 'opensIn', '/coin-leaderboard'));
check('Color closed + daily-limit compact page',
  has('pages/ColorBallGame.tsx', 'GameClosedPage', "name=\"Color Ball\"", 'Daily 5:00 PM – 12:00 AM BDT', 'nextOpeningCountdown', '/color-ball-leaderboard'));
check('coin open arena/reveal preserved',
  ['SilverCoinGame', 'GoldenCoinGame', 'ColorBallGame'].every((g) => has(`pages/${g}.tsx`, 'CoinArena', 'RevealRadar')));

const mmc = read('pages/MagicMysteryCastle.tsx');
check('MMC completed exact approved text dynamic name/reward/countdown',
  ['🎉 Congratulations, {playerName}!', "🏆 Today's Target Completed", "You have completed today's Magic Mystery Castle journey and claimed your reward: {reward}.", 'Come back tomorrow at 10:00 AM BDT for a new target.', 'countdownLabel="Next journey in"', '🏠 Back to Home'].every((x) => mmc.includes(x)));
check('MMC closed + expired compact, target/bus/key journey preserved',
  has('pages/MagicMysteryCastle.tsx', "status === 'EXPIRED'", "pill=\"Closed\"", "pill=\"Expired\"", "status === 'TARGET_ACTIVE'", "status === 'ON_BUS_15M'", "status === 'WAITING_FOR_KEY'", 'Board The Castle Bus'));
check('MMC completed gate is status-only, not 100% target',
  mmc.includes("status === 'COMPLETED' || status === 'EXPIRED' || !open") && mmc.includes('const done = percent >= 100'));

check('Quiz schedule browsing stays, non-staff closed/upcoming compact',
  has('pages/ManualQuiz.tsx', 'GameClosedCard', "quiz.status !== 'running' && !needsStaffControls", 'needsStaffControls', 'canSelectWinners', 'View Results', 'Open Topic', 'Winner Selection'));
check('Tournament schedule browsing stays, non-staff closed/upcoming compact',
  has('pages/TournamentAnnouncement.tsx', 'GameClosedCard', "m.status !== 'running' && !needsStaffControls", 'canSelectWinner', 'View Result', 'Open Match Topic', 'Select Winner Team'));
check('Cricket Tournament completed/no-event compact + upcoming schedule card',
  has('pages/Tournament.tsx', 'GameClosedPage', 'GameClosedCard', "event.status === 'completed'", "event?.status === 'upcoming'", 'Register / View Entry', 'eventLoadFailed'));

const district = read('pages/DistrictConquest.tsx');
const districtBlock = district.slice(district.indexOf("['frozen', 'archived', 'paused']"), district.indexOf('if (loading && !state)'));
check('District season freeze/paused/archived compact, no fake countdown',
  districtBlock.includes('GameClosedPage') && districtBlock.includes('Season Freeze') && !districtBlock.includes('countdownLabel'));
check('District active map/quiz preserved', has('pages/DistrictConquest.tsx', 'dc-hero', 'District Conquest BD', 'Quiz'));

check('Monster hunt waiting/ready compact, tabs + claim preserved',
  has('pages/MonsterCatcher.tsx', 'GameClosedCard', "pill={timeLeft > 0 ? 'Waiting' : 'Ready'}", 'Claim Reward', 'View Collection', "'collection', 'shop', 'fuse', 'arena', 'market'"));
const lotto = read('pages/LottoService.tsx');
check('Lotto active waiting compact, gift preserved, no fake draw time',
  lotto.includes('GameClosedCard') && lotto.includes('lottoActive') && lotto.includes('Gift Lotto') && lotto.includes('LottoGiftModule') && !lotto.includes('9:00 PM'));
check('Cricket2 finished compact result + BBCode copy/new match preserved',
  has('pages/Cricket2.tsx', 'GameClosedPage', "gameState.finished", 'Copy Result & New Match', 'Final BBCode result', 'copyBBCode', 'newMatch'));
check('Lucky Spin status endpoint + daily-limit compact reset',
  has('server/routes/spin.js', "router.get('/status'", 'dhakaTodayAndReset', 'spinsLeft', 'resetAt')
  && has('services/siteFeatures.ts', "status: () => get<SpinStatus>('/spin/status')")
  && has('pages/LuckySpin.tsx', 'GameClosedPage', 'dailyLimitReached', 'spinApi.status()', "pill=\"Daily Limit\""));
check('Duels empty/waiting/completed compact, necessary actions preserved',
  has('pages/Duels.tsx', 'GameClosedCard', 'waitingOnOpponentItem', 'No duels yet', 'Cancel challenge', 'Accept', 'Decline', 'duelsApi.move'));

const games = [
  'pages/SilverCoinGame.tsx', 'pages/GoldenCoinGame.tsx', 'pages/ColorBallGame.tsx',
  'pages/MagicMysteryCastle.tsx', 'pages/ManualQuiz.tsx', 'pages/TournamentAnnouncement.tsx',
  'pages/Tournament.tsx', 'pages/DistrictConquest.tsx', 'pages/MonsterCatcher.tsx',
  'pages/LottoService.tsx', 'pages/Cricket2.tsx', 'pages/LuckySpin.tsx', 'pages/Duels.tsx',
];
check('all 13 games use shared compact card/page',
  games.every((p) => /GameClosed(Card|Page)/.test(read(p))));

console.log(`\nallGamesClosedCompact: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
