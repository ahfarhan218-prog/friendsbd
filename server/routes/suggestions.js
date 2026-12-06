// Friend suggestions (site-features build, 2026-12-06).
// GET /api/suggestions/friends — up to 20 users the caller is not
// already following, is not themselves, and has not blocked (either
// direction). Reasons, best first: mutual friends, same clan, same game
// (duel opponent).
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Clan = require('../models/Clan');
const Duel = require('../models/Duel');
const Block = require('../models/Block');
const { authenticateToken } = require('../middleware/auth');

router.get('/friends', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    const myFriends = new Set(me.following || []);
    const [blocksOut, blocksIn] = await Promise.all([
      Block.find({ userId: req.user.id }).lean().select('targetUserId'),
      Block.find({ targetUserId: req.user.id }).lean().select('userId'),
    ]);
    const excluded = new Set([req.user.id, ...myFriends, ...blocksOut.map(b => b.targetUserId), ...blocksIn.map(b => b.userId)]);

    const candidates = new Map(); // userId -> {mutualCount, clans:Set, games:Set}
    const add = (id, field, value) => {
      if (!id || excluded.has(id)) return;
      if (!candidates.has(id)) candidates.set(id, { mutualCount: 0, clans: new Set(), games: new Set() });
      const c = candidates.get(id);
      if (field === 'mutual') c.mutualCount += 1;
      if (field === 'clan') c.clans.add(value);
      if (field === 'game') c.games.add(value);
    };

    // Mutual friends: users followed by people I follow.
    if (myFriends.size) {
      const friends = await User.find({ id: { $in: [...myFriends] } }).lean().select('following');
      for (const f of friends) {
        for (const id of (f.following || [])) add(id, 'mutual');
      }
    }
    // Same clan.
    const myClans = await Clan.find({ 'members.userId': req.user.id }).lean();
    for (const clan of myClans) {
      for (const m of (clan.members || [])) add(m.userId, 'clan', clan.name || clan.tag);
    }
    // Same game: past duel opponents.
    const myDuels = await Duel.find({ $or: [{ challengerId: req.user.id }, { opponentId: req.user.id }] }).lean();
    for (const d of myDuels) {
      const other = d.challengerId === req.user.id ? d.opponentId : d.challengerId;
      add(other, 'game', d.game);
    }

    const ids = [...candidates.keys()].slice(0, 100);
    const users = await User.find({ id: { $in: ids } }).lean().select('id username name avatar');
    const byId = new Map(users.map(u => [u.id, u]));
    const suggestions = [...candidates.entries()]
      .filter(([id]) => byId.has(id))
      .map(([id, c]) => {
        const u = byId.get(id);
        let reason;
        let mutualCount = c.mutualCount;
        if (c.mutualCount > 0) reason = `mutual: ${c.mutualCount}`;
        else if (c.clans.size) reason = `clan: ${[...c.clans][0]}`;
        else reason = `game: ${[...c.games][0]}`;
        return { userId: id, username: u.username || u.name || '', name: u.name || '', avatar: u.avatar || '', reason, mutualCount };
      })
      .sort((a, b) => b.mutualCount - a.mutualCount)
      .slice(0, 20);
    res.json(suggestions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
