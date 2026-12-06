// Weekly digest (site-features build, 2026-12-06).
// GET /api/digest (admin) computes live for the current week;
// GET /api/digest/latest returns the stored snapshot (written once per
// week by the shared due-runner). computeDigest() lives in
// server/utils/digest.js — one implementation, shared with the due-runner.
const express = require('express');
const router = express.Router();
const Digest = require('../models/Digest');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const { computeDigest, weekStartDhaka } = require('../utils/digest');

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    res.json(await computeDigest());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/latest', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const weekStart = weekStartDhaka();
    let snap = await Digest.findOne({ id: `digest_${weekStart}` }).lean();
    if (!snap) {
      const data = await computeDigest();
      snap = { id: `digest_${weekStart}`, weekStart, data, createdAt: Date.now() };
    }
    res.json(snap.data || snap);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.computeDigest = computeDigest;
module.exports.weekStartDhaka = weekStartDhaka;
