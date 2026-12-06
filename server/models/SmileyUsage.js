const mongoose = require('mongoose');

// Weekly usage counter, keyed by smiley code + ISO week. {_id: false} —
// every write MUST be a findOneAndUpdate upsert with $inc (never
// .create()/.save(); see PRs #48/#51/#56). Powers the Trending list
// (most-used this week) for BOTH system defaults and user uploads.
const smileyUsageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true }, // `${code}:${week}`
  code: { type: String, required: true, index: true },
  week: { type: String, required: true, index: true }, // ISO week key, e.g. '2026-W49'
  count: { type: Number, default: 0 },
}, { _id: false });

module.exports = mongoose.model('SmileyUsage', smileyUsageSchema);
