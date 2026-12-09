// Browser push API (2026-12-10) — delivery ENABLED via web-push +
// the VAPID pair in env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).
//
// Contract (the client implements against exactly this):
//  GET    /api/push/vapid-public-key  (public)  -> { publicKey } (503 if unset)
//  POST   /api/push/subscribe         (auth)    -> { success: true }
//  POST   /api/push/unsubscribe       (auth)    -> { success: true }
//  DELETE /api/push/unsubscribe       (auth)    -> { success: true }
//  POST   /api/push/test              (auth)    -> { success, sent, failed }
//  GET    /api/push/prefs             (auth)    -> { master, types, quietHours }
//  PATCH  /api/push/prefs             (auth)    -> the saved prefs (same shape)
//  GET    /api/push/subscriptions     (auth)    -> { subscriptions: [{endpoint, userAgent, createdAt}] }
//  POST   /api/push/run-scheduled     (admin JWT or x-push-cron-secret) -> { success, ran: [...] }
//  POST   /api/push/maintenance       (admin)   -> sends a maintenance push to all subscribed users now
//
// PushSubscription is {_id:false} — every write is findOneAndUpdate
// upsert, never .create()/.save(). Prefs live on the User doc
// (pushPrefs / pushQuietHours, both Mixed).
const express = require('express');
const router = express.Router();
const PushSubscription = require('../models/PushSubscription');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const {
  PUSH_TYPE_KEYS,
  DEFAULT_QUIET_HOURS,
  resolvePushPrefs,
  sendTestPush,
  sendPushToAllUsers,
} = require('../utils/pushSender');
const { runDuePushes } = require('../utils/pushScheduler');

const PUSH_TYPE_SET = new Set(PUSH_TYPE_KEYS);

// ── Public: VAPID public key ───────────────────────────────────────────
router.get('/vapid-public-key', (req, res) => {
  const key = process.env.VAPID_PUBLIC_KEY;
  if (!key) return res.status(503).json({ error: 'Push notifications are not configured yet.' });
  res.json({ publicKey: key });
});

// ── Subscribe / unsubscribe ────────────────────────────────────────────
router.post('/subscribe', authenticateToken, async (req, res) => {
  try {
    const { endpoint, keys, userAgent } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') return res.status(400).json({ error: 'Missing subscription data' });
    if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
      return res.status(400).json({ error: 'Missing subscription keys' });
    }
    await PushSubscription.findOneAndUpdate(
      { userId: req.user.id, endpoint },
      { $set: { userId: req.user.id, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 500) : '', createdAt: Date.now() } },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function handleUnsubscribe(req, res) {
  try {
    const { endpoint } = req.body || {};
    if (endpoint) {
      await PushSubscription.deleteOne({ userId: req.user.id, endpoint });
    } else {
      await PushSubscription.deleteMany({ userId: req.user.id });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
router.post('/unsubscribe', authenticateToken, handleUnsubscribe);
router.delete('/unsubscribe', authenticateToken, handleUnsubscribe);

// ── Test push to the caller's own subscriptions ────────────────────────
router.post('/test', authenticateToken, async (req, res) => {
  try {
    const r = await sendTestPush(req.user.id);
    res.json({ success: (r.sent || 0) > 0, sent: r.sent || 0, failed: r.failed || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Prefs ──────────────────────────────────────────────────────────────
function prefsResponse(user) {
  const resolved = resolvePushPrefs(user);
  const qh = (user && user.pushQuietHours) || {};
  return {
    master: resolved.master,
    types: resolved.types,
    quietHours: {
      enabled: qh.enabled !== false,
      start: typeof qh.start === 'string' ? qh.start : DEFAULT_QUIET_HOURS.start,
      end: typeof qh.end === 'string' ? qh.end : DEFAULT_QUIET_HOURS.end,
    },
  };
}

router.get('/prefs', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(prefsResponse(user));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function isHHMM(v) {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

router.patch('/prefs', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const updates = {};
    if (body.master !== undefined) {
      if (typeof body.master !== 'boolean') return res.status(400).json({ error: 'master must be a boolean.' });
      updates['pushPrefs.master'] = body.master;
    }
    if (body.types !== undefined) {
      if (!body.types || typeof body.types !== 'object' || Array.isArray(body.types)) {
        return res.status(400).json({ error: 'types must be an object.' });
      }
      for (const [key, value] of Object.entries(body.types)) {
        if (!PUSH_TYPE_SET.has(key)) return res.status(400).json({ error: `Unknown push type: ${key}` });
        if (typeof value !== 'boolean') return res.status(400).json({ error: `types.${key} must be a boolean.` });
        updates[`pushPrefs.types.${key}`] = value;
      }
    }
    if (body.quietHours !== undefined) {
      if (!body.quietHours || typeof body.quietHours !== 'object' || Array.isArray(body.quietHours)) {
        return res.status(400).json({ error: 'quietHours must be an object.' });
      }
      if (body.quietHours.enabled !== undefined) {
        if (typeof body.quietHours.enabled !== 'boolean') return res.status(400).json({ error: 'quietHours.enabled must be a boolean.' });
        updates['pushQuietHours.enabled'] = body.quietHours.enabled;
      }
      for (const k of ['start', 'end']) {
        if (body.quietHours[k] !== undefined) {
          if (!isHHMM(body.quietHours[k])) return res.status(400).json({ error: `quietHours.${k} must be HH:MM (24h).` });
          updates[`pushQuietHours.${k}`] = body.quietHours[k];
        }
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: updates },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json(prefsResponse(updated));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── List my subscriptions ──────────────────────────────────────────────
router.get('/subscriptions', authenticateToken, async (req, res) => {
  try {
    const subs = await PushSubscription.find({ userId: req.user.id }).lean();
    res.json({
      subscriptions: (subs || []).map((s) => ({
        endpoint: s.endpoint,
        userAgent: s.userAgent || '',
        createdAt: s.createdAt || 0,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Scheduled runs (external cron) ─────────────────────────────────────
// Admin JWT, OR header `x-push-cron-secret` matching PUSH_CRON_SECRET.
// When PUSH_CRON_SECRET is unset, admin JWT is the only way in.
// Body { job?: string } runs one job immediately; otherwise every job
// whose Dhaka time window is due runs (same logic as the 60s interval).
function adminOrCronSecret(req, res, next) {
  const secret = process.env.PUSH_CRON_SECRET;
  const header = req.headers && req.headers['x-push-cron-secret'];
  if (secret && header && header === secret) return next();
  return authenticateToken(req, res, () => requireAdmin(req, res, next));
}

router.post('/run-scheduled', adminOrCronSecret, async (req, res) => {
  try {
    const job = req.body && typeof req.body.job === 'string' ? req.body.job : null;
    const out = await runDuePushes(Date.now(), job ? { forceJobs: [job] } : {});
    res.json({ success: true, ran: out.ran || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Maintenance broadcast (admin, immediate) ───────────────────────────
// Respects quiet hours per user like every other push — no bypass.
router.post('/maintenance', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title, body, url } = req.body || {};
    if (!body || typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ error: 'body is required.' });
    }
    const r = await sendPushToAllUsers('maintenance', {
      title: (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 120) : 'FriendsBD maintenance',
      body: body.trim().slice(0, 500),
      url: (typeof url === 'string' && url) ? url.slice(0, 500) : '/',
      tag: `friendsbd:maintenance:${Date.now()}`,
    });
    res.json({ success: true, sent: r.sent || 0, failed: r.failed || 0, recipients: r.recipients || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
