const express = require('express');
const router = express.Router();
const Group = require('../models/Group');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): group writes are authenticated; the owner is the token
// holder and joining is always as the token holder.
router.get('/', async (req, res) => {
  try {
    const groups = await Group.find({}).sort({ createdAt: -1 }).lean();
    res.json(groups);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, description, avatar, isPublic } = req.body;
    if (!name || typeof name !== 'string') return res.status(400).json({ error: 'name is required.' });
    const ownerId = req.user.id;
    const owner = await User.findOne({ id: ownerId }).lean();
    if (!owner) return res.status(404).json({ error: 'User not found.' });
    const ownerName = owner.name || owner.username || '';
    // findOneAndUpdate upsert — Group.create()/save() on a NEW document
    // does not work with this model's {_id: false} schema (Mongoose
    // throws "document must have an _id before saving"), so every group
    // create threw a 500 and was lost. Same proven pattern as Activity
    // (PR #48) and the PR #51 upserts. (save() on a FETCHED group in
    // join below is fine — the stored doc already carries a
    // server-assigned _id.)
    const groupDoc = {
      id: `grp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      name: name.slice(0, 100),
      description: typeof description === 'string' ? description.slice(0, 1000) : '',
      avatar: typeof avatar === 'string' ? avatar.slice(0, 500) : '',
      ownerId, ownerName,
      members: [{ userId: ownerId, name: ownerName, role: 'owner', joinedAt: Date.now() }],
      isPublic: isPublic !== false, createdAt: Date.now()
    };
    const group = await Group.findOneAndUpdate(
      { id: groupDoc.id },
      { $set: groupDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, group });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/join', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findOne({ id: userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const group = await Group.findOne({ id: req.params.id });
    if (!group) return res.status(404).json({ error: 'Group not found.' });
    if (!group.isPublic) return res.status(403).json({ error: 'Group is private.' });
    if (group.members.find(m => m.userId === userId)) return res.status(409).json({ error: 'Already a member.' });
    group.members.push({ userId, name: user.name || user.username || '', role: 'member', joinedAt: Date.now() });
    await group.save();
    res.json({ success: true, group });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
