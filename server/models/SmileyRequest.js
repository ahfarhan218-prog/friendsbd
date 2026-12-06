const mongoose = require('mongoose');

// Smiley request — a user asks for a smiley ("amar ei smiley chai"),
// admin/staff makes it. {_id: false} — every write MUST be a
// findOneAndUpdate upsert (never .create()/.save(); see PRs #48/#51/#56).
const smileyRequestSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  username: String,
  text: { type: String, required: true }, // what the user asked for
  status: { type: String, enum: ['Pending', 'Fulfilled', 'Rejected'], default: 'Pending' },
  note: String, // staff note (e.g. the code of the smiley made for it)
  createdAt: { type: Number, default: () => Date.now() },
  actionedAt: Number,
  actionedBy: String,
}, { _id: false });

module.exports = mongoose.model('SmileyRequest', smileyRequestSchema);
