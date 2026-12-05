const express = require('express');
const router = express.Router();
const VisitorMessage = require('../models/VisitorMessage');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): visitor messages are authenticated. The author is always
// the token holder (name/avatar from the DB record), and the message id is
// SERVER-generated — the old code upserted by a client-supplied id, so
// anyone could overwrite anyone else's message. Deleting requires the
// profile owner, the message author, or an admin. Listing a profile's
// wall stays public (it is a public guestbook).
async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

router.get('/:profileUserId', async (req, res) => {
  try {
    const msgs = await VisitorMessage.find({ profileUserId: req.params.profileUserId })
      .sort({ createdAt: -1 }).limit(50).lean();
    res.json(msgs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { profileUserId, message } = req.body;
    if (!profileUserId || typeof profileUserId !== 'string') {
      return res.status(400).json({ error: 'profileUserId is required.' });
    }
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'message is required.' });
    }
    const author = await User.findOne({ id: req.user.id }).lean();
    if (!author) return res.status(404).json({ error: 'User not found.' });
    // findOneAndUpdate upsert — VisitorMessage.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every profile visitor message threw a 500 and was lost (and the
    // socket emit below never ran). Same proven pattern as Activity
    // (PR #48) and the PR #51 upserts.
    const msgDoc = {
      id: `vm_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      profileUserId,
      authorId: req.user.id,
      authorName: author.name || author.username || '',
      authorAvatar: author.avatar || '',
      message: message.slice(0, 2000),
      createdAt: Date.now()
    };
    const msg = await VisitorMessage.findOneAndUpdate(
      { id: msgDoc.id },
      { $set: msgDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToUser(profileUserId, 'visitor:message', msg);
    }
    res.json(msg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const msg = await VisitorMessage.findOne({ id: req.params.id });
    if (!msg) return res.status(404).json({ error: 'Message not found.' });
    if (msg.profileUserId !== req.user.id && msg.authorId !== req.user.id && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the profile owner, the author, or an admin can delete this message.' });
    }
    await VisitorMessage.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
