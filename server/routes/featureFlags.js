// Feature flags (Elite Member Tools, Phase 4: SOCIAL — early access).
// Minimal server-side flag store (server/models/FeatureFlag.js):
//   key, label, description, enabledForElite, enabledForAll.
// Visibility rule (one place — `flagVisibleTo` — used by this route AND
// by the gated endpoints that read flags directly, e.g. the Elite
// Lounge): a flag is visible to everyone when enabledForAll is true,
// to active Elite members when enabledForElite is true, and to nobody
// otherwise. Staff/admins see every flag with its raw switches (for a
// future Admin Panel UI); everyone else only sees the flags visible to
// them, with a plain `visible: true`.
//
// Shipped flags (auto-seeded on first read, never overwritten):
//   elite-lounge — the Elite Lounge itself. Elite-only early access
//     (enabledForElite: true, enabledForAll: false). The Lounge
//     endpoint (GET /api/rooms/elite-lounge) enforces the same flag,
//     so the mechanism is proven, not dead code.
const express = require('express');
const router = express.Router();
const FeatureFlag = require('../models/FeatureFlag');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const { isPremiumActive, isStaffUser } = require('../utils/membership');

const KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

// Flags that exist from the first read. A missing flag doc means "use
// the default" — the Lounge default is Elite-only early access.
const DEFAULT_FLAGS = [
  {
    key: 'elite-lounge',
    label: 'Elite Lounge',
    description: 'The private Elite-only chat room — Elite members get it first.',
    enabledForElite: true,
    enabledForAll: false,
  },
];

function flagVisibleTo(flag, user) {
  if (!flag) return false;
  if (flag.enabledForAll === true) return true;
  if (flag.enabledForElite === true && isPremiumActive(user)) return true;
  return false;
}

// Seed the shipped defaults (insert-only: an admin-edited flag is never
// overwritten by a later read).
async function ensureDefaults() {
  for (const d of DEFAULT_FLAGS) {
    await FeatureFlag.findOneAndUpdate(
      { key: d.key },
      { $setOnInsert: { ...d, updatedAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }
}

function publicFlag(flag) {
  return {
    key: flag.key,
    label: flag.label || '',
    description: flag.description || '',
    visible: true,
  };
}

// GET /api/feature-flags — flags visible to the caller. Staff see every
// flag with its raw switches; everyone else sees only their visible
// flags (each with visible: true).
router.get('/', authenticateToken, async (req, res) => {
  try {
    await ensureDefaults();
    const me = await User.findOne({ id: req.user.id }).lean();
    const flags = await FeatureFlag.find({}).sort({ key: 1 }).lean();
    if (isStaffUser(me)) {
      return res.json({ flags: flags.map((f) => ({ ...f, visible: flagVisibleTo(f, me) })) });
    }
    res.json({ flags: flags.filter((f) => flagVisibleTo(f, me)).map(publicFlag) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/feature-flags/:key — visibility of one flag for the caller.
router.get('/:key', authenticateToken, async (req, res) => {
  try {
    await ensureDefaults();
    const flag = await FeatureFlag.findOne({ key: req.params.key }).lean();
    if (!flag) return res.status(404).json({ error: 'Feature flag not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const visible = flagVisibleTo(flag, me);
    if (isStaffUser(me)) return res.json({ ...flag, visible });
    res.json({ key: flag.key, label: flag.label || '', description: flag.description || '', visible });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/feature-flags — admin only: create (or replace) a flag.
// { key, label?, description?, enabledForElite?, enabledForAll? }
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { key, label, description, enabledForElite, enabledForAll } = req.body || {};
    if (!key || typeof key !== 'string' || !KEY_RE.test(key)) {
      return res.status(400).json({ error: 'key is required (lowercase letters, digits and dashes).' });
    }
    const flag = await FeatureFlag.findOneAndUpdate(
      { key },
      {
        $set: {
          key,
          label: typeof label === 'string' ? label.slice(0, 200) : '',
          description: typeof description === 'string' ? description.slice(0, 1000) : '',
          enabledForElite: enabledForElite === true,
          enabledForAll: enabledForAll === true,
          updatedBy: req.user.id,
          updatedAt: Date.now(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, flag });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/feature-flags/:key — admin only: flip one or both switches.
router.patch('/:key', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const set = {};
    if (req.body && req.body.enabledForElite !== undefined) set.enabledForElite = req.body.enabledForElite === true;
    if (req.body && req.body.enabledForAll !== undefined) set.enabledForAll = req.body.enabledForAll === true;
    if (req.body && typeof req.body.label === 'string') set.label = req.body.label.slice(0, 200);
    if (req.body && typeof req.body.description === 'string') set.description = req.body.description.slice(0, 1000);
    if (!Object.keys(set).length) return res.status(400).json({ error: 'Nothing to update.' });
    set.updatedBy = req.user.id;
    set.updatedAt = Date.now();
    const flag = await FeatureFlag.findOneAndUpdate(
      { key: req.params.key },
      { $set: set },
      { new: true }
    ).lean();
    if (!flag) return res.status(404).json({ error: 'Feature flag not found.' });
    res.json({ success: true, flag });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.DEFAULT_FLAGS = DEFAULT_FLAGS;
module.exports.flagVisibleTo = flagVisibleTo;
