// ── Banned devices (fake-ID detection, 2026-12-09) ───────────────────
// Admin-only management of the device ban list. A banned deviceId is
// rejected at BOTH signup and login with 403 'This device is banned.'
// (server/routes/auth.js). Mounted at /api/admin/banned-devices.
const express = require('express');
const router = express.Router();
const BannedDevice = require('../models/BannedDevice');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');
const { sanitizeDeviceId } = require('../utils/fakeId');

// GET /api/admin/banned-devices — list all banned devices, newest first.
router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const list = await BannedDevice.find({}).sort({ bannedAt: -1 }).lean();
    res.json(list.map((d) => ({
      deviceId: d.deviceId,
      reason: d.reason || '',
      bannedBy: d.bannedBy || '',
      bannedAt: d.bannedAt,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/banned-devices {deviceId, reason} — ban a device.
// Upserts: re-banning updates the reason / banner / timestamp.
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const deviceId = sanitizeDeviceId(req.body.deviceId);
    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId is required.' });
    }
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    const doc = await BannedDevice.findOneAndUpdate(
      { deviceId },
      { $set: { deviceId, reason, bannedBy: req.user.id, bannedAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Ban Device',
      targetId: deviceId,
      targetType: 'device',
      details: reason,
    });
    res.json({ deviceId: doc.deviceId, reason: doc.reason || '', bannedBy: doc.bannedBy || '', bannedAt: doc.bannedAt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/admin/banned-devices/:deviceId — unban a device.
router.delete('/:deviceId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const deviceId = sanitizeDeviceId(req.params.deviceId);
    if (!deviceId) {
      return res.status(400).json({ error: 'deviceId is required.' });
    }
    const removed = await BannedDevice.findOneAndDelete({ deviceId }).lean();
    if (!removed) return res.status(404).json({ error: 'Device not found.' });
    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Unban Device',
      targetId: deviceId,
      targetType: 'device',
      details: removed.reason || '',
    });
    res.json({ ok: true, deviceId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
