// Marketplace-upgrade harness: official 300-item seed (mocked model, no
// DB), currency/category mapping, sorting, seller rating, and static
// assertions on the money-safety wiring (atomic reserve/debit, reverse
// compensation, official sink, offer claim, admin permission gate).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };
const idx = (s, sub) => s.indexOf(sub);

(async () => {
  const mkt = require('../routes/marketplace');
  const MarketplaceItem = require('../models/MarketplaceItem');
  const src = read('server/routes/marketplace.js');

  // ── Catalog + seed ────────────────────────────────────────────────
  const catalogMod = require('../utils/marketplaceCatalog');
  const catalog = catalogMod.MARKETPLACE_CATALOG || catalogMod.catalog || [];
  ok('catalog exactly 300', catalog.length === 300);
  ok('catalog ids unique', new Set(catalog.map((i) => i.id)).size === 300);

  let capturedOps = null;
  const orig = {
    bulkWrite: MarketplaceItem.bulkWrite,
    updateMany: MarketplaceItem.updateMany,
    countDocuments: MarketplaceItem.countDocuments,
  };
  MarketplaceItem.bulkWrite = async (ops) => { capturedOps = ops; return { ok: 1 }; };
  MarketplaceItem.updateMany = async () => ({ modifiedCount: 0 });
  MarketplaceItem.countDocuments = async () => 300;
  try {
    const r1 = await mkt.seedOfficialMarketplaceItems({ force: true });
    ok('seed reports 300/300', r1.ok && r1.seeded === 300 && r1.total === 300);
    ok('seed bulkWrite 300 upserts', Array.isArray(capturedOps) && capturedOps.length === 300);
    const docs = capturedOps.map((o) => o.updateOne.update.$setOnInsert);
    ok('seed is $setOnInsert only (idempotent, never resets stock/status)',
      capturedOps.every((o) => o.updateOne.upsert === true && !o.updateOne.update.$set && o.updateOne.update.$setOnInsert));
    ok('seed seller friendsbd_official/FriendsBD/official flag',
      docs.every((d) => d.sellerId === 'friendsbd_official' && d.sellerName === 'FriendsBD' && d.sellerOfficial === true));
    ok('seed ids unique + filter matches doc id',
      new Set(docs.map((d) => d.id)).size === 300 &&
      capturedOps.every((o) => o.updateOne.filter.id === o.updateOne.update.$setOnInsert.id));
    ok('seed stock mirrors quantity, currencies canonical',
      docs.every((d) => d.stock === d.quantity && ['plusses', 'goldenCoins', 'silverPoints', 'ap', 'taka'].includes(d.currency)));
    ok('seed expiry: expiresAt set iff expiryDays set',
      docs.every((d) => (d.expiryDays ? d.expiresAt > Date.now() : d.expiresAt === null)));
    const r2 = await mkt.seedOfficialMarketplaceItems();
    ok('seed throttled in-process after success', r2 === r1 || r2.seeded === 300);
  } finally {
    MarketplaceItem.bulkWrite = orig.bulkWrite;
    MarketplaceItem.updateMany = orig.updateMany;
    MarketplaceItem.countDocuments = orig.countDocuments;
  }

  // ── Helpers ───────────────────────────────────────────────────────
  ok('currency aliases', mkt.normalizeCurrency('golden') === 'goldenCoins' &&
    mkt.normalizeCurrency('silver') === 'silverPoints' && mkt.normalizeCurrency('plusses') === 'plusses' &&
    mkt.normalizeCurrency('ap') === 'ap' && mkt.normalizeCurrency('taka') === 'taka' &&
    mkt.normalizeCurrency('colorBalls') === null && mkt.normalizeCurrency('points') === null);
  ok('category/type mapping into model enums',
    mkt.mapCategory('badge') === 'badges' && mkt.mapCategory('balls') === 'balls' &&
    mkt.mapCategory('nonsense') === 'collectibles' && mkt.mapType('badges') === 'badge' &&
    mkt.mapType('service') === 'service');
  ok('inventory type + receipt ids', mkt.inventoryTypeFor('badge') === 'badge' &&
    mkt.inventoryTypeFor('ball') === 'item' && mkt.inventoryReceiptId('mkt_1') === 'inv_mkt_mkt_1' &&
    mkt.inventoryReceiptId('mkt_1', 'u1') === 'inv_mkt_mkt_1_u1');
  ok('seller rating: official catalog, new seller null, sales-derived',
    mkt.sellerRatingFor({ sellerId: 'friendsbd_official', rating: 4.7 }, 0) === 4.7 &&
    mkt.sellerRatingFor({ sellerId: 'u1' }, 0) === null &&
    mkt.sellerRatingFor({ sellerId: 'u1' }, 20) === 5 &&
    mkt.sellerRatingFor({ sellerId: 'u1' }, 1) === 4.1);
  const now = Date.now();
  const sample = () => ([
    { id: 'a', price: 30, rating: 4.0, createdAt: now - 3000, expiresAt: now + 9000 },
    { id: 'b', price: 10, rating: 4.9, createdAt: now - 1000, expiresAt: null },
    { id: 'c', price: 20, rating: 0, createdAt: now - 2000, expiresAt: now + 1000, featured: true },
  ]);
  ok('sort price asc/desc', mkt.sortItems(sample(), 'price_asc').map((i) => i.id).join() === 'b,c,a' &&
    mkt.sortItems(sample(), 'price_desc').map((i) => i.id).join() === 'a,c,b');
  ok('sort rating/ending/newest/featured',
    mkt.sortItems(sample(), 'rating')[0].id === 'b' &&
    mkt.sortItems(sample(), 'ending').map((i) => i.id).join() === 'c,a,b' &&
    mkt.sortItems(sample(), 'newest')[0].id === 'b' &&
    mkt.sortItems(sample(), 'featured')[0].id === 'c');
  ok('boost cost 50 plusses, catalog size 300', mkt.BOOST_COST_PLUSSES === 50 && mkt.OFFICIAL_CATALOG_SIZE === 300);

  // ── Static wiring ─────────────────────────────────────────────────
  ok('list: seed+sweep, search/category/type/sort, limit default+max 300',
    src.includes('await seedOfficialMarketplaceItems()') && src.includes('req.query.search') &&
    src.includes('filter.category') && src.includes('filter.type') &&
    src.includes('Math.min(300, Math.max(1, Math.floor(Number(req.query.limit)) || 300))') &&
    src.includes('totalPages'));
  ok('create: auth, price limit, stock/expiry/icon/imageUrl, seller from token',
    src.includes("router.post('/', authenticateToken") && src.includes('price > priceLimit') &&
    src.includes('expiryDays') && src.includes('imageUrl') && src.includes('sellerOfficial: false'));
  const buy = src.slice(idx(src, 'async function executePurchase'), idx(src, "router.post('/:id/buy'"));
  ok('purchase order: preflight < reserve < debit < deliver < credit',
    idx(buy, 'Pre-flight') < idx(buy, 'Atomically reserve stock') &&
    idx(buy, 'Atomically reserve stock') < idx(buy, 'Conditional atomic debit') &&
    idx(buy, 'Conditional atomic debit') < idx(buy, 'Deliver/stack the Inventory receipt') &&
    idx(buy, 'Deliver/stack the Inventory receipt') < idx(buy, 'Credit the seller'));
  ok('stock decrement, sold only at 0, expiry guard in reserve filter',
    buy.includes('$inc: { stock: -qty, quantity: -qty, salesCount: qty }') &&
    buy.includes("stock: { $lte: 0 }") && buy.includes("{ $set: { status: 'sold', buyerId, soldAt: now } }") &&
    buy.includes('expiresAt: { $gt: now }'));
  ok('compensation: clawback + receipt decrement + refund + restock/reactivate',
    buy.includes('seller clawback') && buy.includes('$inc: { quantity: -qty }') &&
    buy.includes('buyer refund') && buy.includes('$inc: { stock: qty, quantity: qty, salesCount: -qty }') &&
    buy.includes("{ id: reserved.id, status: 'sold' }"));
  ok('official sink: no seller credit, wallet history both rows',
    buy.includes('if (!official) {') && buy.includes('official items are a sink') &&
    buy.includes('${purchaseId}_buyer') && buy.includes('${purchaseId}_seller') &&
    buy.includes('balanceAfter: debitedUser[currencyField]'));
  ok('inventory stacking by buyer+item', buy.includes('{ userId: buyerId, itemId: reserved.id }') &&
    buy.includes('$inc: { quantity: qty }'));
  ok('buy confirm preview + paid/balanceAfter response',
    src.includes('confirm === false') && src.includes('requiresConfirm: true') &&
    src.includes('paid: result.paid') && src.includes('balanceAfter: result.balanceAfter'));
  ok('boost charges plusses conditionally with refund path',
    src.includes("{ id: userId, plusses: { $gte: BOOST_COST_PLUSSES } }") &&
    src.includes('$inc: { plusses: BOOST_COST_PLUSSES }'));
  ok('offers: create/mine/received/sent, accept claims then executes at offer price',
    src.includes("router.post('/:id/offer', authenticateToken") &&
    src.includes("router.get('/offers/mine', authenticateToken") &&
    src.includes("router.get('/offers/received', authenticateToken") &&
    src.includes("{ id: req.params.id, sellerId: req.user.id, status: 'pending' }") &&
    src.includes('unitPriceOverride: claimed.price') &&
    src.includes("status: 'completed'"));
  ok('offer accept failure returns offer to pending', src.includes("const backTo =") && src.includes("{ $set: { status: backTo"));
  ok('report + admin reports/remove/dismiss behind marketplace.remove',
    src.includes("router.post('/:id/report', authenticateToken") &&
    src.includes("requirePermission('marketplace.remove')") &&
    src.includes("router.get('/admin/reports', ...requireMarketplaceAdmin") &&
    src.includes("router.post('/admin/reports/:id/remove'") &&
    src.includes("router.post('/admin/reports/:id/dismiss'"));
  ok('price-limit config endpoint admin-only write',
    src.includes("router.get('/config'") && src.includes("router.put('/admin/config', authenticateToken, requireAdmin"));
  ok('my-shop sales/earnings/listings', src.includes("router.get('/my-shop', authenticateToken") &&
    src.includes('earnings') && src.includes('reference: /^marketplace:/'));
  ok('privacy: buyerId stripped for non-participants, offer detail participant-only',
    src.includes('delete out.buyerId') && src.includes('offer.buyerId !== req.user.id && offer.sellerId !== req.user.id'));
  const offerModel = read('server/models/MarketplaceOffer.js');
  ok('offer model statuses/currency enum', offerModel.includes("'pending', 'accepted', 'rejected', 'cancelled', 'expired', 'completed'") &&
    offerModel.includes("'plusses'"));
  const index = read('server/index.js');
  ok('index seed hook + export', index.includes('seedOfficialMarketplaceItems()') &&
    index.includes('seedMarketplaceOfficial'));

  console.log(`marketplaceUpgrade harness: ${pass}/${pass + fail} pass`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
