const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const paging = require('../utils/notificationPaging');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const { effectiveUnreadByConv } = require('../utils/effectiveUnread');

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

// Bandwidth Phase 1 (2026-12-26): badge counts only. Layout + Apps
// polled the latest-60 full notification list every 5s on every page
// just to count unread for the bell/inbox badges. This returns the
// two numbers (~40 bytes); the full list is fetched only by the
// Notifications page / Inbox invites. Counts cover the full history
// (the old badge silently capped at the latest 60).
router.get('/:userId/counts', authenticateToken, requireSelf, async (req, res) => {
  try {
    const userId = req.params.userId;
    // unreadMsg is the conversation effective unread (same helper as
    // the Inbox list/tab/filter), NOT unread MESSAGE notifications —
    // the two sources raced live (nav 1 vs Unread tab 0, then gone).
    const [unread, convs] = await Promise.all([
      Notification.countDocuments({ userId, isRead: { $ne: true }, type: { $ne: 'MESSAGE' } }),
      Conversation.find({ participantIds: userId }).lean(),
    ]);
    const { total: unreadMsg } = await effectiveUnreadByConv(convs, userId, Message);
    res.json({ unread, unreadMsg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET notifications for a user — private, so self only.
// Legacy no-params call (badges, inbox invites): latest-60 array,
// unchanged. Paged call (?page=&limit=10&filter=&q=): FULL history,
// server-side filter/search, total/totalPages, and counts computed
// over the whole history (never just the page).
router.get('/:userId', authenticateToken, requireSelf, async (req, res) => {
  try {
    const userId = req.params.userId;
    if (!paging.isPagedRequest(req.query)) {
      const notifs = await Notification.find({ userId })
        .sort({ timestamp: -1, id: -1 }).limit(60).lean();
      return res.json(notifs);
    }
    const filter = paging.FILTERS.includes(req.query.filter) ? req.query.filter : 'ALL';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const match = paging.buildMatch(userId, filter, q);
    const searchMatch = paging.buildSearchMatch(userId, q);

    const [total, overallTotal, overallUnread, overallMentions] = await Promise.all([
      Notification.countDocuments(match),
      Notification.countDocuments({ userId }),
      Notification.countDocuments({ userId, isRead: false }),
      Notification.countDocuments({ userId, type: { $in: paging.CATEGORY_TYPES.MENTIONS } }),
    ]);
    const p = paging.resolvePaging(req.query, total);

    const [notifications, searchTotal, searchUnread, ...categoryCounts] = await Promise.all([
      Notification.find(match).sort({ timestamp: -1, id: -1 })
        .skip(p.offset).limit(p.limit).lean(),
      Notification.countDocuments(searchMatch),
      Notification.countDocuments({ ...searchMatch, isRead: false }),
      ...Object.values(paging.CATEGORY_TYPES).map(types =>
        Notification.countDocuments({ ...searchMatch, type: { $in: types } })),
    ]);
    const counts = { ALL: searchTotal, UNREAD: searchUnread };
    Object.keys(paging.CATEGORY_TYPES).forEach((key, i) => { counts[key] = categoryCounts[i]; });

    res.json({
      notifications,
      total: p.total,
      totalPages: p.totalPages,
      page: p.page,
      limit: p.limit,
      hasMore: p.hasMore,
      counts,
      overall: { total: overallTotal, unread: overallUnread, mentions: overallMentions },
    });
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

// POST respond to a pending request — self only (ownership: the
// :userId must be the token holder, admins included — nobody may
// accept/reject another member's request). Pending requests are the
// unread FRIEND_REQ / SYSTEM notifications the Requests page lists.
// Accepting a friend request follows the sender back (mutual follow,
// $addToSet so repeats/races cannot duplicate); rejecting just
// dismisses it without creating the follow-back. The notification is
// marked read only after the follow succeeds, and an already-handled
// request answers 409 instead of silently succeeding again.
router.post('/:userId/:notifId/respond', authenticateToken, requireSelf, async (req, res) => {
  try {
    const action = req.body && req.body.action;
    if (!['accept', 'reject'].includes(action)) {
      return res.status(400).json({ error: "action must be 'accept' or 'reject'." });
    }
    const notif = await Notification.findOne({ userId: req.params.userId, id: req.params.notifId }).lean();
    if (!notif) return res.status(404).json({ error: 'Request not found.' });
    if (!['FRIEND_REQ', 'SYSTEM'].includes(notif.type)) {
      return res.status(400).json({ error: 'This notification is not a request you can accept or reject.' });
    }
    if (notif.isRead) return res.status(409).json({ error: 'This request has already been handled.' });

    if (action === 'accept' && notif.type === 'FRIEND_REQ') {
      const senderId = notif.senderId;
      if (!senderId || senderId === req.user.id || senderId === 'system') {
        return res.status(400).json({ error: 'This request has no member to accept.' });
      }
      const sender = await User.findOne({ id: senderId }).lean();
      if (!sender) return res.status(404).json({ error: 'The member who sent this request no longer exists. You can reject the request to dismiss it.' });
      await User.findOneAndUpdate({ id: req.user.id }, { $addToSet: { following: senderId } });
      await User.findOneAndUpdate({ id: senderId }, { $addToSet: { followers: req.user.id } });
    }

    const handled = await Notification.findOneAndUpdate(
      { userId: req.params.userId, id: req.params.notifId, isRead: false },
      { $set: { isRead: true } },
      { new: true }
    ).lean();
    if (!handled) return res.status(409).json({ error: 'This request has already been handled.' });
    res.json({
      success: true,
      action,
      message: action === 'accept'
        ? (notif.type === 'FRIEND_REQ' ? 'Request accepted. You are now following each other.' : 'Request accepted.')
        : 'Request rejected.',
    });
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
    const { notifIds, all } = req.body || {};
    // { all: true } marks the FULL history read (paged UI only holds
    // one page of ids); the legacy id-list shape still works.
    if (all === true) {
      await Notification.updateMany(
        { userId: req.params.userId, isRead: false },
        { $set: { isRead: true } }
      );
      return res.json({ success: true });
    }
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
