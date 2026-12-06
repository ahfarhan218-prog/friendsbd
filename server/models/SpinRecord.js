// Lucky spin record (site-features build, 2026-12-06). Audit trail for
// POST /api/spin; the daily cap (10/user/day) is enforced atomically on
// the User doc (spinDay/spinsToday), this collection is history only.
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const spinRecordSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  prize: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('SpinRecord', spinRecordSchema);
