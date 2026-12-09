const mongoose = require('mongoose');

// ── Banned devices (fake-ID detection, 2026-12-09) ───────────────────
// A banned deviceId is rejected at BOTH signup and login with 403
// {error: 'This device is banned.'}. deviceId is the client-supplied
// identifier (req.body.deviceId, sanitized, ≤128 chars) — the same value
// recorded in User.deviceFingerprints. Admin-only management via
// GET/POST/DELETE /api/admin/banned-devices.
const bannedDeviceSchema = new mongoose.Schema({
  deviceId: { type: String, required: true, unique: true },
  reason: String,
  bannedBy: String, // admin user `id` who banned the device
  bannedAt: { type: Number, default: () => Date.now() },
});

module.exports = mongoose.model('BannedDevice', bannedDeviceSchema);
