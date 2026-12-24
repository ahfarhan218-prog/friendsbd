// 2FA (TOTP) — site-features build, 2026-12-06. Node crypto only
// (see utils/totp.js); backup codes are bcrypt hashes.
// Flow: POST /setup -> {secret, otpauthUrl, qrData}; POST /verify
// {code} enables 2FA and returns 10 one-time backup codes; login with
// 2FA enabled returns {twoFactorRequired:true, tempToken} and POST
// /challenge {tempToken, code} exchanges it for a full JWT (a backup
// code also works, and is consumed on use). DELETE / {code} disables.
// The pending secret is stored on the user with twoFactorEnabled=false
// until verify succeeds — it is never treated as active before then.
// (An in-memory pending store would break across restarts / serverless
// invocations, so the secret lives on the user doc, inactive.)
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const { authenticateToken, generateToken, JWT_SECRET } = require('../middleware/auth');
const { generateSecret, otpauthUrl, verifyTotp } = require('../utils/totp');
// Fake-ID detection (2026-12-09): the challenge completes the login, so
// it records the device / login history exactly like POST /auth/login
// (which returns before recording on the 2FA temp-token path).
const { sanitizeDeviceId } = require('../utils/fakeId');

function newBackupCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    codes.push(crypto.randomBytes(5).toString('hex').toUpperCase().slice(0, 8));
  }
  return codes;
}

async function hashCodes(codes) {
  const out = [];
  for (const c of codes) out.push(await bcrypt.hash(c, 10));
  return out;
}

