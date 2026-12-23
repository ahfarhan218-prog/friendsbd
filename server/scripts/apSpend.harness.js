// AP spend harness (economy group C): Profile Shop AP price option +
// shout boost AP option. Exercises the real shop catalog/discount code
// and the real economy deductBalance with stubbed models (atomic
// guard, ap+balance_ap mirror, wallet + AP history rows), plus source
// checks for the payWith allow-lists and the UI choices/toasts.
// Run: node server/scripts/apSpend.harness.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only';
const fs = require('fs'); const path = require('path');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

(async () => {
  const shop = require('../routes/shop');
  const catalog = shop.SHOP_CATALOG;
  const goldUser = { verifiedBought: { type: 'gold', expiresAt: Date.now() + 1e9 } };

  // ── Catalog AP prices ──────────────────────────────────────────────
  ok('catalog has 15 items', catalog.length === 15);
  ok('every item has an AP price', catalog.every(i => Number.isInteger(i.apCost)));
  ok('AP prices within 300-1500', catalog.every(i => i.apCost >= 300 && i.apCost <= 1500));
  for (const kind of ['frame', 'badgeColor', 'theme']) {
    ok(`${kind} items all AP-priced`, catalog.filter(i => i.kind === kind).every(i => i.apCost >= 300));
  }
  const byId = Object.fromEntries(catalog.map(i => [i.id, i]));
  ok('badge tier 300 AP', byId.badge_red.apCost === 300 && byId.badge_blue.apCost === 300);
  ok('theme tier 1500 AP', byId.theme_ocean.apCost === 1500 && byId.theme_midnight.apCost === 1500);
  ok('elite diamond top tier 1500 AP', byId.frame_elite_diamond.apCost === 1500 && byId.frame_elite_diamond.eliteOnly);
  ok('existing pts/RP prices unchanged', byId.frame_gold.cost === 500 && byId.frame_gold.costCurrency === 'points'
    && byId.badge_gold.cost === 400 && byId.badge_gold.costCurrency === 'reputation_points');

  // ── Discount rule: same for AP as pts/RP ───────────────────────────
  ok('normal AP price = list', shop.discountedApCost(byId.badge_red, false, null) === 300);
  ok('Elite 10% off AP', shop.discountedApCost(byId.badge_red, true, null) === 270);
  ok('Gold Tick 50% off AP', shop.discountedApCost(byId.badge_red, false, goldUser) === 150);
  ok('Gold+Elite does not stack (50% total)', shop.discountedApCost(byId.badge_red, true, goldUser) === 150);
  ok('Elite 10% off theme AP', shop.discountedApCost(byId.theme_ocean, true, null) === 1350);
  ok('pts discount unchanged', shop.discountedCost(byId.frame_gold, true, null) === 450);

  // ── economy.deductBalance AP path (stubbed models, real code) ─────
  const User = require('../models/User');
  const WalletTransaction = require('../models/WalletTransaction');
  const { ApTransaction } = require('../models/ApTransaction');
  const economy = require('../utils/economy');
  ok('ap is an allowed balance field', economy.BALANCE_FIELDS.includes('ap'));
  const inc = economy.balanceInc('ap', -100);
  ok('balanceInc mirrors ap->balance_ap', inc.ap === -100 && inc.balance_ap === -100 && Object.keys(inc).length === 2);
  ok('balanceInc leaves other fields single', Object.keys(economy.balanceInc('goldenCoins', -50)).length === 1);

  let doc, walletRows, apRows, lastFilter, lastUpdate;
  const reset = (d) => { doc = { ...d }; walletRows = []; apRows = []; lastFilter = null; lastUpdate = null; };
  User.findOneAndUpdate = (filter, update) => {
    lastFilter = filter; lastUpdate = update;
    // Simulate the atomic guard + $inc exactly as Mongo would.
    const field = Object.keys(filter).find(k => filter[k] && typeof filter[k] === 'object' && '$gte' in filter[k]);
    const matches = doc.id === filter.id && (!field || (doc[field] || 0) >= filter[field].$gte);
    if (matches) for (const [k, v] of Object.entries(update.$inc || {})) doc[k] = (doc[k] || 0) + v;
    return { lean: async () => (matches ? { ...doc } : null) };
  };
  WalletTransaction.findOneAndUpdate = async (filter, update) => { walletRows.push(update.$set); return update.$set; };
  ApTransaction.create = async (row) => { apRows.push(row); return row; };

  reset({ id: 'u1', ap: 250.5, balance_ap: 250.5, totalAp: 900, weeklyAp: 200, goldenCoins: 10 });
  const paid = await economy.deductBalance('u1', 'ap', 100, 'Shout boost s1 (6h)', { apActionType: 'SHOUT_BOOST', sourceId: 's1' });
  ok('AP debit succeeds when balance covers', !!paid && paid.ap === 150.5);
  ok('balance_ap mirrored in same update', paid.balance_ap === 150.5 && lastUpdate.$inc.balance_ap === -100);
  ok('guard is canonical ap >= cost', lastFilter.ap && lastFilter.ap.$gte === 100);
  ok('earned counters untouched (totalAp/weeklyAp)', doc.totalAp === 900 && doc.weeklyAp === 200
    && !('totalAp' in lastUpdate.$inc) && !('weeklyAp' in lastUpdate.$inc) && !('todayAp' in lastUpdate.$inc));
  ok('wallet history row: -100 ap purchase', walletRows.length === 1 && walletRows[0].amount === -100
    && walletRows[0].currency === 'ap' && walletRows[0].type === 'purchase' && /Shout boost/.test(walletRows[0].note));
  ok('AP history row: SHOUT_BOOST -100 sourceId', apRows.length === 1 && apRows[0].amount_delta === -100
    && apRows[0].action_type === 'SHOUT_BOOST' && apRows[0].sourceId === 's1' && apRows[0].user_id === 'u1');

  reset({ id: 'u1', ap: 99.9, balance_ap: 99.9, totalAp: 900 });
  const denied = await economy.deductBalance('u1', 'ap', 100, 'Shout boost s2 (6h)', { apActionType: 'SHOUT_BOOST', sourceId: 's2' });
  ok('insufficient AP -> null, no debit', denied === null && doc.ap === 99.9 && doc.balance_ap === 99.9);
  ok('insufficient AP -> no history rows', walletRows.length === 0 && apRows.length === 0);

  reset({ id: 'u1', ap: 500, balance_ap: 500, goldenCoins: 80 });
  const paidGold = await economy.deductBalance('u1', 'goldenCoins', 50, 'Shout boost s3 (6h)');
  ok('golden debit unchanged, AP untouched', paidGold.goldenCoins === 30 && doc.ap === 500 && apRows.length === 0
    && walletRows[0].currency === 'goldenCoins');

  let threw = false;
  try { await economy.deductBalance('u1', 'balance_ap', 10, 'x'); } catch { threw = true; }
  ok('balance_ap alone is not a spendable field', threw);
  threw = false;
  try { await economy.deductBalance('u1', 'plusses', 10, 'x'); } catch { threw = true; }
  ok('non-allow-listed field rejected', threw);

  // ── Route source: allow-lists, prices, responses ───────────────────
  const shopSrc = read('server/routes/shop.js');
  ok('shop payWith allow-list (ap or own currency)', shopSrc.includes("payWith !== 'ap' && payWith !== item.costCurrency"));
  ok('shop never reads a client price', !/req\.body[^\n]*(cost|price|amount)/.test(shopSrc));
  ok('shop AP debit atomic with cosmetics add', shopSrc.includes('[field]: { $gte: chargedCost }, cosmetics: { $ne: itemId }')
    && shopSrc.includes('$inc: balanceInc(field, -chargedCost), $addToSet: { cosmetics: itemId }'));
  ok('shop eliteOnly gate before debit (any currency)', shopSrc.indexOf('item.eliteOnly && !isElite') < shopSrc.indexOf('balanceInc(field'));
  ok('shop writes AP history SHOP_PURCHASE', shopSrc.includes("recordApSpend(req.user.id, chargedCost, 'SHOP_PURCHASE', itemId)"));
  ok('shop insufficient message names needed/have', shopSrc.includes('Not enough ${label} to buy ${item.name} (${chargedCost} ${label} needed, you have ${have} ${label})'));
  ok('shop response paid+balance+ap mirror', shopSrc.includes('paid: chargedCost') && shopSrc.includes('balance: updated[field]')
    && shopSrc.includes('balance_ap: updated.balance_ap'));
  ok('catalog exposes discountedApCost', shopSrc.includes('discountedApCost: discountedApCost(item, isElite, me)'));

  const shoutSrc = read('server/routes/shouts.js');
  ok('boost AP price 100/6h, golden 50/6h', shoutSrc.includes('const SHOUT_BOOST_COST_AP = 100;')
    && shoutSrc.includes('const SHOUT_BOOST_COST_GOLDEN = 50;'));
  ok('boost payWith allow-list', shoutSrc.includes("payWith !== 'goldenCoins' && payWith !== 'ap'"));
  ok('boost price scales per 6h block (no 72h for 6h price)', shoutSrc.includes('const blocks = Math.ceil(hours / 6);')
    && shoutSrc.includes('* blocks'));
  ok('boost never reads a client price', !/req\.body\?\.(cost|price|amount)/.test(shoutSrc));
  ok('boost AP history via deductBalance opts', shoutSrc.includes("{ apActionType: 'SHOUT_BOOST', sourceId: shout.id }"));
  ok('boost insufficient message names needed/have', shoutSrc.includes('Not enough ${label} for a shout boost (${boostCost} ${label} needed, you have ${have} ${label})'));
  ok('boost response paid+balance+ap mirror', shoutSrc.includes('paid: boostCost') && shoutSrc.includes('balance: paid[field]')
    && shoutSrc.includes('balance_ap: paid.balance_ap'));
  ok('boost Gold discount both currencies, no Elite discount stated', shoutSrc.includes('goldDiscountedPrice(listCost, me)')
    && shoutSrc.includes('no Elite discount on boosts'));

  // ── UI source: choices + paid/balance toasts ───────────────────────
  const shopUi = read('pages/Shop.tsx');
  ok('Shop header shows AP balance', shopUi.includes('formatAp(activeUser?.ap'));
  ok('Shop AP buy button per item', shopUi.includes("handleBuy(item, 'ap')") && shopUi.includes('⚡ {apLabel(item)}'));
  ok('Shop toast paid+balance', shopUi.includes('Paid ${res.paid} ${paidLabel}') && shopUi.includes('Balance:'));
  ok('Shop syncs ap session from response', shopUi.includes('s.ap = res.ap') && shopUi.includes('s.balance_ap = res.balance_ap'));
  const card = read('components/ShoutCard.tsx');
  ok('ShoutCard golden + AP boost choices', card.includes("handleBoost('goldenCoins')") && card.includes("handleBoost('ap')")
    && card.includes('AP / 6h') && card.includes('golden / 6h'));
  ok('ShoutCard toast paid+balance', card.includes('Paid ${res.paid} ${paidLabel}') && card.includes('Balance:'));
  const api = read('services/siteFeatures.ts');
  ok('API client sends payWith only', api.includes("buy: (itemId: string, payWith?") && api.includes('payWith?: \'goldenCoins\' | \'ap\''));

  console.log(`\n${pass}/${pass + fail} pass`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
