// Marketplace (marketplace-upgrade): official FriendsBD catalog (exactly
// 300 seeded items, sellerId friendsbd_official) + member listings with
// stock/expiry, quantity buys, offers, featured boost, reports, admin
// moderation and a my-shop view.
//
// Money safety (kept from the previous atomic-buy design): every mutating
// route is authenticated and derives the actor from the token, never the
// body. A purchase reserves stock atomically (conditional $inc, listing
// flips to 'sold' only when stock reaches 0), debits the buyer with a
// balance-guarded conditional update, delivers/stacks the Inventory
// receipt, then credits the seller. Any failure after the reservation
// compensates in reverse (seller clawback, receipt decrement, buyer
// refund, restock) so money never moves without delivery. Official items
// are a sink: no seller user exists to credit, but both wallet-history
// rows are still written (buyer row + friendsbd_official row).
const express = require('express');
const router = express.Router();
const MarketplaceItem = require('../models/MarketplaceItem');
const MarketplaceOffer = require('../models/MarketplaceOffer');
const Inventory = require('../models/Inventory');
const WalletTransaction = require('../models/WalletTransaction');
const Report = require('../models/Report');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { requirePermission, requireAdmin, hasPermission, logAdminAction } = require('../middleware/admin');
const { effectiveTick } = require('../utils/verifiedTick');

const OFFICIAL_SELLER_ID = 'friendsbd_official';
const OFFICIAL_SELLER_NAME = 'FriendsBD';
const OFFICIAL_CATALOG_SIZE = 300;
const BOOST_COST_PLUSSES = 50;
const DEFAULT_PRICE_LIMIT = Number(process.env.MARKETPLACE_PRICE_LIMIT) > 0
  ? Number(process.env.MARKETPLACE_PRICE_LIMIT) : 1000000;
const MAX_STOCK = 10000;
const MAX_QUANTITY_PER_BUY = 100;
const OFFER_TTL_MS = 7 * 24 * 3600 * 1000;

// Canonical currency -> User balance field. Aliases accepted on input and
// normalised to the canonical key (the MarketplaceItem/WalletTransaction
// enum value). AP mirrors balance_ap in the same update (wallet audit E5:
// balance_ap is only a mirror of canonical ap).
const CURRENCY_FIELDS = {
  plusses: 'plusses',
  goldenCoins: 'goldenCoins',
  silverPoints: 'silverPoints',
  ap: 'ap',
  taka: 'balance_taka',
};
const CURRENCY_ALIASES = {
  plusses: 'plusses', plus: 'plusses',
  golden: 'goldenCoins', gold: 'goldenCoins', goldencoins: 'goldenCoins', goldenCoins: 'goldenCoins',
  silver: 'silverPoints', silverpoints: 'silverPoints', silverPoints: 'silverPoints',
  ap: 'ap', taka: 'taka', bdt: 'taka',
};
const MIRROR_FIELDS = { ap: 'balance_ap' };
function normalizeCurrency(input) {
  if (!input || typeof input !== 'string') return null;
  return CURRENCY_ALIASES[input] || CURRENCY_ALIASES[input.toLowerCase()] || null;
}

const CATEGORIES = ['balls', 'coins', 'badges', 'frames', 'themes', 'gifts', 'monsters', 'boosts', 'collectibles'];
const TYPES = ['badge', 'item', 'service', 'collectible', 'ball', 'coin', 'frame', 'theme', 'gift', 'monster', 'boost'];
// The sell form / older clients send type-ish categories; map them onto
// the model enums so a listing is never stored outside the enum.
const CATEGORY_FROM_INPUT = {
  badge: 'badges', badges: 'badges', collectible: 'collectibles', collectibles: 'collectibles',
  cosmetic: 'frames', cosmetics: 'frames', frame: 'frames', frames: 'frames', theme: 'themes', themes: 'themes',
  game: 'boosts', boost: 'boosts', boosts: 'boosts', ball: 'balls', balls: 'balls', coin: 'coins', coins: 'coins',
  gift: 'gifts', gifts: 'gifts', monster: 'monsters', monsters: 'monsters',
  item: 'collectibles', service: 'collectibles', other: 'collectibles',
};
const TYPE_FROM_INPUT = {
  badge: 'badge', badges: 'badge', collectible: 'collectible', collectibles: 'collectible',
  cosmetic: 'frame', cosmetics: 'frame', frame: 'frame', frames: 'frame', theme: 'theme', themes: 'theme',
  game: 'boost', boost: 'boost', boosts: 'boost', ball: 'ball', balls: 'ball', coin: 'coin', coins: 'coin',
  gift: 'gift', gifts: 'gift', monster: 'monster', monsters: 'monster',
  item: 'item', service: 'service', other: 'item',
};
function mapCategory(input, fallback = 'collectibles') {
  if (typeof input !== 'string') return fallback;
  return CATEGORY_FROM_INPUT[input.trim().toLowerCase()] || fallback;
}
function mapType(input, fallback = 'item') {
  if (typeof input !== 'string') return fallback;
  return TYPE_FROM_INPUT[input.trim().toLowerCase()] || fallback;
}

