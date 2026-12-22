// Staff PIN gate endpoints (2026-12-22) — mounted at /api/staff-pin.
//
//   GET  /status            staff: own PIN state + whether this request
//                           already carries a valid unlock. No PIN needed
//                           (this is how the gate screen knows what to show).
//   POST /verify            staff: prove PIN → mint unlock token.
//   POST /bootstrap         admin with NO PIN yet: set own first PIN
//                           (the day-one path so admins are never locked
//                           out). Refused once a PIN exists.
//   POST /change            staff: change own PIN (old PIN required,
//                           wrong old PIN counts toward the lockout).
//   POST /lock              staff: revoke unlock tokens server-side.
//   GET  /staff             PIN-unlocked admin: staff list + PIN state
//                           (hasPin/locked only — never the hash).
//   POST /staff/:userId     PIN-unlocked admin: set/reset a staff
//                           member's PIN (initial set + forgotten reset).
//
// Moderators cannot set their own first PIN and cannot set/reset
// anyone else's — an admin sets the initial PIN, the member can then
// change it with the old PIN. Raw PINs are never stored, returned or
// logged; only bcrypt hashes live on the User doc (utils/staffPin.js).
// Every successful set/reset/change also notifies the affected staff
// member (Chatgirl inbox message with an Ask Admin button +
// notification, PIN never included — utils/staffPinNotify.js).
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireAdminRoleOnly, logAdminAction } = require('../middleware/admin');
const { notifyStaffPinEvent } = require('../utils/staffPinNotify');
const {
  isValidPin,
  isStaff,
  pinState,
  issueUnlockToken,
  checkStaffPinUnlock,
  setStaffPin,
  verifyStaffPin,
  revokeStaffPinUnlock,
} = require('../utils/staffPin');

// PIN guessing is already capped by the 5-attempt/15-min lock on the
// account; this IP limiter is a second, coarser brake.
const pinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Too many PIN attempts. Please try again later.' },
});

async function loadStaff(req, res) {
  const user = await User.findOne({ id: req.user.id }).lean();
  if (!isStaff(user)) {
    res.status(403).json({ error: 'Admin or moderator access required.' });
    return null;
  }
  return user;
}

function statusPayload(req, user) {
  const state = pinState(user);
  return {
    role: user.role,
    hasPin: state.hasPin,
    locked: state.lockUntil > Date.now(),
    lockUntil: state.lockUntil > Date.now() ? state.lockUntil : null,
    // True when this very request carries a valid unlock token, so the
    // gate screen can render the tools without asking again.
    unlocked: checkStaffPinUnlock(req, user).ok,
    // An admin with no PIN may bootstrap their own first PIN; a
    // moderator with no PIN must ask an admin.
    canBootstrap: user.role === 'admin' && !state.hasPin,
  };
}

function pinError(res, result) {
  if (result.code === 'STAFF_PIN_NOT_SET') {
    return res.status(403).json({
      error: 'No Staff PIN has been set for your account yet. Ask an admin to set your PIN.',
      code: result.code,
    });
  }
  if (result.code === 'STAFF_PIN_LOCKED') {
    return res.status(403).json({
      error: 'Too many wrong PIN attempts. Staff PIN is locked for 15 minutes.',
      code: result.code,
      lockUntil: result.lockUntil,
      attemptsLeft: 0,
    });
  }
  return res.status(401).json({
    error: `Wrong PIN. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? '' : 's'} left before a 15-minute lock.`,
    code: result.code,
    attemptsLeft: result.attemptsLeft,
  });
}

