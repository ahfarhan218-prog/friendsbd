// ── Today Active Point tracking (Template Shop, 2026-12-10) ─────────────
// "Today Active Point" on the profile identity card = AP earned today
// (Asia/Dhaka day). There was no server field for it: `ap` is the
// spendable balance, `totalAp` is lifetime, `weeklyAp` is the week.
// This helper keeps `todayAp` / `todayApDate` on the User doc, reusing
// the existing AP-grant paths — every place that $incs AP also calls
// recordApEarned() with the same amount, so the figure is real server
// data, never a client-side invention.
//
// Atomicity: one pipeline update — when todayApDate is already today it
// adds the amount, otherwise it resets to the amount and stamps today.
// Two grants landing on the first grant of a new day cannot lose one
// (unlike a read-then-write). Best-effort: a failure here must never
// break the AP grant itself, so this helper never throws.

const User = require('../models/User');

function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

async function recordApEarned(userId, amount, now = Date.now()) {
  if (!userId || !Number.isFinite(amount) || amount <= 0) return;
  const day = dhakaDay(now);
  try {
    await User.updateOne({ id: userId }, [{
      $set: {
        todayAp: {
          $cond: [
            { $eq: ['$todayApDate', day] },
            { $add: [{ $ifNull: ['$todayAp', 0] }, amount] },
            amount,
          ],
        },
        todayApDate: day,
      },
    }]);
  } catch (err) {
    console.error('[apToday] record failed for user', userId, err.message);
  }
}

module.exports = { dhakaDay, recordApEarned };
