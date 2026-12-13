const express = require('express');
const router = express.Router();
const MarketplaceItem = require('../models/MarketplaceItem');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance } = require('../utils/economy');
const { effectiveTick, goldDiscountedPrice } = require('../utils/verifiedTick');

// Marketplace boost (site-features): 30 golden, default 24h. Sets
// featuredUntil; the list sorts featured-first while it is active.
const MARKETPLACE_BOOST_COST_GOLDEN = 30;

// Security (C-2/H-5): every mutating route requires auth and derives the
// acting user from the token, never from the body. Currency is restricted
// to a server-side allow-list — only real balance fields (coins, silver,
// AP mirror, taka). Arbitrary currency keys (points/plusses/stamina/…)
// can no longer be drained. Buying is a conditional atomic debit: the
// buyer is charged only if their balance still covers the price at
// update time, and the listing is claimed (status active -> sold)
// atomically first so it cannot be sold twice.
const CURRENCY_FIELDS = {
  goldenCoins: 'goldenCoins',
  silverPoints: 'silverPoints',
  ap: 'ap',
  taka: 'balance_taka',
};
// Wallet audit E5: `balance_ap` is only a MIRROR of canonical `ap`
// (server/routes/ap.js M11). An AP trade must move both fields in the
// same update, like wallet convert does — never balance_ap alone.
const MIRROR_FIELDS = { ap: 'balance_ap' };

async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

