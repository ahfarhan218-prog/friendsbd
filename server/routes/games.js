const express = require('express');
const router = express.Router();
const Game = require('../models/Game');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { stripGameForViewer } = require('../utils/revealSubscription');
const { requireAdmin, requirePermission, logAdminAction } = require('../middleware/admin');
const { isForceOpen, forceOpenFields, clearedForceOpenFields } = require('../utils/coinForceOpen');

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
  nextSpawnTime: null,
  forceOpen: false,
  forceExpiresAt: null,
  forceOpenedBy: null
};
// Fields an admin may PATCH on a game. `id` is deliberately excluded.
// H-4: claims go through claim-coin ONLY - `claimedBy`/`claimTime` are
// no longer client-settable here (a PATCH can only CLEAR claimedBy, which
// is what dropping a fresh coin does; setting a claimant is claim-coin's
// job, atomically, after verifying the spawn). Phase 1: PATCH is
// ADMIN-ONLY - the coin spawner now runs server-side (timer below) with
// admin spawn/schedule/cancel endpoints - and the spawn schedule is
// still enforced here (SPAWN_RULES), so even an admin PATCH cannot kill
// a live coin (active:false without a next spawn) or force an instant
// spawn outside the window. The only force-open path is the audited
// game.manage Force Drop endpoint below, which stamps a 30-minute expiry.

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
// AUDIT-D: is a game's event window open right now (Dhaka time)?
// Single source of truth for the window checks in this file.
function isInWindow(gameId) {
  const rule = SPAWN_RULES[gameId];
  if (!rule) return false;
  const hour = dhakaHour();
  return hour >= rule.startHour && hour < rule.endHour;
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

// Coin & Ball Reveal (2026-12-24): the exact nextSpawnTime is paid
// information, per game (Single Pack = that game only, Combo = all
// three). Resolve the viewer from the optional token against the DB
// (banned / revoked-token viewers get nothing) and strip
// nextSpawnTime for everyone without that game's active entitlement
// (Admin excepted for the Admin Panel coin controls).
async function resolveRevealViewer(req) {
  if (!req.user || !req.user.id) return null;
  try {
    const viewer = await User.findOne({ id: req.user.id })
      .select({ id: 1, role: 1, isBanned: 1, tokenVersion: 1, ballRevealUntil: 1, goldenRevealUntil: 1, silverRevealUntil: 1, colorRevealUntil: 1 })
      .lean();
    if (!viewer || viewer.isBanned) return null;
    if ((req.user.tv ?? 0) !== (viewer.tokenVersion ?? 0)) return null;
    return viewer;
  } catch {
    return null;
  }
}

// GET all games state (nextSpawnTime stripped without reveal entitlement)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const [games, viewer] = await Promise.all([Game.find({}).lean(), resolveRevealViewer(req)]);
    res.json(games.map((g) => stripGameForViewer(g, viewer)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games/winners?type=silver|golden|color&limit=20 — Wallet
// audit F6/#11: server-side winners list with the REAL apAwarded per
// claim (Elite pays double), newest first. Public (names + AP only).
// NOTE: this route MUST stay above GET /:gameId below, or 'winners'
// would match :gameId and 404.
router.get('/winners', async (req, res) => {
  try {
    const type = req.query.type;
    if (type !== undefined && !['silver', 'golden', 'color'].includes(type)) {
      return res.status(400).json({ error: "type must be 'silver', 'golden' or 'color'." });
    }
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 50) : 20;
    const GameClaim = require('../models/GameClaim');
    const filter = type ? { type } : {};
    const rows = await GameClaim.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    res.json(rows.map(r => ({
      userId: r.userId, name: r.name || '', username: r.username || '',
      avatar: r.avatar || '', type: r.type, apAwarded: r.apAwarded,
      createdAt: r.createdAt,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Old Mystery Castle REMOVED (2026-12-23, economy fixes group A): the
// door game and its +25 silver / -5 points reward path are gone. The
// endpoint answers 410 Gone for any method so stale clients/bookmarks
// get a clear answer and can never mint silver again. Play Magic
// Mystery Castle (/magic-mystery-castle, server/routes/mmc.js) instead.
// Legacy castleAttempts fields on User docs are harmless and unread.
router.all('/castle/resolve', (req, res) => {
  res.status(410).json({
    error: 'Mystery Castle has been removed. Play Magic Mystery Castle instead!',
    code: 'CASTLE_REMOVED',
    redirect: '/magic-mystery-castle',
  });
});

// GET single game state — auto-create if missing to prevent 404 FetchErrors
router.get('/:gameId', optionalAuth, async (req, res) => {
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
    const viewer = await resolveRevealViewer(req);
    res.json(stripGameForViewer(game, viewer));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update game state — ADMIN ONLY, explicit allow-list (the old
// code did $set: req.body). Claims are NOT settable here: a non-null
// claimedBy / a claimTime in the body is ignored — the only way to claim a
// coin is POST /users/:id/claim-coin, which verifies the spawn against
// this Game doc and stamps the claimant atomically. A null claimedBy is
// allowed only as part of a valid drop (clearing the previous claimant).
// The spawn schedule is enforced here (SPAWN_RULES): drops only inside
// the window once due, deactivation only with a next spawn scheduled.
// (Admin-only since Phase 1 moved the spawner server-side; the manual
// spawn/schedule/cancel admin endpoints below bypass this PATCH guard.)
router.patch('/:gameId', authenticateToken, requireAdmin, async (req, res) => {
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
      Object.assign(updates, clearedForceOpenFields());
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
      Object.assign(updates, clearedForceOpenFields());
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

// ── Admin coin control (Phase 1) ──────────────────────────────────────
// The game state is a real DB document, not localStorage: these endpoints
// create a real spawn that every client sees on its next poll.

// POST /api/games/:gameId/spawn — admin only: drop a coin NOW.
router.post('/:gameId/spawn', authenticateToken, requirePermission('game.manage'), async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    // Force Drop is the deliberate exception to the normal window. It is
    // server-enforced game.manage-only (middleware above), applies to all
    // three coins, and outside the window stamps forceOpen + a 30-minute
    // expiry on exactly this spawn. Inside the window it remains an
    // ordinary manual drop (no force flag), so normal claim expiry at
    // window end is unchanged.
    const now = Date.now();
    const outsideWindow = !isInWindow(gameId);
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: {
        active: true, spawnTime: now, claimedBy: null, claimedByName: null,
        claimedByAvatar: null, claimTime: 0, nextSpawnTime: null,
        ...(outsideWindow ? forceOpenFields(req.user.id, now) : clearedForceOpenFields()),
      } },
      { new: true, upsert: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Coin Spawned', targetId: gameId, targetType: 'game',
      details: outsideWindow
        ? `Force-open spawn at ${game.spawnTime}, expires ${game.forceExpiresAt}`
        : `Manual spawn at ${game.spawnTime}`,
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
router.post('/:gameId/schedule', authenticateToken, requirePermission('game.manage'), async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const { nextSpawnTime } = req.body;
    if (typeof nextSpawnTime !== 'number' || !Number.isFinite(nextSpawnTime) || nextSpawnTime <= Date.now()) {
      return res.status(400).json({ error: 'nextSpawnTime must be an epoch-ms timestamp in the future.' });
    }
    // Scheduling must not cancel a live force-open coin. If no coin is
    // live, clear any stale force flag so it can never attach to the
    // scheduled normal spawn.
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      [{
        $set: {
          nextSpawnTime,
          forceOpen: { $cond: [{ $eq: ['$active', true] }, { $ifNull: ['$forceOpen', false] }, false] },
          forceExpiresAt: { $cond: [{ $eq: ['$active', true] }, { $ifNull: ['$forceExpiresAt', null] }, null] },
          forceOpenedBy: { $cond: [{ $eq: ['$active', true] }, { $ifNull: ['$forceOpenedBy', null] }, null] },
        },
      }],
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
router.post('/:gameId/cancel', authenticateToken, requirePermission('game.manage'), async (req, res) => {
  try {
    const { gameId } = req.params;
    if (!GAME_NAMES.includes(gameId)) {
      return res.status(404).json({ error: 'Unknown game ID' });
    }
    const game = await Game.findOneAndUpdate(
      { id: gameId },
      { $set: { active: false, claimedBy: null, claimedByName: null, claimedByAvatar: null, nextSpawnTime: null, ...clearedForceOpenFields() } },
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
      if (!game) continue;
      if (hour < cfg.startHour || hour >= cfg.endHour) {
        // An unexpired admin force-open coin survives outside-window
        // ticks until its own expiry; the timer must not clear it.
        if (isForceOpen(game, now)) continue;
        // AUDIT-D: the window has closed. A coin dropped just before the
        // window ended stays `active` until claimed — that is exactly how
        // "COIN DETECTED!" + a live GRAB button was still showing at
        // 00:46 AM. Expire it server-side (claim-coin also rejects
        // out-of-window claims, so this is the backstop that keeps the
        // stored state honest), and clear any stale scheduled spawn
        // (e.g. one set at 23:50 for 00:05) so it can never fire after
        // hours.
        if (game.active || game.nextSpawnTime) {
          await Game.findOneAndUpdate(
            { id: name },
            { $set: { active: false, claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0, nextSpawnTime: null, ...clearedForceOpenFields() } }
          );
        }
        continue;
      }
      if (game.active) continue;
      if (game.nextSpawnTime && game.nextSpawnTime > now) continue;
      if (!game.nextSpawnTime) {
        const delay = Math.floor(Math.random() * (cfg.maxDelay - cfg.minDelay + 1) + cfg.minDelay);
        await Game.findOneAndUpdate({ id: name }, { $set: { nextSpawnTime: now + delay, ...clearedForceOpenFields() } });
        continue;
      }
      // nextSpawnTime reached: drop the coin (only if still inactive —
      // the filter is the guard against double-spawn).
      await Game.findOneAndUpdate(
        { id: name, active: false },
        { $set: { active: true, spawnTime: now, claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0, nextSpawnTime: null, ...clearedForceOpenFields() } }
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