// POST /api/2fa/setup — start enrollment. Returns the secret + otpauth
// URL; the frontend renders the QR from the URL (qrData carries the same
// otpauth URL — no QR image library is available server-side).
router.post('/setup', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (user.twoFactorEnabled) {
      return res.status(400).json({ error: 'Two-factor authentication is already enabled.' });
    }
    const secret = generateSecret();
    await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { twoFactorSecret: secret } }
    );
    const url = otpauthUrl(secret, user.email || user.username || user.id);
    res.json({ success: true, secret, otpauthUrl: url, qrData: url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/2fa/verify {code} — enables 2FA, returns backup codes.
router.post('/verify', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body || {};
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (user.twoFactorEnabled) {
      return res.status(400).json({ error: 'Two-factor authentication is already enabled.' });
    }
    if (!user.twoFactorSecret) {
      return res.status(400).json({ error: 'Call /setup first to get a secret.' });
    }
    if (!verifyTotp(user.twoFactorSecret, code)) {
      return res.status(400).json({ error: 'Invalid code. Check your authenticator app and try again.' });
    }
    const codes = newBackupCodes();
    const hashed = await hashCodes(codes);
    await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { twoFactorEnabled: true, twoFactorBackupCodes: hashed } }
    );
    res.json({ success: true, backupCodes: codes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify a TOTP code OR a one-time backup code. A used backup code is
// consumed (removed from the stored hashes). Returns true/false.
async function verifySecondFactor(user, code) {
  if (!user || typeof code !== 'string') return false;
  if (user.twoFactorSecret && verifyTotp(user.twoFactorSecret, code)) return true;
  const hashes = user.twoFactorBackupCodes || [];
  for (const h of hashes) {
    if (await bcrypt.compare(code, h)) {
      await User.findOneAndUpdate(
        { id: user.id },
        { $pull: { twoFactorBackupCodes: h } }
      );
      return true;
    }
  }
  return false;
}

// POST /api/2fa/challenge {tempToken, code} — exchange a 5-min 2FA
// temp token + second factor for a full JWT.
router.post('/challenge', async (req, res) => {
  try {
    const { tempToken, code } = req.body || {};
    if (!tempToken || typeof tempToken !== 'string' || !code || typeof code !== 'string') {
      return res.status(400).json({ error: 'tempToken and code are required.' });
    }
    let decoded;
    try {
      decoded = jwt.verify(tempToken, JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired 2FA token. Please log in again.' });
    }
    if (decoded.purpose !== '2fa' || !decoded.id) {
      return res.status(401).json({ error: 'Invalid 2FA token.' });
    }
    const user = await User.findOne({ id: decoded.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (user.isBanned) return res.status(403).json({ error: 'This account has been banned.' });
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled for this account.' });
    }
    if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ error: 'Session revoked. Please log in again.', code: 'SESSION_REVOKED' });
    }
    if (!(await verifySecondFactor(user, code))) {
      return res.status(401).json({ error: 'Invalid two-factor code.' });
    }
    // Fake-ID detection: record last login IP, the client device id
    // (most-recent first, cap 10) and the login-history entry (newest
    // first, cap 20) — the same recording POST /auth/login does on the
    // full-login path. A missing deviceId never blocks the challenge.
    const challengeDeviceId = sanitizeDeviceId(req.body.deviceId);
    const challengeNow = Date.now();
    const challengeFingerprints = [...(user.deviceFingerprints || [])];
    if (challengeDeviceId) {
      const at = challengeFingerprints.indexOf(challengeDeviceId);
      if (at !== -1) challengeFingerprints.splice(at, 1);
      challengeFingerprints.unshift(challengeDeviceId);
    }
    const challengeHistoryEntry = {
      at: challengeNow,
      ip: req.ip || '',
      device: challengeDeviceId,
      userAgent: req.headers['user-agent'] || '',
    };
    const challengeHistory = [challengeHistoryEntry, ...(user.loginHistory || [])].slice(0, 20);
    await User.findOneAndUpdate(
      { id: user.id },
      { $set: { isOnline: true, lastActiveTime: challengeNow, lastInteractionAt: challengeNow, lastLoginIp: req.ip || '', deviceFingerprints: challengeFingerprints.slice(0, 10), loginHistory: challengeHistory } }
    );
    const token = generateToken(user);
    // Admin/mod logins are written to adminLogs (same as /auth/login).
    if (user.role === 'admin' || user.role === 'moderator') {
      const AdminLog = require('../models/AdminLog');
      AdminLog.create({
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        action: 'admin_login',
        targetId: user.id,
        targetType: 'user',
        deletedBy: user.id,
        deletedByName: user.name || user.username || '',
        details: '2FA challenge',
        timestamp: Date.now(),
      }).catch((e) => console.warn('admin_login log failed (non-fatal):', e.message));
    }
    const { isPremiumActive } = require('../utils/membership');
    const safeUser = { ...user };
    for (const f of ['passwordHash', 'verificationToken', 'verificationTokenExpiry', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry', 'tokenVersion', 'twoFactorSecret', 'twoFactorBackupCodes', 'staffPin']) delete safeUser[f];
    safeUser.isPremium = isPremiumActive(user);
    safeUser.mustChangePassword = !!user.mustChangePassword;
    res.json({ success: true, user: safeUser, token, mustChangePassword: !!user.mustChangePassword });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/2fa {code} — disable 2FA (requires a current code).
router.delete('/', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body || {};
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled.' });
    }
    if (!(await verifySecondFactor(user, code))) {
      return res.status(401).json({ error: 'Invalid two-factor code.' });
    }
    await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { twoFactorEnabled: false }, $unset: { twoFactorSecret: '', twoFactorBackupCodes: '' } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/2fa/backup-codes/regenerate {code} — new set of backup codes.
router.post('/backup-codes/regenerate', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body || {};
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled.' });
    }
    if (!(await verifySecondFactor(user, code))) {
      return res.status(401).json({ error: 'Invalid two-factor code.' });
    }
    const codes = newBackupCodes();
    const hashed = await hashCodes(codes);
    await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { twoFactorBackupCodes: hashed } }
    );
    res.json({ success: true, backupCodes: codes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.verifySecondFactor = verifySecondFactor;
