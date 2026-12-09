// ── Live Quiz shared helpers ─────────────────────────────────────────────
// Written-answer grading + quiz-start notification fan-out (GAME_ALERT).
// Grading is server-side only: the client never receives answerText or
// keywords (stripAnswers in routes/quizzes.js), so a correct written
// answer can only be earned by actually typing it.
const QuizReminder = require('../models/QuizReminder');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { firePushToUsers } = require('./pushSender');

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Normalize a typed answer: trim, lowercase, collapse whitespace.
function normalizeAnswer(text) {
  if (typeof text !== 'string') return '';
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

// Grade a written answer: normalized exact match against the host's
// answerText, OR a keyword that matches the whole answer or appears as a
// whole word inside it. ("paris" matches "Paris" and "Paris, France" but
// NOT "comparison" — keywords are whole-word, never substrings.)
function gradeWrittenAnswer(text, answerText, keywords) {
  const norm = normalizeAnswer(text);
  if (!norm) return false;
  if (answerText && norm === normalizeAnswer(answerText)) return true;
  const list = Array.isArray(keywords) ? keywords : [];
  for (const kw of list) {
    const nkw = normalizeAnswer(kw);
    if (!nkw) continue;
    if (norm === nkw) return true;
    // Whole-word match: the keyword must be bounded by a non-word
    // character (space, comma, end of string) on both sides, so "paris"
    // matches "Paris, France" but never "comparison".
    if (new RegExp(`(^|\\W)${escapeRegExp(nkw)}(\\W|$)`, 'i').test(norm)) return true;
  }
  return false;
}

// Socket emitter (global, set by server/index.js; noop fallback when the
// socket server failed to start — routes must never crash on emit).
function emitter() {
  const e = global.__socketEmitter;
  if (!e || typeof e.emitToRoom !== 'function' || typeof e.emitToUser !== 'function') return null;
  return e;
}

// Build one GAME_ALERT row per recipient (bulk upsert — the Notification
// model is {_id:false}, so .create()/.save() silently fail; upsert only).
async function fanOutGameAlert({ quiz, message, notifId, userIds }) {
  const now = Date.now();
  const ops = (userIds || []).map((userId) => ({
    updateOne: {
      filter: { userId, id: notifId },
      update: {
        $setOnInsert: {
          id: notifId,
          userId,
          senderId: quiz.creatorId || 'system',
          senderName: quiz.creatorName || 'FriendsBD',
          senderAvatar: quiz.creatorAvatar || '',
          type: 'GAME_ALERT',
          message,
          timestamp: now,
          isRead: false,
          link: '/quiz',
        },
      },
      upsert: true,
    },
  }));
  if (!ops.length) return 0;
  const res = await Notification.bulkWrite(ops, { ordered: false });
  return (res.upsertedCount || 0) + (res.modifiedCount || 0);
}

// Quiz-start broadcast: a GAME_ALERT notification row for EVERY
// (non-banned) user + an instant socket toast to everyone online now.
// Returns { notified } — the number of notification rows written.
async function notifyQuizStart(quiz) {
  const users = await User.find({ isBanned: { $ne: true } }, { id: 1 }).lean();
  const userIds = users.map((u) => u.id).filter(Boolean);
  const notifId = `quizstart_${quiz.id}_${quiz.startedAt || Date.now()}`;
  const message = `🔴 Live now: "${quiz.title}" — tap to join the quiz!`;
  const notified = await fanOutGameAlert({ quiz, message, notifId, userIds });
  // Browser push to the same audience (fire-and-forget; per-user prefs
  // + quiet hours still apply inside the sender).
  firePushToUsers(userIds, 'live-quiz', {
    title: `🔴 Live now: "${quiz.title}"`,
    body: 'The live quiz just started — tap to join!',
    url: '/quiz',
    tag: `friendsbd:live-quiz:${quiz.id}`,
  });
  const em = emitter();
  const payload = {
    quizId: quiz.id,
    title: quiz.title,
    hostId: quiz.creatorId || '',
    hostName: quiz.creatorName || 'FriendsBD',
    category: quiz.category || 'general',
    rpPool: quiz.rpPool || 0,
    startsAt: quiz.startedAt || quiz.startsAt || Date.now(),
    endsAt: quiz.endsAt || null,
    link: '/quiz',
  };
  if (em) {
    em.emitToRoom('users', 'quiz:started', payload);
    em.emitToRoom(`quiz:${quiz.id}`, 'quiz:started', payload);
  }
  return { notified };
}

// 5-minute reminder: only the users who rang the "Notify Me" bell for
// this quiz. Sent by the watcher (utils/quizWatcher.js).
async function notifyQuizReminder(quiz) {
  const reminders = await QuizReminder.find({ quizId: quiz.id }).lean();
  const userIds = reminders.map((r) => r.userId).filter(Boolean);
  if (!userIds.length) return { notified: 0 };
  const notifId = `quizremind_${quiz.id}`;
  const message = `⏰ "${quiz.title}" starts in 5 minutes — tap to join!`;
  const notified = await fanOutGameAlert({ quiz, message, notifId, userIds });
  const em = emitter();
  if (em) {
    const payload = {
      quizId: quiz.id,
      title: quiz.title,
      hostId: quiz.creatorId || '',
      hostName: quiz.creatorName || 'FriendsBD',
      startsAt: quiz.startsAt || Date.now(),
      link: '/quiz',
    };
    for (const userId of userIds) em.emitToUser(userId, 'quiz:reminder', payload);
  }
  return { notified };
}

module.exports = {
  normalizeAnswer,
  gradeWrittenAnswer,
  notifyQuizStart,
  notifyQuizReminder,
};
