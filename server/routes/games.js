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
//
// Phase 1: spawning is ADMIN-ONLY now. A non-admin may use this route for
// exactly one thing — claiming an active coin (active:false + claimedBy
// self + claimTime). Setting active:true, spawnTime or nextSpawnTime as a
// non-admin is a 403: coin drops and spawn timing are driven by the
// server-side timer below and by POST /:gameId/spawn (admin). Admins may
// PATCH any allow-listed field.
router.patch('/:gameId', authenticateToken, async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const actor = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = !!actor && actor.role === 'admin';
    const updates = pick(req.body, GAME_PATCH_FIELDS);
    if (!isAdmin) {
      // Claim-only: the only non-admin write is claiming an active coin.
      const allowedKeys = ['active', 'claimedBy', 'claimedByName', 'claimedByAvatar', 'claimTime'];
      const disallowed = Object.keys(updates).filter(k => !allowedKeys.includes(k));
      if (disallowed.length > 0 || updates.active !== false || updates.claimedBy === null) {
        return res.status(403).json({ error: 'Only admins can spawn or schedule coins. Players can only claim an active coin.' });
      }
      if (updates.claimedBy !== undefined && updates.claimedBy !== null) {
        updates.claimedBy = req.user.id;
        updates.claimedByName = actor?.name || actor?.username || req.body.claimedByName || null;
        updates.claimedByAvatar = actor?.avatar || req.body.claimedByAvatar || null;
      }
      if (updates.claimedBy === null) {
        updates.claimedByName = null;
        updates.claimedByAvatar = null;
      }
      // A claim only counts on an actually-active coin.
      const claimed = await Game.findOneAndUpdate(
        { id: gameId, active: true },
        { $set: updates },
        { new: true }
      ).lean();
      if (!claimed) return res.status(409).json({ error: 'No active coin to claim.' });
      return res.json(claimed);
    }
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
