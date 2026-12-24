// RP hub — Forum Quiz RP Reward System (2026-12-06).
// Mounted at /api/rp. Leaderboards, seasons, champions, profiles,
// reward feed, titles, cosmetics (RP-only, no money), host dashboard
// and friend challenges. Never exposes emails. RP is never credited
// here — manual RP only (2026-12-13): friend challenges complete
// without creating any RP reward; no client-side RP writes anywhere.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const User = require('../models/User');
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const RewardApproval = require('../models/RewardApproval');
const Season = require('../models/Season');
const RpChallenge = require('../models/RpChallenge');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');
const rp = require('../utils/rp');
const { firePush } = require('../utils/pushSender');
const { goldDiscountedPrice } = require('../utils/verifiedTick');
const { recordRpHistory, buildRpHistory } = require('../utils/rpHistory');
const ReputationLog = require('../models/ReputationLog');
const WalletTransaction = require('../models/WalletTransaction');
const TemplatePurchase = require('../models/TemplatePurchase');

const PUBLIC_USER_FIELDS = { _id: 0, id: 1, username: 1, name: 1, avatar: 1 };

// Certificate privacy (2026-12-22): a winner certificate is visible
// ONLY to its owner, on their own profile. Everyone else — admins
// included — still sees the public RP row (amount, position, reason),
// but the certificate payload is stripped server-side and the direct
// certificate endpoint below 403s non-owners. No admin exemption.
function certificatePayload(a) {
  return {
    id: a.id, userId: a.target_user_id, username: a.target_username || '',
    position: a.position ?? null, rp_amount: a.rp_amount,
    plusses_amount: a.plusses_amount ?? 0, reason: a.reason,
    quiz_id: a.quiz_id, quiz_title: a.quiz_title,
    forum_thread_id: a.forum_thread_id || null,
    forum_thread_title: a.forum_thread_title || null,
    created_at: a.created_at, actioned_at: a.actioned_at,
  };
}

function publicApproval(a, viewerId) {
  const isOwner = !!viewerId && viewerId === a.target_user_id;
  return {
    canViewCertificate: isOwner,
    certificate: isOwner ? certificatePayload(a) : null,
    // rp_amount / approvedAt aliases alongside the legacy rp /
    // actioned_at fields (client shape fix, backward compatible).
    id: a.id, rp: a.rp_amount, rp_amount: a.rp_amount, position: a.position ?? null,
    reason: a.reason, quiz_id: a.quiz_id, quiz_title: a.quiz_title,
    quiz_link: a.quiz_link, status: a.status, bonusType: a.bonusType ?? null,
    plusses_amount: a.plusses_amount ?? 0,
    forum_thread_id: a.forum_thread_id || null,
    forum_thread_title: a.forum_thread_title || null,
    category: a.category, difficulty: a.difficulty,
    created_at: a.created_at, actioned_at: a.actioned_at, approvedAt: a.actioned_at,
    requested_by_username: a.requested_by_username,
    target_user_id: a.target_user_id, target_username: a.target_username,
  };
}

function parseLimit(req, def = 20, max = 100) {
  const n = Number(req.query.limit);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(Math.floor(n), max);
}

