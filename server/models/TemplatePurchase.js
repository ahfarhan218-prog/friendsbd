const mongoose = require('mongoose');

// ── Template Shop purchases (2026-12-10) ───────────────────────────────
// One row per purchase (or admin grant) of a template category or the All
// Package. `item` is 'home' | 'nav' | 'profileCard' | 'all'; an 'all' row
// covers every category. `currency` is 'RP' | 'GC' for a purchase, or
// 'ADMIN' for a free admin grant (amount 0, grantedBy = admin id).
// `expiresAt` is purchasedAt + 30 days (renewals extend from the current
// expiry, like the Elite upgrade). Ownership is decided at read time by
// server/utils/templates.js ownsCategory() — never by trusting a client
// date, and an expired row needs no cleanup to stop working.
const templatePurchaseSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  item: { type: String, enum: ['home', 'nav', 'profileCard', 'all'], required: true },
  currency: { type: String, enum: ['RP', 'GC', 'ADMIN'], required: true },
  amount: { type: Number, required: true },
  purchasedAt: { type: Number, default: () => Date.now() },
  expiresAt: { type: Number, required: true },
  grantedBy: { type: String, default: null },
});

module.exports = mongoose.model('TemplatePurchase', templatePurchaseSchema);
