const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Channel = require('../models/Channel');
const User = require('../models/User');
const { optionalAuth, authenticateToken } = require('../middleware/auth');

const activeViewers = {}; // { channelId: { userIdOrIp: timestamp } }

// GET /api/channels - Fetch all active channels (omit streamUrl for standard request)
router.get('/', async (req, res) => {
  try {
    const channels = await Channel.find({ status: 'active' }).select('-streamUrl');
    res.json(channels);
  } catch (error) {
    console.error('Error fetching channels:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/channels/:id/stream - Secure stream access validation
router.get('/:id/stream', optionalAuth, async (req, res) => {
  try {
    // Validate the id format first: findById() throws a CastError (500) for
    // non-ObjectId ids, so reject those with 400 instead.
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid channel id' });
    }
    const channel = await Channel.findById(req.params.id);
    if (!channel) return res.status(404).json({ error: 'Channel not found' });

    // Premium channels require authentication + premium status
    if (channel.isPremium) {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required for premium content.' });
      }
      const user = await User.findOne({ id: req.user.id }).lean();
      if (!user || !user.isPremium) {
        return res.status(403).json({ error: 'Premium Subscription Required' });
      }
    }

    res.json({ streamUrl: channel.streamUrl });
  } catch (error) {
    console.error('Error fetching stream URL:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/channels/:id/favorite - Toggle favorite status
router.post('/:id/favorite', authenticateToken, async (req, res) => {
  try {
    // Same id-format guard as the stream route: findById() throws CastError
    // (500) for non-ObjectId ids.
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid channel id' });
    }
    const user = await User.findOne({ id: req.user.id });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const channel = await Channel.findById(req.params.id);
    if (!channel) return res.status(404).json({ error: 'Channel not found' });

    const isFavorite = user.favoriteChannels.includes(channel._id);
    if (isFavorite) {
      user.favoriteChannels = user.favoriteChannels.filter(id => id.toString() !== channel._id.toString());
    } else {
      user.favoriteChannels.push(channel._id);
    }

    await user.save();
    res.json({ success: true, isFavorite: !isFavorite, favoriteChannels: user.favoriteChannels });
  } catch (error) {
    console.error('Error toggling favorite:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/channels/:id/heartbeat - Track real-time viewers.
// Security (C-2): authenticated, and the viewer identity is always the
// token holder — a client-supplied userId (or spoofed IP) can no longer
// inflate or impersonate viewer counts.
router.post('/:id/heartbeat', authenticateToken, (req, res) => {
  const channelId = req.params.id;
  const userId = req.user.id;
  const now = Date.now();

  if (!activeViewers[channelId]) {
    activeViewers[channelId] = {};
  }
  
  activeViewers[channelId][userId] = now;

  // Cleanup old viewers (inactive for > 15s)
  for (const uid in activeViewers[channelId]) {
    if (now - activeViewers[channelId][uid] > 15000) {
      delete activeViewers[channelId][uid];
    }
  }

  // Report the real viewer count only — the number of clients that sent a
  // heartbeat in the last 15s. No fabricated baseline is added.
  const realCount = Object.keys(activeViewers[channelId]).length;

  res.json({ count: realCount });
});

module.exports = router;
