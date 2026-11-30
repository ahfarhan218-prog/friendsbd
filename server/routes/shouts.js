const express = require('express');
const router = express.Router();
const Shout = require('../models/Shout');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// Fields a client may set on a shout. userId / user / username / avatar are
// server-derived from the token; userReactions is managed by PATCH /:id/react.
const SHOUT_FIELDS = ['id', 'displayId', 'content', 'time', 'timestamp', 'replies', 'isPremium', 'isQuiz'];
// Privilege flags: only admins may pin/close a shout or set its pin expiry.
const SHOUT_ADMIN_FIELDS = ['isPinned', 'isClosed', 'pinExpiry'];

// GET shouts (latest 50, ordered by timestamp desc)
router.get('/', async (req, res) => {
  try {
    const shouts = await Shout.find({}).sort({ timestamp: -1 }).limit(50).lean();
    res.json(shouts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create/upsert shout
// This endpoint doubles as the general shout-update path: the client re-POSTs
// a whole shout to edit it, to append a reply, and (admins) to pin/close it.
// So identity rules differ for create vs update:
//  - New shout: author is the token holder; pin/close flags are forced off
//    for non-admins; +2 points are awarded (see M7 reset fix below).
//  - Existing shout, owner or admin: full allow-listed update; the stored
//    owner is kept (a re-POST can never steal ownership).
//  - Existing shout, anyone else (e.g. replying to someone's shout): only a
//    replies-only change is accepted — content, owner, pin/close flags and
//    timestamps must be identical to the stored shout, otherwise 403.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const existing = body.id ? await Shout.findOne({ id: body.id }).lean() : null;
    const author = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = !!author && author.role === 'admin';

    if (!existing) {
      const shout = {
        ...pick(body, SHOUT_FIELDS),
        id: body.id || ('sh_' + Date.now()),
        userId: req.user.id,
        user: author?.name || author?.username || body.user || body.username || 'Unknown',
        username: author?.username || author?.name || body.username || body.user || 'unknown',
        avatar: author?.avatar || body.avatar || '',
        isPremium: !!author?.isPremium,
        isPinned: false,
        isClosed: false,
      };
      if (isAdmin) Object.assign(shout, pick(body, SHOUT_ADMIN_FIELDS));
      if (!shout.content) return res.status(400).json({ error: 'Shout content is required' });
      if (!shout.timestamp) shout.timestamp = Date.now();

      await Shout.findOneAndUpdate(
        { id: shout.id },
        { $set: shout },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // +2 points, skipping the profile-picture system shout.
      if (!shout.content?.includes('Updated their profile picture')) {
        const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
        const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
        const user = await User.findOne({ id: req.user.id }).lean();
        // M7 fix: when the reset date differs, the daily/weekly counters must
        // be ZEROED first — i.e. $set to the new increment — not $inc-ed on
        // top of last period's total (the old code $inc-ed in both branches).
        const update = { $inc: { points: 2 }, $set: {} };
        if (!user || user.lastDailyReset !== bd) {
          update.$set.lastDailyReset = bd;
          update.$set.dailyPoints = 2;
        } else {
          update.$inc.dailyPoints = 2;
        }
        if (!user || user.lastWeeklyReset !== weekKey) {
          update.$set.lastWeeklyReset = weekKey;
          update.$set.weeklyPoints = 2;
        } else {
          update.$inc.weeklyPoints = 2;
        }
        await User.findOneAndUpdate({ id: req.user.id }, update);
      }
      if (global.__socketEmitter) {
        global.__socketEmitter.emitToRoom('shouts', 'shout:updated', shout);
      }
      return res.json({ success: true });
    }

    // ── Update of an existing shout ──
    const isOwner = existing.userId === req.user.id;
    if (!isOwner && !isAdmin) {
      // Non-owner, non-admin: only appending/changing replies is allowed.
      const protectedChanged = ['content', 'userId', 'user', 'username', 'avatar', 'displayId', 'time', 'timestamp', 'isPremium', 'isQuiz', 'isPinned', 'isClosed', 'pinExpiry']
        .some(k => body[k] !== undefined && JSON.stringify(body[k]) !== JSON.stringify(existing[k]));
      if (protectedChanged) {
        return res.status(403).json({ error: 'Only the shout author or an admin can edit this shout.' });
      }
      const shout = { ...pick(body, ['replies']), id: existing.id };
      await Shout.findOneAndUpdate({ id: existing.id }, { $set: shout }, { new: true });
      if (global.__socketEmitter) {
        global.__socketEmitter.emitToRoom('shouts', 'shout:updated', { ...existing, ...shout });
      }
      return res.json({ success: true });
    }

    const shout = {
      ...pick(body, SHOUT_FIELDS),
      id: existing.id,
      // Ownership never changes via re-POST.
      userId: existing.userId,
      user: existing.user,
      username: existing.username,
      avatar: existing.avatar,
      isPremium: existing.isPremium,
    };
    if (isAdmin) Object.assign(shout, pick(body, SHOUT_ADMIN_FIELDS));
    else {
      shout.isPinned = existing.isPinned;
      shout.isClosed = existing.isClosed;
      shout.pinExpiry = existing.pinExpiry;
    }
    await Shout.findOneAndUpdate(
      { id: existing.id },
      { $set: shout },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:updated', shout);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE shout
router.delete('/:shoutId', authenticateToken, async (req, res) => {
  try {
    await Shout.findOneAndDelete({ id: req.params.shoutId });
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:deleted', req.params.shoutId);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH reaction — the reacting user is the token holder.
router.patch('/:id/react', authenticateToken, async (req, res) => {
  try {
    const { reaction } = req.body;
    const userId = req.user.id;
    if (!reaction) return res.status(400).json({ error: 'reaction required' });

    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });

    // Work with plain object (Mixed type)
    const userReactions = { ...(shout.userReactions || {}) };
    if (userReactions[userId] === reaction) {
      delete userReactions[userId]; // toggle off same reaction
    } else {
      userReactions[userId] = reaction;
    }

    // Use findOneAndUpdate — save() does not work with _id:false schema
    await Shout.findOneAndUpdate(
      { id: req.params.id },
      { $set: { userReactions } }
    );

    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:reacted', { id: req.params.id, userReactions });
    }
    res.json({ success: true, userReactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});



module.exports = router;
