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
// spawner runs in the client — but the server enforces the spawn schedule
// (see SPAWN_RULES + the PATCH handler below), so a client can no longer
// kill a live coin (active:false) or force an instant spawn
// (active:true + spawnTime:now) and then claim it.

// Spawn schedule, mirroring services/gameService.ts (the client spawner).
// Dhaka (UTC+6, no DST). A drop is only legal inside the window, once the
// scheduled time has arrived, and only while no coin is live.
const SPAWN_RULES = {
  golden_coin: { startHour: 17, endHour: 24, maxGapMs: 18 * 60 * 1000 },
  silver_coin: { startHour: 10, endHour: 15, maxGapMs: 15 * 60 * 1000 },
  color_ball: { startHour: 17, endHour: 24, maxGapMs: 15 * 60 * 1000 },
};
function dhakaHour() {
  return new Date(Date.now() + 6 * 3600 * 1000).getUTCHours();
}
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
// allowed only as part of a valid drop (clearing the previous claimant).
// The spawn schedule is enforced here (SPAWN_RULES): drops only inside
// the window once due, deactivation only with a next spawn scheduled.
router.patch('/:gameId', authenticateToken, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const rule = SPAWN_RULES[gameId];
    const now = Date.now();
    const current = (await Game.findOne({ id: gameId }).lean()) || { ...DEFAULT_GAME_STATE };

    const updates = pick(req.body, GAME_PATCH_FIELDS);
    if (updates.active !== undefined && typeof updates.active !== 'boolean') {
      return res.status(400).json({ error: 'Invalid active flag.' });
    }
    if (updates.active !== undefined) updates.active = updates.active === true;
    if (updates.spawnTime !== undefined) {
      const st = Number(updates.spawnTime);
      // A drop stamps spawnTime = Date.now() — anything far from now is
      // a forged/backdated spawn.
      if (!Number.isFinite(st) || Math.abs(st - now) > 30 * 1000) {
        return res.status(400).json({ error: 'Invalid spawnTime.' });
      }
      updates.spawnTime = st;
    }
    if (updates.nextSpawnTime !== undefined) {
      const nst = Number(updates.nextSpawnTime);
      // Next spawn must be a real future time within one max gap — no
      // far-future scheduling (game killed) and no immediate one (the
      // spawner loop only ever schedules now + 10–18 min).
      if (!Number.isFinite(nst) || nst <= now || nst > now + rule.maxGapMs) {
        return res.status(400).json({ error: 'Invalid nextSpawnTime.' });
      }
      if (current.active) {
        return res.status(409).json({ error: 'A coin is live — cannot reschedule while it is active.' });
      }
      updates.nextSpawnTime = nst;
    }

    if (updates.active === true) {
      // Dropping a coin: only inside the game's window, only once the
      // scheduled time has arrived, only while no coin is live, and only
      // with a fresh spawnTime. Anything else is a forged instant spawn.
      if (updates.spawnTime === undefined) {
        return res.status(400).json({ error: 'Dropping a coin requires spawnTime.' });
      }
      const hour = dhakaHour();
      if (hour < rule.startHour || hour >= rule.endHour) {
        return res.status(409).json({ error: 'Outside the spawn window for this game.' });
      }
      if (current.active) {
        return res.status(409).json({ error: 'A coin is already live.' });
      }
      if (current.nextSpawnTime && current.nextSpawnTime > now) {
        return res.status(409).json({ error: 'The next spawn is not due yet.' });
      }
      // Valid drop — clear the previous claimant (the only claimedBy
      // write allowed here; setting a claimant is claim-coin's job).
      if (req.body.claimedBy === null) {
        updates.claimedBy = null;
        updates.claimedByName = null;
        updates.claimedByAvatar = null;
      }
    } else if (updates.active === false) {
      // Deactivating is only the spawner parking the next spawn
      // (setNextSpawnTime sends { nextSpawnTime, active: false }) — a
      // bare active:false would kill a live coin for everyone.
      if (updates.nextSpawnTime === undefined) {
        return res.status(400).json({ error: 'Deactivating a game requires scheduling the next spawn.' });
      }
    }
    // Note: a claimedBy:null in the body is ignored unless this request
    // is a valid drop above — claim attribution is claim-coin's job only.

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
