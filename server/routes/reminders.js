const express = require('express');
const router = express.Router();
const Reminder = require('../models/Reminder');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): reminders are private to the token holder. Listing
// requires self-or-admin, creation is always as the token holder, and
// deletion requires ownership (or admin).
async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

// GET /api/reminders/:userId - List reminders for a user (self or admin)
router.get('/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const reminders = await Reminder.find({ userId: req.params.userId }).sort({ dueTime: 1 });
    res.json(reminders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reminders - Create a reminder (owner = token holder)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, description, dueTime } = req.body || {};
    if (!title || !String(title).trim() || !dueTime) {
      return res.status(400).json({ error: 'title and dueTime are required.' });
    }
    const due = Number(dueTime);
    if (!Number.isFinite(due)) {
      return res.status(400).json({ error: 'dueTime must be a valid time.' });
    }
    // Past validation: a reminder in the past can never fire usefully
    // (the watcher would retire it as stale) — refuse it up front.
    if (due <= Date.now()) {
      return res.status(400).json({ error: 'Reminder time must be in the future.' });
    }
    const reminder = new Reminder({
      userId: req.user.id,
      title: String(title).trim().slice(0, 200),
      description: typeof description === 'string' ? description.slice(0, 2000) : '',
      dueTime: due
    });
    await reminder.save();
    res.json({ success: true, reminder });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/reminders/:id - Delete a reminder (owner or admin only)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const reminder = await Reminder.findById(req.params.id);
    if (!reminder) return res.status(404).json({ error: 'Reminder not found.' });
    if (reminder.userId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the owner can delete this reminder.' });
    }
    await Reminder.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
