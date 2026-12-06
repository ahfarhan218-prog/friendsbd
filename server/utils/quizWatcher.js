// ── Live Quiz start watcher ──────────────────────────────────────────────
// Runs every 60s on the long-running server (Render). Two jobs:
//  1. Scheduled starts: a live quiz whose startsAt has arrived (and is not
//     stale — within the last hour) gets started (currentQuestion 0) and the
//     GAME_ALERT fan-out runs once (startNotified dedupe, claimed with an
//     atomic findOneAndUpdate so two processes can never double-notify).
//  2. 5-minute reminders: bell users for a quiz starting within 5 minutes
//     get their reminder once (reminderSent dedupe).
// Every step is best-effort: a failure is logged and never throws, so the
// interval can never take the server down. The Vercel serverless function
// cannot run this — the due-runner pattern only fires on Render.
const Quiz = require('../models/Quiz');
const { notifyQuizStart, notifyQuizReminder } = require('./liveQuiz');

const STALE_AFTER_MS = 60 * 60 * 1000; // scheduled >1h ago: mark, never notify
const REMINDER_WINDOW_MS = 5 * 60 * 1000;

async function checkQuizStarts(now = Date.now()) {
  const out = { started: [], reminded: [] };
  try {
    // ── 1. Scheduled starts ──
    const due = await Quiz.find({
      type: 'live',
      isClosed: { $ne: true },
      startsAt: { $lte: now },
      startNotified: { $ne: true },
    }).lean();
    for (const q of due) {
      const stale = (q.startsAt || 0) < now - STALE_AFTER_MS;
      if (stale) {
        // Too old to start now — mark so it is never retried.
        await Quiz.findOneAndUpdate(
          { id: q.id, startNotified: { $ne: true } },
          { $set: { startNotified: true } }
        ).catch(() => {});
        continue;
      }
      if (q.endsAt && q.endsAt <= now) {
        await Quiz.findOneAndUpdate(
          { id: q.id, startNotified: { $ne: true } },
          { $set: { startNotified: true } }
        ).catch(() => {});
        continue;
      }
      // Atomic claim: only the first claimant notifies.
      const claimed = await Quiz.findOneAndUpdate(
        { id: q.id, startNotified: { $ne: true } },
        { $set: { startNotified: true, startedAt: q.startedAt || now, currentQuestion: 0 } },
        { new: true }
      ).lean().catch(() => null);
      if (!claimed) continue;
      const r = await notifyQuizStart(claimed).catch(() => ({ notified: 0 }));
      out.started.push({ quizId: q.id, notified: r.notified || 0 });
    }

    // ── 2. Five-minute bell reminders ──
    const soon = await Quiz.find({
      type: 'live',
      isClosed: { $ne: true },
      startsAt: { $gt: now, $lte: now + REMINDER_WINDOW_MS },
      reminderSent: { $ne: true },
    }).lean();
    for (const q of soon) {
      const claimed = await Quiz.findOneAndUpdate(
        { id: q.id, reminderSent: { $ne: true } },
        { $set: { reminderSent: true } },
        { new: true }
      ).lean().catch(() => null);
      if (!claimed) continue;
      const r = await notifyQuizReminder(claimed).catch(() => ({ notified: 0 }));
      out.reminded.push({ quizId: q.id, notified: r.notified || 0 });
    }
  } catch (err) {
    console.warn('[quizWatcher] check failed:', err.message);
  }
  return out;
}

function startQuizWatcher(intervalMs = 60000) {
  const timer = setInterval(() => { checkQuizStarts().catch(() => {}); }, intervalMs);
  if (timer.unref) timer.unref();
  // First check shortly after boot (a quiz scheduled during downtime).
  setTimeout(() => { checkQuizStarts().catch(() => {}); }, 5000);
  return timer;
}

module.exports = { checkQuizStarts, startQuizWatcher };