// GET /api/rp/leaderboard?category=&season=current|all&limit=
// season=current sorts by rpSeason, all by all-time reputation_points;
// ?category=general|sports|entertainment|other sorts by rpByCategory.
router.get('/leaderboard', async (req, res) => {
  try {
    const limit = parseLimit(req, 20);
    const season = req.query.season === 'all' ? 'all' : 'current';
    const category = rp.RP_CATEGORIES.includes(req.query.category) ? req.query.category : null;
    const sort = {};
    if (category) sort[`rpByCategory.${category}`] = -1;
    else if (season === 'all') sort.reputation_points = -1;
    else sort.rpSeason = -1;
    const users = await User.find({}).sort(sort).limit(limit).lean();
    res.json(users.map((u, i) => ({
      rank: i + 1, userId: u.id, name: u.name || u.username || '', username: u.username || u.name || '', avatar: u.avatar || '',
      rp: category ? (u.rpByCategory?.[category] || 0) : season === 'all' ? (u.reputation_points || 0) : (u.rpSeason || 0),
      titles: u.rpTitles || [], isBot: !!u.isBot, lastInteractionAt: u.lastInteractionAt || null, lastActiveTime: u.lastActiveTime || null,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/hall-of-fame — top 3 all-time by reputation_points.
router.get('/hall-of-fame', async (req, res) => {
  try {
    const users = await User.find({}).sort({ reputation_points: -1 }).limit(3).lean();
    res.json(users.map((u, i) => ({
      rank: i + 1, userId: u.id, name: u.name || u.username || '', username: u.username || u.name || '', avatar: u.avatar || '',
      rp: u.reputation_points || 0, titles: u.rpTitles || [], isBot: !!u.isBot, lastInteractionAt: u.lastInteractionAt || null, lastActiveTime: u.lastActiveTime || null,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/monthly-champion — top RP earner this calendar month
// (sum of Approved approvals created within the month).
router.get('/monthly-champion', async (req, res) => {
  try {
    const start = rp.monthStartMs(new Date());
    const rows = await RewardApproval.aggregate([
      { $match: { status: 'Approved', created_at: { $gte: start } } },
      { $group: { _id: '$target_user_id', rp: { $sum: '$rp_amount' } } },
      { $sort: { rp: -1 } },
      { $limit: 1 },
    ]);
    if (!rows.length) return res.json({ champion: null, month: new Date().toISOString().slice(0, 7) });
    const user = await User.findOne({ id: rows[0]._id }, PUBLIC_USER_FIELDS).lean();
    res.json({
      champion: {
        userId: rows[0]._id, username: user?.username || user?.name || '',
        avatar: user?.avatar || '', rp: rows[0].rp,
      },
      month: new Date().toISOString().slice(0, 7),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/seasons — all recorded seasons + the current one.
router.get('/seasons', async (req, res) => {
  try {
    const current = rp.seasonForDate(new Date());
    const docs = await Season.find({}).sort({ startAt: -1 }).lean();
    if (!docs.some(d => d.id === current.id)) {
      docs.unshift({ ...current, status: 'active', championUserId: null, championUsername: null, championRp: null });
    }
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/seasons/current — current quarter season.
router.get('/seasons/current', async (req, res) => {
  try {
    const current = rp.seasonForDate(new Date());
    const doc = await Season.findOne({ id: current.id }).lean();
    res.json(doc || { ...current, status: 'active', championUserId: null, championUsername: null, championRp: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/rp/seasons/:id/close — admin: crown the top rpSeason user,
// grant the permanent 'Season Champion' title, record the Season doc,
// reset every user's rpSeason to 0.
router.post('/seasons/:id/close', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const seasonId = req.params.id;
    const existing = await Season.findOne({ id: seasonId }).lean();
    if (existing && existing.status === 'closed') {
      return res.status(409).json({ error: 'Season already closed.', season: existing });
    }
    const champion = await User.findOne({ rpSeason: { $gt: 0 } }).sort({ rpSeason: -1 }).lean();
    if (!champion) return res.status(400).json({ error: 'No RP earned this season — nothing to close.' });
    const current = rp.seasonForDate(new Date());
    const season = {
      id: seasonId,
      name: seasonId === current.id ? current.name : (existing?.name || seasonId),
      startAt: existing?.startAt ?? current.startAt,
      endAt: existing?.endAt ?? current.endAt,
      status: 'closed',
      championUserId: champion.id,
      championUsername: champion.username || champion.name || '',
      championRp: champion.rpSeason || 0,
      closedAt: Date.now(),
    };
    await Season.findOneAndUpdate(
      { id: seasonId }, { $set: season }, { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await User.findOneAndUpdate(
      { id: champion.id }, { $addToSet: { rpTitles: 'Season Champion' } }
    );
    await User.updateMany({}, { $set: { rpSeason: 0 } });
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'RP Season Closed',
      targetId: seasonId, targetType: 'season',
      details: `Champion ${season.championUsername} (${season.championRp} RP); rpSeason reset for all users.`,
    });
    res.json({ success: true, season });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/champions — past champions: closed seasons + monthly
// champions for the last 6 months.
router.get('/champions', async (req, res) => {
  try {
    const seasons = await Season.find({ championUserId: { $exists: true, $ne: null } }).sort({ startAt: -1 }).lean();
    const sixMonthsAgo = Date.now() - 6 * 30 * 24 * 60 * 60 * 1000;
    const approvals = await RewardApproval.find({
      status: 'Approved', created_at: { $gte: sixMonthsAgo },
    }, { target_user_id: 1, target_username: 1, rp_amount: 1, created_at: 1 }).lean();
    const byMonth = new Map();
    for (const a of approvals) {
      const month = new Date(a.created_at).toISOString().slice(0, 7);
      const key = `${month}:${a.target_user_id}`;
      const cur = byMonth.get(key) || { month, userId: a.target_user_id, username: a.target_username || '', rp: 0 };
      cur.rp += Number(a.rp_amount) || 0;
      byMonth.set(key, cur);
    }
    const monthly = [...byMonth.values()]
      .sort((a, b) => b.month.localeCompare(a.month) || b.rp - a.rp)
      .filter((v, i, arr) => arr.findIndex(x => x.month === v.month) === i); // top earner per month
    res.json({ seasons, monthly });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/profile/:userId — RP profile: totals, titles, cosmetics,
// streak, wins, per-category RP, approved rewards.
router.get('/profile/:userId', optionalAuth, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const rewards = await RewardApproval.find({ target_user_id: user.id, status: 'Approved' })
      .sort({ created_at: -1 }).limit(50).lean();
    res.json({
      userId: user.id, username: user.username || user.name || '', avatar: user.avatar || '',
      totalRp: user.reputation_points || 0, seasonRp: user.rpSeason || 0,
      titles: user.rpTitles || [], cosmetics: user.rpCosmetics || { frame: 'none', badgeColor: '', title: '' },
      streak: user.rpStreak || 0, wins: user.rpWins || 0,
      byCategory: user.rpByCategory || { general: 0, sports: 0, entertainment: 0, other: 0 },
      rewards: rewards.map(a => publicApproval(a, req.user?.id)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/profile/:userId/rewards — PUBLIC approved rewards list for
// the Profile tab. (Replaces the broken /extras/reward-approvals fetch —
// that endpoint does not exist.)
router.get('/profile/:userId/rewards', optionalAuth, async (req, res) => {
  try {
    const rewards = await RewardApproval.find({ target_user_id: req.params.userId, status: 'Approved' })
      .sort({ created_at: -1 }).limit(parseLimit(req, 50)).lean();
    res.json(rewards.map(a => publicApproval(a, req.user?.id)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/profile/:userId/history?limit=&offset= — Profile RP
// History (2026-12-23 user rule): EVERY RP movement, wherever it came
// from, newest first. Public like RP/wallet balances; private fields
// (actor internal id, idempotency key, certificate payload) are
// stripped by buildRpHistory. Certificate stays owner-only below.
router.get('/profile/:userId/history', optionalAuth, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.userId }).select('id reputation_points').lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const limit = parseLimit(req, 20, 50);
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const [logs, approvals, walletTransactions, templatePurchases] = await Promise.all([
      ReputationLog.find({ userId: user.id }).sort({ createdAt: -1 }).limit(2000).lean(),
      RewardApproval.find({ target_user_id: user.id, status: { $in: ['Approved', 'Revoked'] } }).sort({ created_at: -1 }).limit(2000).lean(),
      WalletTransaction.find({ userId: user.id, currency: 'reputation_points', status: 'completed' }).sort({ createdAt: -1 }).limit(2000).lean(),
      TemplatePurchase.find({ userId: user.id, currency: 'RP' }).sort({ purchasedAt: -1 }).limit(2000).lean(),
    ]);
    const all = buildRpHistory({
      userId: user.id, balance: user.reputation_points || 0,
      logs, approvals, walletTransactions, templatePurchases,
    });
    res.json({
      userId: user.id,
      balance: user.reputation_points || 0,
      total: all.length,
      limit, offset,
      hasMore: offset + limit < all.length,
      history: all.slice(offset, offset + limit),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/profile/:userId/rewards/:rewardId/certificate — the
// certificate itself. Owner only: a stranger or an admin asking
// directly gets 403 (no admin exemption); the public RP row above
// stays visible to everyone.
router.get('/profile/:userId/rewards/:rewardId/certificate', authenticateToken, async (req, res) => {
  try {
    if (req.user.id !== req.params.userId) {
      return res.status(403).json({ error: 'Certificates are only available on your own profile.' });
    }
    const reward = await RewardApproval.findOne({
      id: req.params.rewardId, target_user_id: req.params.userId, status: 'Approved',
    }).lean();
    if (!reward) return res.status(404).json({ error: 'Certificate not found.' });
    res.json(certificatePayload(reward));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/feed — public reward feed, newest approved first (limit 20).
router.get('/feed', optionalAuth, async (req, res) => {
  try {
    const rewards = await RewardApproval.find({ status: 'Approved' })
      .sort({ created_at: -1 }).limit(parseLimit(req, 20)).lean();
    res.json(rewards.map(a => publicApproval(a, req.user?.id)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/titles — RP title thresholds (auto-granted on approve).
router.get('/titles', (req, res) => {
  res.json(rp.TITLE_THRESHOLDS);
});

// RP cosmetics catalog (RP only — no money involved).
//
// Wallet audit M6 (2026-12-10): the three BADGE items (badge-gold /
// badge-sapphire / badge-emerald) are REMOVED from sale —
// `rpCosmetics.badgeColor` is never read by any page, component or
// render, so a bought badge color displayed nowhere. Frames and titles
// stay: the equipped frame renders on the owner's Profile avatar
// (ProfileAvatarFrame) and the equipped title renders as a chip under
// the name (pages/Profile.tsx). Users who already bought a badge keep
// the stored value, which remains inert.
const COSMETICS = [
  { id: 'frame-golden', name: 'Golden Frame', kind: 'frame', priceRp: 200, preview: 'gold' },
  { id: 'frame-sapphire', name: 'Sapphire Frame', kind: 'frame', priceRp: 150, preview: 'sapphire' },
  { id: 'frame-emerald', name: 'Emerald Frame', kind: 'frame', priceRp: 120, preview: 'emerald' },
  { id: 'title-quiz-royalty', name: 'Quiz Royalty', kind: 'title', priceRp: 300, preview: 'Quiz Royalty' },
  { id: 'title-forum-star', name: 'Forum Star', kind: 'title', priceRp: 200, preview: 'Forum Star' },
  { id: 'title-trivia-ace', name: 'Trivia Ace', kind: 'title', priceRp: 100, preview: 'Trivia Ace' },
];

router.get('/cosmetics', (req, res) => {
  res.json(COSMETICS);
});

// POST /api/rp/cosmetics/buy — auth, {itemId}. Atomic RP deduct with a
// non-negative guard on reputation_points; sets the User.rpCosmetics
// field (and grants the title for kind 'title'). No money involved.
router.post('/cosmetics/buy', authenticateToken, async (req, res) => {
  try {
    const item = COSMETICS.find(c => c.id === req.body.itemId);
    if (!item) return res.status(404).json({ error: 'Cosmetic not found.' });
    const field = item.kind === 'frame' ? 'rpCosmetics.frame'
      : item.kind === 'badge' ? 'rpCosmetics.badgeColor' : 'rpCosmetics.title';
    const meCos = await User.findOne({ id: req.user.id }).lean();
    const chargedRp = meCos ? goldDiscountedPrice(item.priceRp, meCos) : item.priceRp;
    const update = {
      $inc: { reputation_points: -chargedRp },
      $set: { [field]: item.kind === 'title' ? item.name : item.id },
    };
    if (item.kind === 'title') update.$addToSet = { rpTitles: item.name };
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, reputation_points: { $gte: chargedRp } },
      update, { new: true }
    ).lean();
    if (!updated) return res.status(400).json({ error: 'Insufficient RP balance.' });
    await recordRpHistory({
      userId: req.user.id, amount: -chargedRp, sourceType: 'rp_cosmetic',
      reason: `RP cosmetic: ${item.name}`, actorName: 'System',
      balanceAfter: updated.reputation_points,
    });
    await logAdminAction({
      byId: req.user.id, byName: updated.username || updated.name || '',
      action: 'RP Cosmetic Purchase',
      targetId: req.user.id, targetType: 'user',
      details: `${item.name} (${item.kind}) for ${chargedRp} RP`,
    });
    res.json({ success: true, item, balance: updated.reputation_points, cosmetics: updated.rpCosmetics, chargedCost: chargedRp, listCost: item.priceRp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rp/host/dashboard — staff/host: my quizzes with reward stats.
router.get('/host/dashboard', authenticateToken, async (req, res) => {
  try {
    const quizzes = await Quiz.find({ creatorId: req.user.id }).sort({ timestamp: -1 }).lean();
    const out = [];
    for (const q of quizzes) {
      const totalParticipants = await QuizSubmission.countDocuments({ quizId: q.id });
      const approvals = await RewardApproval.find({ quiz_id: q.id }).lean();
      const rewardedUserIds = new Set(approvals.filter(a => ['Pending', 'Approved'].includes(a.status)).map(a => a.target_user_id));
      out.push({
        quizId: q.id, title: q.title, category: q.category, difficulty: q.difficulty,
        rpPool: q.rpPool ?? rp.DEFAULT_RP_POOL, rpPoolSpent: q.rpPoolSpent || 0,
        rpPoolCommitted: approvals
          .filter(a => ['Pending', 'Approved'].includes(a.status))
          .reduce((sum, a) => sum + (Number(a.rp_amount) || 0), 0),
        isClosed: !!q.isClosed, totalParticipants,
        placed: approvals.filter(a => a.bonusType === null && a.position != null).length,
        approved: approvals.filter(a => a.status === 'Approved').length,
        pending: approvals.filter(a => a.status === 'Pending').length,
        notRewarded: Math.max(0, totalParticipants - rewardedUserIds.size),
      });
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/rp/challenges — auth {friendId, quizId, message?}: challenge
// a friend to a quiz. GET /mine lists mine; POST /:id/complete verifies
// both submitted and marks the challenge Completed — NO RP reward is
// auto-created (manual RP only, 2026-12-13).
router.post('/challenges', authenticateToken, async (req, res) => {
  try {
    const { friendId, quizId, message } = req.body;
    if (!friendId || typeof friendId !== 'string') return res.status(400).json({ error: 'friendId is required.' });
    if (!quizId || typeof quizId !== 'string') return res.status(400).json({ error: 'quizId is required.' });
    if (friendId === req.user.id) return res.status(400).json({ error: 'You cannot challenge yourself.' });
    const [friend, quiz, me] = await Promise.all([
      User.findOne({ id: friendId }).lean(),
      Quiz.findOne({ id: quizId }).lean(),
      User.findOne({ id: req.user.id }).lean(),
    ]);
    if (!friend) return res.status(404).json({ error: 'Friend not found.' });
    if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
    const dup = await RpChallenge.findOne({
      challengerId: req.user.id, friendId, quizId, status: { $in: ['Pending', 'Accepted'] },
    }).lean();
    if (dup) return res.status(409).json({ error: 'An open challenge already exists for this friend and quiz.', challenge: dup });
    const doc = {
      id: `rpc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      challengerId: req.user.id, challengerUsername: me?.username || me?.name || '',
      friendId, friendUsername: friend.username || friend.name || '',
      quizId, quizTitle: quiz.title,
      message: typeof message === 'string' ? message.slice(0, 500) : '',
      status: 'Pending', bonusGranted: false, created_at: Date.now(),
    };
    const challenge = await RpChallenge.findOneAndUpdate(
      { id: doc.id }, { $set: doc }, { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    // Browser push to the challenged friend (fire-and-forget).
    firePush(friendId, 'duel-challenge', {
      title: `${me?.name || me?.username || 'Someone'} challenged you!`,
      body: `${me?.name || me?.username || 'Someone'} challenged you to the quiz "${quiz.title}".`,
      url: '/quiz',
      tag: `friendsbd:rp-challenge:${challenge.id}`,
    });
    res.json({ success: true, challenge });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/challenges/mine', authenticateToken, async (req, res) => {
  try {
    const challenges = await RpChallenge.find({
      $or: [{ challengerId: req.user.id }, { friendId: req.user.id }],
    }).sort({ created_at: -1 }).lean();
    res.json(challenges);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/challenges/:id/complete', authenticateToken, async (req, res) => {
  try {
    const challenge = await RpChallenge.findOne({ id: req.params.id }).lean();
    if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
    const caller = await User.findOne({ id: req.user.id }).lean();
    const isParty = req.user.id === challenge.challengerId || req.user.id === challenge.friendId;
    if (!isParty && caller?.role !== 'admin') {
      return res.status(403).json({ error: 'Only the challenger, the friend, or an admin can complete this challenge.' });
    }
    if (challenge.status === 'Completed') {
      return res.json({ success: true, challenge, alreadyCompleted: true, bonuses: [] });
    }
    const [subA, subB] = await Promise.all([
      QuizSubmission.findOne({ userId: challenge.challengerId, quizId: challenge.quizId }).lean(),
      QuizSubmission.findOne({ userId: challenge.friendId, quizId: challenge.quizId }).lean(),
    ]);
    if (!subA || !subB) {
      return res.status(400).json({
        error: 'Both players must submit the quiz before the challenge completes.',
        submitted: { challenger: !!subA, friend: !!subB },
      });
    }
    // Manual RP only: completing a challenge creates no RP reward.
    const bonuses = [];
    const updated = await RpChallenge.findOneAndUpdate(
      { id: challenge.id },
      { $set: { status: 'Completed', bonusGranted: false, completed_at: Date.now() } },
      { new: true }
    ).lean();
    res.json({ success: true, challenge: updated, bonuses });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
