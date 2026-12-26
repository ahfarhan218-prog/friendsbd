const mongoose = require('mongoose');

// Private Inbox attachment metadata. The bytes live outside the public
// /uploads static tree; download is participant-checked in messages.js.
const inboxAttachmentSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  convId: { type: String, required: true, index: true },
  ownerId: { type: String, required: true, index: true },
  filename: { type: String, required: true },
  originalName: String,
  mimeType: String,
  size: Number,
  messageId: { type: String, index: true },
  createdAt: { type: Number, index: true },
}, { _id: false });

module.exports = mongoose.model('InboxAttachment', inboxAttachmentSchema);
