const mongoose = require('mongoose');

const activitySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  time: String,
  username: String,
  msg: String,
  isTopic: Boolean,
  topicTitle: String,
  // In-app destination for the activity (e.g. '/forum/thread/abc').
  // Stored since 2026-12-06 so every Timeline card can link to where the
  // action happened; older rows have no link and the client derives one.
  link: String,
  timestamp: { type: Number, index: true }
}, { _id: false });

module.exports = mongoose.model('Activity', activitySchema);
