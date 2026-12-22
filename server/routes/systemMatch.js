const express = require('express');
const router = express.Router();
const SystemMatch = require('../models/SystemMatch');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Security (C-2): system-match writes are admin-only (DB role check).
// PUT uses an explicit allow-list — the old `{ ...req.body }` update let
// anyone overwrite any match field, including its id. Reads stay public
// (match scores are public tournament data).
async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // Staff PIN gate: admin-only writes also need a PIN unlock.
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Allow-list is the model's real fields (server/models/SystemMatch.js):
// phase/team names/winner and the Mixed `match` scoreboard object. `id`
// and `createdAt` can never be set through this route.
const SYSTEM_MATCH_FIELDS = ['phase', 'team1Name', 'team2Name', 'winner', 'match'];

const SYSTEM_MATCH_CREATE_FIELDS = ['phase', 'team1Name', 'team2Name'];

function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// Get all system matches (or filter by active)
router.get('/', async (req, res) => {
  try {
    const matches = await SystemMatch.find().sort({ createdAt: -1 });
    res.json(matches);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch matches' });
  }
});

// Get single match
router.get('/:id', async (req, res) => {
  try {
    const match = await SystemMatch.findOne({ id: req.params.id });
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json(match);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch match' });
  }
});

// Create new match (admin only, explicit allow-list)
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const fields = pick(req.body, SYSTEM_MATCH_CREATE_FIELDS);
    const newMatch = new SystemMatch({
      ...fields,
      id: `sys_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    const savedMatch = await newMatch.save();
    res.status(201).json(savedMatch);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create match' });
  }
});

// Update match (used for every ball, over, text post) — admin only,
// explicit allow-list.
router.put('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const updates = pick(req.body, SYSTEM_MATCH_FIELDS);
    if (updates.phase !== undefined && !['setup', 'live', 'innings_break', 'complete'].includes(updates.phase)) {
      return res.status(400).json({ error: 'Invalid phase.' });
    }
    const updated = await SystemMatch.findOneAndUpdate(
      { id: req.params.id },
      { ...updates, updatedAt: Date.now() },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Match not found' });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update match' });
  }
});

// Delete match (admin only)
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const deleted = await SystemMatch.findOneAndDelete({ id: req.params.id });
    if (!deleted) return res.status(404).json({ error: 'Match not found' });
    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete match' });
  }
});

module.exports = router;
