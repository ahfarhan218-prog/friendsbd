const express = require('express');
const router = express.Router();
const Clan = require('../models/Clan');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): clan writes are authenticated and the acting user is
// always the token holder. The leader is the creator; kicking requires
// leader/co-leader membership of the CALLER (checked against the token).
async function callerName(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return u ? (u.name || u.username || '') : '';
}

// GET /api/clan - List all clans
router.get('/', async (req, res) => {
  try {
    const clans = await Clan.find({}).sort({ level: -1 }).lean();
    res.json(clans);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/clan - Create clan (leader = token holder)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, tag, description, avatar } = req.body;
    if (!name || !tag) return res.status(400).json({ error: 'name and tag are required.' });
    const leaderId = req.user.id;
    const leaderName = await callerName(leaderId);
    const existing = await Clan.findOne({ $or: [{ name }, { tag: String(tag).toUpperCase() }] });
    if (existing) return res.status(409).json({ error: 'Clan name or tag already taken.' });
    // findOneAndUpdate upsert — Clan.create()/save() on a NEW document
    // does not work with this model's {_id: false} schema (Mongoose
    // throws "document must have an _id before saving"), so every clan
    // create threw a 500 and was lost. Same proven pattern as Activity
    // (PR #48) and the PR #51 upserts. (save() on a FETCHED clan in
    // join/leave/kick below is fine — the stored doc already carries a
    // server-assigned _id.)
    const clanDoc = {
      id: `clan_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      name: String(name).slice(0, 100),
      tag: String(tag).toUpperCase().slice(0, 20),
      description: typeof description === 'string' ? description.slice(0, 1000) : '',
      avatar: typeof avatar === 'string' ? avatar.slice(0, 500) : '',
      leaderId, leaderName,
      members: [{ userId: leaderId, name: leaderName, role: 'leader', joinedAt: Date.now() }],
      level: 1, xp: 0, createdAt: Date.now()
    };
    const clan = await Clan.findOneAndUpdate(
      { id: clanDoc.id },
      { $set: clanDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, clan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/clan/:id/join - Join clan (token holder joins)
router.post('/:id/join', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const userName = await callerName(userId);
    const clan = await Clan.findOne({ id: req.params.id });
    if (!clan) return res.status(404).json({ error: 'Clan not found.' });
    if (!clan.isOpen) return res.status(403).json({ error: 'Clan is closed.' });
    if (clan.members.find(m => m.userId === userId)) return res.status(409).json({ error: 'Already a member.' });
    clan.members.push({ userId, name: userName, role: 'member', joinedAt: Date.now() });
    await clan.save();
    res.json({ success: true, clan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/clan/:id/leave - Leave clan (token holder leaves)
router.post('/:id/leave', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const clan = await Clan.findOne({ id: req.params.id });
    if (!clan) return res.status(404).json({ error: 'Clan not found.' });
    const member = clan.members.find(m => m.userId === userId);
    if (!member) return res.status(400).json({ error: 'Not a member.' });
    if (member.role === 'leader') return res.status(400).json({ error: 'Leader cannot leave. Transfer leadership first.' });
    clan.members = clan.members.filter(m => m.userId !== userId);
    await clan.save();
    res.json({ success: true, clan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/clan/:id/kick - Kick member (caller must be leader/co-leader)
router.post('/:id/kick', authenticateToken, async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId || typeof userId !== 'string') return res.status(400).json({ error: 'userId required.' });
    const clan = await Clan.findOne({ id: req.params.id });
    if (!clan) return res.status(404).json({ error: 'Clan not found.' });
    const requester = clan.members.find(m => m.userId === req.user.id);
    if (!requester || (requester.role !== 'leader' && requester.role !== 'co-leader')) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    if (userId === clan.leaderId) return res.status(400).json({ error: 'Cannot kick the leader.' });
    clan.members = clan.members.filter(m => m.userId !== userId);
    await clan.save();
    res.json({ success: true, clan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
