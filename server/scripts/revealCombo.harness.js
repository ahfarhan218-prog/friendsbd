// Coin & Ball Reveal harness (2026-12-24): Elite-only next-drop
// countdowns. Combo Pack (all 3 games) in RP: 3d=5, 5d=7, 7d=10.
// Single Pack (one game) in Plusses: 3d=30, 5d=45, 7d=60 each.
const fs = require('fs'); const path = require('path');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
const {
  REVEAL_PLANS, SINGLE_REVEAL_PLANS, resolveRevealPlan,
  effectiveRevealUntil, hasRevealEntitlement, canSeeNextSpawn,
  stripGameForViewer, revealPrice,
} = require('../utils/revealSubscription');

const now = Date.now();
const goldUser = { verifiedBought: { type: 'gold', expiresAt: now + 86400000 } };

// Combo prices + currency
ok('combo 3 days = 5 RP', REVEAL_PLANS[1].days === 3 && REVEAL_PLANS[1].cost === 5 && REVEAL_PLANS[1].currency === 'reputation_points');
ok('combo 5 days = 7 RP', REVEAL_PLANS[2].days === 5 && REVEAL_PLANS[2].cost === 7);
ok('combo 7 days = 10 RP', REVEAL_PLANS[3].days === 7 && REVEAL_PLANS[3].cost === 10);
ok('combo covers all 3 games', REVEAL_PLANS[1].games.length === 3);
ok('combo Gold Tick 50% off ceil: 3/4/5 RP', [1, 2, 3].map((i) => revealPrice(REVEAL_PLANS[i], goldUser, now)).join('/') === '3/4/5');
ok('expired Gold Tick pays full combo', revealPrice(REVEAL_PLANS[3], { verifiedBought: { type: 'gold', expiresAt: now - 1 } }, now) === 10);

// Single prices + currency, every game
for (const pack of ['golden', 'silver', 'color']) {
  ok(`${pack} single 3d=30 Plusses`, SINGLE_REVEAL_PLANS[`${pack}-3`].cost === 30 && SINGLE_REVEAL_PLANS[`${pack}-3`].currency === 'plusses');
  ok(`${pack} single 5d=45 Plusses`, SINGLE_REVEAL_PLANS[`${pack}-5`].cost === 45);
  ok(`${pack} single 7d=60 Plusses`, SINGLE_REVEAL_PLANS[`${pack}-7`].cost === 60);
  ok(`${pack} single covers 1 game`, SINGLE_REVEAL_PLANS[`${pack}-3`].games.length === 1);
}
ok('single Gold Tick 50% off ceil: 15/23/30', [3, 5, 7].map((d) => revealPrice(SINGLE_REVEAL_PLANS[`golden-${d}`], goldUser, now)).join('/') === '15/23/30');

// Plan resolution
ok('legacy pkg buys combo', resolveRevealPlan({ pkg: 2 }) === REVEAL_PLANS[2]);
ok('pack combo + days', resolveRevealPlan({ pack: 'combo', days: 7 }) === REVEAL_PLANS[3]);
ok('pack silver single', resolveRevealPlan({ pack: 'silver', days: 5 }) === SINGLE_REVEAL_PLANS['silver-5']);
ok('game color single', resolveRevealPlan({ game: 'color_ball', days: 3 }) === SINGLE_REVEAL_PLANS['color-3']);
ok('invalid pack rejected', resolveRevealPlan({ pack: 'golden', days: 4 }) === null && resolveRevealPlan({ pkg: 9 }) === null && resolveRevealPlan({}) === null);

// Per-game entitlement
const goldenOnly = { goldenRevealUntil: now + 100000 };
ok('golden single reveals golden', hasRevealEntitlement(goldenOnly, 'golden_coin', now) === true);
ok('golden single does NOT reveal silver', hasRevealEntitlement(goldenOnly, 'silver_coin', now) === false);
ok('golden single does NOT reveal color', hasRevealEntitlement(goldenOnly, 'color_ball', now) === false);
const comboUser = { ballRevealUntil: now + 100000 };
ok('combo reveals all 3', ['golden_coin', 'silver_coin', 'color_ball'].every((g) => hasRevealEntitlement(comboUser, g, now)));
ok('effective expiry per game = max(own, combo)',
  effectiveRevealUntil({ ballRevealUntil: 100, silverRevealUntil: 200 }, 'silver_coin') === 200 &&
  effectiveRevealUntil({ ballRevealUntil: 300, silverRevealUntil: 200 }, 'silver_coin') === 300 &&
  effectiveRevealUntil({ ballRevealUntil: 300, silverRevealUntil: 200 }, 'color_ball') === 300);
