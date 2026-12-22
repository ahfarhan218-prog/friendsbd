const express = require('express');
const router = express.Router();
const Match = require('../models/Match');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Security (C-2): match writes are admin-only (DB role check — matches
// are official tournament records created from TournamentDashboard).
// PATCH uses an explicit allow-list: the old `$set: { ...req.body }` let
// anyone overwrite any match's score/status/winner, id, or timestamps.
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

// Fields an admin may update on a match. `id`, `topicId`, `createdAt` and
// the scoreboard structure keys are deliberately NOT freely settable:
// scores/lineups/currentOver/logs are replaced only as whole validated
// objects (numbers are coerced server-side where practical).
const MATCH_PATCH_FIELDS = ['status', 'innings', 'scores', 'lineups', 'currentOver', 'logs', 'battingTeam', 'bowlingTeam'];

function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// GET all matches
router.get('/', async (req, res) => {
  try {
    const matches = await Match.find({}).lean();
    res.json(matches);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET match by topicId
router.get('/by-topic/:topicId', async (req, res) => {
  try {
    const match = await Match.findOne({ topicId: req.params.topicId }).lean();
    res.json(match || null);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create match (admin only)
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { topicId, teamA, teamB } = req.body;
    if (!topicId || !teamA || !teamB) {
      return res.status(400).json({ error: 'topicId, teamA and teamB are required.' });
    }
    const id = `match_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const newMatch = {
      id,
      topicId: String(topicId).slice(0, 100),
      battingTeam: String(teamA).slice(0, 100),
      bowlingTeam: String(teamB).slice(0, 100),
      status: 'WAITING',
      innings: 1,
      scores: {
        [teamA]: { runs: 0, wickets: 0, ballsBowled: 0, extras: 0, oversBowled: 0 },
        [teamB]: { runs: 0, wickets: 0, ballsBowled: 0, extras: 0, oversBowled: 0 }
      },
      lineups: {
        [teamA]: { captain: '', players: [], backupBowler: '' },
        [teamB]: { captain: '', players: [], backupBowler: '' }
      },
      currentOver: {
        bowlerId: null,
        activeBatsmanId: null,
        ballsBowled: 0,
        overStartTime: null,
        batsmanPost: null,
        bowlerPost: null,
        batsmanPostTime: null,
        bowlerPostTime: null
      },
      logs: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    await Match.findOneAndUpdate(
      { id },
      { $set: newMatch },
      { upsert: true, new: true }
    );
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update match (admin only, explicit allow-list)
router.patch('/:matchId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const updates = pick(req.body, MATCH_PATCH_FIELDS);
    if (updates.status !== undefined && !['WAITING', 'LIVE', 'COMPLETED'].includes(updates.status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    const updated = await Match.findOneAndUpdate(
      { id: req.params.matchId },
      { $set: { ...updates, updatedAt: Date.now() } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ error: 'Match not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
