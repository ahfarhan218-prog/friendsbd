const mongoose = require('mongoose');

const marketplaceItemSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  sellerId: String,
  sellerName: String,
  sellerOfficial: { type: Boolean, default: false },
  title: String,
  description: String,
  category: {
    type: String,
    enum: ['balls', 'coins', 'badges', 'frames', 'themes', 'gifts', 'monsters', 'boosts', 'collectibles'],
    default: 'collectibles'
  },
  icon: String,
  emoji: String,
  imageUrl: { type: String, default: '' },
  price: Number,
  currency: { type: String, enum: ['goldenCoins', 'silverPoints', 'ap', 'taka', 'plusses'], default: 'goldenCoins' },
  type: {
    type: String,
    enum: ['badge', 'item', 'service', 'collectible', 'ball', 'coin', 'frame', 'theme', 'gift', 'monster', 'boost'],
    default: 'item'
  },
  stock: { type: Number, default: 1, min: 0 },
  quantity: { type: Number, default: 1, min: 0 },
  expiryDays: { type: Number, default: null },
  expiresAt: { type: Number, default: null },
  featured: { type: Boolean, default: false },
  rating: { type: Number, default: 0, min: 0, max: 5 },
  salesCount: { type: Number, default: 0, min: 0 },
  // 1 = salesCount contains completed purchases only. Missing/0 on an
  // official catalog row means it may still contain the first seed's
  // invented baseline and must be repaired once by the marketplace route.
  salesCountVersion: { type: Number, default: 1, min: 0 },
  reportCount: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['active', 'sold', 'cancelled', 'expired'], default: 'active' },
  buyerId: String,
  featuredUntil: Number, // marketplace boost: featured-first while in future
  createdAt: { type: Number, default: () => Date.now() },
  soldAt: Number
}, { _id: false });

module.exports = mongoose.model('MarketplaceItem', marketplaceItemSchema);
