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
// H-4: claims go through claim-coin ONLY — `claimedBy`/`claimTime` are
// no longer client-settable here (a PATCH can only CLEAR claimedBy, which
// is what dropping a fresh coin does; setting a claimant is claim-coin's
// job, atomically, after verifying the spawn). Spawn management
// (active/spawnTime/nextSpawnTime) stays client-callable because the coin
// spawner runs in the client.
const GAME_PATCH_FIELDS = ['active', 'spawnTime', 'nextSpawnTime'];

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
// code did $set: req.body). Claims are NOT settable here: a non-null
// claimedBy / a claimTime in the body is ignored — the only way to claim a
// coin is POST /users/:id/claim-coin, which verifies the spawn against
// this Game doc and stamps the claimant atomically. A null claimedBy is
// allowed (dropping a fresh coin clears the previous claimant).
router.patch('/:gameId', authenticateToken, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const updates = pick(req.body, GAME_PATCH_FIELDS);
    if (req.body.claimedBy === null) {
      updates.claimedBy = null;
      updates.claimedByName = null;
      updates.claimedByAvatar = null;
    }
    if (updates.active !== undefined) updates.active = updates.active === true;
    if (updates.spawnTime !== undefined) {
      const st = Number(updates.spawnTime);
      if (!Number.isFinite(st)) return res.status(400).json({ error: 'Invalid spawnTime.' });
      updates.spawnTime = st;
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