ok('expired = no entitlement', hasRevealEntitlement({ ballRevealUntil: now - 1, colorRevealUntil: now - 1 }, 'color_ball', now) === false);
ok('admin can see any spawn', canSeeNextSpawn({ role: 'admin' }, 'silver_coin', now) === true);
ok('non-subscriber cannot see spawn', canSeeNextSpawn({ role: 'member' }, 'golden_coin', now) === false);

// Per-game strip
const silverGame = { id: 'silver_coin', nextSpawnTime: now + 60000 };
ok('strip hides silver for golden-only subscriber', stripGameForViewer(silverGame, goldenOnly, now).nextSpawnTime === null);
ok('strip keeps silver for silver subscriber', stripGameForViewer(silverGame, { silverRevealUntil: now + 1000 }, now).nextSpawnTime === silverGame.nextSpawnTime);
ok('strip keeps silver for combo subscriber', stripGameForViewer(silverGame, comboUser, now).nextSpawnTime === silverGame.nextSpawnTime);
ok('strip does not mutate original', silverGame.nextSpawnTime === now + 60000);

// Route wiring
const users = read('server/routes/users.js');
ok('subscribe route Elite-only 403', users.includes("code: 'ELITE_ONLY'") && users.includes('if (!isPremiumActive(user))'));
ok('subscribe resolves combo + single plans', users.includes('resolveRevealPlan(req.body'));
ok('subscribe charges plan currency atomically', users.includes('[plan.currency]: { $gte: revealCost }') && users.includes('$subtract'));
ok('subscribe extends each covered game from max(own, combo, now)', users.includes('extendFrom(REVEAL_GAMES[gameId].field)') && users.includes("'$ballRevealUntil'"));
ok('combo sets combo field', users.includes("if (plan.pack === 'combo')") && users.includes('setFields.ballRevealUntil'));
ok('RP history for combo', users.includes("sourceType: 'reveal_combo'"));
ok('Plusses history for single', users.includes("sourceType: 'reveal_single'") && users.includes("currency: 'plusses'"));
ok('paid + balance in response', users.includes('paid: revealCost') && users.includes('balance: balanceAfter') && users.includes('currencyLabel: plan.currencyLabel'));
ok('per-game expiries in response', users.includes('silverRevealUntil: updated.silverRevealUntil') && users.includes('colorRevealUntil: updated.colorRevealUntil'));

// Model + games payload
const model = read('server/models/User.js');
ok('model has per-game reveal fields', ['goldenRevealUntil', 'silverRevealUntil', 'colorRevealUntil', 'ballRevealUntil'].every((f) => model.includes(f)));
const games = read('server/routes/games.js');
ok('games viewer selects all reveal fields', games.includes('silverRevealUntil: 1') && games.includes('colorRevealUntil: 1'));
ok('games payload strips per game', games.includes('stripGameForViewer(g, viewer)') && games.includes('stripGameForViewer(game, viewer)'));

// Shop UI
const shop = read('pages/Shop.tsx');
ok('Shop combo mirror 5/7/10 RP', shop.includes("cost: 5, days: 3") && shop.includes("cost: 7, days: 5") && shop.includes("cost: 10, days: 7") && shop.includes("currencyLabel: 'RP'"));
ok('Shop single mirror 30/45/60 Plusses', shop.includes('{ days: 3, cost: 30 }') && shop.includes('{ days: 5, cost: 45 }') && shop.includes('{ days: 7, cost: 60 }') && shop.includes("currencyLabel: 'Plusses'"));
ok('Shop shows Combo + Single sections', shop.includes('Combo Pack') && shop.includes('Single Packs'));
ok('Shop shows RP + Plusses balances', shop.includes('RP Balance') && shop.includes('Plusses Balance'));
ok('Shop non-Elite locked', shop.includes('Elite Only'));
ok('Shop posts pack + days', shop.includes('JSON.stringify({ pack: plan.pack, days: plan.days })'));

// Game pages use per-game entitlement
ok('Golden page golden entitlement', read('pages/GoldenCoinGame.tsx').includes("hasRevealOf(u, 'golden_coin')"));
ok('Silver page silver entitlement', read('pages/SilverCoinGame.tsx').includes("hasRevealOf(u, 'silver_coin')"));
ok('Color page color entitlement', read('pages/ColorBallGame.tsx').includes("hasRevealOf(u, 'color_ball')"));
ok('EliteTools golden entitlement', read('pages/EliteTools.tsx').includes("hasRevealOf(me, 'golden_coin')"));
ok('RevealRadar component exists', fs.existsSync(path.join(__dirname, '..', '..', 'components/RevealRadar.tsx')));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
