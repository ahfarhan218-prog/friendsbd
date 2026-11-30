const express = require('express');
const router = express.Router();
const Achievement = require('../models/Achievement');
const { authenticateToken } = require('../middleware/auth');

const ACHIEVEMENT_DEFS = {
  first_win:     { title: 'First Win',     description: 'You won your first game!',           icon: '🏆' },
  forum_veteran: { title: 'Forum Veteran',  description: 'Created 5 forum topics.',            icon: '💎' },
  rich_kid:      { title: 'Rich Kid',       description: 'Earned 10,000 points.',              icon: '🤑' },
  quiz_master:   { title: 'Quiz Master',    description: 'Got a perfect score in a quiz.',     icon: '🧠' },
  social_butterfly: { title: 'Social Butterfly', description: 'Sent 10 friend requests.',      icon: '🦋' },
  chatty:        { title: 'Chatty',         description: 'Sent 50 messages.',                  icon: '💬' },
  elite:         { title: 'Elite',          description: 'Upgraded to Elite membership.',      icon: '💎' },
};

// GET /api/achievements/:userId - List unlocked achievements for a user
router.get('/:userId', async (req, res) => {
  try {
    const unlocked = await Achievement.find({ userId: req.params.userId }).sort({ unlockedAt: -1 });
    res.json({ unlocked, definitions: ACHIEVEMENT_DEFS });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/achievements/unlock - Unlock an achievement for the CALLER.
// Security (C-2): authenticated, token identity only — no one can unlock
// achievements for another user. The achievementId must be a known
// definition (server-side allow-list) and unlocking is idempotent.
// NOTE: completion itself is still self-asserted by the client (there is
// no server-side proof check for e.g. "sent 50 messages" in this route);
// a future step should award achievements from the server event that
// earns them instead of this client-callable endpoint.
router.post('/unlock', authenticateToken, async (req, res) => {
  try {
    const { achievementId } = req.body;
    if (!achievementId) {
      return res.status(400).json({ error: 'achievementId required.' });
    }
    const userId = req.user.id;
    const def = ACHIEVEMENT_DEFS[achievementId];
    if (!def) return res.status(404).json({ error: 'Unknown achievement.' });

    const existing = await Achievement.findOne({ userId, achievementId });
    if (existing) return res.json({ success: true, alreadyUnlocked: true, achievement: existing });

    const achievement = new Achievement({ userId, achievementId, ...def });
    await achievement.save();
    res.json({ success: true, alreadyUnlocked: false, achievement });
  } catch (err) {
    if (err && err.code === 11000) {
      const existing = await Achievement.findOne({ userId: req.user.id, achievementId: req.body.achievementId });
      return res.json({ success: true, alreadyUnlocked: true, achievement: existing });
    }
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
