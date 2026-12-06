// Keyword alert (site-features build, 2026-12-06).
// Distinct from WordFilter: a keyword alert never blocks content — when
// the keyword appears in a shout or forum post, admins get a notification
// (type KEYWORD_ALERT) + an AdminLog entry. {_id:false} — write via
// findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const keywordAlertSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  keyword: { type: String, required: true, index: true },
  createdBy: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('KeywordAlert', keywordAlertSchema);
