// Staff PIN gate (2026-12-22).
//
// Admin/Moderator Tools require a second factor: a 4-6 digit PIN that
// only the staff member knows, on top of the normal login JWT. This
// module is the single server-side authority for that PIN:
//
//   • The PIN itself is NEVER stored or logged — only a bcrypt hash on
//     the User doc (`staffPin.hash`), stripped from every user payload
//     (see the SENSITIVE_FIELDS lists in routes/auth.js + routes/users.js).
//   • 5 wrong attempts lock PIN entry for 15 minutes (server-enforced,
//     counted on the User doc, shared by verify + change-own so the
//     change endpoint cannot be used to brute-force around the lock).
//   • A correct PIN mints a short-lived unlock token (JWT, 60 minutes,
//     header `x-staff-pin-unlock`). The token is bound to the user, to
//     the PIN version (`pv`), to the session tokenVersion (`tv`), and
//     to a hash of the exact login JWT it was minted under — so logout,
//     a fresh login, a password change/reset, a ban, a role change, a
//     PIN change/reset, or an explicit lock all invalidate it. There is
//     no server-side session table to keep in sync: bumping
//     `staffPin.version` (lock/change/reset) or `tokenVersion`
//     (logout/password/role) revokes every outstanding unlock token.
//
// Enforcement lives in middleware/admin.js: requireAdmin /
// requireAdminOrMod / requirePermission / requireModTool all call
// checkStaffPinUnlock() AFTER their role/permission check, so a
// moderator without a tool still gets the same permission-hidden 403
// as before (the PIN state of an unassigned tool is never revealed),
// and every admin/mod tool API is gated — not just the UI.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { JWT_SECRET } = require('../middleware/auth');

const PIN_RE = /^[0-9]{4,6}$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
const UNLOCK_TTL_SECONDS = 60 * 60; // 60 minutes — matches the 1h login JWT
const UNLOCK_HEADER = 'x-staff-pin-unlock';
const SALT_ROUNDS = 12;

function isValidPin(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

function isStaff(user) {
  return !!user && (user.role === 'admin' || user.role === 'moderator');
}

function pinState(user) {
  const sp = (user && user.staffPin) || {};
  return {
    hasPin: typeof sp.hash === 'string' && sp.hash.length > 0,
    failedAttempts: Number(sp.failedAttempts) || 0,
    lockUntil: Number(sp.lockUntil) || 0,
    version: Number(sp.version) || 0,
    updatedAt: Number(sp.updatedAt) || null,
    updatedBy: sp.updatedBy || null,
  };
}

function isLocked(user, now = Date.now()) {
  return pinState(user).lockUntil > now;
}

function bearerToken(req) {
  const header = req && req.headers && req.headers['authorization'];
  return header && header.startsWith('Bearer ') ? header.slice(7) : '';
}

function authTokenHash(req) {
  const token = bearerToken(req);
  if (!token) return '';
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
}

// Mint the unlock token for a user who just proved their PIN. `user`
// must be the fresh DB record (its staffPin.version + tokenVersion are
// baked into the token, so any later bump revokes it).
function issueUnlockToken(req, user) {
  const token = jwt.sign(
    {
      id: user.id,
      purpose: 'staff-pin-unlock',
      pv: pinState(user).version,
      tv: user.tokenVersion ?? 0,
      ah: authTokenHash(req),
    },
    JWT_SECRET,
    { expiresIn: UNLOCK_TTL_SECONDS }
  );
  return { unlockToken: token, expiresInSeconds: UNLOCK_TTL_SECONDS };
}

// Pure check used by the admin middleware: does this request carry a
// valid PIN unlock for this (already role/permission-verified) DB user?
// Returns { ok: true } or { ok: false, status, code, error, ... }.
function checkStaffPinUnlock(req, user) {
  const state = pinState(user);
  if (!state.hasPin) {
    return {
      ok: false,
      status: 403,
      code: 'STAFF_PIN_NOT_SET',
      error: user && user.role === 'admin'
        ? 'Set your Staff PIN first: open Admin Tools and create your PIN.'
        : 'No Staff PIN has been set for your account yet. Ask an admin to set your PIN.',
    };
  }
  if (state.lockUntil > Date.now()) {
    return {
      ok: false,
      status: 403,
      code: 'STAFF_PIN_LOCKED',
      error: 'Staff PIN is temporarily locked after too many wrong attempts. Please try again later.',
      lockUntil: state.lockUntil,
    };
  }
  const unlock = req && req.headers && req.headers[UNLOCK_HEADER];
  if (!unlock || typeof unlock !== 'string') {
    return {
      ok: false,
      status: 403,
      code: 'STAFF_PIN_REQUIRED',
      error: 'Enter your Staff PIN to use Admin / Moderator Tools.',
    };
  }
  let decoded;
  try {
    decoded = jwt.verify(unlock, JWT_SECRET);
  } catch (_) {
    return {
      ok: false,
      status: 403,
      code: 'STAFF_PIN_REQUIRED',
      error: 'Your Staff PIN unlock has expired. Enter your PIN again.',
    };
  }
  if (
    !decoded ||
    decoded.purpose !== 'staff-pin-unlock' ||
    decoded.id !== user.id ||
    (decoded.pv ?? 0) !== state.version ||
    (decoded.tv ?? 0) !== (user.tokenVersion ?? 0) ||
    decoded.ah !== authTokenHash(req)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'STAFF_PIN_REQUIRED',
      error: 'Enter your Staff PIN to use Admin / Moderator Tools.',
    };
  }
  return { ok: true };
}

