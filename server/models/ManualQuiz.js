const mongoose = require('mongoose');

const winnerSchema = new mongoose.Schema({
  position: Number,
  userId: String,
  name: String,
  username: String,
  avatar: String,
  rpAmount: { type: Number, default: 0 },
  plussesAmount: { type: Number, default: 0 },
  approvalId: String,
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
}, { _id: false });

const manualQuizSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  serial: { type: Number, required: true, unique: true, index: true },
  topicId: { type: String, required: true, unique: true, index: true },
  topicTitle: String,
  hostId: String,
  hostName: String,
  hostUsername: String,
  hostAvatar: String,
  hostRole: String,
  addedById: String,
  addedByName: String,
  quizType: { type: String, enum: ['live', 'non-live'], default: 'non-live' },
  startAt: { type: Number, required: true, index: true },
  endAt: { type: Number, required: true, index: true },
  rewardPool: { type: Number, default: 0 },
  rulesLink: { type: String, default: '/rules?tab=quiz' },
  closedAt: Number,
  closedById: String,
  closedByName: String,
  closeReason: String,
  cancelledAt: Number,
  cancelledById: String,
  hostPushSentAt: Number,
  memberPushSentAt: Number,
  startedPushSentAt: Number,
  rewardStatus: { type: String, enum: ['none', 'pending', 'given', 'done', 'rejected'], default: 'none' },
  rewardRequestedById: String,
  rewardRequestedByName: String,
  rewardRequestedAt: Number,
  rewardApprovedById: String,
  rewardApprovedByName: String,
  rewardApprovedAt: Number,
  rewardPublishedAt: Number,
  rewardPublishedById: String,
  winners: { type: [winnerSchema], default: [] },
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

const counterSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  value: { type: Number, default: 0 },
}, { _id: false });

const ManualQuiz = mongoose.model('ManualQuiz', manualQuizSchema);
const ManualQuizCounter = mongoose.model('ManualQuizCounter', counterSchema);
module.exports = { ManualQuiz, ManualQuizCounter };
