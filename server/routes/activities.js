const express = require('express');
const router = express.Router();
const Activity = require('../models/Activity');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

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
router.post('/', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(400).json({ error: 'Unknown user' });
    const username = user.username || user.name;
    if (!username) return res.status(400).json({ error: 'User has no username' });

    const act = {
      id: req.body.id || ('act_' + Date.now()),
      time: req.body.time || '',
      username,
      msg: req.body.msg || '',
      isTopic: req.body.isTopic === true,
      topicTitle: req.body.topicTitle || '',
      timestamp: req.body.timestamp || Date.now(),
    };
    const isNew = !(await Activity.exists({ id: act.id }));
    await Activity.findOneAndUpdate(
      { id: act.id },
      { $set: act },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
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
      await User.findOneAndUpdate({ id: user.id }, update);
    }
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('activities', 'activity:updated', act);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
