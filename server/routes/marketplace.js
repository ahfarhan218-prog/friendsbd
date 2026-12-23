const express = require('express');
const router = express.Router();
const MarketplaceItem = require('../models/MarketplaceItem');
const Inventory = require('../models/Inventory');
const WalletTransaction = require('../models/WalletTransaction');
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

// Inventory receipt type for a listing: Inventory's enum has no
// 'service', so a service purchase is delivered as an 'item' receipt
// (the listing title/description carry what was bought).
function inventoryTypeFor(listingType) {
  return ['badge', 'collectible', 'consumable'].includes(listingType) ? listingType : 'item';
}

// Deterministic receipt id per listing: a listing sells once, so the
// receipt upsert is idempotent and compensation can delete exactly it.
function inventoryReceiptId(itemId) { return `inv_mkt_${itemId}`; }

async function relist(itemId, buyerId) {
  // Only relist the claim THIS buyer holds — never resurrect a listing
  // another flow has since sold/cancelled.
  await MarketplaceItem.findOneAndUpdate(
    { id: itemId, status: 'sold', buyerId },
    { $set: { status: 'active' }, $unset: { buyerId: '', soldAt: '' } }
  );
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
// Order matters (Apps partial fix A1): validate listing + seller BEFORE
// any debit, claim atomically, debit conditionally, deliver the
// Inventory receipt, then credit the seller. Any failure after the
// debit compensates in reverse (remove receipt, refund buyer, relist)
// so money never moves without delivery — and delivery never stands
// without payment.
router.post('/:id/buy', authenticateToken, async (req, res) => {
  const buyerId = req.user.id;
  let claimed = null;
  let debited = false;
  let delivered = false;
  let credited = false;
  let currencyField = null;
  let mirrorField = null;
  const incFor = (delta) => {
    const inc = { [currencyField]: delta };
    if (mirrorField) inc[mirrorField] = delta;
    return inc;
  };
  // Reverse whatever already landed, newest first. Best-effort per step
  // so one compensation failure does not skip the rest.
  const compensate = async () => {
    if (!claimed) return;
    if (credited) {
      try { await User.findOneAndUpdate({ id: claimed.sellerId }, { $inc: incFor(-claimed.price) }); } catch (e) { console.error('[marketplace] seller clawback failed', claimed.id, e.message); }
      credited = false;
    }
    if (delivered) {
      try { await Inventory.findOneAndDelete({ id: inventoryReceiptId(claimed.id), userId: buyerId }); } catch (e) { console.error('[marketplace] receipt removal failed', claimed.id, e.message); }
      delivered = false;
    }
    if (debited) {
      try { await User.findOneAndUpdate({ id: buyerId }, { $inc: incFor(claimed.price) }); } catch (e) { console.error('[marketplace] buyer refund failed', claimed.id, e.message); }
      debited = false;
    }
    try { await relist(claimed.id, buyerId); } catch (e) { console.error('[marketplace] relist failed', claimed.id, e.message); }
  };
  try {
    // 0. Pre-flight BEFORE claim/debit: listing exists+active, not own,
    //    currency valid, and the SELLER still exists.
    const listing = await MarketplaceItem.findOne({ id: req.params.id, status: 'active' }).lean();
    if (!listing) return res.status(404).json({ error: 'Item not found or sold.' });
    if (listing.sellerId === buyerId) return res.status(400).json({ error: 'Cannot buy your own item.' });
    currencyField = CURRENCY_FIELDS[listing.currency];
    if (!currencyField) return res.status(400).json({ error: 'Invalid listing currency.' });
    mirrorField = MIRROR_FIELDS[listing.currency] || null;
    const sellerBefore = await User.findOne({ id: listing.sellerId }).lean();
    if (!sellerBefore) return res.status(404).json({ error: 'Seller not found.' });
    const buyerBefore = await User.findOne({ id: buyerId }).lean();
    if (!buyerBefore) return res.status(404).json({ error: 'User not found.' });

    // 1. Atomically claim the listing so it can only be sold once.
    claimed = await MarketplaceItem.findOneAndUpdate(
      { id: req.params.id, status: 'active' },
      { $set: { status: 'sold', buyerId, soldAt: Date.now() } },
      { new: true }
    ).lean();
    if (!claimed) return res.status(404).json({ error: 'Item not found or sold.' });
    // Re-check seller after the claim, still BEFORE the debit (the
    // seller could have been deleted between pre-flight and claim).
    const seller = await User.findOne({ id: claimed.sellerId }).lean();
    if (!seller) {
      await relist(claimed.id, buyerId);
      return res.status(404).json({ error: 'Seller not found.' });
    }

    // 2. Conditional atomic debit (AP mirrors balance_ap in same update).
    const debitedUser = await User.findOneAndUpdate(
      { id: buyerId, [currencyField]: { $gte: claimed.price } },
      { $inc: incFor(-claimed.price) },
      { new: true }
    ).lean();
    if (!debitedUser) {
      await relist(claimed.id, buyerId);
      return res.status(400).json({ error: 'Insufficient balance.' });
    }
    debited = true;

    // 3. Deliver the Inventory receipt (deterministic id, $setOnInsert
    //    so a retry can never stack a second copy).
    const receiptId = inventoryReceiptId(claimed.id);
    const receipt = await Inventory.findOneAndUpdate(
      { id: receiptId },
      { $setOnInsert: {
        id: receiptId, userId: buyerId, itemId: claimed.id,
        itemName: claimed.title || 'Marketplace item',
        itemType: inventoryTypeFor(claimed.type),
        quantity: 1, acquiredAt: Date.now(), equipped: false,
      } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    if (!receipt || receipt.userId !== buyerId) throw new Error('Inventory delivery failed.');
    delivered = true;

    // 4. Credit the seller only after debit + delivery succeeded.
    const creditedUser = await User.findOneAndUpdate(
      { id: claimed.sellerId },
      { $inc: incFor(claimed.price) },
      { new: true }
    ).lean();
    if (!creditedUser) throw new Error('Seller credit failed.');
    credited = true;

    // 5. Wallet history for both sides (best-effort, deterministic ids
    //    so retries never duplicate a row). Currency is the listing
    //    currency key, which the WalletTransaction enum covers.
    try {
      const now = Date.now();
      const note = `Marketplace: ${claimed.title || claimed.id}`;
      await WalletTransaction.findOneAndUpdate(
        { id: `mkt_${claimed.id}_buyer` },
        { $setOnInsert: { id: `mkt_${claimed.id}_buyer`, userId: buyerId, type: 'purchase', method: 'system', amount: -claimed.price, currency: claimed.currency, status: 'completed', reference: `marketplace:${claimed.id}`, senderId: buyerId, receiverId: claimed.sellerId, receiverName: seller.name || seller.username || '', balanceAfter: debitedUser[currencyField], note, createdAt: now } },
        { upsert: true, setDefaultsOnInsert: true }
      );
      await WalletTransaction.findOneAndUpdate(
        { id: `mkt_${claimed.id}_seller` },
        { $setOnInsert: { id: `mkt_${claimed.id}_seller`, userId: claimed.sellerId, type: 'transfer', method: 'system', amount: claimed.price, currency: claimed.currency, status: 'completed', reference: `marketplace:${claimed.id}`, senderId: buyerId, senderName: buyerBefore.name || buyerBefore.username || '', receiverId: claimed.sellerId, balanceAfter: creditedUser[currencyField], note, createdAt: now } },
        { upsert: true, setDefaultsOnInsert: true }
      );
    } catch (e) {
      console.warn('[marketplace] wallet history log failed (non-fatal):', e.message);
    }

    res.json({
      success: true,
      message: `Purchase successful! "${claimed.title || 'Item'}" is now in your Inventory.`,
      item: claimed,
      inventoryItem: receipt,
      inventoryUrl: '/inventory',
      price: claimed.price,
      currency: claimed.currency,
      balanceAfter: debitedUser[currencyField],
    });
  } catch (err) {
    await compensate();
    res.status(500).json({ error: 'Purchase failed — you were not charged. Please try again.' });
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
module.exports.inventoryTypeFor = inventoryTypeFor;
module.exports.inventoryReceiptId = inventoryReceiptId;
