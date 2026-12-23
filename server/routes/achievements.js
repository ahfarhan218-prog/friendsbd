// Real achievements (site-features build, 2026-12-06).
// The old POST /unlock trusted the CLIENT's claim ("I earned X") —
// self-asserted unlocks with no server proof. That endpoint is now
// GATED: it only unlocks when the server-side trigger for that
// achievement is actually satisfied from REAL data (shout count, quiz
// submissions, forum posts, logins, messages, duels, premium status),
// otherwise 400 {error:'not-earned'}. POST /check evaluates every
// trigger and unlocks newly-earned ones. GET /mine returns unlocked +
// progress; GET /definitions returns the server trigger list.
const express = require('express');
const router = express.Router();
const Achievement = require('../models/Achievement');
const User = require('../models/User');
const Shout = require('../models/Shout');
const { ForumThread, ForumPost } = require('../models/Forum');
const QuizSubmission = require('../models/QuizSubmission');
const Message = require('../models/Message');
const Duel = require('../models/Duel');
const { authenticateToken } = require('../middleware/auth');
const { isPremiumActive } = require('../utils/membership');

const ACHIEVEMENT_DEFS = {
  first_shout: { title: 'First Shout', description: 'Post your first shout.', icon: '📣' },
  shout_10: { title: 'Shout Regular', description: 'Post 10 shouts.', icon: '💬' },
  shout_50: { title: 'Shout Master', description: 'Post 50 shouts.', icon: '🗣️' },
  forum_veteran: { title: 'Forum Veteran', description: 'Created 5 forum topics.', icon: '💎' },
  forum_poster: { title: 'Forum Regular', description: 'Posted 20 forum replies.', icon: '📝' },
  quiz_master: { title: 'Quiz Master', description: 'Got a perfect score in a quiz.', icon: '🧠' },
  rich_kid: { title: 'Rich Kid', description: 'Earned 10,000 points.', icon: '🤑' },
  social_butterfly: { title: 'Social Butterfly', description: 'Followed 10 friends.', icon: '🦋' },
  chatty: { title: 'Chatty', description: 'Sent 50 messages.', icon: '💬' },
  first_win: { title: 'First Win', description: 'Won your first game duel.', icon: '🏆' },
  elite: { title: 'Elite', description: 'Became a Premium member.', icon: '💎' },
};

// Each trigger returns {earned, current, target} from REAL server data.
const TRIGGERS = {
  first_shout: async (userId) => {
    const n = await Shout.countDocuments({ userId, isSystem: { $ne: true }, id: { $not: /^(dcshout_|sysshout_)/ } });
    return { earned: n >= 1, current: Math.min(n, 1), target: 1 };
  },
  shout_10: async (userId) => {
    const n = await Shout.countDocuments({ userId, isSystem: { $ne: true }, id: { $not: /^(dcshout_|sysshout_)/ } });
    return { earned: n >= 10, current: Math.min(n, 10), target: 10 };
  },
  shout_50: async (userId) => {
    const n = await Shout.countDocuments({ userId, isSystem: { $ne: true }, id: { $not: /^(dcshout_|sysshout_)/ } });
    return { earned: n >= 50, current: Math.min(n, 50), target: 50 };
  },
  forum_veteran: async (userId) => {
    const n = await ForumThread.countDocuments({ authorId: userId });
    return { earned: n >= 5, current: Math.min(n, 5), target: 5 };
  },
  forum_poster: async (userId) => {
    const n = await ForumPost.countDocuments({ authorId: userId });
    return { earned: n >= 20, current: Math.min(n, 20), target: 20 };
  },
  quiz_master: async (userId) => {
    const subs = await QuizSubmission.find({ userId }).lean().select('score total');
    const perfect = subs.some(s => (s.total || 0) > 0 && s.score === s.total);
    return { earned: perfect, current: perfect ? 1 : 0, target: 1 };
  },
  rich_kid: async (userId) => {
    const u = await User.findOne({ id: userId }).lean();
    const p = u?.points || 0;
    return { earned: p >= 10000, current: Math.min(p, 10000), target: 10000 };
  },
  social_butterfly: async (userId) => {
    const u = await User.findOne({ id: userId }).lean();
    const n = (u?.following || []).length;
    return { earned: n >= 10, current: Math.min(n, 10), target: 10 };
  },
  chatty: async (userId) => {
    const n = await Message.countDocuments({ senderId: userId });
    return { earned: n >= 50, current: Math.min(n, 50), target: 50 };
  },
  first_win: async (userId) => {
    const n = await Duel.countDocuments({ winnerId: userId, status: 'completed' });
    return { earned: n >= 1, current: Math.min(n, 1), target: 1 };
  },
  elite: async (userId) => {
    const u = await User.findOne({ id: userId }).lean();
    const active = isPremiumActive(u);
    return { earned: active, current: active ? 1 : 0, target: 1 };
  },
};

