const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');

// Static challenge definitions (can be moved to MongoDB if needed)
const CHALLENGES = [
  { id: 1, title: 'Shout Star', desc: 'Post 5 shouts in 24 hours', total: 5, reward: 50 },
  { id: 2, title: 'Socializer', desc: 'React to 10 different shouts', total: 10, reward: 30 },
  { id: 3, title: 'Tournament Pro', desc: 'Participate in 2 cricket matches', total: 2, reward: 100 },
  { id: 4, title: 'Gift Giver', desc: 'Send 3 gifts to friends', total: 3, reward: 150 },
];

// GET /api/challenges - List all challenges
router.get('/', (req, res) => {
  const userId = req.query.userId;
  // In a full implementation, we'd merge with per-user progress from MongoDB
  const tasks = CHALLENGES.map(c => ({
    ...c,
    progress: 0,
    claimed: false,
  }));
  res.json(tasks);
});

// POST /api/challenges/:id/claim - Claim a challenge reward.
// Security (C-2): authenticated, and the claim is always for the token
// holder (a client-supplied userId is ignored). NOTE: completion is NOT
// verified server-side here and NO reward is credited by this route —
// the server never validates completion and the frontend must not credit
// itself either (M-10). Until a server-side completion check + credit is
// implemented, claiming only returns the challenge's nominal reward value
// for display; nothing is granted.
router.post('/:id/claim', authenticateToken, async (req, res) => {
  try {
    const challenge = CHALLENGES.find(c => c.id === parseInt(req.params.id, 10));
    if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
    res.json({ success: true, reward: challenge.reward, granted: false, note: 'Completion is not yet verified server-side, so no reward is credited.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
