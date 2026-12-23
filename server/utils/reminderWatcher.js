// ── Reminder watcher (Apps partial fixes, Group D) ────────────────────
// Reminders used to fire only from a localStorage checker in Layout —
// a reminder created on the server never notified anyone who had not
// also stored it on that exact device/browser. Now the SERVER owns
// firing: every 30s on the long-running server (Render) due reminders
// are claimed atomically (isNotified flip in the same findOneAndUpdate
// that selects them, so two processes/restarts can never double-send),
// then the owner gets a SYSTEM notification row (deterministic id,
// upsert) plus a live socket toast via 'notification:new' (Layout
// already renders that) and a 'reminder:due' event for the Reminders
// page to refresh itself.
// Stale rule: a reminder due more than 24h ago (server slept through
// it) is marked notified SILENTLY — no day-late spam. Within 24h it
// still notifies, so a short sleep/restart only delays the alert.
// Every step is best-effort: failures are logged, never thrown, so the
// interval can never take the server down. Vercel serverless cannot
// run timers — this only starts on the long-lived server (index.js).
const Reminder = require('../models/Reminder');
const Notification = require('../models/Notification');

const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

async function checkDueReminders(now = Date.now()) {
  const out = { notified: [], stale: [] };
  try {
    const due = await Reminder.find({
      dueTime: { $lte: now },
      isNotified: { $ne: true },
    }).sort({ dueTime: 1 }).limit(200).lean();
    for (const rem of due) {
      const stale = rem.dueTime < now - STALE_AFTER_MS;
      // Atomic claim: only the first claimant notifies (or retires).
      const claimed = await Reminder.findOneAndUpdate(
        { _id: rem._id, isNotified: { $ne: true } },
        { $set: { isNotified: true, notifiedAt: now } },
        { new: true }
      ).lean().catch(() => null);
      if (!claimed) continue;
      if (stale) {
        out.stale.push(String(rem._id));
        continue;
      }
      const notif = {
        id: `reminder_${rem._id}`,
        userId: rem.userId,
        senderId: 'system',
        senderName: 'Reminder',
        senderAvatar: '',
        type: 'SYSTEM',
        message: `⏰ Reminder: ${rem.title}${rem.description ? ` — ${rem.description}` : ''}`,
        timestamp: now,
        isRead: false,
        link: '/reminders',
      };
      // Deterministic id + $setOnInsert: even a re-claim after a crash
      // between claim and notify cannot create a second row.
      const saved = await Notification.findOneAndUpdate(
        { userId: rem.userId, id: notif.id },
        { $setOnInsert: notif },
        { upsert: true, new: true }
      ).lean().catch((e) => {
        console.warn('[reminderWatcher] notification write failed:', e.message);
        return null;
      });
      try {
        if (global.__socketEmitter) {
          global.__socketEmitter.emitToUser(rem.userId, 'notification:new', saved || notif);
          global.__socketEmitter.emitToUser(rem.userId, 'reminder:due', {
            id: String(rem._id),
            title: rem.title,
            description: rem.description || '',
            dueTime: rem.dueTime,
          });
        }
      } catch (_) { /* socket toast is best-effort; the row persists */ }
      out.notified.push(String(rem._id));
    }
  } catch (err) {
    console.warn('[reminderWatcher] check failed:', err.message);
  }
  return out;
}

function startReminderWatcher(intervalMs = 30000) {
  const timer = setInterval(() => { checkDueReminders().catch(() => {}); }, intervalMs);
  if (timer.unref) timer.unref();
  // First check shortly after boot (reminders that came due while the
  // server slept — still notified if within the 24h stale window).
  setTimeout(() => { checkDueReminders().catch(() => {}); }, 5000);
  return timer;
}

module.exports = { checkDueReminders, startReminderWatcher, STALE_AFTER_MS };
