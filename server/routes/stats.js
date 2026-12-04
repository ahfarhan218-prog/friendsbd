const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { ForumPost, ForumThread } = require('../models/Forum');
const Shout = require('../models/Shout');
// FIX-09 / FIX-10: the ONE premium + staff definitions — the same rule the
// Admin panel, Profile pages and GET /users/premium use. See
// server/utils/membership.js (and its client mirror services/membership.ts).
const { staffQuery, premiumQuery } = require('../utils/membership');


// --- GET /api/stats/overview ---
router.get('/overview', async (req, res) => {
  try {
    const nowMs = Date.now();
    const today = new Date();
    const dobString = `${(today.getMonth() + 1).toString().padStart(2, '0')}-${today.getDate().toString().padStart(2, '0')}`;

    const facetPipeline = {
      totalUsers: [{ $count: "count" }],
      males: [{ $match: { gender: "Male" } }, { $count: "count" }],
      females: [{ $match: { gender: "Female" } }, { $count: "count" }],
      // FIX-10: staff = AdminPanel role set on EITHER role or user_role
      // (the old query only knew user_role admin/staff and missed the
      // moderator tiers, so it disagreed with the Admin panel).
      staff: [{ $match: staffQuery() }, { $count: "count" }],
      verified: [{ $match: { isVerified: true } }, { $count: "count" }],
      // FIX-09: premium = flag set AND not expired; a missing expiry
      // means "never expires" (the old flag-only count agreed with this
      // for unexpired accounts, but the flag alone also counted expired
      // premium — and Profile pages counted 0 for the seeded accounts,
      // which have the flag but no expiry at all).
      premium: [{ $match: premiumQuery(nowMs) }, { $count: "count" }],
      banned: [{ $match: { isBanned: true } }, { $count: "count" }],
      shoutBanned: [{ $match: { isShadowBanned: true } }, { $count: "count" }],
      // Assume shadowBanned is shoutBanned and inbox banned isn't strictly tracked or we use ghostMode
      inboxBanned: [{ $match: { isShadowBanned: true } }, { $count: "count" }], 
      birthdays: [{ $match: { dob: { $regex: new RegExp(`^${dobString}|${dobString}$`, 'i') } } }, { $count: "count" }]
    };

    const result = await User.aggregate([{ $facet: facetPipeline }]);
    
    // Helper to safely extract count
    const getCount = (arr) => (arr && arr[0] ? arr[0].count : 0);

    const stats = {
      totalUsers: getCount(result[0].totalUsers),
      males: getCount(result[0].males),
      females: getCount(result[0].females),
      staff: getCount(result[0].staff),
      verified: getCount(result[0].verified),
      premium: getCount(result[0].premium),
      banned: getCount(result[0].banned),
      shoutBanned: getCount(result[0].shoutBanned),
      inboxBanned: getCount(result[0].inboxBanned),
      birthdays: getCount(result[0].birthdays)
    };

    res.json(stats);
  } catch (error) {
    console.error('Error fetching stats overview:', error);
    res.status(500).json({ error: 'Server error fetching stats.' });
  }
});

