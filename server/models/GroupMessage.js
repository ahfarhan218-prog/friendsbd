// Group chat message (Apps partial fixes, Group B). {_id:false} — write
// via findOneAndUpdate upsert, NEVER .create()/.save() on a new document.
const mongoose = require('mongoose');

const groupMessageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  groupId: { type: String, required: true, index: true },
  senderId: { type: String, required: true },
  senderName: String,
  senderAvatar: String,
  text: { type: String, required: true },
  createdAt: { type: Number, default: () => Date.now(), index: true },
}, { _id: false });

groupMessageSchema.index({ groupId: 1, createdAt: 1 });

module.exports = mongoose.model('GroupMessage', groupMessageSchema);
