const express = require('express');
const router = express.Router();
const Game = require('../models/Game');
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

const GAME_NAMES = ['golden_coin', 'silver_coin', 'color_ball'];
const DEFAULT_GAME_STATE = {
  active: false,
  claimTime: 0,
  spawnTime: 0,
  claimedBy: null,
  claimedByName: null,
  claimedByAvatar: null,
  nextSpawnTime: null
};
// Fields a client may PATCH on a game. `id` is deliberately excluded.
const GAME_PATCH_FIELDS = ['active', 'claimTime', 'spawnTime', 'claimedBy', 'claimedByName', 'claimedByAvatar', 'nextSpawnTime'];

// Initialize game documents if they don't exist
const initGames = async () => {
  for (const name of GAME_NAMES) {
    await Game.findOneAndUpdate(
      { id: name },
      { $setOnInsert: { id: name, ...DEFAULT_GAME_STATE } },
      { upsert: true, new: true }
    );
  }
  console.log('✅ Game documents initialized (golden_coin, silver_coin, color_ball)');
};
initGames().catch(err => console.error('❌ initGames failed:', err.message));

// GET all games state
router.get('/', async (req, res) => {
  try {
    const games = await Game.find({}).lean();
    res.json(games);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single game state — auto-create if missing to prevent 404 FetchErrors
router.get('/:gameId', async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $setOnInsert: { id: gameId, ...DEFAULT_GAME_STATE } },
      { upsert: true, new: true }
    ).lean();
    res.json(game);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update game state — authenticated only, explicit allow-list (the old
// code did $set: req.body). A claim is always attributed to the token holder:
// a non-null claimedBy is overwritten with req.user.id (plus the token
// user's name/avatar); a null claimedBy (coin dropped / spawn reset) clears
// the claimant fields. This stops one user claiming a coin as someone else.
router.patch('/:gameId', authenticateToken, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const updates = pick(req.body, GAME_PATCH_FIELDS);
    if (updates.claimedBy !== undefined && updates.claimedBy !== null) {
      const claimer = await User.findOne({ id: req.user.id }).lean();
      updates.claimedBy = req.user.id;
      updates.claimedByName = claimer?.name || claimer?.username || req.body.claimedByName || null;
      updates.claimedByAvatar = claimer?.avatar || req.body.claimedByAvatar || null;
    }
    if (updates.claimedBy === null) {
      updates.claimedByName = null;
      updates.claimedByAvatar = null;
    }
    const updated = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: updates },
      { new: true, upsert: true }
    ).lean();
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
