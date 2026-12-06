const mongoose = require('mongoose');

// "Notify Me" bell for scheduled live quizzes: a user opts in per quiz and
// gets a GAME_ALERT reminder 5 minutes before it starts (the start itself
// is broadcast to everyone). One row per (user, quiz).
const quizReminderSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  quizId: { type: String, required: true, index: true },
  createdAt: { type: Number, default: Date.now }
});

quizReminderSchema.index({ userId: 1, quizId: 1 }, { unique: true });

module.exports = mongoose.model('QuizReminder', quizReminderSchema, 'quiz_reminders');
