const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  id: { type: String, required: true },
  convId: { type: String, required: true, index: true },
  senderId: String,
  senderName: String,
  senderAvatar: String,
  text: String,
  timestamp: { type: Number, index: true },
  isRead: { type: Boolean, default: false },
  isPinned: { type: Boolean, default: false },
  reactions: { type: Map, of: String, default: {} },
  seenBy: [String],
  isEdited: Boolean,
  // Structured system-action metadata (2026-12-22, Staff PIN notify):
  // written ONLY by server code (utils/staffPinNotify.js) — the client
  // message-send allow-list never accepts these fields, so a member
  // cannot forge a system message with an action button. The inbox UI
  // renders the button only on Chatgirl-sent 'staff-pin' messages.
  systemAction: String,
  pinEvent: String,
  actionLabel: String,
  actionLink: String,
  attachmentId: String,
  attachmentName: String,
  attachmentType: String,
  attachmentSize: Number
}, { _id: false });

messageSchema.index({ convId: 1, id: 1 }, { unique: true });

module.exports = mongoose.model('Message', messageSchema);
