const express = require('express');
const router = express.Router();
const Activity = require('../models/Activity');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { maybeNotifyLevelUp } = require('../utils/pushSender');

// GET activities (latest 25, ordered by timestamp desc)
router.get('/', async (req, res) => {
  try {
    const activities = await Activity.find({}).sort({ timestamp: -1 }).limit(25).lean();
    res.json(activities);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET activities for a specific user
router.get('/user/:username', async (req, res) => {
  try {
    const activities = await Activity.find({ username: req.params.username })
      .sort({ timestamp: -1 })
      .limit(50)
      .lean();
    res.json(activities);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create/upsert activity — the activity is always attributed to the
// token holder (a client-supplied `username` is ignored), so one user can
// no longer post activities — and earn the +1 point — as someone else.
//
// H-4: the +1 point is capped at 20/day (atomic filter guard, same
// pattern as claim-coin) and is only awarded for a SERVER-VERIFIED new
// activity: the id is server-generated (a client-chosen id can no longer
// mint unlimited points), and the same (user, message) within 60 seconds
// counts as one activity, not a new one.
const ACTIVITY_DAILY_POINT_CAP = 20;
const ACTIVITY_DEDUPE_MS = 60 * 1000;
router.post('/', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(400).json({ error: 'Unknown user' });
    const username = user.username || user.name;
    if (!username) return res.status(400).json({ error: 'User has no username' });

    const act = {
      id: 'act_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      time: typeof req.body.time === 'string' ? req.body.time.slice(0, 50) : '',
      username,
      msg: typeof req.body.msg === 'string' ? req.body.msg.slice(0, 500) : '',
      isTopic: req.body.isTopic === true,
      topicTitle: typeof req.body.topicTitle === 'string' ? req.body.topicTitle.slice(0, 200) : '',
      // The callers have always sent a link (e.g. '/forum/thread/<id>'),
      // but this handler never stored it — and the schema had no link
      // field — so no stored activity ever had one and Timeline cards
      // could never navigate (live repro 2026-12-06: forum-reply card
      // did not navigate). Only in-app paths: must start with a single
      // '/' (no '//', no scheme), max 200 chars.
      link: (() => {
        const raw = typeof req.body.link === 'string' ? req.body.link.trim() : '';
        return /^\/[^/].{0,200}$/.test(raw) ? raw : '';
      })(),
      timestamp: Date.now(),
    };
    // Server-verified "new": no identical activity from this user in the
    // last 60 seconds.
    const recentDup = await Activity.exists({
      username,
      msg: act.msg,
      timestamp: { $gte: Date.now() - ACTIVITY_DEDUPE_MS }
    });
    const isNew = !recentDup;
    // findOneAndUpdate upsert — Activity.create() (which calls save()
    // internally) does not work with this model's {_id: false} schema,
    // so every POST threw a 500 and no activity was ever recorded after
    // this handler switched to create() (2026-12-01). The upsert is the
    // same pattern Shout uses for the same reason (see shouts.js).
    await Activity.findOneAndUpdate(
      { id: act.id },
      { $set: act },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    let pointsAwarded = false;
    if (isNew) {
      const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
      // M7 fix: when the reset date differs, the daily/weekly counters must
      // be ZEROED first — i.e. $set to the new increment — not $inc-ed on
      // top of last period's total (the old code $inc-ed in both branches).
      const update = { $inc: { points: 1 }, $set: {} };
      if (user.lastDailyReset !== bd) {
        update.$set.lastDailyReset = bd;
        update.$set.dailyPoints = 1;
      } else {
        update.$inc.dailyPoints = 1;
      }
      if (user.lastWeeklyReset !== weekKey) {
        update.$set.lastWeeklyReset = weekKey;
        update.$set.weeklyPoints = 1;
      } else {
        update.$inc.weeklyPoints = 1;
      }
      // Atomic daily cap: the point is only applied while today's
      // dailyPoints are still below the cap (or the day just rolled over).
      const filter = { id: user.id };
      if (user.lastDailyReset === bd) {
        // A missing counter counts as 0 (older users may not have it yet).
        filter.$or = [
          { dailyPoints: { $exists: false } },
          { dailyPoints: { $lt: ACTIVITY_DAILY_POINT_CAP } },
        ];
      }
      const credited = await User.findOneAndUpdate(filter, update);
      pointsAwarded = !!credited;
      // Level-up browser push (fire-and-forget; only on a real increase).
      if (pointsAwarded) {
        maybeNotifyLevelUp(user.id, user.points || 0, (user.points || 0) + 1).catch(() => {});
      }
    }
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('activities', 'activity:updated', act);
    }
    res.json({ success: true, pointsAwarded });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
