const express = require('express');
const router = express.Router();
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// True when `userId` may see/write this conversation. Conversations created
// client-side are saved *after* the first message is sent, so a missing
// Conversation document cannot be verified and is allowed (legacy behaviour);
// when the document exists, only participants pass.
async function isParticipant(convId, userId) {
  const conv = await Conversation.findOne({ id: convId }).lean();
  if (!conv) return true;
  return (conv.participantIds || []).includes(userId);
}

async function isAdminUser(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

// ── MESSAGES ──────────────────────────────────────

// GET messages for a conversation — private DM content, so the caller must
// be authenticated and (when the conversation exists) a participant.
router.get('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const messages = await Message.find({ convId: req.params.convId })
      .sort({ timestamp: 1 }).limit(200).lean();
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST send message to a conversation — sender identity comes from the token.
router.post('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const msg = {
      ...pick(req.body, ['id', 'text', 'time', 'timestamp', 'senderPublicKey', 'isEncrypted', 'displayText']),
      convId: req.params.convId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || req.body.senderName || 'Unknown',
      senderAvatar: sender?.avatar || req.body.senderAvatar || '',
      isRead: false,
    };
    if (!msg.id) msg.id = 'M' + Date.now();
    if (!msg.timestamp) msg.timestamp = Date.now();
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: msg.id },
      { $set: msg },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH mark message as read
router.patch('/conv/:convId/messages/:msgId/read', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: req.params.msgId },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CONVERSATIONS ─────────────────────────────────

// GET conversations for a user — only the user themselves or an admin.
router.get('/conversations/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id && !(await isAdminUser(req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const convs = await Conversation.find({ participantIds: req.params.userId })
      .sort({ lastTimestamp: -1 }).limit(50).lean();
    res.json(convs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET unread message count for user — only the user themselves or an admin.
router.get('/conversations/:userId/unread-count', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id && !(await isAdminUser(req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const convs = await Conversation.find({ participantIds: req.params.userId }).lean();
    let count = 0;
    const field = `unread_${req.params.userId}`;
    convs.forEach(c => { count += (c[field] || 0); });
    res.json({ count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST save/update conversation metadata — the caller must be a participant.
// Mass-assignment fix: only known metadata fields are stored, plus numeric
// unread_<participantId> counters (the schema is strict:false, so a raw
// $set of the body would have persisted arbitrary fields).
router.post('/conversations', authenticateToken, async (req, res) => {
  try {
    const conv = pick(req.body, ['id', 'participantIds', 'lastMessage', 'lastTimestamp', 'isGroup', 'groupName', 'icon']);
    if (!conv.id) return res.status(400).json({ error: 'Conversation id is required' });
    const participants = Array.isArray(conv.participantIds) ? conv.participantIds : [];
    if (participants.length > 0 && !participants.includes(req.user.id)) {
      return res.status(403).json({ error: 'You must be a participant of this conversation.' });
    }
    // The last sender is the token holder.
    conv.lastSenderId = req.user.id;
    for (const [key, value] of Object.entries(req.body)) {
      const m = /^unread_([A-Za-z0-9_-]+)$/.exec(key);
      if (m && participants.includes(m[1]) && typeof value === 'number') conv[key] = value;
    }
    await Conversation.findOneAndUpdate(
      { id: conv.id },
      { $set: conv },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST send message notification — the sender is the token holder.
router.post('/message-notification', authenticateToken, async (req, res) => {
  try {
    const { recipientId, senderName, senderAvatar, messageText, convId } = req.body;
    if (!recipientId || !messageText) {
      return res.status(400).json({ error: 'recipientId and messageText are required' });
    }
    if (convId && !(await isParticipant(convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const notif = {
      id: `msg_notif_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: recipientId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || senderName || 'Someone',
      senderAvatar: sender?.avatar || senderAvatar || '',
      type: 'MESSAGE',
      message: `sent you a message: "${messageText.length > 50 ? messageText.substring(0, 50) + '...' : messageText}"`,
      timestamp: Date.now(),
      isRead: false,
      link: `/chat?userId=${req.user.id}`,
      convId,
    };
    await Notification.findOneAndUpdate(
      { userId: recipientId, id: notif.id },
      { $set: notif },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
