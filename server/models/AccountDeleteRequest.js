const mongoose = require('mongoose');

const accountDeleteRequestSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, unique: true, index: true },
  username: String,
  name: String,
  email: String,
  reason: { type: String, maxlength: 500, default: '' },
  status: { type: String, enum: ['pending', 'accepted', 'rejected', 'cancelled'], default: 'pending', index: true },
  requestedAt: { type: Number, default: Date.now },
  reviewedAt: Number,
  reviewedBy: String,
  reviewedByName: String,
});

module.exports = mongoose.model('AccountDeleteRequest', accountDeleteRequestSchema);
