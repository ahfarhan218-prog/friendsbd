// FriendsBD Rules page (2026-12-24): admin-editable site / quiz /
// winner rules. Seeded once from the owner's ALL_QUIZ_RULES.xlsx +
// SITE_RULES_ALL.xlsx (server/data/rulesSeed.json, cleaned and
// rebranded); after that the DB rows are the source of truth and the
// seed never overwrites an admin edit (see utils/rulesSeed.js).
const mongoose = require('mongoose');

const ruleSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, index: true },
  // Stable seed identity for the one-time seed; '' for admin-created.
  seedKey: { type: String, default: '', index: true },
  slug: { type: String, required: true, unique: true, index: true },
  tab: { type: String, enum: ['site', 'quiz', 'winner', 'newbie'], required: true, index: true },
  category: { type: String, default: 'General' },
  icon: { type: String, default: '📜' },
  titleEn: { type: String, default: '' },
  titleBn: { type: String, default: '' },
  bodyEn: { type: String, default: '' },
  bodyBn: { type: String, default: '' },
  order: { type: Number, default: 0, index: true },
  // Internal destination for guide cards; '' for plain rules.
  link: { type: String, default: '' },
  active: { type: Boolean, default: true, index: true },
  createdAt: { type: Number, required: true },
  updatedAt: { type: Number, required: true },
  updatedBy: { type: String, default: '' },
}, { _id: false });

module.exports = mongoose.model('Rule', ruleSchema);
