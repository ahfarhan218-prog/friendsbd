const mongoose = require('mongoose');

// Written quiz-question proposals (Moderator Tools P2, 2026-12-09).
// There was no question-submission flow at all: quizzes are created by
// staff directly (POST /api/quizzes, requireStaff) and Quiz.questions
// carry no approval status — so a member could never propose a question
// for review. This is the minimal piece: any authenticated member may
// propose a written question; staff with the `quiz-question-review` tool
// approve or reject it from the queue (server/routes/modTools.js).
// Approving records the decision only — approved questions are NOT
// auto-inserted into a quiz (no consumer exists yet); a host picks them
// when creating a quiz in a follow-up. {_id:false} — write via
// findOneAndUpdate upsert, NEVER .create()/.save().
const quizQuestionProposalSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  question: { type: String, required: true },
  kind: { type: String, enum: ['written'], default: 'written' },
  answerText: String,
  keywords: [String],
  timeLimit: { type: Number, default: 30 },
  submittedBy: String,
  submittedByName: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reviewedBy: String,
  reviewedByName: String,
  reviewedAt: Number,
  note: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('QuizQuestionProposal', quizQuestionProposalSchema);
