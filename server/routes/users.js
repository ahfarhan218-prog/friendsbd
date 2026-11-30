const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Activity = require('../models/Activity');
const AdminLog = require('../models/AdminLog');
const { Meta } = require('../models/ApTransaction');

const { authenticateToken, optionalAuth } = require('../middleware/auth');

const SENSITIVE_FIELDS = ['passwordHash', 'verificationToken', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry'];

function sanitizeUser(user, includeEmail = false) {
  if (!user) return user;
  const safe = { ...user };
  for (const field of SENSITIVE_FIELDS) {
    delete safe[field];
  }
  if (!includeEmail) {
    delete safe.email;
  }
  return safe;
}

// GET all users (public, no auth required)
router.get('/', async (req, res) => {
  try {
    const users = await User.find({}).lean();
    // Strip email from public listing
    res.json(users.map(u => sanitizeUser(u, false)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/online — live Socket.io presence (source of truth)
// Returns the ids whose socket is connected to THIS server process right
// now. The frontend (Members page) polls this every 5s and ORs it with
// the 5-minute recency rule. MUST be registered BEFORE /:userId below,
// otherwise Express would treat "online" as a user id. Public, like
// GET /users — presence is already visible in the public user listing.
// On Vercel serverless there is no socket server, so the no-op emitter
// returns [] and clients fall back to the recency rule alone.
router.get('/online', async (req, res) => {
  try {
    const ids = (global.__socketEmitter && typeof global.__socketEmitter.getOnlineUsers === 'function')
      ? global.__socketEmitter.getOnlineUsers()
      : [];
    res.json({ userIds: ids });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single user by id field
router.get('/:userId', optionalAuth, async (req, res) => {
  try {
    const user = await User.findOne({ 
      $or: [ { id: req.params.userId }, { username: req.params.userId } ] 
    }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    // Include email only if viewing own profile
    const showEmail = req.user && req.user.id === user.id;
    const safe = sanitizeUser(user, showEmail);
    if (req.user && req.user.id !== user.id) {
      delete safe.sessionToken;
      delete safe.sessionExpiry;
    }
    res.json(safe);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET user by username
router.get('/by-username/:username', async (req, res) => {
  try {
    const users = await User.find({ username: req.params.username }).lean();
    res.json(users.map(sanitizeUser));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create/upsert user (authenticated users only)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const allowedFields = ['name', 'username', 'avatar', 'bio', 'gender', 'fromCountry', 'currentLocation', 'customStatus'];
    const safeData = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) safeData[key] = req.body[key];
    }
    safeData.id = req.body.id;
    if (!safeData.id) return res.status(400).json({ error: 'User ID required' });
    if (safeData.id !== req.user.id) {
      return res.status(403).json({ error: 'Cannot create/modify another user' });
    }
    await User.findOneAndUpdate(
      { id: safeData.id },
      { $set: safeData },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update user (own profile only, field whitelist)
router.patch('/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'You can only update your own profile.' });
    }
    const ALLOWED_UPDATE_FIELDS = [
      // Profile fields
      'name', 'username', 'avatar', 'bio', 'gender', 'fromCountry', 'currentLocation',
      'customStatus', 'ghostMode', 'hiddenVisit', 'education', 'work',
      // Presence & activity
      'isOnline', 'lastActiveTime',
      // Social
      'following', 'followers',
      // Economy
      'plusses', 'points',
      // AP (M1): whitelisted so apService.awardAP can sync its local AP state.
      // Every value is validated server-side below (numeric, non-negative,
      // sane upper bound). NOTE: these are absolute values asserted by the
      // client, not deltas — a client can still set its own AP within the
      // bounds. Delta-only server-side awards (POST /ap/adjust) remain the
      // trusted path for earning AP; this whitelist exists only for the
      // legacy local-state sync.
      'ap', 'totalAp', 'weeklyAp', 'lastApReset', 'balance_ap',
      // Security
      'e2ePublicKey',
      // Premium/subscription
      'isPremium', 'goldenRevealUntil',
    ];
    // Server-side validation for the AP fields (M1).
    const AP_NUMERIC_BOUNDS = { ap: 1000000, totalAp: 10000000, weeklyAp: 1000000, balance_ap: 1000000 };
    for (const [field, max] of Object.entries(AP_NUMERIC_BOUNDS)) {
      if (req.body[field] !== undefined) {
        const v = req.body[field];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) {
          return res.status(400).json({ error: `Invalid ${field}: must be a number between 0 and ${max}.` });
        }
      }
    }
    if (req.body.lastApReset !== undefined) {
      const v = req.body.lastApReset;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > Date.now() + 24 * 60 * 60 * 1000) {
        return res.status(400).json({ error: 'Invalid lastApReset: must be a valid timestamp.' });
      }
    }
    const safeData = {};
    for (const key of ALLOWED_UPDATE_FIELDS) {
      if (req.body[key] !== undefined) safeData[key] = req.body[key];
    }
    // M11: keep the legacy `balance_ap` mirror in sync with canonical `ap`.
    if (safeData.ap !== undefined) safeData.balance_ap = safeData.ap;
    else if (safeData.balance_ap !== undefined) safeData.ap = safeData.balance_ap;
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: safeData },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json(sanitizeUser(updated));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update session token (legacy, maintained for compatibility - JWT replaces this)
router.patch('/:userId/session', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { sessionToken, sessionExpiry } = req.body;
    await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: { sessionToken, sessionExpiry } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH increment online time
router.patch('/:userId/online-time', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { seconds, dateStr } = req.body;
    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    let update;
    if (user.lastOnlineDate !== dateStr) {
      update = {
        todayOnlineTime: seconds,
        $inc: { totalOnlineTime: seconds },
        lastOnlineDate: dateStr
      };
    } else {
      update = {
        $inc: { todayOnlineTime: seconds, totalOnlineTime: seconds },
        lastOnlineDate: dateStr
      };
    }
    await User.findOneAndUpdate({ id: req.params.userId }, update);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/award-points - Increment points (daily/weekly/all-time)
router.post('/:userId/award-points', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { points } = req.body;
    if (!points || typeof points !== 'number' || points <= 0) {
      return res.status(400).json({ error: 'Invalid points value' });
    }
    const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
    const user = await User.findOne({ id: req.params.userId }).lean();
    const update = { $inc: { points, dailyPoints: points, weeklyPoints: points } };
    if (user.lastDailyReset !== bd) { update.$set = { lastDailyReset: bd }; update.$inc.dailyPoints = points; }
    if (user.lastWeeklyReset !== weekKey) { if (!update.$set) update.$set = {}; update.$set.lastWeeklyReset = weekKey; update.$inc.weeklyPoints = points; }
    const updated = await User.findOneAndUpdate({ id: req.params.userId }, update, { new: true }).lean();
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('users', 'user:points', { userId: req.params.userId, points: updated?.points, dailyPoints: updated?.dailyPoints, weeklyPoints: updated?.weeklyPoints });
    }
    res.json({ success: true, points });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/claim-coin - Claim game coin and update daily/weekly leaderboards
// M6: the golden-coin daily limit (5/day, Dhaka date) is enforced server-side
// from the stored dailyGrabs map — client-supplied newDailyGrabs / bdDateKey
// are ignored. The +10 AP for a golden claim is granted atomically in the
// same update as the coin (canonical `ap`, mirrored to `balance_ap`); the
// client no longer makes a separate /ap/adjust call for golden claims.
const DAILY_GOLDEN_LIMIT = 5;

router.post('/:userId/claim-coin', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { type, spawnTime } = req.body;
    if (!['golden', 'silver', 'color'].includes(type)) {
      return res.status(400).json({ error: 'Invalid coin type' });
    }

    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();

    // Server-side daily-limit check for golden coins (pre-check; the atomic
    // filter on the update below is the backstop against concurrent claims).
    const todayGrabs = (user.dailyGrabs && user.dailyGrabs[bd]) || 0;
    if (type === 'golden' && todayGrabs >= DAILY_GOLDEN_LIMIT) {
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${todayGrabs}/${DAILY_GOLDEN_LIMIT} coins today.`, dailyGrabs: todayGrabs });
    }

    const update = { $inc: {}, $set: {} };

    // Reset daily logic for all coins
    if (user.lastDailyReset !== bd) {
        update.$set.lastDailyReset = bd;
        update.$set.dailyGoldenCoins = 0;
        update.$set.dailySilverPoints = 0;
        update.$set.dailyColorBalls = 0;
        // dailyGrabs is keyed by Dhaka date, so no reset is needed for it.
    }
    // Reset weekly logic for all coins
    if (user.lastWeeklyReset !== weekKey) {
        update.$set.lastWeeklyReset = weekKey;
        update.$set.weeklyGoldenCoins = 0;
        update.$set.weeklySilverPoints = 0;
        update.$set.weeklyColorBalls = 0;
    }

    if (type === 'golden') {
        update.$inc.goldenCoins = 1;
        update.$inc.dailyGoldenCoins = 1;
        update.$inc.weeklyGoldenCoins = 1;
        // Atomic daily-grab counter, keyed by the server-computed Dhaka date.
        update.$inc[`dailyGrabs.${bd}`] = 1;
        // +10 AP granted atomically with the coin (same update).
        update.$inc.ap = 10;
        update.$inc.balance_ap = 10; // M11 mirror of canonical `ap`
        update.$inc.totalAp = 10;
        update.$inc.weeklyAp = 10;
    } else if (type === 'silver') {
        update.$inc.silverPoints = 1;
        update.$inc.dailySilverPoints = 1;
        update.$inc.weeklySilverPoints = 1;
        // +5 AP (SILVER_COIN_COLOR_BALL) granted atomically with the coin,
        // so the client needs no separate /ap/adjust call.
        update.$inc.ap = 5;
        update.$inc.balance_ap = 5;
        update.$inc.totalAp = 5;
        update.$inc.weeklyAp = 5;
    } else if (type === 'color') {
        update.$inc.colorBalls = 1;
        update.$inc.dailyColorBalls = 1;
        update.$inc.weeklyColorBalls = 1;
        // +5 AP (SILVER_COIN_COLOR_BALL) granted atomically with the ball.
        update.$inc.ap = 5;
        update.$inc.balance_ap = 5;
        update.$inc.totalAp = 5;
        update.$inc.weeklyAp = 5;
    }

    if (spawnTime) {
       update.$set.lastClaimId = `${type}_coin_${spawnTime}`;
    }

    if (Object.keys(update.$inc).length === 0) delete update.$inc;
    if (Object.keys(update.$set).length === 0) delete update.$set;

    // Atomic guard: the update only applies while today's grab count is still
    // below the limit, so two concurrent claims cannot both slip through.
    const filter = { id: req.params.userId };
    if (type === 'golden') {
      filter.$or = [
        { [`dailyGrabs.${bd}`]: { $exists: false } },
        { [`dailyGrabs.${bd}`]: { $lt: DAILY_GOLDEN_LIMIT } },
      ];
    }

    const updated = await User.findOneAndUpdate(filter, update, { new: true }).lean();
    if (!updated) {
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${DAILY_GOLDEN_LIMIT}/${DAILY_GOLDEN_LIMIT} coins today.`, dailyGrabs: DAILY_GOLDEN_LIMIT });
    }
    res.json({ success: true, updated, dailyGrabs: (updated.dailyGrabs && updated.dailyGrabs[bd]) || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/users/:userId - Delete user permanently (own account or admin only)
router.delete('/:userId', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (req.params.userId !== req.user.id && (!user || user.role !== 'admin')) {
      return res.status(403).json({ error: 'Not authorized to delete this user.' });
    }
    const deleted = await User.findOneAndDelete({ id: req.params.userId });
    if (!deleted) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET next sequential user ID
router.get('/meta/next-user-id', async (req, res) => {
  try {
    const meta = await Meta.findOneAndUpdate(
      { id: 'user_counter' },
      { $inc: { count: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ nextId: meta.count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:id/follow - Follow a user
router.post('/:id/follow', authenticateToken, async (req, res) => {
  try {
    const followerId = req.user.id;
    if (followerId === req.params.id) return res.status(400).json({ error: 'Cannot follow yourself' });

    const target = await User.findOne({ id: req.params.id });
    const follower = await User.findOne({ id: followerId });
    if (!target || !follower) return res.status(404).json({ error: 'User not found' });

    const following = follower.following || [];
    const followers = target.followers || [];
    if (!following.includes(req.params.id)) following.push(req.params.id);
    if (!followers.includes(followerId)) followers.push(followerId);

    await User.findOneAndUpdate({ id: followerId }, { $set: { following } });
    await User.findOneAndUpdate({ id: req.params.id }, { $set: { followers } });

    if (global.__socketEmitter) {
      global.__socketEmitter.emitToUser(req.params.id, 'user:followed', { followerId, followerName: follower.name });
    }

    res.json({ success: true, following, followers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/users/:id/follow - Unfollow a user
router.delete('/:id/follow', authenticateToken, async (req, res) => {
  try {
    const followerId = req.user.id;

    const target = await User.findOne({ id: req.params.id });
    const follower = await User.findOne({ id: followerId });
    if (!target || !follower) return res.status(404).json({ error: 'User not found' });

    let following = follower.following || [];
    let followers = target.followers || [];
    following = following.filter(id => id !== req.params.id);
    followers = followers.filter(id => id !== followerId);

    await User.findOneAndUpdate({ id: followerId }, { $set: { following } });
    await User.findOneAndUpdate({ id: req.params.id }, { $set: { followers } });

    res.json({ success: true, following, followers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:id/suggested - Get suggested users to follow
router.get('/:id/suggested', async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const following = user.following || [];
    const allUsers = await User.find({}).lean();
    const suggested = allUsers
      .filter(u => u.id !== req.params.id && !following.includes(u.id) && !u.isBot)
      .sort(() => Math.random() - 0.5)
      .slice(0, 10)
      .map(u => sanitizeUser(u));

    res.json(suggested);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// POST /api/users/:userId/admin-update - Admin only update
router.post('/:userId/admin-update', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }

    const { reason, updates } = req.body;
    if (!reason) return res.status(400).json({ error: 'Reason is required' });
    
    // Auto 7-day ban trigger
    if (updates.strikes >= 3) {
      updates.isBanned = true;
    }

    // Only allow specific fields for admin update
    const ALLOWED_ADMIN_UPDATES = ['role', 'user_role', 'isPremium', 'isBanned', 'isShadowBanned', 'pmBan', 'shoutBan', 'chatBan', 'strikes', 'isVerified', 'level', 'points', 'silverPoints', 'goldenCoins', 'ap', 'plusses', 'balance_ap', 'balance_taka'];
    const safeUpdates = {};
    for (const key of ALLOWED_ADMIN_UPDATES) {
      if (updates[key] !== undefined) safeUpdates[key] = updates[key];
    }

    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: safeUpdates },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });

    const actionDesc = Object.keys(safeUpdates).map(k => `${k} -> ${safeUpdates[k]}`).join(', ');
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      action: `Admin Update: ${actionDesc}`,
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: reason
    });

    res.json(sanitizeUser(updated));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/force-logout
router.post('/:userId/force-logout', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }

    const { reason } = req.body;
    if (!reason) return res.status(400).json({ error: 'Reason is required' });

    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: { sessionToken: null, sessionExpiry: 0 } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });

    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      action: 'Force Logout All Devices',
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: reason
    });

    res.json({ success: true, message: 'All devices logged out.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:userId/audit — admin only (M4: was unauthenticated)
router.get('/:userId/audit', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const logs = await AdminLog.find({ targetId: req.params.userId, targetType: 'user' })
      .sort({ timestamp: -1 })
      .lean();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/subscribe-reveal — Subscribe to Golden Coin Reveal Service
router.post('/:userId/subscribe-reveal', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { pkg } = req.body; // 1 or 2
    const PRICES = { 1: { cost: 30, days: 2 }, 2: { cost: 60, days: 5 } };
    const plan = PRICES[pkg];
    if (!plan) {
      return res.status(400).json({ error: 'Invalid package. Choose 1 (30 plusses / 2 days) or 2 (60 plusses / 5 days).' });
    }

    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    if ((user.plusses || 0) < plan.cost) {
      return res.status(400).json({ error: `Insufficient plusses. You need ${plan.cost} plusses but have ${user.plusses || 0}.` });
    }

    const now = Date.now();
    // If already subscribed, extend the current expiry; otherwise set new
    const currentUntil = user.goldenRevealUntil || 0;
    const newUntil = Math.max(currentUntil, now) + plan.days * 24 * 60 * 60 * 1000;

    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: { goldenRevealUntil: newUntil }, $inc: { plusses: -plan.cost } },
      { new: true }
    ).lean();

    res.json({
      success: true,
      newPlusses: updated.plusses,
      goldenRevealUntil: newUntil,
      message: `Subscribed! Golden Coin Reveal active until ${new Date(newUntil).toLocaleString()} (${plan.days} days).`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
