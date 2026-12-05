const express = require('express');
const router = express.Router();
const Referral = require('../models/Referral');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

router.get('/my', authenticateToken, async (req, res) => {
  try {
    const refs = await Referral.find({ referrerId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(refs);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/claim', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body;
    if (!code || typeof code !== 'string') return res.status(400).json({ error: 'Referral code required' });

    const referrer = await User.findOne({ id: code });
    if (!referrer) return res.status(404).json({ error: 'Invalid referral code' });
    if (referrer.id === req.user.id) return res.status(400).json({ error: 'Cannot refer yourself' });

    // H-12: referral rewards only pay out once BOTH sides have verified
    // their email. An unverified (possibly scripted) account can neither
    // earn as a referrer nor trigger a payout as the referred user, and
    // signup rewards themselves are only credited on verification
    // (server/routes/auth.js /verify-email), so a Sybil farm of
    // unverified accounts earns nothing.
    const claimant = await User.findOne({ id: req.user.id }).lean();
    if (!claimant) return res.status(404).json({ error: 'User not found' });
    if (!referrer.isVerified || !claimant.isVerified) {
      return res.status(403).json({ error: 'Both you and your referrer must verify your email before referral rewards can be claimed.' });
    }

    const existing = await Referral.findOne({ referredId: req.user.id });
    if (existing) return res.status(409).json({ error: 'Referral already claimed' });

    // findOneAndUpdate upsert — Referral.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every referral claim threw a 500 BEFORE the reward credits below
    // could run — referrer and claimant both got nothing. Same proven
    // pattern as Activity (PR #48) and the PR #51 upserts.
    const refDoc = {
      id: `ref_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      referrerId: referrer.id,
      referredId: req.user.id,
      referredName: req.user.name || 'New User',
      status: 'verified'
    };
    const ref = await Referral.findOneAndUpdate(
      { id: refDoc.id },
      { $set: refDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Reward both users
    await User.findOneAndUpdate({ id: referrer.id }, { $inc: { points: 200, goldenCoins: 10, silverPoints: 50 } });
    await User.findOneAndUpdate({ id: req.user.id }, { $inc: { points: 100, goldenCoins: 5, silverPoints: 25 } });

    res.json({ success: true, message: 'Referral reward claimed! Both you and your referrer got bonus points!' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
