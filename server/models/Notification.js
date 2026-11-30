const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  id: { type: String, required: true },
  userId: { type: String, required: true, index: true }, // owner of the notification
  senderId: String,
  senderName: String,
  senderAvatar: String,
  // REPLY: shout & forum replies (previously mislabelled LIKE / MENTION / SYSTEM).
  // LEVEL_UP: self-notification when a user crosses into a new level.
  // MESSAGE was already sent by /messages/message-notification but missing here.
  type: { type: String, enum: ['MENTION', 'LIKE', 'REWARD', 'FRIEND_REQ', 'SYSTEM', 'REACTION', 'GAME_ALERT', 'MESSAGE', 'REPLY', 'LEVEL_UP'] },
  message: String,
  timestamp: { type: Number, index: true },
  isRead: { type: Boolean, default: false },
  link: String,
  shoutId: String,
  convId: String
}, { _id: false });

notificationSchema.index({ userId: 1, id: 1 }, { unique: true });

module.exports = mongoose.model('Notification', notificationSchema);
