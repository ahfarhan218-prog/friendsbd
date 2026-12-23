const mongoose = require('mongoose');

const supportMessageSchema = new mongoose.Schema({
  id: { type: String, required: true },
  senderId: { type: String, required: true },
  senderName: String,
  senderRole: { type: String, enum: ['user', 'staff'], default: 'user' },
  text: { type: String, required: true },
  attachmentUrl: String,
  timestamp: { type: Number, required: true },
}, { _id: false });

const supportTicketSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true, index: true },
  username: String,
  name: String,
  category: { type: String, enum: ['Account', 'Reward', 'Payment', 'Game', 'Report', 'Other'], required: true, index: true },
  subject: { type: String, required: true },
  status: { type: String, enum: ['open', 'answered', 'closed'], default: 'open', index: true },
  assignedTo: { type: String, default: '' },
  assignedName: { type: String, default: '' },
  messages: { type: [supportMessageSchema], default: [] },
  unreadForStaff: { type: Boolean, default: true, index: true },
  unreadForUser: { type: Boolean, default: false },
  createdAt: { type: Number, required: true, index: true },
  updatedAt: { type: Number, required: true, index: true },
  lastReplyAt: { type: Number, required: true },
}, { _id: false });

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
