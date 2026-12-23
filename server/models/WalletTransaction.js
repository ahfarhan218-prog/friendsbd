const mongoose = require('mongoose');

const walletTransactionSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  type: { type: String, enum: ['deposit', 'withdrawal', 'purchase', 'reward', 'transfer', 'exchange'], required: true },
  method: { type: String, enum: ['bkash', 'nagad', 'rocket', 'system', 'gift'], default: 'system' },
  amount: { type: Number, required: true },
  currency: { type: String, enum: ['taka', 'ap', 'goldenCoins', 'points', 'silverPoints', 'reputation_points', 'plusses', 'colorBalls', 'goldenBalls'], default: 'taka' },
  // Currency Converter exchange rows: `amount`/`currency` are what was
  // spent, `toAmount`/`toCurrency` are what was received.
  toCurrency: String,
  toAmount: Number,
  status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
  reference: String,
  senderId: String,
  senderName: String,
  receiverId: String,
  receiverName: String,
  balanceAfter: Number,
  quantity: Number, // marketplace units in this completed purchase/sale
  lottoExpiry: Number,
  note: String,
  createdAt: { type: Number, default: () => Date.now() }
}, { _id: false });

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);