// --- GET /api/stats/list ---
router.get('/list', async (req, res) => {
  try {
    const { type, limit = 20, skip = 0 } = req.query;
    // M-10: validate the numerics — non-numeric limit/skip used to parse
    // to NaN and crash the query with a 500. Defaults: limit 20, skip 0;
    // limit is clamped to 1..100.
    const lRaw = Number(limit);
    const sRaw = Number(skip);
    if (!Number.isFinite(lRaw) || !Number.isFinite(sRaw) || lRaw < 0 || sRaw < 0) {
      return res.status(400).json({ error: 'limit and skip must be non-negative numbers.' });
    }
    const l = Math.min(Math.floor(lRaw) || 20, 100);
    const s = Math.floor(sRaw);

    const userProjection = {
      id: 1, name: 1, username: 1, avatar: 1, isVerified: 1, isPremium: 1, role: 1
    };

    if (type === 'longest-online') {
      const users = await User.find({ totalOnlineTime: { $gt: 0 } })
        .sort({ totalOnlineTime: -1 })
        .skip(s).limit(l)
        .select({ ...userProjection, totalOnlineTime: 1 });
      return res.json({
        type,
        data: users.map(u => ({ ...u.toObject(), metricValue: u.totalOnlineTime }))
      });
    }

    if (type === 'golden-coins') {
      const users = await User.find({ goldenCoins: { $gt: 0 } })
        .sort({ goldenCoins: -1 })
        .skip(s).limit(l)
        .select({ ...userProjection, goldenCoins: 1 });
      return res.json({
        type,
        data: users.map(u => ({ ...u.toObject(), metricValue: u.goldenCoins }))
      });
    }

    if (type === 'account-balance') {
      const users = await User.find({ balance_taka: { $gt: 0 } })
        .sort({ balance_taka: -1 })
        .skip(s).limit(l)
        .select({ ...userProjection, balance_taka: 1 });
      return res.json({
        type,
        data: users.map(u => ({ ...u.toObject(), metricValue: u.balance_taka }))
      });
    }

    if (type === 'top-posters') {
      // Aggregate from ForumPost
      const posters = await ForumPost.aggregate([
        { $match: { is_deleted: false, isSystemPost: false } },
        { $group: { _id: "$authorId", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $skip: s },
        { $limit: l }
      ]);
      const userIds = posters.map(p => p._id);
      const users = await User.find({ id: { $in: userIds } }).select(userProjection);
      const data = posters.map(p => {
        const u = users.find(user => user.id === p._id);
        return { ...(u ? u.toObject() : { id: p._id, name: 'Unknown' }), metricValue: p.count };
      });
      return res.json({ type, data });
    }

    if (type === 'top-shouters') {
      const shouters = await Shout.aggregate([
        { $group: { _id: "$userId", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $skip: s },
        { $limit: l }
      ]);
      const userIds = shouters.map(p => p._id);
      const users = await User.find({ id: { $in: userIds } }).select(userProjection);
      const data = shouters.map(p => {
        const u = users.find(user => user.id === p._id);
        return { ...(u ? u.toObject() : { id: p._id, name: 'Unknown' }), metricValue: p.count };
      });
      return res.json({ type, data });
    }

    if (type === 'top-topics') {
      const topics = await ForumThread.aggregate([
        { $group: { _id: "$authorId", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $skip: s },
        { $limit: l }
      ]);
      const userIds = topics.map(p => p._id);
      const users = await User.find({ id: { $in: userIds } }).select(userProjection);
      const data = topics.map(p => {
        const u = users.find(user => user.id === p._id);
        return { ...(u ? u.toObject() : { id: p._id, name: 'Unknown' }), metricValue: p.count };
      });
      return res.json({ type, data });
    }
    
    if (type === 'top-profile-viewers') {
      // Assuming profile_views or falling back to reputation points
      const users = await User.find({ total_rp: { $gt: 0 } })
        .sort({ total_rp: -1 })
        .skip(s).limit(l)
        .select({ ...userProjection, total_rp: 1 });
      return res.json({
        type,
        data: users.map(u => ({ ...u.toObject(), metricValue: u.total_rp }))
      });
    }

    // Role-based and demographic stats lists — FIX-09/FIX-10: the staff
    // and premium lists use the same shared definitions as the overview
    // counts above, so a list and its count can never disagree.
    if (['staff', 'verified', 'premium', 'banned', 'shout-banned', 'inbox-banned', 'all-members', 'males', 'females', 'birthdays'].includes(type)) {
      let query = {};
      if (type === 'staff') query = staffQuery();
      else if (type === 'verified') query = { isVerified: true };
      else if (type === 'premium') query = premiumQuery(Date.now());
      else if (type === 'banned') query = { isBanned: true };
      else if (type === 'shout-banned') query = { isShadowBanned: true };
      else if (type === 'inbox-banned') query = { isShadowBanned: true };
      else if (type === 'all-members') query = {};
      else if (type === 'males') query = { gender: 'Male' };
      else if (type === 'females') query = { gender: 'Female' };
      else if (type === 'birthdays') {
        const today = new Date();
        const dobString = `${(today.getMonth() + 1).toString().padStart(2, '0')}-${today.getDate().toString().padStart(2, '0')}`;
        query = { dob: { $regex: new RegExp(`^${dobString}|${dobString}$`, 'i') } };
      }

      const users = await User.find(query)
        .sort({ points: -1 })
        .skip(s).limit(l)
        .select(userProjection);
      return res.json({
        type,
        data: users.map(u => ({ ...u.toObject(), metricValue: null })) // No specific metric, just boolean presence
      });
    }

    return res.status(400).json({ error: 'Invalid stats type requested' });
  } catch (error) {
    console.error('Error fetching stats list:', error);
    res.status(500).json({ error: 'Server error fetching list.' });
  }
});

module.exports = router;
