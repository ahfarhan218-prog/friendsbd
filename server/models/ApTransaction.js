const mongoose = require('mongoose');

const apTransactionSchema = new mongoose.Schema({
  user_id: { type: String, index: true },
  amount_delta: Number,
  action_type: String,
  // AP delete-reversal (2026-12-11): the content id this transaction belongs
  // to (shout id for SHOUT_POSTED/SHOUT_DELETED, post/thread id for forum
  // reversals). A SHOUT_POSTED row with a sourceId is the grant record the
  // shout delete looks up; a *_DELETED row with the same sourceId is the
  // idempotency record proving that item was already reversed.
  sourceId: { type: String, index: true },
  timestamp: { type: Number, default: () => Date.now() }
});

const metaSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true }, // e.g. 'user_counter'
  count: { type: Number, default: 0 }
}, { _id: false });

const ApTransaction = mongoose.model('ApTransaction', apTransactionSchema);
const Meta = mongoose.model('Meta', metaSchema);

module.exports = { ApTransaction, Meta };
