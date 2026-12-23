// Welcome guide (site-features build, 2026-12-06). Static guide JSON
// shown to new users (also sent as a WELCOME notification + a DM from
// System Admin on register — see routes/auth.js).
const express = require('express');
const router = express.Router();

const GUIDE = {
  title: 'Welcome to FriendsBD! 🎉',
  sections: [
    { id: 'shouts', title: 'Shouts', text: 'Post short updates on the Home feed. React to others, reply, and pin your favourites. Keep it friendly — blocked words are filtered automatically.' },
    { id: 'forum', title: 'Forum', text: 'Join discussions across categories like General, Entertainment and Cricket. Create threads, reply, and follow categories or #hashtags to get notified.' },
    { id: 'games', title: 'Games', text: 'Play Color Ball, Monster Catcher, District Conquest BD and more to earn points, golden coins and RP. Challenge friends to a duel and climb the leaderboard.' },
    { id: 'coins', title: 'Coins & Rewards', text: 'Earn points, silver and golden coins from shouts, quizzes and daily check-ins. Spend them in the Rewards shop, the profile shop, gifts and lucky spins.' },
    { id: 'profile', title: 'Profile', text: 'Set your status, mood and cover photo, share your music status, and collect frames, badges and gifts. Verified members get a blue tick.' },
  ],
};

router.get('/guide', async (req, res) => {
  res.json(GUIDE);
});

module.exports = router;
