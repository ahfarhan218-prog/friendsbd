const express = require('express');
const router = express.Router();
const User = require('../models/User');
const TemplatePurchase = require('../models/TemplatePurchase');
const SiteConfig = require('../models/SiteConfig');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');
const { isPremiumActive } = require('../utils/membership');
const tpl = require('../utils/templates');
const { goldDiscountedPrice, hasGoldTick } = require('../utils/verifiedTick');
const { recordRpHistory } = require('../utils/rpHistory');

// ── Template Shop (2026-12-10; Identity Card removed 2026-12-10) ──────
// Templates live on their own Elite-only page (/templates).
// Server is the source of truth for everything money touches:
//   - prices are a server-side table (utils/templates.js) — the client
//     sends only `item` + `currency`, never an amount;
//   - a purchase debits with a conditional atomic $inc (balance $gte
//     cost), so an insufficient balance or a concurrent double-buy can
//     never overdraft or double-grant;
//   - a purchase is valid 30 days; expiry is enforced at read time by
//     ownsCategory()/effectiveTemplates() — an expired choice falls back
//     to the site default with no write and no client involvement;
//   - preview never grants or deducts anything (it is pure client state);
//   - applying a design re-checks ownership server-side on every call.
// All Package deducts 35 RP OR 60 GC (the buyer picks the currency).

async function loadDefaults() {
  try {
    const cfg = await SiteConfig.findOne({ id: 'site' }).lean();
    return tpl.resolveDefaults(cfg && cfg.templateDefaults);
  } catch (err) {
    return { ...tpl.DEFAULT_TEMPLATES };
  }
}

async function callerPurchases(userId, now = Date.now()) {
  return TemplatePurchase.find({ userId, expiresAt: { $gt: now } }).lean();
}

function catalogPayload() {
  return {
    categories: tpl.CATEGORY_IDS.map((id) => ({
      id,
      label: tpl.CATEGORY_PRICES[id].label,
      rp: tpl.CATEGORY_PRICES[id].rp,
      gc: tpl.CATEGORY_PRICES[id].gc,
    })),
    allPackage: { id: 'all', label: 'All Package', rp: tpl.ALL_PACKAGE_PRICE.rp, gc: tpl.ALL_PACKAGE_PRICE.gc },
    designs: tpl.DESIGNS,
    designLabels: tpl.DESIGN_LABELS,
    slotLabels: tpl.SLOT_LABELS,
    slotCategory: tpl.SLOT_CATEGORY,
    validityDays: 30,
  };
}

