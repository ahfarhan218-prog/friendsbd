const express = require('express');
const router = express.Router();
const Announcement = require('../models/Announcement');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, requireModTool, requireAdmin, logAdminAction } = require('../middleware/admin');
const { firePushToAll } = require('../utils/pushSender');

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
router.post('/', authenticateToken, requireModTool('announcement', ['announcement.post']), async (req, res) => {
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
    // Browser push to all subscribed users (fire-and-forget; quiet hours
    // still apply per user — announcements do NOT bypass them).
    firePushToAll('announcement', {
      title: `📢 ${String(title).slice(0, 120)}`,
      body: String(content).slice(0, 300),
      url: '/',
      tag: `friendsbd:announcement:${announcement.id || Date.now()}`,
    });
    res.json({ success: true, announcement });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/announcements/mass — admin only. Creates a Notification
// (type MASS) for every user, batched, skipping users who disabled mass
// notices (User.prefs.massAnnouncements === false).
router.post('/mass', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    const msg = text.trim().slice(0, 1000);
    const users = await User.find({}).lean().select('id prefs');
    let sentCount = 0;
    const CHUNK = 100;
    for (let i = 0; i < users.length; i += CHUNK) {
      const chunk = users.slice(i, i + CHUNK);
      await Promise.all(chunk.map(async (u) => {
        if (u.prefs && u.prefs.massAnnouncements === false) return;
        const id = `mass_${Date.now()}_${u.id}_${Math.random().toString(36).substr(2, 6)}`;
        await Notification.findOneAndUpdate(
          { id },
          { $set: { id, userId: u.id, senderId: 'system', senderName: 'System Admin', type: 'MASS', message: msg, timestamp: Date.now(), isRead: false } },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        ).catch(() => {});
        sentCount += 1;
      }));
    }
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Mass Announcement Sent', targetId: '', targetType: 'announcement',
      details: `${sentCount} users — ${msg.slice(0, 120)}`,
    });
    // Browser push to all subscribed users (fire-and-forget; quiet hours
    // still apply per user). Users who disabled mass notices still get
    // the in-app row skipped above; the push pref (announcement type)
    // is the push-side gate.
    firePushToAll('announcement', {
      title: '📢 FriendsBD announcement',
      body: msg.slice(0, 300),
      url: '/',
      tag: `friendsbd:mass:${Date.now()}`,
    });
    res.json({ success: true, sentCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/announcements/:id - Deactivate an announcement (Power Checklist `announcement.post`)
router.delete('/:id', authenticateToken, requireModTool('announcement', ['announcement.post']), async (req, res) => {
  try {
    const updated = await Announcement.findByIdAndUpdate(req.params.id, { $set: { active: false } }, { new: true });
    if (!updated) return res.status(404).json({ error: 'Announcement not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
