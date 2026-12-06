// Follow topics (site-features build, 2026-12-06). A user follows a
// forum category or a hashtag; new threads/posts on that topic notify
// them (Notification type FOLLOW). notifyTopicFollowers() is the hook
// the forum routes call after a thread/post is created.
const express = require('express');
const router = express.Router();
const Follow = require('../models/Follow');
const Notification = require('../models/Notification');
const { authenticateToken } = require('../middleware/auth');

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { kind, value } = req.body || {};
    if (!['category', 'hashtag'].includes(kind)) {
      return res.status(400).json({ error: "kind must be 'category' or 'hashtag'." });
    }
    if (!value || typeof value !== 'string' || !value.trim()) {
      return res.status(400).json({ error: 'value is required.' });
    }
    const v = value.trim().toLowerCase();
    const existing = await Follow.findOne({ userId: req.user.id, kind, value: v }).lean();
    if (existing) return res.status(409).json({ error: 'Already following.', follow: existing });
    const id = `fol_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const follow = await Follow.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, kind, value: v, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, follow });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Already following.' });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/', authenticateToken, async (req, res) => {
  try {
    const { kind, value } = req.body || {};
    if (!['category', 'hashtag'].includes(kind) || !value || typeof value !== 'string') {
      return res.status(400).json({ error: 'kind and value are required.' });
    }
    const follow = await Follow.findOneAndDelete({ userId: req.user.id, kind, value: value.trim().toLowerCase() }).lean();
    if (!follow) return res.status(404).json({ error: 'Not following that topic.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const follows = await Follow.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(follows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Notify all followers of a topic about new content. Best-effort: never
// throws, never notifies the actor themselves.
async function notifyTopicFollowers(kind, value, { actorId, actorName, title, link }) {
  try {
    if (!kind || !value) return;
    const v = String(value).trim().toLowerCase();
    if (!v) return;
    const followers = await Follow.find({ kind, value: v }).lean();
    if (!followers.length) return;
    const label = kind === 'category' ? 'category' : `#${v}`;
    for (const f of followers) {
      if (f.userId === actorId) continue;
      const id = `fol_n_${Date.now()}_${f.userId}_${Math.random().toString(36).substr(2, 6)}`;
      await Notification.findOneAndUpdate(
        { id },
        { $set: { id, userId: f.userId, senderId: actorId || 'system', senderName: actorName || 'FriendsBD', type: 'FOLLOW', message: `${actorName || 'Someone'} posted in ${label}: "${String(title || '').slice(0, 120)}"`, timestamp: Date.now(), isRead: false, link: link || undefined } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).catch(() => {});
    }
  } catch (err) {
    console.warn('Follow notify failed (non-fatal):', err.message);
  }
}

module.exports = router;
module.exports.notifyTopicFollowers = notifyTopicFollowers;
