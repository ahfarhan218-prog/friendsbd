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
  stripGameForViewer, overlappingActiveReveal, revealPrice,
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

// Active-overlap block (2026-12-24): any active Reveal blocks buying
// an overlapping pack until expiry; non-overlapping Single allowed.
const day = 86400000;
ok('active golden single blocks golden single', overlappingActiveReveal(goldenOnly, SINGLE_REVEAL_PLANS['golden-3'], now)?.until === now + 100000);
ok('active golden single blocks combo', overlappingActiveReveal(goldenOnly, REVEAL_PLANS[1], now) !== null);
ok('active golden single allows silver single', overlappingActiveReveal(goldenOnly, SINGLE_REVEAL_PLANS['silver-3'], now) === null);
ok('active golden single allows color single', overlappingActiveReveal(goldenOnly, SINGLE_REVEAL_PLANS['color-7'], now) === null);
ok('active combo blocks every pack', [REVEAL_PLANS[1], SINGLE_REVEAL_PLANS['golden-3'], SINGLE_REVEAL_PLANS['silver-5'], SINGLE_REVEAL_PLANS['color-7']].every((pl) => overlappingActiveReveal(comboUser, pl, now) !== null));
ok('combo blocked until latest overlapping expiry', overlappingActiveReveal({ silverRevealUntil: now + day, colorRevealUntil: now + 5 * day }, REVEAL_PLANS[2], now)?.until === now + 5 * day);
ok('expired reveal blocks nothing', overlappingActiveReveal({ goldenRevealUntil: now - 1, ballRevealUntil: now - 1 }, REVEAL_PLANS[1], now) === null);
ok('no reveal blocks nothing', overlappingActiveReveal({}, SINGLE_REVEAL_PLANS['golden-3'], now) === null);

// Route wiring
const users = read('server/routes/users.js');
ok('subscribe route Elite-only 403', users.includes("code: 'ELITE_ONLY'") && users.includes('if (!isPremiumActive(user))'));
ok('subscribe resolves combo + single plans', users.includes('resolveRevealPlan(req.body'));
ok('subscribe charges plan currency atomically', users.includes('[plan.currency]: { $gte: revealCost }') && users.includes('$subtract'));
ok('subscribe blocks overlapping active reveal 409', users.includes("code: 'REVEAL_ACTIVE'") && users.includes('overlappingActiveReveal(user, plan, now0)'));
ok('subscribe atomic overlap guard in write filter', users.includes('expiredOrAbsent') && users.includes("expiredOrAbsent('ballRevealUntil')"));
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

// Reveal UI — Subscribe page (2026-12-24 swap: Reveal packs moved
// from Profile Shop to Subscribe; Elite pack moved to Shop)
const shop = read('components/RevealPacks.tsx');
ok('Reveal combo mirror 5/7/10 RP', shop.includes("cost: 5, days: 3") && shop.includes("cost: 7, days: 5") && shop.includes("cost: 10, days: 7") && shop.includes("currencyLabel: 'RP'"));
ok('Reveal single mirror 30/45/60 Plusses', shop.includes('{ days: 3, cost: 30 }') && shop.includes('{ days: 5, cost: 45 }') && shop.includes('{ days: 7, cost: 60 }') && shop.includes("currencyLabel: 'Plusses'"));
ok('Reveal shows Combo + Single sections', shop.includes('Combo Pack') && shop.includes('Single Packs'));
ok('Reveal shows RP + Plusses balances', shop.includes('RP Balance') && shop.includes('Plusses Balance'));
ok('Reveal non-Elite locked to Shop', shop.includes('Elite Only') && shop.includes("navigate('/shop')"));
ok('Reveal posts pack + days', shop.includes('JSON.stringify({ pack: plan.pack, days: plan.days })'));
ok('Reveal active pack disabled with expiry date', shop.includes('isBlocked') && shop.includes('Active until') && shop.includes('you can buy again after'));
const subscribePage = read('pages/Subscribe.tsx');
const shopPage = read('pages/Shop.tsx');
const elitePack = read('components/ElitePack.tsx');
ok('Subscribe page renders RevealPacks, no Elite plans', subscribePage.includes('<RevealPacks') && !subscribePage.includes('TAKA_TIERS'));
ok('Shop renders ElitePack, no Reveal plans', shopPage.includes('<ElitePack') && !shopPage.includes('COMBO_PLANS') && !shopPage.includes('subscribe-reveal'));
ok('ElitePack keeps Taka/RP purchase endpoints', elitePack.includes('/elite/upgrade-via-wallet') && elitePack.includes('/elite/upgrade-via-rp') && elitePack.includes('TAKA_TIERS'));
ok('Cross links Shop<->Subscribe', shopPage.includes("navigate('/subscribe')") && subscribePage.includes("navigate('/shop')"));
ok('Reveal CTA goes Subscribe, Elite CTA goes Shop', read('components/RevealRadar.tsx').includes("navigate('/subscribe')") && read('components/RevealRadar.tsx').includes("navigate('/shop')") && read('pages/GoldenCoinGame.tsx').includes("navigate('/subscribe')"));
ok('EliteTools reveal CTA Subscribe, unlock CTA Shop', read('pages/EliteTools.tsx').includes("navigate('/subscribe')} className=\"pf-btn pf-btn-primary w-full\">Subscribe Reveal Pack") && !read('pages/EliteTools.tsx').includes("navigate('/subscribe')} className=\"pf-btn pf-btn-primary w-full\">Subscribe to unlock"));
ok('/premium redirects to Shop elite pack', read('App.tsx').includes('path="/premium"') && read('App.tsx').includes('Navigate to="/shop"'));

// Game pages use per-game entitlement
ok('Golden page golden entitlement', read('pages/GoldenCoinGame.tsx').includes("hasRevealOf(u, 'golden_coin')"));
ok('Silver page silver entitlement', read('pages/SilverCoinGame.tsx').includes("hasRevealOf(u, 'silver_coin')"));
ok('Color page color entitlement', read('pages/ColorBallGame.tsx').includes("hasRevealOf(u, 'color_ball')"));
ok('EliteTools golden entitlement', read('pages/EliteTools.tsx').includes("hasRevealOf(me, 'golden_coin')"));
ok('RevealRadar component exists', fs.existsSync(path.join(__dirname, '..', '..', 'components/RevealRadar.tsx')));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