// GET /api/templates — catalog + site defaults + the caller's purchases
// and effective templates. Any authenticated user may read it (the
// Templates page itself is Elite-only); purchase/apply stay Elite-only
// below. Non-Elite callers get the defaults as their effective templates
// and an empty purchase list.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const defaults = await loadDefaults();
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    const isElite = isPremiumActive(me, now);
    const purchases = isElite ? await callerPurchases(req.user.id, now) : [];
    const active = isElite
      ? tpl.effectiveTemplates(me, purchases, defaults, now)
      : { ...defaults };
    res.json({
      ...catalogPayload(),
      goldDiscount: hasGoldTick(me, now),
      defaults,
      isElite,
      purchases: purchases.map((p) => ({
        item: p.item, currency: p.currency, amount: p.amount,
        purchasedAt: p.purchasedAt, expiresAt: p.expiresAt,
        grantedBy: p.grantedBy || null,
      })),
      active,
      uiTemplates: (me && me.uiTemplates) || {},
      balances: { rp: me.reputation_points || 0, gc: me.goldenCoins || 0 },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/templates/defaults — public. Every client needs the site
// defaults to render (a user who owns nothing sees these).
router.get('/defaults', async (req, res) => {
  try {
    res.json({ defaults: await loadDefaults() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/templates/defaults — Admin Panel "Default Set" ONLY.
// Admin-only (moderators get 403 — requireAdmin, not requireStaff).
// Only known slots with real design ids are accepted; anything else is
// ignored, never stored. Logged in AdminLog.
router.patch('/defaults', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const body = (req.body && req.body.defaults) || req.body || {};
    const updates = {};
    for (const slot of tpl.SLOTS) {
      if (typeof body[slot] === 'string' && tpl.isValidDesign(slot, body[slot])) {
        updates[`templateDefaults.${slot}`] = body[slot];
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid template defaults provided.' });
    }
    const cfg = await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: { ...updates, updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id,
      byName: (req.adminUser && (req.adminUser.name || req.adminUser.username)) || 'Admin',
      action: 'Template Defaults Set',
      targetId: 'site',
      targetType: 'site-config',
      details: Object.entries(updates).map(([k, v]) => `${k.replace('templateDefaults.', '')} -> ${v}`).join(', '),
    });
    res.json({ success: true, defaults: tpl.resolveDefaults(cfg && cfg.templateDefaults) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/templates/purchase {item, currency} — buy a category or the
// All Package. Elite-only. Atomic debit (conditional $inc) + purchase
// row with expiresAt = now + 30 days (renewals extend from the current
// expiry). Insufficient balance → 400, nothing granted, nothing
// deducted. Buying a category already covered by an unexpired All
// Package → 409 (nothing to buy). On the (narrow) failure window where
// the debit lands but the purchase row cannot be created, the debit is
// refunded and a 500 is returned.
router.post('/purchase', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const item = req.body && req.body.item;
    const currency = req.body && req.body.currency;
    if (item !== 'all' && !tpl.CATEGORY_IDS.includes(item)) {
      return res.status(400).json({ error: 'Unknown template item. Choose home, nav, profileCard or all.' });
    }
    if (currency !== 'RP' && currency !== 'GC') {
      return res.status(400).json({ error: 'Choose a currency: RP or GC.' });
    }
    const listAmount = tpl.priceFor(item, currency);
    if (listAmount == null) return res.status(400).json({ error: 'Invalid price.' });
    const field = currency === 'RP' ? 'reputation_points' : 'goldenCoins';

    const me = await User.findOne({ id: req.user.id }).lean();
    // Gold Tick: 50% off site purchases (server-side, live tick state).
    const amount = me ? goldDiscountedPrice(listAmount, me, now) : listAmount;
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!isPremiumActive(me, now)) {
      return res.status(403).json({ error: 'Templates are an Elite benefit. Subscribe to unlock them.' });
    }
    const purchases = await callerPurchases(req.user.id, now);
    if (item !== 'all' && tpl.ownsCategory(purchases.filter((p) => p.item === 'all'), 'all', now)) {
      return res.status(409).json({ error: 'Your All Package already covers this category.' });
    }

    const debited = await User.findOneAndUpdate(
      { id: req.user.id, [field]: { $gte: amount } },
      { $inc: { [field]: -amount } },
      { new: true }
    ).lean();
    if (!debited) {
      return res.status(400).json({
        error: currency === 'RP' ? 'Insufficient Reputation Points.' : 'Insufficient Golden Coins.',
      });
    }

    const existing = await TemplatePurchase.findOne({ userId: req.user.id, item, expiresAt: { $gt: now } })
      .sort({ expiresAt: -1 }).lean();
    const base = Math.max(now, (existing && existing.expiresAt) || 0);
    const expiresAt = base + tpl.TEMPLATE_VALIDITY_MS;
    let purchase;
    try {
      purchase = await TemplatePurchase.create({
        userId: req.user.id, item, currency, amount, purchasedAt: now, expiresAt,
      });
    } catch (createErr) {
      // Debit landed but the row did not — refund so no money is lost.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { [field]: amount } }).catch(() => {});
      return res.status(500).json({ error: 'Purchase could not be recorded — your balance was refunded. Please try again.' });
    }
    if (currency === 'RP') {
      await recordRpHistory({
        userId: req.user.id, amount: -amount, sourceType: 'template_purchase',
        reason: `Template purchase: ${item}`, actorName: 'System',
        balanceAfter: debited.reputation_points,
        referenceId: String(purchase._id || purchase.id || ''),
        idempotencyKey: `template:${String(purchase._id || purchase.id || '')}`,
      });
    }
    res.json({
      success: true,
      item, currency, amount, listAmount, goldDiscountApplied: amount !== listAmount,
      purchasedAt: purchase.purchasedAt,
      expiresAt: purchase.expiresAt,
      newBalance: debited[field],
      balances: { rp: debited.reputation_points || 0, gc: debited.goldenCoins || 0 },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/templates/apply {slot, design} — apply one of the caller's
// designs. Elite-only. Ownership is re-checked server-side on every
// call: the design must be the site default for its slot or its
// category must be owned unexpired — a forged apply is rejected 403.
// (Profile themes use the existing PATCH /users/me/profile-theme, which
// enforces the same ownership rule — see server/routes/users.js.)
router.post('/apply', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const slot = req.body && req.body.slot;
    const design = req.body && req.body.design;
    if (!tpl.SLOTS.includes(slot) || !tpl.isValidDesign(slot, design)) {
      return res.status(400).json({ error: 'Unknown template slot or design.' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!isPremiumActive(me, now)) {
      return res.status(403).json({ error: 'Templates are an Elite benefit. Subscribe to unlock them.' });
    }
    const defaults = await loadDefaults();
    const purchases = await callerPurchases(req.user.id, now);
    const category = tpl.SLOT_CATEGORY[slot];
    if (design !== defaults[slot] && !tpl.ownsCategory(purchases, category, now)) {
      return res.status(403).json({ error: 'This design is not owned. Buy its category or the All Package first.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { [`uiTemplates.${slot}`]: design } },
      { new: true }
    ).lean();
    res.json({
      success: true, slot, design,
      active: tpl.effectiveTemplates(updated, purchases, defaults, now),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/templates/grant {userId, item} — admin adds a category or
// the All Package directly to any user's profile, FREE (no RP/GC).
// Admin-only (moderators get 403). Same 30-day validity; an admin can
// re-add after expiry. Logged in AdminLog.
router.post('/grant', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const now = Date.now();
    const targetId = req.body && req.body.userId;
    const item = req.body && req.body.item;
    if (typeof targetId !== 'string' || !targetId) {
      return res.status(400).json({ error: 'userId is required.' });
    }
    if (item !== 'all' && !tpl.CATEGORY_IDS.includes(item)) {
      return res.status(400).json({ error: 'Unknown template item. Choose home, nav, profileCard or all.' });
    }
    const target = await User.findOne({ id: targetId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const existing = await TemplatePurchase.findOne({ userId: targetId, item, expiresAt: { $gt: now } })
      .sort({ expiresAt: -1 }).lean();
    const base = Math.max(now, (existing && existing.expiresAt) || 0);
    const expiresAt = base + tpl.TEMPLATE_VALIDITY_MS;
    const purchase = await TemplatePurchase.create({
      userId: targetId, item, currency: 'ADMIN', amount: 0, purchasedAt: now, expiresAt,
      grantedBy: req.user.id,
    });
    await logAdminAction({
      byId: req.user.id,
      byName: (req.adminUser && (req.adminUser.name || req.adminUser.username)) || 'Admin',
      action: 'Template Granted',
      targetId,
      targetType: 'user',
      details: `${item === 'all' ? 'All Package' : tpl.CATEGORY_PRICES[item].label} granted free until ${new Date(expiresAt).toLocaleDateString('en-GB')}`,
    });
    res.json({
      success: true, userId: targetId, item,
      purchasedAt: purchase.purchasedAt, expiresAt: purchase.expiresAt,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.loadTemplateDefaults = loadDefaults;