const isOfficialItem = (item) => !!item && (item.sellerId === OFFICIAL_SELLER_ID || item.sellerOfficial === true);
const itemStock = (item) => {
  const s = item && (item.stock !== undefined && item.stock !== null ? item.stock : item.quantity);
  return Number.isFinite(Number(s)) ? Number(s) : 1;
};
const itemExpiry = (item) => {
  const e = item && (item.expiresAt !== undefined && item.expiresAt !== null ? item.expiresAt : item.expiry);
  return Number.isFinite(Number(e)) && Number(e) > 0 ? Number(e) : null;
};
const isExpiredItem = (item, now = Date.now()) => {
  const e = itemExpiry(item);
  return !!e && e <= now;
};
function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function parseQuantity(v, fallback = 1) {
  const q = Math.floor(Number(v === undefined || v === null || v === '' ? fallback : v));
  return Number.isFinite(q) && q >= 1 && q <= MAX_QUANTITY_PER_BUY ? q : null;
}
function inventoryTypeFor(listingType) {
  return ['badge', 'collectible', 'consumable'].includes(listingType) ? listingType : 'item';
}
// Receipt id: per listing+buyer so repeat buys of the same listing stack
// onto one Inventory row. Called with only an itemId it keeps the legacy
// per-listing format.
function inventoryReceiptId(itemId, buyerId) {
  return buyerId ? `inv_mkt_${itemId}_${buyerId}` : `inv_mkt_${itemId}`;
}
async function notify(userId, message) {
  if (!userId || userId === OFFICIAL_SELLER_ID) return;
  try {
    const doc = {
      id: `mkt_n_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId, senderId: 'system', senderName: 'Marketplace', senderAvatar: '',
      type: 'SYSTEM', message, timestamp: Date.now(), isRead: false, link: '/marketplace',
    };
    await Notification.findOneAndUpdate({ id: doc.id }, { $set: doc }, { upsert: true, setDefaultsOnInsert: true });
    if (global.__socketEmitter) global.__socketEmitter.emitToUser(userId, 'notification', doc);
  } catch (e) { console.warn('[marketplace] notify failed (non-fatal):', e.message); }
}

// ── Price-limit config ────────────────────────────────────────────────
// Admin-configurable maximum listing/offer price (single number, all
// currencies). Persisted as a cancelled sentinel MarketplaceItem doc so
// it survives restarts without a schema change; it can never appear in
// the shop (status cancelled, reserved sellerId). Cached 30s in-process.
const CONFIG_DOC_ID = 'mkt_config_price_limit';
let priceLimitCache = { value: null, at: 0 };
async function getPriceLimit() {
  if (priceLimitCache.value && Date.now() - priceLimitCache.at < 30000) return priceLimitCache.value;
  let value = DEFAULT_PRICE_LIMIT;
  try {
    const doc = await MarketplaceItem.findOne({ id: CONFIG_DOC_ID }).lean();
    if (doc && Number(doc.price) > 0) value = Number(doc.price);
  } catch (e) { /* fall back to default */ }
  priceLimitCache = { value, at: Date.now() };
  return value;
}
async function setPriceLimit(value, byId) {
  const doc = {
    id: CONFIG_DOC_ID, sellerId: '__marketplace_config__', sellerName: 'Marketplace config',
    title: '__price_limit__', description: `Set by ${byId || 'admin'}`, price: value,
    currency: 'plusses', type: 'item', category: 'collectibles', stock: 0, quantity: 0,
    status: 'cancelled', createdAt: Date.now(),
  };
  await MarketplaceItem.findOneAndUpdate({ id: CONFIG_DOC_ID }, { $set: doc }, { upsert: true, setDefaultsOnInsert: true });
  priceLimitCache = { value, at: Date.now() };
  return value;
}

// ── Official catalog seed (exactly 300, idempotent) ───────────────────
// server/utils/marketplaceCatalog.js is loaded lazily so a missing/older
// catalog never crashes the route module; seeding is $setOnInsert by the
// catalog's deterministic id, so re-seeding never resets stock, status,
// expiry or sales of an item that already exists (a sold-out / expired /
// admin-removed official item is NOT resurrected). Runs on server startup
// (server/index.js hook) and lazily on the first list call after boot
// (serverless cold start), throttled in-process.
let seedPromise = null;
let lastSeedAt = 0;
let lastSeedResult = null;
function loadCatalogModule() {
  try { return require('../utils/marketplaceCatalog'); }
  catch (e) { return null; } // catalog not present yet
}
function loadCatalog() {
  const mod = loadCatalogModule();
  if (!mod) return null;
  const arr = Array.isArray(mod) ? mod
    : mod.MARKETPLACE_CATALOG || mod.marketplaceCatalog || mod.catalog || mod.items || mod.OFFICIAL_ITEMS || [];
  return Array.isArray(arr) ? arr : [];
}

// One-time repair for official rows seeded by the first marketplace
// upgrade: that seed invented rating + salesCount. Subtract each row's
// exact invented baseline (never below zero), so increments from real
// completed purchases remain. salesCountVersion makes this idempotent;
// rows created by the fixed seed already carry version 1 and 0 sales.
async function repairLegacyOfficialSalesCounts() {
  const mod = loadCatalogModule();
  const baselines = mod && mod.LEGACY_FAKE_SALES_BY_ID;
  if (!baselines || typeof baselines !== 'object') return { repaired: 0 };
  const ops = Object.entries(baselines)
    .filter(([id, baseline]) => /^fbd_mkt_\d{3}$/.test(id) && Number(baseline) > 0)
    .map(([id, baseline]) => ({
      updateOne: {
        filter: { id, sellerId: OFFICIAL_SELLER_ID, salesCountVersion: { $ne: 1 } },
        update: [{
          $set: {
            salesCount: {
              $max: [0, { $subtract: [{ $ifNull: ['$salesCount', 0] }, Number(baseline)] }],
            },
            rating: 0,
            salesCountVersion: 1,
          },
        }],
      },
    }));
  if (!ops.length) return { repaired: 0 };
  const result = await MarketplaceItem.bulkWrite(ops, { ordered: false });
  return { repaired: result?.modifiedCount || 0 };
}
async function seedOfficialMarketplaceItems({ force = false } = {}) {
  if (!force && lastSeedResult && lastSeedResult.ok && Date.now() - lastSeedAt < 5 * 60 * 1000) {
    return lastSeedResult;
  }
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const catalog = loadCatalog();
    if (!catalog || catalog.length === 0) {
      lastSeedResult = { ok: false, seeded: 0, total: 0, error: 'marketplace catalog unavailable' };
      lastSeedAt = Date.now();
      return lastSeedResult;
    }
    const now = Date.now();
    const seen = new Set();
    const docs = [];
    for (const raw of catalog) {
      if (docs.length >= OFFICIAL_CATALOG_SIZE) break;
      if (!raw || !raw.title) continue;
      const id = String(raw.id || `fbd_mkt_${String(docs.length + 1).padStart(3, '0')}`).slice(0, 100);
      if (seen.has(id)) continue;
      seen.add(id);
      const stock = Math.max(0, Math.floor(Number(raw.stock ?? raw.quantity ?? 100)) || 0);
      const expiryDays = raw.expiryDays === null || raw.expiryDays === undefined
        ? null : Math.max(1, Math.floor(Number(raw.expiryDays)) || 0) || null;
      docs.push({
        id,
        sellerId: OFFICIAL_SELLER_ID,
        sellerName: OFFICIAL_SELLER_NAME,
        sellerOfficial: true,
        title: String(raw.title).slice(0, 200),
        description: typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '',
        category: mapCategory(raw.category),
        icon: typeof raw.icon === 'string' ? raw.icon.slice(0, 16) : '',
        emoji: typeof (raw.emoji || raw.icon) === 'string' ? String(raw.emoji || raw.icon).slice(0, 16) : '',
        imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl.slice(0, 2000) : '',
        price: Math.max(1, Number(raw.price) || 1),
        currency: normalizeCurrency(raw.currency) || 'plusses',
        type: mapType(raw.type),
        stock, quantity: stock,
        expiryDays,
        expiresAt: expiryDays ? now + expiryDays * 86400000 : null,
        featured: raw.featured === true,
        // Never seed social proof: no reviews/purchases have happened yet.
        rating: 0,
        salesCount: 0,
        salesCountVersion: 1,
        reportCount: 0,
        status: 'active',
        // Stagger createdAt so "newest" keeps catalog order deterministically.
        createdAt: now - docs.length * 1000,
      });
    }
    if (docs.length) {
      await MarketplaceItem.bulkWrite(
        docs.map((doc) => ({
          updateOne: { filter: { id: doc.id }, update: { $setOnInsert: doc }, upsert: true },
        })),
        { ordered: false }
      );
      await repairLegacyOfficialSalesCounts();
      // Repair rows seeded before sellerOfficial existed.
      await MarketplaceItem.updateMany(
        { sellerId: OFFICIAL_SELLER_ID, sellerOfficial: { $ne: true } },
        { $set: { sellerOfficial: true, sellerName: OFFICIAL_SELLER_NAME } }
      );
      // Exactly 300 official listings: retire active official rows that
      // are no longer in the catalog (e.g. an older seed's ids).
      if (docs.length === OFFICIAL_CATALOG_SIZE) {
        await MarketplaceItem.updateMany(
          { sellerId: OFFICIAL_SELLER_ID, id: { $nin: docs.map((d) => d.id) }, status: 'active' },
          { $set: { status: 'cancelled' } }
        );
      }
    }
    const total = await MarketplaceItem.countDocuments({ sellerId: OFFICIAL_SELLER_ID });
    lastSeedResult = { ok: docs.length === OFFICIAL_CATALOG_SIZE, seeded: docs.length, total };
    lastSeedAt = Date.now();
    return lastSeedResult;
  })().catch((err) => {
    console.warn('[marketplace] official seed failed (non-fatal):', err.message);
    lastSeedResult = { ok: false, seeded: 0, total: 0, error: err.message };
    lastSeedAt = Date.now();
    return lastSeedResult;
  }).finally(() => { seedPromise = null; });
  return seedPromise;
}

// Lazy expiry sweep (throttled): active listings past expiresAt flip to
// 'expired' so they leave the shop even if nobody buys them.
let lastExpirySweepAt = 0;
async function sweepExpired() {
  if (Date.now() - lastExpirySweepAt < 60000) return;
  lastExpirySweepAt = Date.now();
  try {
    await MarketplaceItem.updateMany(
      { status: 'active', expiresAt: { $ne: null, $lte: Date.now() } },
      { $set: { status: 'expired' } }
    );
  } catch (e) { console.warn('[marketplace] expiry sweep failed (non-fatal):', e.message); }
}

// There is no marketplace review system, so there is no honest seller
// rating to display. Do not derive stars from sales or seed a catalog
// rating; return null until real buyer reviews exist.
function sellerRatingFor() {
  return null;
}

function marketplaceSaleQuantity(tx) {
  const explicit = Math.floor(Number(tx?.quantity));
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const match = / x(\d+)(?: \(offer\))?$/.exec(tx?.note || '');
  const parsed = match ? Math.floor(Number(match[1])) : 1;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

// Completed seller-side wallet rows are the source of truth for both an
// item's sold units and a seller's total sold units. Stored salesCount is
// only a purchase-time cache; deriving here means a legacy/fake stored
// value can never reach the UI, even before the one-time repair runs.
async function realMarketplaceSales(sellerIds) {
  const byItem = new Map();
  const bySeller = new Map();
  const ids = [...new Set((sellerIds || []).filter(Boolean))];
  if (!ids.length) return { byItem, bySeller };
  const rows = await WalletTransaction.aggregate([
    {
      $match: {
        userId: { $in: ids },
        status: 'completed',
        amount: { $gt: 0 },
        reference: /^marketplace:/,
      },
    },
    {
      $addFields: {
        _itemId: { $arrayElemAt: [{ $split: ['$reference', ':'] }, 1] },
        _noteQty: {
          $regexFind: { input: { $ifNull: ['$note', ''] }, regex: ' x([0-9]+)( \\(offer\\))?$' },
        },
      },
    },
    {
      $addFields: {
        _units: {
          $cond: [
            { $gt: [{ $ifNull: ['$quantity', 0] }, 0] },
            '$quantity',
            {
              $cond: [
                { $ne: ['$_noteQty', null] },
                { $toInt: { $arrayElemAt: ['$_noteQty.captures', 0] } },
                1,
              ],
            },
          ],
        },
      },
    },
    {
      $group: {
        _id: { sellerId: '$userId', itemId: '$_itemId' },
        units: { $sum: '$_units' },
        transactions: { $sum: 1 },
      },
    },
  ]);
  for (const row of rows || []) {
    const sellerId = row?._id?.sellerId;
    const itemId = row?._id?.itemId;
    const units = Math.max(0, Math.floor(Number(row?.units) || 0));
    if (!sellerId || !units) continue;
    bySeller.set(sellerId, (bySeller.get(sellerId) || 0) + units);
    if (itemId) byItem.set(itemId, (byItem.get(itemId) || 0) + units);
  }
  return { byItem, bySeller };
}

async function decorateItems(items, viewerId) {
  const now = Date.now();
  const sellerIds = [...new Set(items.map((i) => i.sellerId).filter(Boolean))];
  const memberSellerIds = sellerIds.filter((id) => id !== OFFICIAL_SELLER_ID);
  const [sellers, realSales] = await Promise.all([
    memberSellerIds.length
      ? User.find({ id: { $in: memberSellerIds } }).select('id name username avatar verifiedBlueApplied verifiedBought').lean()
      : [],
    realMarketplaceSales(sellerIds),
  ]);
  const sellerById = new Map(sellers.map((u) => [u.id, u]));
  return items.map((item) => {
    const official = isOfficialItem(item);
    const seller = sellerById.get(item.sellerId);
    const sellerSales = realSales.bySeller.get(item.sellerId) || 0;
    const soldCount = realSales.byItem.get(item.id) || 0;
    const sellerRating = sellerRatingFor(item, sellerSales);
    const boosted = !!(item.featuredUntil && item.featuredUntil > now);
    const out = {
      ...item,
      official, isOfficial: official, sellerOfficial: official,
      sellerName: official ? OFFICIAL_SELLER_NAME : (item.sellerName || seller?.name || seller?.username || 'Member'),
      sellerAvatar: official ? '' : (seller?.avatar || ''),
      sellerVerifiedTick: official ? null : (seller ? effectiveTick(seller, now) : null),
      sellerRating, rating: sellerRating, ratingCount: null, sellerSales,
      stock: itemStock(item), quantity: itemStock(item),
      expiresAt: itemExpiry(item), expiry: itemExpiry(item),
      featured: item.featured === true || boosted,
      isFeatured: item.featured === true || boosted,
      boostUntil: item.featuredUntil || null,
      salesCount: soldCount,
      soldCount,
      expired: isExpiredItem(item, now),
    };
    // Privacy: who bought a listing is only for its seller/buyer.
    if (viewerId !== item.sellerId && viewerId !== item.buyerId) delete out.buyerId;
    return out;
  });
}

const SORT_ALIASES = {
  featured: 'featured', newest: 'newest', new: 'newest',
  'price-low': 'price_asc', price_asc: 'price_asc', priceAsc: 'price_asc', 'price-asc': 'price_asc',
  'price-high': 'price_desc', price_desc: 'price_desc', priceDesc: 'price_desc', 'price-desc': 'price_desc',
  rating: 'best_selling', 'top-rated': 'best_selling',
  best_selling: 'best_selling', 'best-selling': 'best_selling', sold: 'best_selling',
  ending: 'ending', 'ending-soon': 'ending', endingSoon: 'ending', expiry: 'ending',
};
function sortItems(items, sort) {
  const now = Date.now();
  const featuredScore = (i) => ((i.featured === true || (i.featuredUntil && i.featuredUntil > now)) ? 1 : 0);
  const byNewest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
  const soldOf = (i) => Math.max(0, Number(i.soldCount) || 0);
  switch (sort) {
    case 'price_asc': return items.sort((a, b) => (a.price - b.price) || byNewest(a, b));
    case 'price_desc': return items.sort((a, b) => (b.price - a.price) || byNewest(a, b));
    case 'best_selling': return items.sort((a, b) => (soldOf(b) - soldOf(a)) || byNewest(a, b));
    case 'ending': return items.sort((a, b) => ((itemExpiry(a) ?? Infinity) - (itemExpiry(b) ?? Infinity)) || byNewest(a, b));
    case 'newest': return items.sort(byNewest);
    case 'featured':
    default: return items.sort((a, b) => (featuredScore(b) - featuredScore(a)) || byNewest(a, b));
  }
}

// ── Config (public read; admin write under /admin/config) ─────────────
router.get('/config', async (req, res) => {
  try {
    res.json({
      success: true,
      priceLimit: await getPriceLimit(),
      boostCostPlusses: BOOST_COST_PLUSSES,
      currencies: Object.keys(CURRENCY_FIELDS),
      categories: CATEGORIES,
      types: TYPES,
      officialSellerId: OFFICIAL_SELLER_ID,
      officialCatalogSize: OFFICIAL_CATALOG_SIZE,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── List ──────────────────────────────────────────────────────────────
// GET /api/marketplace?search&category&type&sellerId&currency&official
//   &minPrice&maxPrice&sort&page&limit
// Default limit 300 (max 300) so the whole official catalog shows in one
// page; response carries pagination metadata + the current price limit.
router.get('/', optionalAuth, async (req, res) => {
  try {
    await seedOfficialMarketplaceItems();
    await sweepExpired();
    const now = Date.now();
    const filter = {
      status: 'active',
      $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
    };
    const search = typeof (req.query.search || req.query.q) === 'string' ? (req.query.search || req.query.q).trim() : '';
    if (search) {
      const rx = new RegExp(escapeRegex(search.slice(0, 100)), 'i');
      filter.$and = [{ $or: [{ title: rx }, { description: rx }, { category: rx }, { sellerName: rx }] }];
    }
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    if (category && category !== 'all') {
      if (CATEGORIES.includes(category)) filter.category = category;
      else if (category === 'cosmetic' || category === 'cosmetics') filter.category = { $in: ['frames', 'themes'] };
      else if (category === 'game') filter.category = { $in: ['balls', 'monsters', 'boosts'] };
      else if (category === 'other') filter.category = { $in: ['gifts', 'collectibles'] };
      else if (TYPES.includes(category)) filter.type = category;
      else filter.category = category;
    }
    if (req.query.type) filter.type = mapType(String(req.query.type));
    if (req.query.sellerId) filter.sellerId = String(req.query.sellerId);
    if (req.query.currency) {
      const cur = normalizeCurrency(String(req.query.currency));
      if (!cur) return res.status(400).json({ error: 'Invalid currency.' });
      filter.currency = cur;
    }
    const officialParam = req.query.official ?? req.query.isOfficial;
    if (officialParam !== undefined) {
      const want = ['1', 'true', 'yes'].includes(String(officialParam).toLowerCase());
      filter.sellerId = want ? OFFICIAL_SELLER_ID : { $ne: OFFICIAL_SELLER_ID };
    }
    const minPrice = Number(req.query.minPrice);
    const maxPrice = Number(req.query.maxPrice);
    if (Number.isFinite(minPrice) && req.query.minPrice !== undefined) filter.price = { ...(filter.price || {}), $gte: minPrice };
    if (Number.isFinite(maxPrice) && req.query.maxPrice !== undefined) filter.price = { ...(filter.price || {}), $lte: maxPrice };

    // Fetch the matching set (official 300 + member listings), sort in
    // memory (rating/featured are derived), then paginate.
    const all = await MarketplaceItem.find(filter).limit(2000).lean();
    const inStock = all.filter((i) => itemStock(i) > 0 && !isExpiredItem(i, now));
    const sort = SORT_ALIASES[req.query.sort] || 'featured';
    const limit = Math.min(300, Math.max(1, Math.floor(Number(req.query.limit)) || 300));
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const total = inStock.length;
    let items;
    if (sort === 'best_selling') {
      const decorated = await decorateItems(inStock, req.user?.id);
      sortItems(decorated, sort);
      items = decorated.slice((page - 1) * limit, page * limit);
    } else {
      sortItems(inStock, sort);
      items = await decorateItems(inStock.slice((page - 1) * limit, page * limit), req.user?.id);
    }
    res.set('X-Total-Count', String(total));
    res.json({
      success: true, items, total, page, limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      priceLimit: await getPriceLimit(),
      boostCostPlusses: BOOST_COST_PLUSSES,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Create listing ────────────────────────────────────────────────────
// Seller is always the token holder; sellerId/sellerName/rating/
// salesCount in the body are ignored. featured:true at create time is a
// paid 24h boost (50 Plusses), never free.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const sellerId = req.user.id;
    const body = req.body || {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const price = Number(body.price);
    if (!title || body.price === undefined) return res.status(400).json({ error: 'title and price required.' });
    const priceLimit = await getPriceLimit();
    if (!Number.isFinite(price) || price <= 0) return res.status(400).json({ error: 'Invalid price.' });
    if (price > priceLimit) {
      return res.status(400).json({ error: `Price limit is ${priceLimit} — lower your price to list this item.`, priceLimit });
    }
    const currency = normalizeCurrency(body.currency || 'goldenCoins');
    if (!currency) {
      return res.status(400).json({ error: 'Invalid currency. Use plusses, goldenCoins, silverPoints, ap or taka.' });
    }
    const stockRaw = body.stock ?? body.quantity ?? 1;
    const stock = Math.floor(Number(stockRaw));
    if (!Number.isFinite(stock) || stock < 1 || stock > MAX_STOCK) {
      return res.status(400).json({ error: `Stock must be between 1 and ${MAX_STOCK}.` });
    }
    // Expiry: expiresAt/expiry (ms or ISO) or expiryDays (1..365); none = no expiry.
    let expiresAt = null;
    let expiryDays = null;
    const expiryInput = body.expiresAt ?? body.expiry ?? body.expiryAt;
    if (expiryInput !== undefined && expiryInput !== null && expiryInput !== '') {
      expiresAt = typeof expiryInput === 'number' ? expiryInput : new Date(expiryInput).getTime();
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        return res.status(400).json({ error: 'Expiry must be a future date.' });
      }
      if (expiresAt > Date.now() + 366 * 86400000) return res.status(400).json({ error: 'Expiry can be at most 365 days ahead.' });
      expiryDays = Math.max(1, Math.round((expiresAt - Date.now()) / 86400000));
    } else if (body.expiryDays !== undefined && body.expiryDays !== null && Number(body.expiryDays) > 0) {
      expiryDays = Math.floor(Number(body.expiryDays));
      if (!Number.isFinite(expiryDays) || expiryDays < 1 || expiryDays > 365) {
        return res.status(400).json({ error: 'expiryDays must be between 1 and 365.' });
      }
      expiresAt = Date.now() + expiryDays * 86400000;
    }
    const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    if (imageUrl && !/^(https?:\/\/|\/uploads\/)/i.test(imageUrl)) {
      return res.status(400).json({ error: 'Image URL must start with http:// or https://.' });
    }
    const seller = await User.findOne({ id: sellerId }).lean();
    if (!seller) return res.status(404).json({ error: 'User not found.' });
    const wantFeatured = body.featured === true;
    if (wantFeatured && (seller.plusses || 0) < BOOST_COST_PLUSSES) {
      return res.status(400).json({ error: `Featured listing costs ${BOOST_COST_PLUSSES} Plusses — not enough Plusses.` });
    }
    const icon = typeof (body.icon || body.emoji) === 'string' ? String(body.icon || body.emoji).slice(0, 16) : '📦';
    const itemDoc = {
      id: `mkt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      sellerId, sellerName: seller.name || seller.username || '', sellerOfficial: false,
      title: title.slice(0, 200),
      description: typeof body.description === 'string' ? body.description.slice(0, 2000) : '',
      category: mapCategory(body.category || body.type),
      type: mapType(body.type || body.category),
      icon, emoji: icon, imageUrl: imageUrl.slice(0, 2000),
      price, currency, stock, quantity: stock,
      expiryDays, expiresAt,
      featured: false, rating: 0, salesCount: 0, salesCountVersion: 1, reportCount: 0,
      status: 'active', createdAt: Date.now(),
    };
    const item = await MarketplaceItem.findOneAndUpdate(
      { id: itemDoc.id }, { $set: itemDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    let boost = null;
    if (wantFeatured) {
      boost = await chargeBoost(sellerId, item.id, 24).catch(() => null);
      if (!boost) {
        const [decorated] = await decorateItems([item], sellerId);
        return res.json({ success: true, item: decorated, featured: false, warning: 'Listing created, but the featured boost could not be charged.' });
      }
      item.featuredUntil = boost.featuredUntil;
    }
    const [decorated] = await decorateItems([item], sellerId);
    res.json({ success: true, item: decorated, ...(boost ? { featured: true, boostUntil: boost.featuredUntil, paid: BOOST_COST_PLUSSES, currency: 'plusses', balanceAfter: boost.balanceAfter } : {}) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Charge the 50-Plusses featured boost and extend featuredUntil.
// Refunds if the listing update fails after the debit.
async function chargeBoost(userId, itemId, hours) {
  const debited = await User.findOneAndUpdate(
    { id: userId, plusses: { $gte: BOOST_COST_PLUSSES } },
    { $inc: { plusses: -BOOST_COST_PLUSSES } },
    { new: true }
  ).lean();
  if (!debited) return null;
  try {
    const current = await MarketplaceItem.findOne({ id: itemId }).lean();
    const base = Math.max(Date.now(), current?.featuredUntil || 0);
    const featuredUntil = base + hours * 3600 * 1000;
    const updated = await MarketplaceItem.findOneAndUpdate(
      { id: itemId, status: 'active' }, { $set: { featuredUntil } }, { new: true }
    ).lean();
    if (!updated) throw new Error('Listing no longer active.');
    try {
      const txId = `mkt_boost_${itemId}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      await WalletTransaction.findOneAndUpdate(
        { id: txId },
        { $setOnInsert: { id: txId, userId, type: 'purchase', method: 'system', amount: -BOOST_COST_PLUSSES, currency: 'plusses', status: 'completed', reference: `marketplace-boost:${itemId}`, senderId: userId, receiverId: OFFICIAL_SELLER_ID, receiverName: OFFICIAL_SELLER_NAME, balanceAfter: debited.plusses, note: `Marketplace featured boost (${hours}h): ${updated.title || itemId}`, createdAt: Date.now() } },
        { upsert: true, setDefaultsOnInsert: true }
      );
    } catch (e) { console.warn('[marketplace] boost wallet history failed (non-fatal):', e.message); }
    return { featuredUntil, balanceAfter: debited.plusses, item: updated };
  } catch (err) {
    try { await User.findOneAndUpdate({ id: userId }, { $inc: { plusses: BOOST_COST_PLUSSES } }); } catch (e) { /* refund best-effort */ }
    throw err;
  }
}

// ── Purchase engine (buy + offer-accept share this) ───────────────────
// Returns { ok:true, ... } or { ok:false, status, error }. Compensation
// reverses whatever landed, newest first, best-effort per step.
async function executePurchase({ itemId, buyerId, quantity, unitPriceOverride, viaOfferId }) {
  const qty = quantity;
  let reserved = null;   // stock decremented
  let debited = false;
  let delivered = false;
  let credited = false;
  let currency = null;
  let currencyField = null;
  let mirrorField = null;
  let total = 0;
  const purchaseId = `mkt_tx_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`;
  const incFor = (delta) => {
    const inc = { [currencyField]: delta };
    if (mirrorField) inc[mirrorField] = delta;
    return inc;
  };
  const compensate = async () => {
    if (!reserved) return;
    if (credited) {
      try { await User.findOneAndUpdate({ id: reserved.sellerId }, { $inc: incFor(-total) }); }
      catch (e) { console.error('[marketplace] seller clawback failed', reserved.id, e.message); }
      credited = false;
    }
    if (delivered) {
      try {
        await Inventory.findOneAndUpdate(
          { userId: buyerId, itemId: reserved.id }, { $inc: { quantity: -qty } }
        );
        await Inventory.findOneAndDelete({ userId: buyerId, itemId: reserved.id, quantity: { $lte: 0 } });
      } catch (e) { console.error('[marketplace] receipt removal failed', reserved.id, e.message); }
      delivered = false;
    }
    if (debited) {
      try { await User.findOneAndUpdate({ id: buyerId }, { $inc: incFor(total) }); }
      catch (e) { console.error('[marketplace] buyer refund failed', reserved.id, e.message); }
      debited = false;
    }
    // A compensated purchase must not leave a completed sale row behind:
    // sold counts are derived from those rows.
    try {
      await WalletTransaction.deleteMany({ id: { $in: [`${purchaseId}_buyer`, `${purchaseId}_seller`] } });
    } catch (e) { console.error('[marketplace] sale-history cleanup failed', reserved.id, e.message); }
    // Restock; reactivate only if this sale had flipped it to 'sold'
    // (never resurrect a listing an admin cancelled meanwhile).
    try {
      await MarketplaceItem.findOneAndUpdate(
        { id: reserved.id },
        { $inc: { stock: qty, quantity: qty, salesCount: -qty } }
      );
      await MarketplaceItem.findOneAndUpdate(
        { id: reserved.id, status: 'sold' },
        { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } }
      );
    } catch (e) { console.error('[marketplace] restock failed', reserved.id, e.message); }
    reserved = null;
  };
  try {
    // 0. Pre-flight BEFORE any money/stock moves.
    const listing = await MarketplaceItem.findOne({ id: itemId }).lean();
    if (!listing || listing.status !== 'active') return { ok: false, status: 404, error: 'Item not found or sold.' };
    if (isExpiredItem(listing)) {
      await MarketplaceItem.findOneAndUpdate({ id: itemId, status: 'active' }, { $set: { status: 'expired' } });
      return { ok: false, status: 410, error: 'This listing has expired.' };
    }
    if (listing.sellerId === buyerId) return { ok: false, status: 400, error: 'Cannot buy your own item.' };
    currency = normalizeCurrency(listing.currency);
    if (!currency) return { ok: false, status: 400, error: 'Invalid listing currency.' };
    currencyField = CURRENCY_FIELDS[currency];
    mirrorField = MIRROR_FIELDS[currency] || null;
    const unitPrice = unitPriceOverride !== undefined ? Number(unitPriceOverride) : Number(listing.price);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return { ok: false, status: 400, error: 'Invalid price.' };
    total = unitPrice * qty;
    const official = isOfficialItem(listing);
    const buyerBefore = await User.findOne({ id: buyerId }).lean();
    if (!buyerBefore) return { ok: false, status: 404, error: 'User not found.' };
    let sellerBefore = null;
    if (!official) {
      sellerBefore = await User.findOne({ id: listing.sellerId }).lean();
      if (!sellerBefore) return { ok: false, status: 404, error: 'Seller not found.' };
    }
    if (itemStock(listing) < qty) return { ok: false, status: 409, error: 'Not enough stock left.' };
    // Legacy rows may lack stock/quantity/salesCount: normalise before the
    // atomic $inc so it can never drive a missing field negative.
    if (listing.stock === undefined || listing.quantity === undefined || listing.salesCount === undefined) {
      const s = itemStock(listing);
      await MarketplaceItem.findOneAndUpdate(
        { id: itemId, status: 'active' },
        { $set: { stock: s, quantity: s, salesCount: listing.salesCount || 0 } }
      );
    }

    // 1. Atomically reserve stock (only while active, unexpired, enough
    //    stock). Status flips to 'sold' only when stock reaches 0.
    const now = Date.now();
    reserved = await MarketplaceItem.findOneAndUpdate(
      {
        id: itemId, status: 'active', stock: { $gte: qty },
        $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
      },
      { $inc: { stock: -qty, quantity: -qty, salesCount: qty } },
      { new: true }
    ).lean();
    if (!reserved) return { ok: false, status: 409, error: 'Item just sold out or expired. Please refresh.' };
    if (reserved.stock <= 0) {
      const flipped = await MarketplaceItem.findOneAndUpdate(
        { id: itemId, status: 'active', stock: { $lte: 0 } },
        { $set: { status: 'sold', buyerId, soldAt: now } },
        { new: true }
      ).lean();
      if (flipped) reserved = flipped;
    }
    // An admin may have cancelled between reserve and debit: abort clean.
    const afterReserve = await MarketplaceItem.findOne({ id: itemId }).select('status').lean();
    if (!afterReserve || !['active', 'sold'].includes(afterReserve.status)) {
      await compensate();
      return { ok: false, status: 409, error: 'This listing is no longer available.' };
    }
    // Seller re-check after the reservation, still BEFORE the debit.
    if (!official) {
      const sellerNow = await User.findOne({ id: reserved.sellerId }).lean();
      if (!sellerNow) {
        await compensate();
        return { ok: false, status: 404, error: 'Seller not found.' };
      }
      sellerBefore = sellerNow;
    }

    // 2. Conditional atomic debit (AP mirrors balance_ap in same update).
    const debitedUser = await User.findOneAndUpdate(
      { id: buyerId, [currencyField]: { $gte: total } },
      { $inc: incFor(-total) },
      { new: true }
    ).lean();
    if (!debitedUser) {
      await compensate();
      return { ok: false, status: 400, error: 'Insufficient balance.' };
    }
    debited = true;

    // 3. Deliver/stack the Inventory receipt (repeat buys of the same
    //    listing add to the same row's quantity).
    const receipt = await Inventory.findOneAndUpdate(
      { userId: buyerId, itemId: reserved.id },
      {
        $inc: { quantity: qty },
        $setOnInsert: {
          id: inventoryReceiptId(reserved.id, buyerId), userId: buyerId, itemId: reserved.id,
          itemName: reserved.title || 'Marketplace item',
          itemType: inventoryTypeFor(reserved.type),
          acquiredAt: Date.now(), equipped: false,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    if (!receipt || receipt.userId !== buyerId) throw new Error('Inventory delivery failed.');
    delivered = true;

    // 4. Credit the seller (official items are a sink — no user credit).
    let creditedUser = null;
    if (!official) {
      creditedUser = await User.findOneAndUpdate(
        { id: reserved.sellerId }, { $inc: incFor(total) }, { new: true }
      ).lean();
      if (!creditedUser) throw new Error('Seller credit failed.');
      credited = true;
    }

    // 5. Wallet history for both sides (unique per purchase). This is
    // mandatory, not best-effort: it is the completed-sale record that
    // real sold counts are derived from, so failure compensates above.
    try {
      const note = `Marketplace: ${reserved.title || reserved.id} x${qty}${viaOfferId ? ' (offer)' : ''}`;
      const reference = `marketplace:${reserved.id}:${purchaseId}`;
      await WalletTransaction.findOneAndUpdate(
        { id: `${purchaseId}_buyer` },
        { $setOnInsert: { id: `${purchaseId}_buyer`, userId: buyerId, type: 'purchase', method: 'system', amount: -total, currency, status: 'completed', reference, quantity: qty, senderId: buyerId, receiverId: reserved.sellerId, receiverName: official ? OFFICIAL_SELLER_NAME : (sellerBefore?.name || sellerBefore?.username || ''), balanceAfter: debitedUser[currencyField], note, createdAt: now } },
        { upsert: true, setDefaultsOnInsert: true }
      );
      await WalletTransaction.findOneAndUpdate(
        { id: `${purchaseId}_seller` },
        { $setOnInsert: { id: `${purchaseId}_seller`, userId: reserved.sellerId, type: 'transfer', method: 'system', amount: total, currency, status: 'completed', reference, quantity: qty, senderId: buyerId, senderName: buyerBefore.name || buyerBefore.username || '', receiverId: reserved.sellerId, receiverName: official ? OFFICIAL_SELLER_NAME : undefined, balanceAfter: creditedUser ? creditedUser[currencyField] : undefined, note, createdAt: now } },
        { upsert: true, setDefaultsOnInsert: true }
      );
    } catch (e) {
      throw new Error(`Sale history failed: ${e.message}`);
    }
    if (!official) {
      notify(reserved.sellerId, `🛒 Marketplace sale: "${reserved.title}" x${qty} sold for ${total} ${currency}.`);
    }

    const finalItem = await MarketplaceItem.findOne({ id: reserved.id }).lean();
    return {
      ok: true, purchaseId, item: finalItem || reserved, inventoryItem: receipt,
      quantity: qty, unitPrice, paid: total, total, currency,
      balanceAfter: debitedUser[currencyField],
      sellerBalanceAfter: creditedUser ? creditedUser[currencyField] : null,
      official,
    };
  } catch (err) {
    console.error('[marketplace] purchase failed, compensating:', err.message);
    await compensate();
    return { ok: false, status: 500, error: 'Purchase failed — you were not charged. Please try again.' };
  }
}

// POST /api/marketplace/:id/buy {quantity, confirm}
// confirm:false returns a no-charge preview (server total + balance);
// otherwise the purchase executes and the response carries the server's
// paid amount and balanceAfter.
router.post('/:id/buy', authenticateToken, async (req, res) => {
  try {
    const quantity = parseQuantity(req.body?.quantity, 1);
    if (!quantity) return res.status(400).json({ error: `Quantity must be between 1 and ${MAX_QUANTITY_PER_BUY}.` });
    if (req.body?.confirm === false) {
      const listing = await MarketplaceItem.findOne({ id: req.params.id, status: 'active' }).lean();
      if (!listing) return res.status(404).json({ error: 'Item not found or sold.' });
      const currency = normalizeCurrency(listing.currency);
      const me = await User.findOne({ id: req.user.id }).lean();
      const balance = me && currency ? (me[CURRENCY_FIELDS[currency]] || 0) : 0;
      const total = Number(listing.price) * quantity;
      return res.json({
        success: true, requiresConfirm: true, quantity,
        unitPrice: listing.price, paid: total, total, currency,
        balance, balanceAfter: balance - total, sufficient: balance >= total,
        stock: itemStock(listing),
      });
    }
    const result = await executePurchase({ itemId: req.params.id, buyerId: req.user.id, quantity });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    const [item] = await decorateItems([result.item], req.user.id);
    res.json({
      success: true,
      message: `Purchase successful! "${item.title || 'Item'}" x${quantity} is now in your Inventory.`,
      item, inventoryItem: result.inventoryItem, inventoryUrl: '/inventory',
      purchaseId: result.purchaseId, quantity,
      unitPrice: result.unitPrice, price: result.unitPrice,
      paid: result.paid, total: result.total, totalPaid: result.paid,
      currency: result.currency,
      balance: result.balanceAfter, balanceAfter: result.balanceAfter,
      official: result.official,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/marketplace/:id/boost {hours=24} — featured boost, 50 Plusses.
// Only the seller (or an admin, e.g. for official items) may boost.
router.post('/:id/boost', authenticateToken, async (req, res) => {
  try {
    const hours = Math.min(Math.max(Math.floor(Number(req.body?.hours)) || 24, 1), 168);
    const item = await MarketplaceItem.findOne({ id: req.params.id }).lean();
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    if (item.status !== 'active' || isExpiredItem(item)) return res.status(400).json({ error: 'Only active listings can be boosted.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (item.sellerId !== req.user.id && me.role !== 'admin') {
      return res.status(403).json({ error: 'Only the seller can boost this listing.' });
    }
    const boost = await chargeBoost(req.user.id, item.id, hours).catch((e) => {
      if (e.message === 'Listing no longer active.') return null;
      throw e;
    });
    if (!boost) return res.status(400).json({ error: `Not enough Plusses for a featured boost (${BOOST_COST_PLUSSES} Plusses).` });
    const [decorated] = await decorateItems([boost.item], req.user.id);
    res.json({
      success: true, item: decorated, featured: true,
      featuredUntil: boost.featuredUntil, boostUntil: boost.featuredUntil,
      paid: BOOST_COST_PLUSSES, cost: BOOST_COST_PLUSSES, currency: 'plusses',
      balance: boost.balanceAfter, balanceAfter: boost.balanceAfter, plusses: boost.balanceAfter,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/marketplace/:id — cancel listing (seller, admin, or a
// moderator with the marketplace.remove power). Official listings can
// only be removed by admin / marketplace.remove.
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await MarketplaceItem.findOne({ id: req.params.id, status: 'active' }).lean();
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const canRemove = hasPermission(me, 'marketplace.remove');
    if (item.sellerId !== req.user.id && !canRemove) {
      return res.status(403).json({ error: 'Only the seller, an admin, or a moderator with listing-remove power can cancel this listing.' });
    }
    const updated = await MarketplaceItem.findOneAndUpdate(
      { id: req.params.id, status: 'active' }, { $set: { status: 'cancelled' } }, { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Item not found.' });
    if (canRemove && item.sellerId !== req.user.id) {
      await logAdminAction({
        byId: req.user.id, byName: me?.name || me?.username || 'Admin',
        action: 'Marketplace listing removed', targetId: item.id, targetType: 'marketplace_item',
        details: `"${item.title}" by ${item.sellerName || item.sellerId}`,
      });
      notify(item.sellerId, `🛡️ Your marketplace listing "${item.title}" was removed by an admin.`);
    }
    res.json({ success: true, item: updated });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Offers ────────────────────────────────────────────────────────────
async function expireStaleOffers(filter = {}) {
  try {
    await MarketplaceOffer.updateMany(
      { ...filter, status: 'pending', expiresAt: { $ne: null, $lte: Date.now() } },
      { $set: { status: 'expired', updatedAt: Date.now() } }
    );
  } catch (e) { console.warn('[marketplace] offer expiry failed (non-fatal):', e.message); }
}
function decorateOffer(offer, viewerId) {
  const direction = offer.sellerId === viewerId ? 'received' : 'sent';
  return {
    ...offer, direction,
    isReceived: direction === 'received',
    canAccept: direction === 'received' && offer.status === 'pending',
    canReject: direction === 'received' && offer.status === 'pending',
    canCancel: direction === 'sent' && offer.status === 'pending',
  };
}

// POST /api/marketplace/:id/offer {price, quantity, message}
// One pending offer per buyer+listing: re-offering updates it.
router.post('/:id/offer', authenticateToken, async (req, res) => {
  try {
    const buyerId = req.user.id;
    const price = Number(req.body?.price ?? req.body?.offerPrice);
    const quantity = parseQuantity(req.body?.quantity, 1);
    if (!Number.isFinite(price) || price <= 0) return res.status(400).json({ error: 'Enter a valid offer price.' });
    if (!quantity) return res.status(400).json({ error: `Quantity must be between 1 and ${MAX_QUANTITY_PER_BUY}.` });
    const priceLimit = await getPriceLimit();
    if (price > priceLimit) return res.status(400).json({ error: `Price limit is ${priceLimit}.`, priceLimit });
    const item = await MarketplaceItem.findOne({ id: req.params.id }).lean();
    if (!item || item.status !== 'active' || isExpiredItem(item)) return res.status(404).json({ error: 'Item not found or sold.' });
    if (item.sellerId === buyerId) return res.status(400).json({ error: 'Cannot make an offer on your own item.' });
    if (isOfficialItem(item)) return res.status(400).json({ error: 'Offers are not available on official FriendsBD items — buy at the listed price.' });
    if (itemStock(item) < quantity) return res.status(409).json({ error: 'Not enough stock left.' });
    if (req.body?.currency && normalizeCurrency(req.body.currency) !== normalizeCurrency(item.currency)) {
      return res.status(400).json({ error: 'Offer currency must match the listing currency.' });
    }
    const buyer = await User.findOne({ id: buyerId }).lean();
    if (!buyer) return res.status(404).json({ error: 'User not found.' });
    await expireStaleOffers({ itemId: item.id, buyerId });
    const now = Date.now();
    const fields = {
      itemId: item.id, itemTitle: item.title || '',
      buyerId, buyerName: buyer.name || buyer.username || '',
      sellerId: item.sellerId, sellerName: item.sellerName || '',
      price, quantity, total: price * quantity,
      currency: normalizeCurrency(item.currency),
      message: typeof req.body?.message === 'string' ? req.body.message.slice(0, 500) : '',
      status: 'pending', updatedAt: now, expiresAt: now + OFFER_TTL_MS,
    };
    const existing = await MarketplaceOffer.findOne({ itemId: item.id, buyerId, status: 'pending' }).lean();
    const newOfferId = `mof_${now}_${Math.random().toString(36).substr(2, 6)}`;
    const offer = existing
      ? await MarketplaceOffer.findOneAndUpdate({ id: existing.id, status: 'pending' }, { $set: fields }, { new: true }).lean()
      : await MarketplaceOffer.findOneAndUpdate(
          { id: newOfferId },
          { $setOnInsert: { id: newOfferId, createdAt: now }, $set: fields },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        ).lean();
    notify(item.sellerId, `🤝 New marketplace offer: ${price} ${fields.currency} x${quantity} for "${item.title}".`);
    res.json({ success: true, offer: decorateOffer(offer, buyerId), updated: !!existing });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET offers: /mine = both directions (direction field says which),
// /received = offers on my listings, /sent = offers I made.
async function listOffers(req, res, scope) {
  try {
    const me = req.user.id;
    await expireStaleOffers(scope === 'received' ? { sellerId: me } : scope === 'sent' ? { buyerId: me } : { $or: [{ sellerId: me }, { buyerId: me }] });
    const filter = scope === 'received' ? { sellerId: me }
      : scope === 'sent' ? { buyerId: me }
      : { $or: [{ sellerId: me }, { buyerId: me }] };
    if (req.query.status) filter.status = String(req.query.status);
    const offers = await MarketplaceOffer.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ success: true, offers: offers.map((o) => decorateOffer(o, me)) });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
router.get('/offers/mine', authenticateToken, (req, res) => listOffers(req, res, 'mine'));
router.get('/offers/received', authenticateToken, (req, res) => listOffers(req, res, 'received'));
router.get('/offers/sent', authenticateToken, (req, res) => listOffers(req, res, 'sent'));
router.get('/offers', authenticateToken, (req, res) => listOffers(req, res, req.query.scope || 'mine'));
router.get('/offers/:id', authenticateToken, async (req, res) => {
  try {
    const offer = await MarketplaceOffer.findOne({ id: req.params.id }).lean();
    if (!offer || (offer.buyerId !== req.user.id && offer.sellerId !== req.user.id)) {
      return res.status(404).json({ error: 'Offer not found.' });
    }
    res.json({ success: true, offer: decorateOffer(offer, req.user.id) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /offers/:id/accept — seller only; executes the purchase at the
// offer price. The offer is claimed pending->accepted first so it can
// never execute twice; a failed purchase returns it to pending.
router.post('/offers/:id/accept', authenticateToken, async (req, res) => {
  try {
    await expireStaleOffers({ id: req.params.id });
    const claimed = await MarketplaceOffer.findOneAndUpdate(
      { id: req.params.id, sellerId: req.user.id, status: 'pending' },
      { $set: { status: 'accepted', respondedAt: Date.now(), updatedAt: Date.now() } },
      { new: true }
    ).lean();
    if (!claimed) {
      const exists = await MarketplaceOffer.findOne({ id: req.params.id }).lean();
      if (!exists || exists.sellerId !== req.user.id) return res.status(404).json({ error: 'Offer not found.' });
      return res.status(409).json({ error: `Offer is already ${exists.status}.` });
    }
    const result = await executePurchase({
      itemId: claimed.itemId, buyerId: claimed.buyerId,
      quantity: claimed.quantity || 1, unitPriceOverride: claimed.price, viaOfferId: claimed.id,
    });
    if (!result.ok) {
      const backTo = claimed.expiresAt && claimed.expiresAt <= Date.now() ? 'expired' : 'pending';
      try {
        await MarketplaceOffer.findOneAndUpdate(
          { id: claimed.id, status: 'accepted' },
          { $set: { status: backTo, updatedAt: Date.now() }, $unset: { respondedAt: '' } }
        );
      } catch (e) { console.error('[marketplace] offer revert failed', claimed.id, e.message); }
      return res.status(result.status).json({ error: `Could not complete the sale: ${result.error}` });
    }
    const offer = await MarketplaceOffer.findOneAndUpdate(
      { id: claimed.id, status: 'accepted' },
      { $set: { status: 'completed', completedAt: Date.now(), updatedAt: Date.now(), purchaseId: result.purchaseId } },
      { new: true }
    ).lean();
    notify(claimed.buyerId, `✅ Your offer for "${claimed.itemTitle}" was accepted — the item is in your Inventory.`);
    res.json({
      success: true, offer: decorateOffer(offer || claimed, req.user.id),
      earned: result.paid, paid: result.paid, total: result.total,
      currency: result.currency, quantity: result.quantity,
      balance: result.sellerBalanceAfter, balanceAfter: result.sellerBalanceAfter,
      purchaseId: result.purchaseId,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/offers/:id/reject', authenticateToken, async (req, res) => {
  try {
    const offer = await MarketplaceOffer.findOneAndUpdate(
      { id: req.params.id, sellerId: req.user.id, status: 'pending' },
      { $set: { status: 'rejected', respondedAt: Date.now(), updatedAt: Date.now() } },
      { new: true }
    ).lean();
    if (!offer) {
      const exists = await MarketplaceOffer.findOne({ id: req.params.id }).lean();
      if (!exists || exists.sellerId !== req.user.id) return res.status(404).json({ error: 'Offer not found.' });
      return res.status(409).json({ error: `Offer is already ${exists.status}.` });
    }
    notify(offer.buyerId, `Your offer for "${offer.itemTitle}" was rejected by the seller.`);
    res.json({ success: true, offer: decorateOffer(offer, req.user.id) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
async function cancelOffer(req, res) {
  try {
    const offer = await MarketplaceOffer.findOneAndUpdate(
      { id: req.params.id, buyerId: req.user.id, status: 'pending' },
      { $set: { status: 'cancelled', updatedAt: Date.now() } },
      { new: true }
    ).lean();
    if (!offer) return res.status(404).json({ error: 'Offer not found.' });
    res.json({ success: true, offer: decorateOffer(offer, req.user.id) });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
router.post('/offers/:id/cancel', authenticateToken, cancelOffer);
router.delete('/offers/:id', authenticateToken, cancelOffer);

// ── Reports + admin ───────────────────────────────────────────────────
// Reports reuse the shared Report collection with
// targetType 'marketplace_item' (stored raw via upsert, like the
// reports route itself does for its target types).
router.post('/:id/report', authenticateToken, async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ error: 'A report reason is required.' });
    const item = await MarketplaceItem.findOne({ id: req.params.id }).lean();
    if (!item || item.status === 'cancelled') return res.status(404).json({ error: 'Item not found.' });
    if (item.sellerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own listing.' });
    const existing = await Report.findOne({
      reporterId: req.user.id, targetId: item.id, targetType: 'marketplace_item', status: 'pending',
    }).lean();
    if (existing) return res.json({ success: true, report: existing, alreadyReported: true });
    const me = await User.findOne({ id: req.user.id }).lean();
    const reportDoc = {
      id: `rpt_mkt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      reporterId: req.user.id, reporterName: me?.name || me?.username || '',
      targetId: item.id, targetName: item.title || '',
      targetType: 'marketplace_item',
      reason: reason.slice(0, 500),
      details: typeof req.body?.details === 'string' ? req.body.details.slice(0, 5000) : '',
      priority: false, status: 'pending', createdAt: Date.now(),
    };
    const report = await Report.findOneAndUpdate(
      { id: reportDoc.id }, { $set: reportDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    try { await MarketplaceItem.findOneAndUpdate({ id: item.id }, { $inc: { reportCount: 1 } }); } catch (e) { /* count best-effort */ }
    res.json({ success: true, report });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const requireMarketplaceAdmin = [authenticateToken, requirePermission('marketplace.remove')];

router.get('/admin/reports', ...requireMarketplaceAdmin, async (req, res) => {
  try {
    const filter = { targetType: 'marketplace_item' };
    if (req.query.status) filter.status = String(req.query.status);
    const reports = await Report.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const itemIds = [...new Set(reports.map((r) => r.targetId))];
    const items = itemIds.length ? await MarketplaceItem.find({ id: { $in: itemIds } }).lean() : [];
    const itemById = new Map(items.map((i) => [i.id, i]));
    const decorated = await decorateItems(items, req.user.id);
    const decoratedById = new Map(decorated.map((i) => [i.id, i]));
    res.json({
      success: true,
      reports: reports.map((r) => ({
        ...r, itemId: r.targetId, itemTitle: r.targetName,
        item: decoratedById.get(r.targetId) || null,
        itemStatus: itemById.get(r.targetId)?.status || 'gone',
      })),
      priceLimit: await getPriceLimit(),
      boostCostPlusses: BOOST_COST_PLUSSES,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

async function adminReportAction(req, res, action) {
  try {
    const report = await Report.findOne({ id: req.params.id, targetType: 'marketplace_item' }).lean();
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (report.status !== 'pending') return res.status(409).json({ error: `Report is already ${report.status}.` });
    let removedItem = null;
    if (action === 'remove') {
      removedItem = await MarketplaceItem.findOneAndUpdate(
        { id: report.targetId, status: { $in: ['active', 'expired'] } },
        { $set: { status: 'cancelled' } }, { new: true }
      ).lean();
      if (removedItem && !isOfficialItem(removedItem)) {
        notify(removedItem.sellerId, `🛡️ Your marketplace listing "${removedItem.title}" was removed after a report review.`);
      }
    }
    const updated = await Report.findOneAndUpdate(
      { id: report.id, status: 'pending' },
      { $set: { status: action === 'remove' ? 'resolved' : 'dismissed', resolvedBy: req.user.id, resolvedAt: Date.now() } },
      { new: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: action === 'remove' ? 'Marketplace report: listing removed' : 'Marketplace report dismissed',
      targetId: report.targetId, targetType: 'marketplace_item',
      details: `"${report.targetName}" reported by ${report.reporterName || report.reporterId}: ${report.reason || ''}`,
    });
    res.json({ success: true, report: updated, item: removedItem, removed: action === 'remove' });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
router.post('/admin/reports/:id/remove', ...requireMarketplaceAdmin, (req, res) => adminReportAction(req, res, 'remove'));
router.post('/admin/reports/:id/dismiss', ...requireMarketplaceAdmin, (req, res) => adminReportAction(req, res, 'dismiss'));
router.patch('/admin/reports/:id', ...requireMarketplaceAdmin, (req, res) => {
  const action = req.body?.action === 'remove' ? 'remove' : req.body?.action === 'dismiss' ? 'dismiss' : null;
  if (!action) return res.status(400).json({ error: "action must be 'remove' or 'dismiss'." });
  return adminReportAction(req, res, action);
});

// Direct admin removal of a listing (no report needed).
router.post('/admin/items/:id/remove', ...requireMarketplaceAdmin, async (req, res) => {
  try {
    const item = await MarketplaceItem.findOneAndUpdate(
      { id: req.params.id, status: { $in: ['active', 'expired'] } },
      { $set: { status: 'cancelled' } }, { new: true }
    ).lean();
    if (!item) return res.status(404).json({ error: 'Active listing not found.' });
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Marketplace listing removed (admin)', targetId: item.id, targetType: 'marketplace_item',
      details: `"${item.title}" by ${item.sellerName || item.sellerId}`,
    });
    if (!isOfficialItem(item)) notify(item.sellerId, `🛡️ Your marketplace listing "${item.title}" was removed by an admin.`);
    res.json({ success: true, item, removed: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Price-limit config: read for admin/marketplace.remove, write admin-only.
router.get('/admin/config', ...requireMarketplaceAdmin, async (req, res) => {
  res.json({ success: true, priceLimit: await getPriceLimit(), boostCostPlusses: BOOST_COST_PLUSSES });
});
async function updateConfig(req, res) {
  try {
    const value = Math.floor(Number(req.body?.priceLimit ?? req.body?.maxPrice));
    if (!Number.isFinite(value) || value < 1 || value > 1000000000) {
      return res.status(400).json({ error: 'priceLimit must be a positive number.' });
    }
    await setPriceLimit(value, req.user.id);
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Marketplace price limit updated', targetId: CONFIG_DOC_ID, targetType: 'marketplace_config',
      details: `priceLimit=${value}`,
    });
    res.json({ success: true, priceLimit: value, boostCostPlusses: BOOST_COST_PLUSSES });
  } catch (err) { res.status(500).json({ error: err.message }); }
}
router.put('/admin/config', authenticateToken, requireAdmin, updateConfig);
router.patch('/admin/config', authenticateToken, requireAdmin, updateConfig);
router.post('/admin/config', authenticateToken, requireAdmin, updateConfig);

// ── My shop ───────────────────────────────────────────────────────────
async function myShopData(userId) {
  await sweepExpired();
  await expireStaleOffers({ sellerId: userId });
  const [listingsRaw, salesTx, earningsAgg, receivedOffers] = await Promise.all([
    MarketplaceItem.find({ sellerId: userId }).sort({ createdAt: -1 }).limit(300).lean(),
    WalletTransaction.find({ userId, status: 'completed', reference: /^marketplace:/, amount: { $gt: 0 } })
      .sort({ createdAt: -1 }).limit(100).lean(),
    WalletTransaction.aggregate([
      { $match: { userId, status: 'completed', reference: /^marketplace:/, amount: { $gt: 0 } } },
      { $group: { _id: '$currency', total: { $sum: '$amount' }, sales: { $sum: 1 } } },
    ]),
    MarketplaceOffer.find({ sellerId: userId }).sort({ createdAt: -1 }).limit(200).lean(),
  ]);
  const listings = await decorateItems(listingsRaw, userId);
  const salesItemIds = [...new Set(salesTx.map((t) => String(t.reference || '').split(':')[1]).filter(Boolean))];
  const saleItems = salesItemIds.length
    ? await MarketplaceItem.find({ id: { $in: salesItemIds } }).select('id title icon category').lean() : [];
  const saleItemById = new Map(saleItems.map((i) => [i.id, i]));
  const sales = salesTx.map((t) => {
    const itemId = String(t.reference || '').split(':')[1] || '';
    return {
      id: t.id, itemId, itemTitle: saleItemById.get(itemId)?.title || (t.note || '').replace(/^Marketplace: /, ''),
      item: saleItemById.get(itemId) || null,
      buyerId: t.senderId, buyerName: t.senderName || '',
      quantity: marketplaceSaleQuantity(t),
      amount: t.amount, total: t.amount, earned: t.amount,
      currency: t.currency, balanceAfter: t.balanceAfter, createdAt: t.createdAt,
    };
  });
  const earnings = {};
  for (const row of earningsAgg) { earnings[row._id] = row.total; }
  const totalSales = (await realMarketplaceSales([userId])).bySeller.get(userId) || 0;
  return {
    listings, sales, earnings, totalSales,
    offers: receivedOffers.map((o) => decorateOffer(o, userId)),
    pendingOffers: receivedOffers.filter((o) => o.status === 'pending').length,
    activeListings: listings.filter((l) => l.status === 'active').length,
    sellerRating: sellerRatingFor({ sellerId: userId }, totalSales),
    sellerSales: totalSales,
  };
}
router.get('/my-shop', authenticateToken, async (req, res) => {
  try {
    const data = await myShopData(req.user.id);
    res.json({ success: true, ...data, priceLimit: await getPriceLimit(), boostCostPlusses: BOOST_COST_PLUSSES });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get('/my-shop/listings', authenticateToken, async (req, res) => {
  try {
    const data = await myShopData(req.user.id);
    res.json({ success: true, listings: data.listings });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get('/my-shop/sales', authenticateToken, async (req, res) => {
  try {
    const data = await myShopData(req.user.id);
    res.json({ success: true, sales: data.sales, earnings: data.earnings, totalSales: data.totalSales });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Detail ────────────────────────────────────────────────────────────
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const item = await MarketplaceItem.findOne({ id: req.params.id }).lean();
    if (!item || item.id === CONFIG_DOC_ID) return res.status(404).json({ error: 'Item not found.' });
    const viewerId = req.user?.id;
    let privileged = viewerId && (viewerId === item.sellerId || viewerId === item.buyerId);
    if (!privileged && viewerId) {
      const me = await User.findOne({ id: viewerId }).lean();
      privileged = hasPermission(me, 'marketplace.remove');
    }
    if (item.status === 'active' && isExpiredItem(item)) {
      await MarketplaceItem.findOneAndUpdate({ id: item.id, status: 'active' }, { $set: { status: 'expired' } });
      item.status = 'expired';
    }
    if (item.status !== 'active' && !privileged) return res.status(404).json({ error: 'Item not found or sold.' });
    const [decorated] = await decorateItems([item], viewerId);
    res.json({ success: true, item: decorated, priceLimit: await getPriceLimit(), boostCostPlusses: BOOST_COST_PLUSSES });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
module.exports.inventoryTypeFor = inventoryTypeFor;
module.exports.inventoryReceiptId = inventoryReceiptId;
module.exports.normalizeCurrency = normalizeCurrency;
module.exports.mapCategory = mapCategory;
module.exports.mapType = mapType;
module.exports.sortItems = sortItems;
module.exports.sellerRatingFor = sellerRatingFor;
module.exports.marketplaceSaleQuantity = marketplaceSaleQuantity;
module.exports.realMarketplaceSales = realMarketplaceSales;
module.exports.repairLegacyOfficialSalesCounts = repairLegacyOfficialSalesCounts;
module.exports.decorateItems = decorateItems;
module.exports.isOfficialItem = isOfficialItem;
module.exports.seedOfficialMarketplaceItems = seedOfficialMarketplaceItems;
module.exports.getPriceLimit = getPriceLimit;
module.exports.OFFICIAL_SELLER_ID = OFFICIAL_SELLER_ID;
module.exports.OFFICIAL_CATALOG_SIZE = OFFICIAL_CATALOG_SIZE;
module.exports.BOOST_COST_PLUSSES = BOOST_COST_PLUSSES;
module.exports.CURRENCY_FIELDS = CURRENCY_FIELDS;
