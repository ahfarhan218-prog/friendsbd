const express = require('express');
const router = express.Router();
const Game = require('../models/Game');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');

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
// Fields an admin may PATCH on a game. `id` is deliberately excluded.
// H-4 (economy workstream): claims go through claim-coin ONLY —
// `claimedBy`/`claimTime` are no longer client-settable here (a PATCH can
// only CLEAR claimedBy, which is what dropping a fresh coin does; setting
// a claimant is claim-coin's job, atomically, after verifying the spawn).
// Phase 1: spawn management is ADMIN-ONLY now — it used to stay
// client-callable because the coin spawner ran in the client, but the
// spawner now runs server-side (timer below) with admin endpoints, so
// PATCH is admin-only too.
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

// PATCH update game state — ADMIN ONLY, explicit allow-list (the old
// code did $set: req.body). Claims are NOT settable here: a non-null
// claimedBy / a claimTime in the body is ignored — the only way to claim a
// coin is POST /users/:id/claim-coin, which verifies the spawn against
// this Game doc and stamps the claimant atomically. A null claimedBy is
// allowed (dropping a fresh coin clears the previous claimant). Spawn
// management (active/spawnTime/nextSpawnTime) is admin-only since Phase 1
// moved the spawner server-side; non-admins get 403.
router.patch('/:gameId', authenticateToken, requireAdmin, async (req, res) => {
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

// ── Admin coin control (Phase 1) ──────────────────────────────────────
// The game state is a real DB document, not localStorage: these endpoints
// create a real spawn that every client sees on its next poll.

// POST /api/games/:gameId/spawn — admin only: drop a coin NOW.
router.post('/:gameId/spawn', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: { active: true, spawnTime: Date.now(), claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0, nextSpawnTime: null } },
      { new: true, upsert: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Coin Spawned', targetId: gameId, targetType: 'game',
      details: `Manual spawn at ${game.spawnTime}`,
    });
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToAll('games', 'coin-dropped', { type: gameId, gameId });
    }
    res.json(game);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/games/:gameId/schedule — admin only: set the next spawn time.
// { nextSpawnTime: epoch-ms } — must be in the future.
router.post('/:gameId/schedule', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const { nextSpawnTime } = req.body;
    if (typeof nextSpawnTime !== 'number' || !Number.isFinite(nextSpawnTime) || nextSpawnTime <= Date.now()) {
      return res.status(400).json({ error: 'nextSpawnTime must be an epoch-ms timestamp in the future.' });
    }
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: { nextSpawnTime } },
      { new: true, upsert: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Coin Spawn Scheduled', targetId: gameId, targetType: 'game',
      details: `nextSpawnTime ${nextSpawnTime} (${new Date(nextSpawnTime).toISOString()})`,
    });
    res.json(game);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/games/:gameId/cancel — admin only: deactivate the coin and
// clear any scheduled spawn.
router.post('/:gameId/cancel', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: { active: false, claimedBy: null, claimedByName: null, claimedByAvatar: null, nextSpawnTime: null } },
      { new: true, upsert: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Coin Spawn Cancelled', targetId: gameId, targetType: 'game',
      details: '',
    });
    res.json(game);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Server-side spawn timer (Phase 1) ──────────────────────────────────
// The old spawner lived in the frontend (gameService initSpawner loops +
// localStorage next-spawn keys): any client could drop coins, and no coin
// ever spawned unless a client had the app open. The timer below runs on
// the long-lived server (Render) and owns the schedule; clients only poll
// state and claim. Windows and delays match the old client schedule:
// golden 17:00–24:00 BDT every 13–18 min, silver 10:00–15:00 BDT every
// 10–15 min, color 17:00–24:00 BDT every 10–15 min. The timer state is the
// persisted Game.nextSpawnTime, so a restart resumes the schedule instead
// of double-spawning. Skipped on Vercel (no long-lived process).
const SPAWN_CONFIG = {
  golden_coin: { startHour: 17, endHour: 24, minDelay: 13 * 60 * 1000, maxDelay: 18 * 60 * 1000 },
  silver_coin: { startHour: 10, endHour: 15, minDelay: 10 * 60 * 1000, maxDelay: 15 * 60 * 1000 },
  color_ball: { startHour: 17, endHour: 24, minDelay: 10 * 60 * 1000, maxDelay: 15 * 60 * 1000 },
};

async function spawnTick() {
  try {
    const bdNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
    const hour = bdNow.getHours();
    const now = Date.now();
    for (const name of GAME_NAMES) {
      const cfg = SPAWN_CONFIG[name];
      const game = await Game.findOne({ id: name }).lean();
      if (!game || game.active) continue;
      if (hour < cfg.startHour || hour >= cfg.endHour) continue;
      if (game.nextSpawnTime && game.nextSpawnTime > now) continue;
      if (!game.nextSpawnTime) {
        const delay = Math.floor(Math.random() * (cfg.maxDelay - cfg.minDelay + 1) + cfg.minDelay);
        await Game.findOneAndUpdate({ id: name }, { $set: { nextSpawnTime: now + delay } });
        continue;
      }
      // nextSpawnTime reached: drop the coin (only if still inactive —
      // the filter is the guard against double-spawn).
      await Game.findOneAndUpdate(
        { id: name, active: false },
        { $set: { active: true, spawnTime: now, claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0, nextSpawnTime: null } }
      );
      if (global.__socketEmitter) {
        global.__socketEmitter.emitToAll('games', 'coin-dropped', { type: name, gameId: name });
      }
    }
  } catch (err) {
    console.warn('Coin spawn tick failed (non-fatal):', err.message);
  }
}

if (process.env.VERCEL !== '1' && !global.__coinSpawnTimerStarted) {
  global.__coinSpawnTimerStarted = true;
  setInterval(spawnTick, 60 * 1000);
}

module.exports = router;