// Standalone middleware form (for routes whose guard is a local copy):
// loads the DB user, requires staff role, then a valid PIN unlock.
// Role/permission-specific guards should call checkStaffPinUnlock()
// directly after their own check instead, to preserve their messages.
async function requireStaffPin(req, res, next) {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!isStaff(user)) {
      return res.status(403).json({ error: 'Admin or moderator access required.' });
    }
    const check = checkStaffPinUnlock(req, user);
    if (!check.ok) {
      return res.status(check.status).json({ error: check.error, code: check.code, lockUntil: check.lockUntil });
    }
    req.adminUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Set/replace a user's PIN hash. Always bumps staffPin.version so any
// unlock token minted under the old PIN dies immediately, and clears
// the failed-attempt counter + lock (an admin reset is also the
// forgotten-PIN recovery path). Returns the fresh user record.
async function setStaffPin(userId, pin, updatedBy) {
  const hash = await bcrypt.hash(pin, SALT_ROUNDS);
  const current = await User.findOne({ id: userId }).select('staffPin').lean();
  const nextVersion = pinState(current).version + 1;
  return User.findOneAndUpdate(
    { id: userId },
    {
      $set: {
        'staffPin.hash': hash,
        'staffPin.failedAttempts': 0,
        'staffPin.lockUntil': 0,
        'staffPin.version': nextVersion,
        'staffPin.updatedAt': Date.now(),
        'staffPin.updatedBy': updatedBy || '',
      },
    },
    { new: true }
  ).lean();
}

// Verify a PIN guess against the stored hash, applying the lockout.
// Shared by POST /staff-pin/verify and POST /staff-pin/change (old PIN)
// so neither endpoint can be used to guess around the other.
// Returns one of:
//   { ok: true, user }                       — correct, counter reset
//   { ok: false, code: 'STAFF_PIN_NOT_SET' }
//   { ok: false, code: 'STAFF_PIN_LOCKED', lockUntil }
//   { ok: false, code: 'STAFF_PIN_WRONG', attemptsLeft, lockUntil? }
async function verifyStaffPin(user, pin) {
  const state = pinState(user);
  if (!state.hasPin) return { ok: false, code: 'STAFF_PIN_NOT_SET' };
  const now = Date.now();
  if (state.lockUntil > now) {
    return { ok: false, code: 'STAFF_PIN_LOCKED', lockUntil: state.lockUntil };
  }
  // An expired lock resets the counter before this attempt is judged,
  // so the member gets a fresh set of attempts after the 15 minutes.
  if (state.lockUntil && state.lockUntil <= now && state.failedAttempts > 0) {
    await User.findOneAndUpdate(
      { id: user.id },
      { $set: { 'staffPin.failedAttempts': 0, 'staffPin.lockUntil': 0 } }
    );
    state.failedAttempts = 0;
    state.lockUntil = 0;
  }
  const match = await bcrypt.compare(pin, user.staffPin.hash);
  if (match) {
    const fresh = await User.findOneAndUpdate(
      { id: user.id },
      { $set: { 'staffPin.failedAttempts': 0, 'staffPin.lockUntil': 0 } },
      { new: true }
    ).lean();
    return { ok: true, user: fresh || user };
  }
  // Atomic increment: concurrent guesses cannot lose a count.
  const updated = await User.findOneAndUpdate(
    { id: user.id },
    { $inc: { 'staffPin.failedAttempts': 1 } },
    { new: true }
  ).lean();
  const attempts = pinState(updated).failedAttempts;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const lockUntil = Date.now() + LOCK_MS;
    await User.findOneAndUpdate(
      { id: user.id },
      { $set: { 'staffPin.lockUntil': lockUntil } }
    );
    return { ok: false, code: 'STAFF_PIN_LOCKED', lockUntil, attemptsLeft: 0 };
  }
  return { ok: false, code: 'STAFF_PIN_WRONG', attemptsLeft: MAX_FAILED_ATTEMPTS - attempts };
}

// Invalidate every outstanding unlock token for a user without changing
// the PIN (explicit Lock, and logout). Bumping the version is enough:
// checkStaffPinUnlock compares the token's `pv` against the DB.
async function revokeStaffPinUnlock(userId) {
  await User.findOneAndUpdate(
    { id: userId, 'staffPin.hash': { $exists: true, $ne: '' } },
    { $inc: { 'staffPin.version': 1 } }
  );
}

module.exports = {
  PIN_RE,
  MAX_FAILED_ATTEMPTS,
  LOCK_MS,
  UNLOCK_TTL_SECONDS,
  UNLOCK_HEADER,
  isValidPin,
  isStaff,
  pinState,
  isLocked,
  issueUnlockToken,
  checkStaffPinUnlock,
  requireStaffPin,
  setStaffPin,
  verifyStaffPin,
  revokeStaffPinUnlock,
};
