// Gift shop (site-features build, 2026-12-06). Virtual gifts for
// golden coins — NOT cash/gift sending. GET /catalog, POST /send
// (atomic golden deduct + recipient receivedGifts[] + notification),
// GET /user/:userId (public, for profile display).
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Notification = require('../models/Notification');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance } = require('../utils/economy');
const { goldDiscountedPrice } = require('../utils/verifiedTick');

const GIFT_CATALOG = [
  { id: 'flower', name: 'Flower', emoji: '🌸', costGolden: 10 },
  { id: 'cake', name: 'Cake', emoji: '🍰', costGolden: 25 },
  { id: 'trophy', name: 'Trophy', emoji: '🏆', costGolden: 50 },
  { id: 'crown', name: 'Crown', emoji: '👑', costGolden: 200 },
];

router.get('/catalog', authenticateToken, async (req, res) => {
  res.json(GIFT_CATALOG);
});

router.post('/send', authenticateToken, async (req, res) => {
  try {
    const { toUserId, giftId } = req.body || {};
    const gift = GIFT_CATALOG.find(g => g.id === giftId);
    if (!gift) return res.status(400).json({ error: 'Unknown gift.' });
    if (!toUserId || typeof toUserId !== 'string') {
      return res.status(400).json({ error: 'toUserId is required.' });
    }
    if (toUserId === req.user.id) {
      return res.status(400).json({ error: 'You cannot send a gift to yourself.' });
    }
    const recipient = await User.findOne({ id: toUserId }).lean();
    if (!recipient) return res.status(404).json({ error: 'Recipient not found.' });
    const senderMe = await User.findOne({ id: req.user.id }).lean();
    const charged = senderMe ? goldDiscountedPrice(gift.costGolden, senderMe) : gift.costGolden;
    const paid = await deductBalance(req.user.id, 'goldenCoins', charged, `Gift: ${gift.name} to ${toUserId}`);
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins to send this gift (${charged} golden).` });
    }
    await User.findOneAndUpdate(
      { id: toUserId },
      { $push: { receivedGifts: { giftId: gift.id, fromUserId: req.user.id, at: Date.now() } } }
    );
    const sender = await User.findOne({ id: req.user.id }).lean();
    const notifId = `gift_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    await Notification.findOneAndUpdate(
      { id: notifId },
      { $set: { id: notifId, userId: toUserId, senderId: req.user.id, senderName: sender?.name || sender?.username || 'Someone', senderAvatar: sender?.avatar || '', type: 'GIFT', message: `${sender?.name || sender?.username || 'Someone'} sent you a ${gift.emoji} ${gift.name}!`, timestamp: Date.now(), isRead: false } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).catch(() => {});
    res.json({ success: true, gift, goldenCoins: paid.goldenCoins, chargedCost: charged, listCost: gift.costGolden });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/user/:userId', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.userId }).lean().select('receivedGifts');
    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json(user.receivedGifts || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.GIFT_CATALOG = GIFT_CATALOG;
