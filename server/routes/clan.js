const express = require('express');
const router = express.Router();
const Clan = require('../models/Clan');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance } = require('../utils/economy');
const { goldDiscountedPrice } = require('../utils/verifiedTick');

// Clan create costs 500 golden (site-features, contract price); upgrade
// costs 1000 golden per level (max level 3, +10 member slots per level).
const CLAN_CREATE_COST_GOLDEN = 500;
const CLAN_UPGRADE_COST_GOLDEN = 1000;
const CLAN_MAX_LEVEL = 3;
const CLAN_UPGRADE_SLOT_BONUS = 10;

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

// POST /api/clan and POST /api/clan/create — create a clan (leader =
// token holder). Costs 500 golden, deducted atomically; refunded if the
// create fails after the deduction. Both paths share this handler so the
// legacy client path and the contract path behave identically.
async function createClan(req, res) {
  try {
    const { name, tag, description, avatar } = req.body;
    if (!name || !tag) return res.status(400).json({ error: 'name and tag are required.' });
    const leaderId = req.user.id;
    const leaderName = await callerName(leaderId);
    const existing = await Clan.findOne({ $or: [{ name }, { tag: String(tag).toUpperCase() }] });
    if (existing) return res.status(409).json({ error: 'Clan name or tag already taken.' });
    const leaderMe = await User.findOne({ id: leaderId }).lean();
    const createCost = leaderMe ? goldDiscountedPrice(CLAN_CREATE_COST_GOLDEN, leaderMe) : CLAN_CREATE_COST_GOLDEN;
    const paid = await deductBalance(leaderId, 'goldenCoins', createCost, `Clan create: ${name}`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins to create a clan (${createCost} golden).` });
    }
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
      level: 1, xp: 0, maxMembers: 50, createdAt: Date.now()
    };
    let clan;
    try {
      clan = await Clan.findOneAndUpdate(
        { id: clanDoc.id },
        { $set: clanDoc },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (createErr) {
      // Refund the deduction if the create itself failed.
      await User.findOneAndUpdate({ id: leaderId }, { $inc: { goldenCoins: createCost } });
      throw createErr;
    }
    res.json({ success: true, clan });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/', authenticateToken, createClan);
router.post('/create', authenticateToken, createClan);

// POST /api/clan/:id/upgrade — leader only. 1000 golden per level, max
// level 3. Each level adds +10 member slots and unlocks a custom badge
// (pass {customBadge} to set it on upgrade).
router.post('/:id/upgrade', authenticateToken, async (req, res) => {
  try {
    const clan = await Clan.findOne({ id: req.params.id }).lean();
    if (!clan) return res.status(404).json({ error: 'Clan not found.' });
    if (clan.leaderId !== req.user.id) {
      return res.status(403).json({ error: 'Only the clan leader can upgrade the clan.' });
    }
    const level = clan.level || 1;
    if (level >= CLAN_MAX_LEVEL) {
      return res.status(409).json({ error: `Clan is already at max level (${CLAN_MAX_LEVEL}).` });
    }
    const leaderMe2 = await User.findOne({ id: req.user.id }).lean();
    const upgradeCost = leaderMe2 ? goldDiscountedPrice(CLAN_UPGRADE_COST_GOLDEN, leaderMe2) : CLAN_UPGRADE_COST_GOLDEN;
    const paid = await deductBalance(req.user.id, 'goldenCoins', upgradeCost, `Clan upgrade: ${clan.name} Lv${level + 1}`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins to upgrade the clan (${upgradeCost} golden).` });
    }
    const update = {
      $inc: { level: 1, maxMembers: CLAN_UPGRADE_SLOT_BONUS },
      $set: {},
    };
    if (typeof req.body?.customBadge === 'string' && req.body.customBadge.trim()) {
      update.$set.customBadge = req.body.customBadge.trim().slice(0, 100);
    }
    const updated = await Clan.findOneAndUpdate(
      { id: clan.id, level },
      update,
      { new: true }
    ).lean();
    if (!updated) {
      // Level changed concurrently — refund.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: upgradeCost } });
      return res.status(409).json({ error: 'Clan level changed. Please try again.' });
    }
    res.json({ success: true, clan: updated });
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
    const maxMembers = clan.maxMembers || 50;
    if (clan.members.length >= maxMembers) {
      return res.status(403).json({ error: 'Clan is full. Upgrade the clan for more member slots.' });
    }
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
