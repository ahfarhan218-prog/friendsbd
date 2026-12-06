// User-scheduled shout (site-features build, 2026-12-06).
// POST /api/scheduled-shouts {text, publishAt}. The shared 60s
// due-runner in server/index.js publishes due rows as Shouts.
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const scheduledShoutSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  text: { type: String, required: true },
  publishAt: { type: Number, required: true, index: true },
  status: { type: String, enum: ['pending', 'published', 'cancelled'], default: 'pending', index: true },
  shoutId: String, // id of the Shout created on publish
  publishedAt: Number,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('ScheduledShout', scheduledShoutSchema);
