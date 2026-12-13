// Username change (site-features build, 2026-12-06).
// POST /api/username-change {newUsername} — 500 points, max 1/month,
// unique, format 3–20 chars alnum+_. Atomic: the deduction, the
// rename, the monthly stamp and the old-name history happen in ONE
// conditional update. The old username is kept in previousUsernames[].
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { logAdminAction } = require('../middleware/admin');
const { isValidUsername, containsRestrictedWord, USERNAME_RE } = require('../utils/validation');
const { goldDiscountedPrice } = require('../utils/verifiedTick');

const USERNAME_CHANGE_COST = 500;
const MONTH_MS = 30 * 24 * 3600 * 1000;

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { newUsername } = req.body || {};
    if (!newUsername || typeof newUsername !== 'string') {
      return res.status(400).json({ error: 'newUsername is required.' });
    }
    const name = newUsername.trim();
    if (!isValidUsername(name)) {
      return res.status(400).json({ error: 'Username must be 3–20 characters, letters, numbers and underscore only.' });
    }
    const lower = name.toLowerCase();
    if (containsRestrictedWord(lower)) {
      return res.status(400).json({ error: "You cannot use restricted words like admin, moderator, staff, or the founder's name." });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if ((me.username || '').toLowerCase() === lower) {
      return res.status(400).json({ error: 'That is already your username.' });
    }
    const clash = await User.findOne({ username: lower }).lean();
    if (clash) return res.status(409).json({ error: 'This Username is already taken! Please choose another one.' });
    const monthAgo = Date.now() - MONTH_MS;
    const chargedPoints = goldDiscountedPrice(USERNAME_CHANGE_COST, me);
    const updated = await User.findOneAndUpdate(
      {
        id: req.user.id,
        points: { $gte: chargedPoints },
        $or: [{ usernameChangedAt: null }, { usernameChangedAt: { $lt: monthAgo } }, { usernameChangedAt: { $exists: false } }],
      },
      {
        $inc: { points: -chargedPoints },
        $set: { username: lower, usernameChangedAt: Date.now() },
        $push: { previousUsernames: me.username || '' },
      },
      { new: true }
    ).lean();
    if (!updated) {
      const fresh = await User.findOne({ id: req.user.id }).lean();
      if (fresh && (fresh.points || 0) < chargedPoints) {
        return res.status(400).json({ error: `Not enough points to change your username (${chargedPoints} points).` });
      }
      return res.status(409).json({ error: 'Username can only be changed once a month.' });
    }
    await logAdminAction({
      byId: req.user.id, byName: updated.name || updated.username || 'User',
      action: 'Username Changed', targetId: req.user.id, targetType: 'user',
      details: `${me.username} -> ${lower} (-${chargedPoints} points)`,
    });
    res.json({ success: true, username: lower, previousUsername: me.username, points: updated.points, chargedCost: chargedPoints, listCost: USERNAME_CHANGE_COST });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.USERNAME_RE = USERNAME_RE;
