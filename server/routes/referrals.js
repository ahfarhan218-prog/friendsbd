const express = require('express');
const { recordXpEarned } = require('../utils/xp');
const router = express.Router();
const Referral = require('../models/Referral');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { recordRewardHistory } = require('../utils/rewardHistory');

router.get('/my', authenticateToken, async (req, res) => {
  try {
    const refs = await Referral.find({ referrerId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(refs);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/referrals/mine — {code, invitedCount, earnedPoints}.
// The referral code IS the user's id (existing claim flow uses it).
// Contract bonus: inviter +100 points per verified invitee.
router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const refs = await Referral.find({ referrerId: req.user.id }).lean();
    const verified = refs.filter(r => r.status === 'verified' || r.status === 'rewarded');
    res.json({
      code: req.user.id,
      invitedCount: refs.length,
      earnedPoints: verified.length * 100,
    });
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
    ).catch((e) => {
      // Wallet audit E13: a concurrent second claim hits the unique
      // referredId index — that is a 409 (already claimed), not a 500.
      if (e && e.code === 11000) return null;
      throw e;
    });
    if (!ref) return res.status(409).json({ error: 'Referral already claimed' });

    // Reward both users — contract amounts: inviter +100 points,
    // invitee +50 points, atomic, once per invitee (409 on re-claim
    // above). (The pre-contract flow paid +200/+100 plus coins; the
    // contract is the authority for this build.)
    await User.findOneAndUpdate({ id: referrer.id }, { $inc: { points: 100 } });
    await User.findOneAndUpdate({ id: req.user.id }, { $inc: { points: 50 } });
    await recordXpEarned(referrer.id, 100); await recordXpEarned(req.user.id, 50);
    await recordRewardHistory({ userId: referrer.id, currency: 'xp', amount: 100, sourceType: 'referral', sourceLabel: 'Referral', reason: 'Referral inviter reward', idempotencyKey: `referral:${req.user.id}:inviter` });
    await recordRewardHistory({ userId: req.user.id, currency: 'xp', amount: 50, sourceType: 'referral', sourceLabel: 'Referral', reason: 'Referral invitee reward', idempotencyKey: `referral:${req.user.id}:invitee` });

    res.json({ success: true, message: 'Referral reward claimed! Both you and your referrer got bonus points!' });
  } catch (err) {
    // Wallet audit E13: duplicate-key anywhere in the claim path is an
    // already-claimed 409, never a 500.
    if (err && err.code === 11000) return res.status(409).json({ error: 'Referral already claimed' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
