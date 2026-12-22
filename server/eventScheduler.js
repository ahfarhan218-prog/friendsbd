const Event = require('./models/Event');

const AUTO_EVENTS = []; // No auto-created events: prizes must be real and admin-created.

const SCHEDULE_DAYS = [0, 1, 3, 5, 6]; // Sun, Mon, Wed, Fri, Sat

function getNextSchedule(dayIndex, hour = 14) {
  const now = Date.now();
  const today = new Date(now);
  today.setHours(hour, 0, 0, 0);
  if (today.getTime() <= now) today.setDate(today.getDate() + 1);
  const targetDay = SCHEDULE_DAYS[dayIndex % SCHEDULE_DAYS.length];
  while (today.getDay() !== targetDay) {
    today.setDate(today.getDate() + 1);
  }
  return today.getTime();
}

async function scheduleEvents() {
  try {
    const count = await Event.countDocuments({});
    if (count > 30) return;

    const now = Date.now();
    for (let i = 0; i < AUTO_EVENTS.length; i++) {
      const ev = AUTO_EVENTS[i];
      const startDate = getNextSchedule(i);
      const existing = await Event.findOne({ title: ev.title, date: { $gt: now - 7 * 24 * 60 * 60 * 1000 } });
      if (existing) continue;

      await Event.create({
        id: `auto_${Date.now()}_${i}_${Math.random().toString(36).substr(2, 4)}`,
        title: ev.title,
        description: ev.description,
        type: ev.type,
        prize: ev.prize,
        date: startDate,
        endDate: startDate + ev.duration,
        status: 'upcoming',
        createdBy: 'system',
        createdAt: Date.now()
      });
      console.log(`[Scheduler] Created auto-event: ${ev.title}`);
    }
  } catch (err) {
    console.warn('[Scheduler] Error:', err.message);
  }
}

function startScheduler() {
  console.log('[Scheduler] Starting automated events scheduler...');
  scheduleEvents();
  setInterval(scheduleEvents, 6 * 60 * 60 * 1000); // Check every 6 hours
}

module.exports = { startScheduler };