router.get('/status', authenticateToken, async (req, res) => {
  try {
    const user = await loadStaff(req, res);
    if (!user) return;
    res.json(statusPayload(req, user));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/verify', pinLimiter, authenticateToken, async (req, res) => {
  try {
    const user = await loadStaff(req, res);
    if (!user) return;
    const { pin } = req.body || {};
    if (!isValidPin(pin)) {
      return res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
    }
    const result = await verifyStaffPin(user, pin);
    if (!result.ok) return pinError(res, result);
    const { unlockToken, expiresInSeconds } = issueUnlockToken(req, result.user);
    res.json({ success: true, unlockToken, expiresInSeconds, ...statusPayload(req, result.user), unlocked: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bootstrap: an admin who has no PIN yet sets their own first PIN after
// normal login, then unlocks with it. requireAdminRoleOnly (no PIN
// gate) is safe here ONLY because the handler refuses when a PIN
// already exists — after day one this endpoint can never change a PIN.
router.post('/bootstrap', pinLimiter, authenticateToken, requireAdminRoleOnly, async (req, res) => {
  try {
    const { pin } = req.body || {};
    if (!isValidPin(pin)) {
      return res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
    }
    if (pinState(req.adminUser).hasPin) {
      return res.status(409).json({
        error: 'You already have a Staff PIN. Enter it to unlock, or change it with your old PIN.',
        code: 'STAFF_PIN_ALREADY_SET',
      });
    }
    const updated = await setStaffPin(req.user.id, pin, req.user.id);
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser.name || req.adminUser.username || 'Admin',
      action: 'Staff PIN Set (bootstrap)',
      targetId: req.user.id,
      targetType: 'user',
      details: 'Admin set their own first Staff PIN',
    });
    // Chatgirl inbox message + notification (never contains the PIN).
    await notifyStaffPinEvent(req.user.id, 'set');
    // Setting the first PIN also unlocks this session — no need to
    // immediately re-type the PIN just created.
    const { unlockToken, expiresInSeconds } = issueUnlockToken(req, updated);
    res.json({ success: true, unlockToken, expiresInSeconds, ...statusPayload(req, updated), unlocked: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Change own PIN: old PIN proof required (and rate-limited by the same
// lockout as verify). On success every old unlock token dies (version
// bump in setStaffPin) and a fresh one is minted for this session.
router.post('/change', pinLimiter, authenticateToken, async (req, res) => {
  try {
    const user = await loadStaff(req, res);
    if (!user) return;
    const { oldPin, newPin } = req.body || {};
    if (!isValidPin(oldPin) || !isValidPin(newPin)) {
      return res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
    }
    if (oldPin === newPin) {
      return res.status(400).json({ error: 'New PIN must be different from your old PIN.' });
    }
    const result = await verifyStaffPin(user, oldPin);
    if (!result.ok) return pinError(res, result);
    const updated = await setStaffPin(req.user.id, newPin, req.user.id);
    await logAdminAction({
      byId: req.user.id,
      byName: user.name || user.username || 'Staff',
      action: 'Staff PIN Changed',
      targetId: req.user.id,
      targetType: 'user',
      details: 'Staff member changed their own Staff PIN',
    });
    // Chatgirl inbox message + notification (never contains the PIN) —
    // also the "wasn't me" alarm if someone else changed it.
    await notifyStaffPinEvent(req.user.id, 'change');
    const { unlockToken, expiresInSeconds } = issueUnlockToken(req, updated);
    res.json({ success: true, unlockToken, expiresInSeconds, ...statusPayload(req, updated), unlocked: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Explicit lock: revoke unlock tokens server-side (version bump), so
// even a copied token stops working. The client also drops its copy.
router.post('/lock', authenticateToken, async (req, res) => {
  try {
    const user = await loadStaff(req, res);
    if (!user) return;
    await revokeStaffPinUnlock(req.user.id);
    res.json({ success: true, unlocked: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin PIN management. requireAdmin includes the PIN gate, so an
// admin must have unlocked with their own PIN before touching anyone
// else's — a hijacked login session alone cannot reset PINs.
router.get('/staff', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const rows = await User.find({ role: { $in: ['admin', 'moderator'] } })
      .sort({ role: 1, username: 1 })
      .lean();
    res.json({
      staff: rows.map((u) => {
        const state = pinState(u);
        return {
          id: u.id,
          name: u.name || u.username || '',
          username: u.username || '',
          avatar: u.avatar || '',
          role: u.role,
          hasPin: state.hasPin,
          locked: state.lockUntil > Date.now(),
          lockUntil: state.lockUntil > Date.now() ? state.lockUntil : null,
          pinUpdatedAt: state.updatedAt,
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/staff/:userId', pinLimiter, authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { pin } = req.body || {};
    if (!isValidPin(pin)) {
      return res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
    }
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (!isStaff(target)) {
      return res.status(400).json({ error: 'Staff PIN can only be set for admins and moderators.' });
    }
    const hadPin = pinState(target).hasPin;
    await setStaffPin(target.id, pin, req.user.id);
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser.name || req.adminUser.username || 'Admin',
      action: hadPin ? 'Staff PIN Reset' : 'Staff PIN Set',
      targetId: target.id,
      targetType: 'user',
      details: `Admin ${hadPin ? 'reset' : 'set'} the Staff PIN for @${target.username || target.id}`,
    });
    // Chatgirl inbox message (with Ask Admin button) + notification to
    // the affected staff member only — never contains the PIN. Sent
    // even when an admin resets their own PIN here, as an audit trail.
    await notifyStaffPinEvent(target.id, hadPin ? 'reset' : 'set');
    // If the admin reset their OWN PIN here, their old unlock token is
    // now invalid (version bump) — mint a fresh one so they are not
    // thrown out of the panel mid-task. They already proved the old
    // PIN to get here (requireAdmin PIN gate).
    let extra = {};
    if (target.id === req.user.id) {
      const fresh = await User.findOne({ id: req.user.id }).lean();
      extra = issueUnlockToken(req, fresh);
    }
    res.json({ success: true, userId: target.id, hasPin: true, reset: hadPin, ...extra });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
