const mongoose = require('mongoose');

// Marketplace offer (marketplace-upgrade): a buyer proposes a unit price
// for a quantity of someone else's listing. The seller accepts (which
// executes the purchase at the offer price — see routes/marketplace.js
// executePurchase) or rejects; the buyer may cancel while pending.
// Offers expire lazily (expiresAt checked on list/accept).
// Created via findOneAndUpdate upsert like every {_id:false} model here.
const marketplaceOfferSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  itemId: { type: String, required: true, index: true },
  itemTitle: String,
  buyerId: { type: String, required: true, index: true },
  buyerName: String,
  sellerId: { type: String, required: true, index: true },
  sellerName: String,
  // Unit price in the listing's currency; total = price * quantity.
  price: { type: Number, required: true },
  quantity: { type: Number, default: 1 },
  total: Number,
  currency: { type: String, enum: ['goldenCoins', 'silverPoints', 'ap', 'taka', 'plusses'], default: 'goldenCoins' },
  message: String,
  status: {
    type: String,
    enum: ['pending', 'accepted', 'rejected', 'cancelled', 'expired', 'completed'],
    default: 'pending',
    index: true,
  },
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: Number,
  expiresAt: Number,
  respondedAt: Number,
  completedAt: Number,
  purchaseId: String,
}, { _id: false });

module.exports = mongoose.model('MarketplaceOffer', marketplaceOfferSchema);