async function unlockIfEarned(userId, achievementId) {
  const def = ACHIEVEMENT_DEFS[achievementId];
  const trigger = TRIGGERS[achievementId];
  if (!def || !trigger) return { error: 'unknown' };
  const { earned } = await trigger(userId);
  if (!earned) return { error: 'not-earned' };
  const existing = await Achievement.findOne({ userId, achievementId });
  if (existing) return { alreadyUnlocked: true, achievement: existing };
  try {
    const achievement = new Achievement({ userId, achievementId, ...def });
    await achievement.save();
    return { alreadyUnlocked: false, achievement };
  } catch (err) {
    if (err && err.code === 11000) {
      const found = await Achievement.findOne({ userId, achievementId });
      return { alreadyUnlocked: true, achievement: found };
    }
    throw err;
  }
}

async function progressFor(userId) {
  const unlocked = await Achievement.find({ userId }).sort({ unlockedAt: -1 }).lean();
  const unlockedIds = new Set(unlocked.map(a => a.achievementId));
  const progress = {};
  for (const [id, trigger] of Object.entries(TRIGGERS)) {
    progress[id] = { ...(await trigger(userId)), unlocked: unlockedIds.has(id) };
  }
  return { unlocked, progress };
}

// GET /api/achievements/mine — unlocked + progress (caller = token).
router.get('/mine', authenticateToken, async (req, res) => {
  try {
    res.json({ ...(await progressFor(req.user.id)), definitions: ACHIEVEMENT_DEFS });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/achievements/definitions — server trigger list.
router.get('/definitions', authenticateToken, async (req, res) => {
  try {
    res.json(ACHIEVEMENT_DEFS);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/achievements/:userId — list unlocked achievements for a user
// (kept for compatibility; 'mine' and 'definitions' are matched first).
router.get('/:userId', async (req, res) => {
  try {
    const unlocked = await Achievement.find({ userId: req.params.userId }).sort({ unlockedAt: -1 });
    res.json({ unlocked, definitions: ACHIEVEMENT_DEFS });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/achievements/check — server evaluates every trigger from
// REAL data and unlocks newly-earned ones.
router.post('/check', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const newlyUnlocked = [];
    for (const id of Object.keys(ACHIEVEMENT_DEFS)) {
      const r = await unlockIfEarned(userId, id);
      if (!r.error && !r.alreadyUnlocked) newlyUnlocked.push(r.achievement);
    }
    res.json({ success: true, newlyUnlocked, ...(await progressFor(userId)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/achievements/unlock — GATED to server-check only. A client
// claim with no server-side proof is rejected with 400 not-earned.
router.post('/unlock', authenticateToken, async (req, res) => {
  try {
    const { achievementId } = req.body;
    if (!achievementId) {
      return res.status(400).json({ error: 'achievementId required.' });
    }
    const userId = req.user.id;
    const def = ACHIEVEMENT_DEFS[achievementId];
    if (!def) return res.status(404).json({ error: 'Unknown achievement.' });
    const r = await unlockIfEarned(userId, achievementId);
    if (r.error === 'not-earned') {
      return res.status(400).json({ error: 'not-earned', achievementId });
    }
    res.json({ success: true, alreadyUnlocked: !!r.alreadyUnlocked, achievement: r.achievement });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
