// Scheduled announcement / shout (site-features build, 2026-12-06).
// Created by an admin (or `announcement.post` holder) via POST
// /api/scheduled. A shared 60s due-runner in server/index.js publishes
// due rows: kind 'announcement' becomes an Announcement (+ a shout),
// kind 'shout' becomes a Shout. {_id:false} — write via findOneAndUpdate
// upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const scheduledItemSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  text: { type: String, required: true },
  kind: { type: String, enum: ['announcement', 'shout'], default: 'announcement' },
  publishAt: { type: Number, required: true, index: true },
  status: { type: String, enum: ['pending', 'published', 'cancelled'], default: 'pending', index: true },
  createdBy: String,
  shoutId: String, // id of the Shout created on publish (view-shout link)
  publishedAt: Number,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('ScheduledItem', scheduledItemSchema);