// GET /api/marketplace - List active listings (featured/boosted first
// while featuredUntil is in the future, then newest first).
router.get('/', async (req, res) => {
  try {
    const filter = { status: 'active' };
    if (req.query.sellerId) filter.sellerId = req.query.sellerId;
    if (req.query.type) filter.type = req.query.type;
    const items = await MarketplaceItem.find(filter).sort({ createdAt: -1 }).limit(50).lean();
    const now = Date.now();
    items.sort((a, b) => {
      const af = a.featuredUntil && a.featuredUntil > now ? 1 : 0;
      const bf = b.featuredUntil && b.featuredUntil > now ? 1 : 0;
      if (af !== bf) return bf - af;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    // Verified Seller (2026-12-13): live tick per seller, batch lookup.
    const sellerIds = [...new Set(items.map(i => i.sellerId).filter(Boolean))];
    const sellers = sellerIds.length
      ? await User.find({ id: { $in: sellerIds } }).select('id verifiedBlueApplied verifiedBought').lean()
      : [];
    const tickBySeller = new Map(sellers.map(u => [u.id, effectiveTick(u, now)]));
    res.json(items.map(i => ({ ...i, sellerVerifiedTick: tickBySeller.get(i.sellerId) || null })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/marketplace - Create listing (seller = token holder)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const sellerId = req.user.id;
    const { title, description, price, currency, type } = req.body;
    if (!title || typeof title !== 'string' || price === undefined) {
      return res.status(400).json({ error: 'title and price required.' });
    }
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice <= 0 || numericPrice > 100000000) {
      return res.status(400).json({ error: 'Invalid price.' });
    }
    const currencyField = CURRENCY_FIELDS[currency || 'goldenCoins'];
    if (!currencyField) return res.status(400).json({ error: 'Invalid currency.' });
    const seller = await User.findOne({ id: sellerId }).lean();
    if (!seller) return res.status(404).json({ error: 'User not found.' });
    // findOneAndUpdate upsert — MarketplaceItem.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every listing create threw a 500 and was lost. Same proven
    // pattern as Activity (PR #48) and the PR #51 upserts.
    const itemDoc = {
      id: `mkt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      sellerId,
      sellerName: seller.name || seller.username || '',
      title: title.slice(0, 200),
      description: typeof description === 'string' ? description.slice(0, 2000) : '',
      price: numericPrice,
      currency: currency || 'goldenCoins',
      type: typeof type === 'string' ? type.slice(0, 50) : 'item',
      status: 'active',
      createdAt: Date.now()
    };
    const item = await MarketplaceItem.findOneAndUpdate(
      { id: itemDoc.id },
      { $set: itemDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, item });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/marketplace/:id/buy - Buy item (buyer = token holder)
router.post('/:id/buy', authenticateToken, async (req, res) => {
  try {
    const buyerId = req.user.id;
    // 1. Atomically claim the listing so it can only be sold once.
    const item = await MarketplaceItem.findOneAndUpdate(
      { id: req.params.id, status: 'active' },
      { $set: { status: 'sold', buyerId, soldAt: Date.now() } },
      { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Item not found or sold.' });
    if (item.sellerId === buyerId) {
      await MarketplaceItem.findOneAndUpdate({ id: item.id }, { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } });
      return res.status(400).json({ error: 'Cannot buy your own item.' });
    }
    const currencyField = CURRENCY_FIELDS[item.currency];
    if (!currencyField) {
      await MarketplaceItem.findOneAndUpdate({ id: item.id }, { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } });
      return res.status(400).json({ error: 'Invalid listing currency.' });
    }
    // 2. Conditional atomic debit: only succeeds if the buyer still has
    // enough balance at update time (no check-then-act race). For AP the
    // canonical `ap` is debited and `balance_ap` mirrored in the SAME
    // update (wallet audit E5).
    const mirrorField = MIRROR_FIELDS[item.currency];
    const debitInc = { [currencyField]: -item.price };
    if (mirrorField) debitInc[mirrorField] = -item.price;
    const debited = await User.findOneAndUpdate(
      { id: buyerId, [currencyField]: { $gte: item.price } },
      { $inc: debitInc }
    );
    if (!debited) {
      // Refund the claim: put the listing back on sale.
      await MarketplaceItem.findOneAndUpdate({ id: item.id }, { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } });
      return res.status(400).json({ error: 'Insufficient balance.' });
    }
    const seller = await User.findOne({ id: item.sellerId }).lean();
    if (!seller) {
      // Seller vanished: refund the buyer and relist.
      const refundInc = { [currencyField]: item.price };
      if (mirrorField) refundInc[mirrorField] = item.price;
      await User.findOneAndUpdate({ id: buyerId }, { $inc: refundInc });
      await MarketplaceItem.findOneAndUpdate({ id: item.id }, { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } });
      return res.status(404).json({ error: 'Seller not found.' });
    }
    // 3. Credit the seller only after the buyer debit succeeded.
    const creditInc = { [currencyField]: item.price };
    if (mirrorField) creditInc[mirrorField] = item.price;
    await User.findOneAndUpdate({ id: item.sellerId }, { $inc: creditInc });
    res.json({ success: true, message: 'Purchase successful!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/marketplace/:id/boost {hours=24} — 30 golden. Only the
// seller (or an admin) may boost a listing.
router.post('/:id/boost', authenticateToken, async (req, res) => {
  try {
    const hours = Math.min(Math.max(Number(req.body?.hours) || 24, 1), 168);
    const item = await MarketplaceItem.findOne({ id: req.params.id }).lean();
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    if (item.status !== 'active') return res.status(400).json({ error: 'Only active listings can be boosted.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = !!me && me.role === 'admin';
    if (item.sellerId !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Only the seller can boost this listing.' });
    }
    const boostCost = goldDiscountedPrice(MARKETPLACE_BOOST_COST_GOLDEN, me);
    const paid = await deductBalance(req.user.id, 'goldenCoins', boostCost, `Marketplace boost ${item.id} (${hours}h)`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins for a marketplace boost (${boostCost} golden).` });
    }
    const featuredUntil = Date.now() + hours * 3600 * 1000;
    await MarketplaceItem.findOneAndUpdate(
      { id: item.id },
      { $set: { featuredUntil } }
    );
    res.json({ success: true, featuredUntil, goldenCoins: paid.goldenCoins, chargedCost: boostCost, listCost: MARKETPLACE_BOOST_COST_GOLDEN });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/marketplace/:id - Cancel listing (seller or admin only)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await MarketplaceItem.findOne({ id: req.params.id, status: 'active' });
    if (!item) return res.status(404).json({ error: 'Item not found.' });
    // Seller, admin, or a moderator with the Power Checklist
    // `marketplace.remove` tick may cancel a listing.
    const me = await User.findOne({ id: req.user.id }).lean();
    const canRemove = (!!me && me.role === 'admin') ||
      (!!me && me.role === 'moderator' && Array.isArray(me.permissions) && me.permissions.includes('marketplace.remove'));
    if (item.sellerId !== req.user.id && !canRemove) {
      return res.status(403).json({ error: 'Only the seller, an admin, or a moderator with listing-remove power can cancel this listing.' });
    }
    await MarketplaceItem.findOneAndUpdate(
      { id: req.params.id, status: 'active' },
      { $set: { status: 'cancelled' } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
