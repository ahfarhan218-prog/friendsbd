const express = require('express');
const router = express.Router();
const Announcement = require('../models/Announcement');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission } = require('../middleware/admin');

// Security (C-2): announcements are site-wide official posts, so creating
// or deactivating one needs the Power Checklist `announcement.post` tick
// (admins hold every power). The author is always the token holder.

// GET /api/announcements - List active announcements
router.get('/', async (req, res) => {
  try {
    const announcements = await Announcement.find({
      active: true,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: Date.now() } }]
    }).sort({ createdAt: -1 }).limit(10);
    res.json(announcements);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/announcements - Create an announcement (Power Checklist `announcement.post`)
router.post('/', authenticateToken, requirePermission('announcement.post'), async (req, res) => {
  try {
    const { title, content, type, expiresAt } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'title and content required.' });
    const author = await User.findOne({ id: req.user.id }).lean();
    const announcement = new Announcement({
      title: String(title).slice(0, 300),
      content: String(content).slice(0, 10000),
      type: typeof type === 'string' ? type.slice(0, 50) : undefined,
      authorId: req.user.id,
      authorName: author?.name || author?.username || '',
      expiresAt: expiresAt ? Number(expiresAt) || undefined : undefined,
    });
    await announcement.save();
    res.json({ success: true, announcement });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/announcements/:id - Deactivate an announcement (Power Checklist `announcement.post`)
router.delete('/:id', authenticateToken, requirePermission('announcement.post'), async (req, res) => {
  try {
    const updated = await Announcement.findByIdAndUpdate(req.params.id, { $set: { active: false } }, { new: true });
    if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
