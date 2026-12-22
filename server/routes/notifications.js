const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

async function isAdminUser(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

// The :userId in the path must be the token holder — ONLY themselves
// (2026-12-22: admin exception removed; notifications carry inbox
// previews, so nobody may read/mark/delete another member's).
function requireSelf(req, res, next) {
  if (req.params.userId === req.user.id) return next();
  return res.status(403).json({ error: 'Access denied.' });
}

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// POST /notifications (no :userId segment) — system-notice endpoint.
// This route did NOT previously exist: POST /:userId requires a path segment,
// so the client's POST /notifications calls (sendSystemNotice, thread reports)
// used to 404. Two call shapes exist, both handled here:
//  1. Targeted system notice { userId, message, ... } — admin only. Used by
//     ManageUser ("inject alert"); the notice is delivered as from `system`.
//  2. Report { message, ... } with no userId — any authenticated user may
//     file it (thread reports); it is fanned out to every admin user, since
//     there is no other recipient to deliver it to.
// There is no "system token" mechanism anywhere in this codebase (no shared
// secret / service header), so the admin JWT is the gate for case 1; no new
// credential scheme was invented.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { id, userId, message, link, timestamp } = req.body;
    if (!message) return res.status(400).json({ error: 'message is required' });
    const notifId = id || `sys_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    if (userId) {
      if (!(await isAdminUser(req.user.id))) {
        return res.status(403).json({ error: 'Admin access required.' });
      }
      const notif = {
        id: notifId,
        userId,
        senderId: 'system',
        senderName: 'System Admin',
        senderAvatar: 'https://picsum.photos/seed/admin/200',
        type: 'SYSTEM',
        message,
        timestamp: timestamp || Date.now(),
        isRead: false,
        link: link || undefined,
      };
      await Notification.findOneAndUpdate(
        { userId, id: notifId },
        { $set: notif },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      return res.json({ success: true });
    }

    // No target user: a report from the authenticated user — deliver to admins.
    const admins = await User.find({ role: 'admin' }).lean();
    if (admins.length === 0) {
      return res.status(503).json({ error: 'No admin available to receive this report.' });
    }
    const reporter = await User.findOne({ id: req.user.id }).lean();
    await Promise.all(admins.map(a => {
      const notif = {
        id: `${notifId}_${a.id}`,
        userId: a.id,
        senderId: req.user.id,
        senderName: reporter?.name || reporter?.username || req.body.senderName || 'A user',
        senderAvatar: reporter?.avatar || req.body.senderAvatar || '',
        type: 'SYSTEM',
        message,
        timestamp: timestamp || Date.now(),
        isRead: false,
        link: link || undefined,
      };
      return Notification.findOneAndUpdate(
        { userId: a.id, id: notif.id },
        { $set: notif },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }));
    res.json({ success: true, deliveredTo: admins.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET notifications for a user — private, so self only.
router.get('/:userId', authenticateToken, requireSelf, async (req, res) => {
  try {
    const notifs = await Notification.find({ userId: req.params.userId })
      .sort({ timestamp: -1 }).limit(60).lean();
    res.json(notifs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST add notification for a user — the sender is the token holder, and
// only admins may send SYSTEM-type notifications (those go via POST / above).
router.post('/:userId', authenticateToken, async (req, res) => {
  try {
    const body = pick(req.body, ['id', 'senderName', 'senderAvatar', 'type', 'message', 'timestamp', 'link', 'shoutId']);
    if (body.type === 'MESSAGE') {
      return res.status(403).json({ error: 'Message notifications are created by the messages service.' });
    }
    if (body.type === 'SYSTEM' && !(await isAdminUser(req.user.id))) {
      return res.status(403).json({ error: 'Only admins can send SYSTEM notifications.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const notif = {
      ...body,
      userId: req.params.userId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || body.senderName || 'Someone',
      senderAvatar: sender?.avatar || body.senderAvatar || '',
      timestamp: body.timestamp || Date.now(),
      isRead: false,
    };
    if (!notif.id) notif.id = `notif_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    await Notification.findOneAndUpdate(
      { userId: req.params.userId, id: notif.id },
      { $set: notif },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH mark single notification as read — self only.
router.patch('/:userId/:notifId/read', authenticateToken, requireSelf, async (req, res) => {
  try {
    await Notification.findOneAndUpdate(
      { userId: req.params.userId, id: req.params.notifId },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH mark all notifications as read — self only.
router.patch('/:userId/read-all', authenticateToken, requireSelf, async (req, res) => {
  try {
    const { notifIds } = req.body;
    if (!Array.isArray(notifIds)) return res.status(400).json({ error: 'notifIds must be an array' });
    await Notification.updateMany(
      { userId: req.params.userId, id: { $in: notifIds } },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE all notifications — self only.
router.delete('/:userId/all', authenticateToken, requireSelf, async (req, res) => {
  try {
    await Notification.deleteMany({ userId: req.params.userId });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE single notification — self only.
router.delete('/:userId/:notifId', authenticateToken, requireSelf, async (req, res) => {
  try {
    await Notification.findOneAndDelete({ userId: req.params.userId, id: req.params.notifId });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
