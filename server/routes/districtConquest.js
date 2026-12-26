// District Conquest BD API (2026-12-22). Server-authoritative: the
// client sends only action type + district; prices, balances, timers
// and ownership are decided by utils/districtConquest.js inside a
// version-CAS save of the single season-state document.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, hasPermission, logAdminAction } = require('../middleware/admin');
const User = require('../models/User');
const Notification = require('../models/Notification');
const Shout = require('../models/Shout');
const DistrictConquest = require('../models/DistrictConquest');
const game = require('../utils/districtConquest');
const { grantDistrictWeeklyReward } = require('../utils/districtWeeklyReward');
const { sendPushToUser } = require('../utils/pushSender');
const { postSystemShout } = require('../utils/systemShout');

const router = express.Router();
const DOC_ID = 'district-conquest-bd';
const actionLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });
const stateLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });
const quizLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });

async function loadUser(req) {
  // Only fields District Conquest uses; the full user document carries
  // unrelated profile/settings data on every game request.
  return User.findOne({ id: req.user.id })
    .select('id name username avatar userId role permissions trialModeratorUntil lastLoginIp deviceFingerprints lastInteractionAt chatBan districtIncomeWindows districtIncomeOfflineAt')
    .lean();
}
// Mutate the season state atomically. fn(state, me, now) returns a
// result object (may carry effects[] for notifications/shouts/push,
// fired only after the CAS save succeeds). Throws {status,error}.
// Wrap a public result with internal fields under _-prefixed names so
// they can never overwrite public fields of the same name (me/state).
function wrapResult(result, state, me, user) {
  return { ...result, _state: state, _me: me, _user: user };
}
async function syncAllIncomeActivity(state, now) {
  const ids = Object.keys(state.players || {});
  if (!ids.length) return;
  const users = await User.find({ id: { $in: ids } })
    .select('id lastInteractionAt districtIncomeWindows districtIncomeOfflineAt')
    .lean();
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  for (const player of Object.values(state.players || {})) {
    if (byId[player.id]) game.syncIncomeActivity(player, byId[player.id], now);
  }
}
async function mutate(req, fn, idempotencyKey, opts = {}) {
  const user = await loadUser(req);
  if (!user) throw { status: 401, error: 'Account not found.' };
  for (let attempt = 0; attempt < 6; attempt++) {
    let doc = await DistrictConquest.findById(DOC_ID).lean();
    if (!doc) {
      try {
        doc = await DistrictConquest.create({ _id: DOC_ID, version: 0, state: game.compactStateForSave(game.createState(Date.now())), updatedAt: Date.now() });
        doc = doc.toObject();
      } catch (_) { continue; }
    }
    const state = game.expandQuizBank(doc.state);
    const beforeJson = opts.skipSaveIfUnchanged ? JSON.stringify(game.compactStateForSave(state)) : null;
    const now = Date.now();
    // Season finalize/reset and Admin overview settle every player, so
    // sync every player's server-stamped active windows first. Ordinary
    // state polls/actions sync only the caller (plus pending segments
    // for a captured defender), keeping the hot path light.
    if (opts.syncAllIncomeActivity || (state.season && state.season.status === 'active' && now >= state.season.freezeAt)) {
      await syncAllIncomeActivity(state, now);
    }
    const seasonFx = game.ensureSeason(state, now);
    const me = game.ensurePlayer(state, user, now, { syncIncome: !opts.deferIncomeSync });
    // A real game interaction (action/quiz/mission/squad) is activity.
    // A state poll is not: leaving the page open idle must pause income
    // five minutes after the last interaction heartbeat.
    if (opts.activity !== false) game.recordIncomeActivity(me, now);
    // Admin crown/frame is role-derived server-side, never client-sent.
    if (user.role === 'admin') {
      me.adminFrame = true;
      if (!state.adminIds.includes(me.id)) state.adminIds.push(me.id);
    }
    me.lastIp = user.lastLoginIp || me.lastIp || null;
    me.deviceCount = Array.isArray(user.deviceFingerprints) ? user.deviceFingerprints.length : 0;
    if (state.championFrames && state.championFrames[me.id]) me.championFrame = true;
    if (idempotencyKey && state.idempotency[idempotencyKey]) {
      const saved = state.idempotency[idempotencyKey];
      if (saved.userId === me.id) return wrapResult({ ...saved.result, effects: [], duplicate: true }, state, me, user);
    }
    const result = fn(state, me, now, user) || { ok: true };
    result.effects = [...(seasonFx.effects || []), ...(result.effects || [])];
    // Retry a weekly winner auto-reward whose grant/history/state-mark
    // did not finish on an earlier request. The User claim key makes
    // this safe on every game load/action; dedupe within this request.
    for (const fx of game.pendingWeeklyRewardEffects(state)) {
      if (!result.effects.some((e) => e.kind === fx.kind && e.prizeId === fx.prizeId)) {
        result.effects.push(fx);
      }
    }
    if (idempotencyKey) {
      state.idempotency[idempotencyKey] = { userId: me.id, at: now, result: { ok: result.ok, message: result.message, price: result.price } };
      const keys = Object.keys(state.idempotency);
      if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete state.idempotency[k];
    }
    // A plain state read/poll that changed nothing must not rewrite
    // the whole season document (or CAS-conflict with real actions).
    if (beforeJson !== null && !idempotencyKey && JSON.stringify(game.compactStateForSave(state)) === beforeJson) {
      return wrapResult(result, state, me, user);
    }
    const saved = await DistrictConquest.findOneAndUpdate(
      { _id: DOC_ID, version: doc.version },
      { $set: { state: game.compactStateForSave(state), version: doc.version + 1, updatedAt: now } },
      { new: true }
    ).lean();
    // Internal fields are _-prefixed: result.me is the PUBLIC player
    // view (buildPublicState) the hero/empire renders. Returning the
    // internal player as `me` here overwrote it, and handle() then
    // stripped it — hero showed "? Player", 0 pts, 0 districts while
    // ledger/ranking (top-level fields) kept updating. 2026-12-23.
    if (saved) return wrapResult(result, state, me, user);
    // CAS conflict: someone else committed first — re-read and re-validate.
  }
  throw { status: 409, error: 'The map changed just now. Please try again.' };
}
async function markWeeklyRewardPaid(fx, grant) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const doc = await DistrictConquest.findById(DOC_ID).lean();
    if (!doc) return;
    const prize = (doc.state.prizes || []).find((p) => p.id === fx.prizeId);
    if (!prize || prize.status === 'paid-auto') return;
    prize.status = 'paid-auto';
    prize.paidAt = Date.now();
    prize.balancesAfter = grant.balances;
    prize.idempotencyKey = grant.idempotencyKey;
    const saved = await DistrictConquest.findOneAndUpdate(
      { _id: DOC_ID, version: doc.version },
      { $set: { state: doc.state, version: doc.version + 1, updatedAt: Date.now() } },
      { new: true },
    ).lean();
    if (saved) return;
  }
  throw new Error('Weekly reward paid marking conflict; retry required.');
}
async function runEffects(effects, actor) {
  for (const fx of effects || []) {
    try {
      if (fx.kind === 'notify') {
        const id = `dc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        await Notification.findOneAndUpdate({ id }, {
          $set: {
            id, userId: fx.userId, senderId: 'district-conquest', senderName: 'District Conquest BD',
            senderAvatar: '', type: 'GAME_ALERT', message: fx.message, timestamp: Date.now(),
            isRead: false, link: '/district-conquest',
          },
        }, { upsert: true });
      } else if (fx.kind === 'push') {
        sendPushToUser(fx.userId, 'district-conquest', { title: fx.title || 'District Conquest BD', body: fx.message, url: '/district-conquest' }).catch(() => {});
      } else if (fx.kind === 'shout') {
        // System shout: Chatgirl is the author, never the player — so it
        // never counts toward Top Shouter / Highlights / AP / activity.
        await postSystemShout({ content: fx.message, source: 'district-conquest', subjectId: fx.userId });
      } else if (fx.kind === 'division-badge') {
        await User.updateOne({ id: fx.userId }, { $addToSet: { badges: 'Division War Winner' } });
      } else if (fx.kind === 'district-weekly-reward') {
        const grant = await grantDistrictWeeklyReward(fx);
        await markWeeklyRewardPaid(fx, grant);
      } else if (fx.kind === 'champion-badge') {
        await User.updateOne({ id: fx.userId }, {
          $addToSet: { badges: 'District Champion' },
          $set: { 'rpCosmetics.frame': 'district-champion' },
        });
      }
    } catch (err) {
      console.warn('[district-conquest] effect failed (non-fatal):', err.message);
    }
  }
}
// Strip only internal fields; public result fields (me, districts,
// players, ledger, ...) must reach the client untouched.
function shapeResponse(r) {
  const { effects, _state, _me, _user, ...body } = r;
  return body;
}
function handle(res, promise) {
  promise.then(async (r) => {
    await runEffects(r.effects, r._user);
    res.json(shapeResponse(r));
  }).catch((err) => {
    if (err && err.status) return res.status(err.status).json({ error: err.error });
    console.error('[district-conquest]', err);
    res.status(500).json({ error: 'District Conquest is unavailable right now. Please try again.' });
  });
}

router.get('/state', authenticateToken, stateLimiter, (req, res) => {
  handle(res, mutate(req, (state, me, now, user) => {
    const settleBefore = {
      lastSettleAt: me.lastSettleAt, settleCarryMilli: me.settleCarryMilli,
      walletMilli: me.walletMilli, ledgerLength: state.ledger.length,
      incomeWindows: JSON.parse(JSON.stringify(me.incomeWindows || [])),
      pendingIncomeSegments: JSON.parse(JSON.stringify(me.pendingIncomeSegments || [])),
    };
    game.syncIncomeActivity(me, user, now);
    const gained = game.settlePlayer(state, me, now);
    const pub = game.buildPublicState(state, me.id, now, hasPermission(user || {}, 'game.manage'));
    pub.me.isAdmin = !!(user && user.role === 'admin');
    // Fractional income below 1 milli-point is recomputed exactly on
    // the next read from the old stamp; persisting only a new settle
    // timestamp made every poll rewrite the whole state document.
    if (!gained && me.walletMilli === settleBefore.walletMilli && state.ledger.length === settleBefore.ledgerLength) {
      me.lastSettleAt = settleBefore.lastSettleAt;
      me.settleCarryMilli = settleBefore.settleCarryMilli;
      // Heartbeat windows live on the User document and are re-synced
      // next request; persisting their extension on every poll would
      // defeat the unchanged-poll no-write optimization.
      me.incomeWindows = settleBefore.incomeWindows;
      me.pendingIncomeSegments = settleBefore.pendingIncomeSegments;
    }
    return pub;
  }, null, { skipSaveIfUnchanged: true, activity: false, deferIncomeSync: true }));
});
router.post('/action', authenticateToken, actionLimiter, (req, res) => {
  const { type, districtId, idempotencyKey } = req.body || {};
  handle(res, mutate(req, (state, me, now) => game.performAction(state, me, String(type || ''), String(districtId || ''), now),
    idempotencyKey ? `${req.user.id}:${String(idempotencyKey).slice(0, 80)}` : null));
});
router.post('/quiz/start', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => {
    game.startQuiz(state, me, now);
    // Lightweight same-response patch: no second /state fetch and no
    // full districts/players payload before the first question unlocks.
    return { ok: true, message: 'Quiz started. 1 minute per question.', effects: [], patch: game.buildQuizPatch(state, me, now) };
  }));
});
router.post('/quiz/answer', authenticateToken, quizLimiter, (req, res) => {
  const body = req.body || {};
  handle(res, mutate(req, (state, me, now) => {
    const result = game.answerQuiz(state, me, body.optionIndex, now, body.questionId, body.currentIndex);
    // Same-response lightweight patch (next question / correct / earned)
    // so the client never sits on "Checking your answer…" waiting for
    // a second fetch or a full game-state payload.
    return { ...result, patch: game.buildQuizPatch(state, me, now) };
  }));
});
router.post('/missions/claim', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => game.claimMission(state, me, String((req.body || {}).missionId || ''), now)));
});
router.post('/underdog', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => game.claimUnderdog(state, me, String((req.body || {}).choice || ''), now)));
});
router.post('/squad/create', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => game.createSquad(state, me, (req.body || {}).name, now)));
});
async function sameDevice(aId, bId) {
  const [a, b] = await Promise.all([
    User.findOne({ id: aId }).select('deviceFingerprints').lean(),
    User.findOne({ id: bId }).select('deviceFingerprints').lean(),
  ]);
  const set = new Set((a && a.deviceFingerprints) || []);
  return !!b && (b.deviceFingerprints || []).some((d) => set.has(d));
}
router.post('/squad/invite', authenticateToken, (req, res) => {
  handle(res, (async () => {
    const username = String((req.body || {}).username || '').trim();
    const target = await User.findOne({ username: new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).lean()
      || await User.findOne({ name: new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).lean();
    if (target && await sameDevice(req.user.id, target.id)) {
      throw { status: 403, error: 'Same-device accounts cannot join the same squad (anti-cheat).' };
    }
    return mutate(req, (state, me, now) => game.inviteSquad(state, me, target, now));
  })());
});
router.post('/squad/respond', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => game.respondSquad(state, me, String((req.body || {}).squadId || ''), !!(req.body || {}).accept, now)));
});
router.post('/squad/leave', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me, now) => game.leaveSquad(state, me, now)));
});
router.post('/squad/remove', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me) => game.removeFromSquad(state, me, String((req.body || {}).userId || ''))));
});
router.post('/squad/chat', authenticateToken, actionLimiter, (req, res) => {
  handle(res, (async () => {
    const user = await loadUser(req);
    if (user && user.chatBan) throw { status: 403, error: 'You are chat-banned.' };
    return mutate(req, (state, me, now) => game.squadChat(state, me, (req.body || {}).text, now));
  })());
});
router.post('/squad/alliance', authenticateToken, (req, res) => {
  handle(res, mutate(req, (state, me) => game.squadAlliance(state, me, String((req.body || {}).squadId || ''))));
});

// ── Admin: Staff PIN gate + game.manage power (permission-hidden) ──
const adminGate = [authenticateToken, requirePermission('game.manage')];
const EVENT_LABELS = { 'border-rush': 'Border Rush: capture 40 points', 'supply-drop': 'Supply Drop: +25 on first action', 'lock-sale': 'Lock Sale: 25% off Locks', 'revenge-hour': 'Revenge Hour: revenge 15 points', treasure: 'Treasure district moved' };
router.post('/admin/event', ...adminGate, (req, res) => {
  const { type, minutes, districtId } = req.body || {};
  handle(res, mutate(req, (state, me, now) => {
    if (!EVENT_LABELS[type]) throw { status: 400, error: 'Unknown event type.' };
    const mins = Math.min(24 * 60, Math.max(5, Number(minutes) || 60));
    if (type === 'treasure') {
      if (!game.BY_ID[districtId]) throw { status: 400, error: 'Choose a treasure district.' };
      state.treasureOverride = { districtId, date: game.dhakaDateStr(now) };
      state.treasureClaimedDate = null;
    } else {
      state.events.push({ id: `ev_${now}`, type, label: EVENT_LABELS[type], startsAt: now, endsAt: now + mins * 60000 });
    }
    game.war(state, 'flash-event', me, null, game.BY_ID[districtId] || null, 0, `Flash Event: ${EVENT_LABELS[type]} (${mins} minutes).`, now);
    state.audit.push({ by: me.id, action: `event:${type}`, at: now });
    return { ok: true, message: `Event started: ${EVENT_LABELS[type]}.`, effects: [] };
  }));
});
router.post('/admin/quiz', ...adminGate, (req, res) => {
  const { text, options, correctIndex, category } = req.body || {};
  handle(res, mutate(req, (state, me, now) => {
    const opts = Array.isArray(options) ? options.map((o) => String(o || '').trim()).filter(Boolean) : [];
    if (!String(text || '').trim() || opts.length !== 4 || !(correctIndex >= 0 && correctIndex < 4)) {
      throw { status: 400, error: 'Question needs text, 4 options and a correct answer.' };
    }
    state.quizBank.push({ id: `q_${now}`, text: String(text).trim().slice(0, 300), options: opts, correctIndex: Number(correctIndex), category: String(category || 'General').slice(0, 40), active: true });
    state.audit.push({ by: me.id, action: 'quiz:add', at: now });
    return { ok: true, message: 'Quiz question added.', effects: [] };
  }));
});
router.post('/admin/freeze', ...adminGate, (req, res) => {
  handle(res, mutate(req, (state, me, now) => {
    if (state.season.status === 'frozen') throw { status: 400, error: 'Season is already frozen.' };
    state.season.status = 'frozen';
    const { entry, effects } = game.finalizeSeason(state, now);
    state.audit.push({ by: me.id, action: 'season:freeze', at: now });
    logAdminAction({ byId: me.id, byName: me.name, action: 'district-conquest-freeze', targetType: 'game', details: entry.championName || '' });
    return { ok: true, message: `Season frozen. Champion: ${entry.championName || 'none'}. Weekly winner auto-reward: +2 RP, +2 Golden Balls and +10 Plusses.`, effects };
  }, null, { syncAllIncomeActivity: true }));
});
router.post('/admin/reset-season', ...adminGate, (req, res) => {
  handle(res, mutate(req, (state, me, now) => {
    const wasFrozen = state.season.status === 'frozen';
    if (wasFrozen) state.season.status = 'archived'; // finalize already ran at freeze
    const { effects } = game.resetSeason(state, now, true);
    state.audit.push({ by: me.id, action: 'season:reset', at: now });
    logAdminAction({ byId: me.id, byName: me.name, action: 'district-conquest-reset', targetType: 'game', details: state.season.name });
    return { ok: true, message: `New season started: ${state.season.name}. Balances carried over; no weekly 100-point grant.`, effects };
  }, null, { syncAllIncomeActivity: true }));
});
router.post('/admin/adjust', ...adminGate, (req, res) => {
  const { username, points, reason } = req.body || {};
  handle(res, (async () => {
    const target = await User.findOne({ username: String(username || '').trim() }).lean();
    if (!target) throw { status: 404, error: 'Player not found.' };
    if (target.id === req.user.id) throw { status: 400, error: 'Admins cannot adjust their own Jela Points.' };
    const pts = Math.trunc(Number(points) || 0);
    if (!pts || Math.abs(pts) > 1000) throw { status: 400, error: 'Points must be between -1000 and 1000.' };
    if (!String(reason || '').trim()) throw { status: 400, error: 'A reason is required.' };
    return mutate(req, (state, me, now) => {
      const player = game.ensurePlayer(state, target, now);
      game.credit(state, player, pts, `Admin adjustment: ${String(reason).trim().slice(0, 120)}`, now, false);
      state.audit.push({ by: me.id, action: 'adjust', targetId: target.id, points: pts, reason: String(reason).trim(), at: now });
      logAdminAction({ byId: me.id, byName: me.name, action: 'district-conquest-adjust', targetId: target.id, targetType: 'user', details: `${pts} Jela Points: ${reason}` });
      return { ok: true, message: `${pts > 0 ? '+' : ''}${pts} Jela Points for ${player.name}.`, effects: [{ kind: 'notify', userId: target.id, message: `Admin adjusted your Jela Points by ${pts}. Reason: ${reason}` }] };
    });
  })());
});
// Admin Panel only: full District Conquest control room. The game page
// has no admin controls; it only renders player-facing effects.
router.get('/admin/overview', ...adminGate, (req, res) => {
  handle(res, (async () => {
    const r = await mutate(req, (state, me, now) => game.buildAdminOverview(state, now), null, { activity: false, syncAllIncomeActivity: true });
    const ids = (r.players || []).map((p) => p.id);
    const users = await User.find({ id: { $in: ids } })
      .select('id name username role lastLoginIp signupIp deviceFingerprints createdAt joinedAt').lean();
    const byId = Object.fromEntries(users.map((u) => [u.id, u]));
    const byIp = {}; const byDevice = {};
    for (const u of users) {
      for (const ip of [u.lastLoginIp, u.signupIp]) if (ip) (byIp[ip] = byIp[ip] || []).push(u);
      for (const d of u.deviceFingerprints || []) (byDevice[d] = byDevice[d] || []).push(u);
    }
    const extraFlags = [];
    const addGroup = (group, reason) => {
      const uniq = [...new Map(group.map((u) => [u.id, u])).values()];
      if (uniq.length < 2) return;
      for (const u of uniq) extraFlags.push({ userId: u.id, name: u.name || u.username, reason,
        sharedWith: uniq.filter((x) => x.id !== u.id).map((x) => x.name || x.username), severity: 'review' });
    };
    Object.values(byIp).forEach((g) => addGroup(g, 'Shared IP with another player'));
    Object.values(byDevice).forEach((g) => addGroup(g, 'Shared device with another player'));
    r.players = (r.players || []).map((p) => {
      const u = byId[p.id] || {};
      const created = u.createdAt ? new Date(u.createdAt).getTime() : (u.joinedAt ? new Date(u.joinedAt).getTime() : null);
      if (created && Date.now() - created < 24 * 3600000 && (p.walletPointsExact > 200 || p.districtCount >= 3)) {
        extraFlags.push({ userId: p.id, name: p.name, reason: 'New account (<24h) with high points/districts (review only, no lockout)', severity: 'review' });
      }
      return { ...p, role: u.role || 'user', lastLoginIp: u.lastLoginIp || null, signupIp: u.signupIp || null,
        deviceCount: (u.deviceFingerprints || []).length, accountCreatedAt: created };
    });
    const seen = new Set();
    r.flags = [...(r.flags || []), ...extraFlags].filter((f) => {
      const k = `${f.userId}|${f.reason}`; if (seen.has(k)) return false; seen.add(k); return true;
    });
    return r;
  })());
});
router.post('/admin/control', ...adminGate, (req, res) => {
  const payload = req.body || {};
  handle(res, mutate(req, (state, me, now) => {
    const result = game.adminControl(state, me, payload, now);
    logAdminAction({ byId: me.id, byName: me.name, action: `district-conquest:${String(payload.action || '')}`,
      targetId: payload.targetId || '', targetType: payload.targetId ? 'user' : 'game',
      details: String(payload.reason || result.message || '').slice(0, 300) });
    return result;
  }, null, { syncAllIncomeActivity: ['season-freeze', 'season-reset', 'champion-ceremony'].includes(String(payload.action || '')) }));
});
router.get('/admin/flags', ...adminGate, async (req, res) => {
  try {
    const doc = await DistrictConquest.findById(DOC_ID).lean();
    const playerIds = doc ? Object.keys(doc.state.players || {}) : [];
    const users = await User.find({ id: { $in: playerIds } }).select('id name username lastLoginIp signupIp deviceFingerprints').lean();
    const flags = [];
    const byIp = {}; const byDevice = {};
    for (const u of users) {
      for (const ip of [u.lastLoginIp, u.signupIp]) if (ip) (byIp[ip] = byIp[ip] || []).push(u);
      for (const d of u.deviceFingerprints || []) (byDevice[d] = byDevice[d] || []).push(u);
    }
    const seen = new Set();
    const add = (group, reason) => {
      const uniq = [...new Map(group.map((u) => [u.id, u])).values()];
      if (uniq.length < 2) return;
      const key = uniq.map((u) => u.id).sort().join('|') + reason;
      if (seen.has(key)) return;
      seen.add(key);
      for (const u of uniq) flags.push({ userId: u.id, name: u.name || u.username, reason, sharedWith: uniq.filter((x) => x.id !== u.id).map((x) => x.name || x.username) });
    };
    Object.values(byIp).forEach((g) => add(g, 'Shared IP with another player'));
    Object.values(byDevice).forEach((g) => add(g, 'Shared device with another player'));
    res.json({ flags });
  } catch (err) {
    res.status(500).json({ error: 'Flags unavailable.' });
  }
});

module.exports = router;
module.exports.shapeResponse = shapeResponse; // harness regression hooks
module.exports.wrapResult = wrapResult;
