const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Game = require('../models/Game');
const Shout = require('../models/Shout');
const Activity = require('../models/Activity');
const AdminLog = require('../models/AdminLog');
const { Meta } = require('../models/ApTransaction');

const { authenticateToken } = require('../middleware/auth');
const { requirePermission, requireAdminOrMod, requireModTool, PERMISSION_KEYS, notifyUser, logAdminAction } = require('../middleware/admin');
const { computeLinkedAccounts, ipForRole } = require('../utils/fakeId');
const { MOD_TOOL_KEYS, visibleModToolsFor } = require('../utils/modTools');
const { applyStrike } = require('../utils/moderation');
const { recordRpHistory } = require('../utils/rpHistory');
// FIX-09: GET /users/premium uses the shared active-premium definition.
const { premiumQuery, isPremiumActive, isStaffUser } = require('../utils/membership');
// Browser push notifications (2026-12-10): fire pushes on profile events
// (follow, level-up) and notify followers when a user comes online.
const { firePush, notifyFollowersOnline, maybeNotifyLevelUp } = require('../utils/pushSender');
const { isValidStatus, isValidMood, isValidCoverPhoto, isValidCustomStatus, isValidProfileTheme, isVideoCoverUrl, isImageCoverUrl, isValidUsername, containsRestrictedWord } = require('../utils/validation');
const { highestExistingSerial, validSerial, buildSerialMapping } = require('../utils/userSerial');
// Template Shop (2026-12-10): ownership checks + effective-template
// resolution for single-profile responses and the profile-theme apply.
const TemplatePurchase = require('../models/TemplatePurchase');
const SiteConfig = require('../models/SiteConfig');
const tpl = require('../utils/templates');
const { recordApEarned, recordApDeducted } = require('../utils/apToday');
const { dhakaWeekKey } = require('../utils/periodKeys');
// Magic Mystery Castle: heartbeat delta counts toward a revealed
// online target (capped in the hook, best-effort).
const { recordMmcOnlineHeartbeat } = require('../utils/magicMysteryCastle');
const { recordOnlineHeartbeat } = require('../utils/hourlyOnlineReward');
const { isForceOpen, clearedForceOpenFields } = require('../utils/coinForceOpen');
// Combined User Rank (2026-12-13): server-computed unique rank from
// RP/AP/Plusses/XP/online-time, attached to profile + list payloads.
const { computeUserRanks, attachUserRank, rankMapForAllUsers } = require('../utils/userRank');
const { effectiveTick, goldDiscountedPrice } = require('../utils/verifiedTick');
const { REVEAL_GAMES, resolveRevealPlan, effectiveRevealUntil, overlappingActiveReveal, revealPrice } = require('../utils/revealSubscription');
const { recordRewardHistory } = require('../utils/rewardHistory');
const Photo = require('../models/Photo');
const AvatarPhoto = require('../models/AvatarPhoto');
const multer = require('multer');
const AccountDeleteRequest = require('../models/AccountDeleteRequest');
const { validDeactivateDays, deactivatedUntil } = require('../utils/accountLifecycle');
const { checkStaffPinUnlock } = require('../utils/staffPin');
const { isOnlineNow, socketOnlineIds } = require('../utils/presence');

const SENSITIVE_FIELDS = ['passwordHash', 'verificationToken', 'verificationTokenExpiry', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry', 'tokenVersion', 'awardPointsDay', 'awardPointsToday', 'twoFactorSecret', 'twoFactorBackupCodes', 'staffPin',
// Fake-ID detection: server-side only — never sent to any client.
'signupIp', 'lastLoginIp', 'deviceFingerprints', 'loginHistory', 'dismissedLinks',
// District Conquest server-only state — never sent to any client.
'districtIncomeWindows', 'districtIncomeOfflineAt', 'districtWeeklyRewardKeys'];

// Password rules shared with the self-service routes (server/routes/auth.js):
// bcryptjs, 12 salt rounds, minimum 6 characters.
const SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 6;

// Achievements (2026-12-14): monster counters derived from the owned
// collection (sum of counts; Legendary by rarity) so profile +
// /achievements can render Monster Hunter / Dragon Tamer for self and
// visited profiles without shipping the raw collection publicly.
function monsterCounts(user) {
  const list = Array.isArray(user && user.monsters) ? user.monsters : [];
  let total = 0;
  let legendary = 0;
  for (const m of list) {
    const c = Math.max(1, Number(m && m.count) || 1);
    total += c;
    if (m && m.rarity === 'Legendary') legendary += c;
  }
  return { monsterCount: total, legendaryMonsterCount: legendary };
}

function sanitizeUser(user, includeEmail = false, includePermissions = false) {
  if (!user) return user;
  const safe = { ...user };
  for (const field of SENSITIVE_FIELDS) {
    delete safe[field];
  }
  if (!includeEmail) {
    delete safe.email;
  }
  // Permissions are only ever visible to the user themselves or to an
  // admin (who assigns them) — never to other users. viewOf() passes
  // includePermissions for self/admin views only; the public projection
  // never contains the field at all. The same rule covers the Moderator
  // Tools list (modToolPermissions): another member must never learn
  // which tools a moderator can see.
  if (!includePermissions) {
    delete safe.permissions;
    delete safe.modToolPermissions;
  }
  // Verified tick (2026-12-13): effective type computed at read time
  // (bought expiry enforced here, no write). Raw application/removal
  // data stays self/admin-only via this same view gate.
  safe.verifiedTick = effectiveTick(user);
  Object.assign(safe, monsterCounts(user));
  safe.followersCount = Array.isArray(user.followers) ? user.followers.length : 0;
  safe.followingCount = Array.isArray(user.following) ? user.following.length : 0;
  return safe;
}

// H-7: public projection for OTHER users. Moderation fields are never
// in it; economy fields joined 2026-12-12 (Wallet public, see below). Extra fields vs. the audit's minimum are load-
// bearing, not leakage: lastActiveTime + isOnline + ghostMode + isBot drive
// the shared presence rule (services/presence.ts — a missing timestamp
// means "offline"), gender drives the Members Male/Female filters, and
// isVerified/userId/customStatus/createdAt are what MemberCard renders.
// Profile Design (2026-12-07): totalOnlineTime + currentLocation are
// display data the profile pages already render (Total Online Time box,
// Last Show box) — other members' profiles showed 0/blank because the
// projection withheld them. Neither is sensitive: online time is a public
// activity counter and currentLocation is a page label ('Home Page',
// 'Wallet', …), never a geographic location.
// 2026-12-09 cleanup: the Last Show box now shows TODAY's online time,
// so todayOnlineTime + lastOnlineDate join the projection — same
// reasoning (public activity counter + the Dhaka date the server
// heartbeat stamps; the client needs the date to tell a stale
// todayOnlineTime from today's). totalOnlineTime stays: the stats
// leaderboard and Manage User still read it.
// Profile phase (2026-12-12, user decisions 2026-12-10): the Wallet is
// PUBLIC including balances — anyone visiting a profile sees THAT user's
// balances — so the wallet/stat fields the profile cards render join the
// projection (points/ap/totalAp/goldenCoins/silverPoints/colorBalls/
// goldenBalls/plusses/reputation_points/balance_taka + dailyStreakCount,
// badges, education, work). Without them another user's profile showed
// locked tiles, "—" or fake zeros (the other-profile data bug).
// premiumExpiry/premiumUntil join so isPremiumActive() on a visited
// profile can tell an expired Elite from a live one (a missing expiry
// means "never expires", so withholding it faked active Elite).
// rpCosmetics is the EQUIPPED frame/title the profile renders — display
// data, like activeCosmetics. user_role is the public display tier.
// Profile Design is Only Me (below): 'uiTemplates' is deliberately NOT
// here any more — those slots are how the owner sees the SITE (sidebar /
// mobile nav / home), not how their profile renders, so a visitor must
// never receive them. profileTheme/coverPhoto/coverType/activeCosmetics
// stay: they are what renders the visited profile's appearance.
const PUBLIC_FIELDS = ['id', 'name', 'username', 'avatar', 'avatarThumb', 'level', 'role', 'user_role', 'isPremium', 'premiumExpiry', 'premiumUntil', 'isOnline', 'bio', 'fromCountry', 'country', 'education', 'work', 'lastActiveTime', 'lastInteractionAt', 'ghostMode', 'isBot', 'gender', 'isVerified', 'userId', 'customStatus', 'createdAt', 'status', 'mood', 'dateOfBirth', 'coverPhoto', 'coverType', 'profileTheme', 'musicStatus', 'activeCosmetics', 'rpCosmetics', 'receivedGifts', 'badges', 'points', 'ap', 'totalAp', 'goldenCoins', 'silverPoints', 'colorBalls', 'goldenBalls', 'plusses', 'reputation_points', 'rpWins', 'balance_taka', 'dailyStreakCount', 'totalOnlineTime', 'todayOnlineTime', 'lastOnlineDate', 'onlineHourGrantDay', 'onlineHourGrantsToday', 'todayAp', 'todayApDate', 'todayXp', 'todayXpDate', 'dailyPoints', 'lastDailyReset', 'weeklyAp', 'lastWeeklyReset', 'weeklyPoints', 'currentLocation', 'lotto_active_until'];

// Profile Design card = Only Me (2026-12-12): the card's data — owned
// design ids (cosmetics) and the owner's site-template choices
// (uiTemplates) — is stripped server-side for every non-owner requester,
// admins included, on every viewOf() response (list + single profile).
// Equipped/rendering fields (profileTheme, coverPhoto, coverType,
// activeCosmetics, rpCosmetics) are NOT stripped: they render the
// visited profile's appearance. The staff Manage endpoint
// (GET /:userId/manage) is a separate admin/mod tool and is unchanged.
const PROFILE_DESIGN_OWNER_ONLY_FIELDS = ['cosmetics', 'uiTemplates'];

function publicUser(user) {
  if (!user) return user;
  const out = {};
  for (const f of PUBLIC_FIELDS) {
    if (user[f] !== undefined) out[f] = user[f];
  }
  // The frontend reads both `fromCountry` and `country` in places.
  if (out.country === undefined && user.fromCountry !== undefined) out.country = user.fromCountry;
  // Friends are public, but only the COUNTS are needed to render a
  // profile — the raw follower/following id lists stay out of the
  // projection (they were withheld before, so counts showed fake 0/"—").
  out.verifiedTick = effectiveTick(user);
  Object.assign(out, monsterCounts(user));
  out.followersCount = Array.isArray(user.followers) ? user.followers.length : 0;
  out.followingCount = Array.isArray(user.following) ? user.following.length : 0;
  return out;
}

// Bandwidth Phase 1 (2026-12-26): lite projection for the polled user
// list (GET /users?lite=1). listenUsers polls this every 15s from
// Home/Members/Highlights/leaderboards/Inbox/BBCode; the full
// PUBLIC_FIELDS payload (~65 fields incl. bio/cover/cosmetics/gifts/
// badges/balances) was the single biggest bandwidth stream. Lite keeps
// every field those consumers render (identity, avatar, role/premium,
// presence timestamps, gender, country, serial, tick, XP/AP/coin
// leaderboard figures incl. weekly/daily coin fields the coin
// leaderboards read, today online/AP/XP, dailyPoints/lastDailyReset
// (Top Members Today XP in Home/Highlights reads those two — dropping
// them made XP always show 0), current page label, equipped
// name colour) and drops profile-only weight. Full profile
// (GET /users/:id), AdminPanel (plain GET /users) and wallet surfaces
// are unchanged.
const LITE_FIELDS = ['id', 'name', 'username', 'avatar', 'avatarThumb', 'level', 'role', 'user_role', 'isPremium', 'premiumExpiry', 'premiumUntil', 'isOnline', 'fromCountry', 'country', 'lastActiveTime', 'lastInteractionAt', 'ghostMode', 'isBot', 'gender', 'isVerified', 'userId', 'customStatus', 'createdAt', 'status', 'mood', 'activeCosmetics', 'points', 'ap', 'totalAp', 'todayAp', 'todayApDate', 'weeklyAp', 'lastWeeklyReset', 'todayXp', 'todayXpDate', 'dailyPoints', 'lastDailyReset', 'goldenCoins', 'silverPoints', 'colorBalls', 'goldenBalls', 'plusses', 'reputation_points', 'dailyGoldenCoins', 'weeklyGoldenCoins', 'dailySilverPoints', 'weeklySilverPoints', 'dailyColorBalls', 'weeklyColorBalls', 'dailyStreakCount', 'totalOnlineTime', 'todayOnlineTime', 'lastOnlineDate', 'currentLocation'];

function liteUser(user, requesterId) {
  if (!user) return user;
  const out = {};
  for (const f of LITE_FIELDS) {
    if (user[f] !== undefined) out[f] = user[f];
  }
  if (out.country === undefined && user.fromCountry !== undefined) out.country = user.fromCountry;
  out.verifiedTick = effectiveTick(user);
  out.followersCount = Array.isArray(user.followers) ? user.followers.length : 0;
  out.followingCount = Array.isArray(user.following) ? user.following.length : 0;
  // Ghost mode hides only the visited page (same rule as viewOf).
  if (user.ghostMode && requesterId !== user.id) delete out.currentLocation;
  return out;
}

// Full record for self / admin, public projection for everyone else.
async function isAdminUser(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

function viewOf(user, reqUserId, requesterIsAdmin) {
  if (!user) return user;
  let view;
  if (requesterIsAdmin || reqUserId === user.id) {
    view = sanitizeUser(user, reqUserId === user.id, true);
  } else {
    view = publicUser(user);
  }
  // Profile Design = Only Me: even an admin reading a profile through
  // this endpoint does not receive another user's design-card data.
  if (reqUserId !== user.id) {
    for (const f of PROFILE_DESIGN_OWNER_ONLY_FIELDS) delete view[f];
    // Ghost mode (2026-12-16): only the visited page is hidden —
    // presence (online/offline/idle) stays real. Strip currentLocation
    // server-side for every non-owner, admins included (the staff
    // Manage endpoint is separate and unchanged).
    if (user.ghostMode) delete view.currentLocation;
  }
  return view;
}

async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    req.adminUser = adminUser;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET all users — H-7: authenticated only, public projection for others.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const users = await User.find({}).lean();
    // User Rank computed from the same full population already fetched.
    const ranks = computeUserRanks(users);
    if (req.query.lite === '1') {
      return res.json(users.map(u => attachUserRank(liteUser(u, req.user.id), ranks)));
    }
    const admin = await isAdminUser(req.user.id);
    res.json(users.map(u => attachUserRank(viewOf(u, req.user.id, admin), ranks)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Bandwidth Phase 1: online/total counts without shipping the full
// user list. Layout's sidebar count and the Apps/Statistics headers
// polled GET /users (every member, ~65 fields) every 30s just to count
// heads. Same shared presence rule as the client (server/utils/
// presence.js: bot always online, <5 min since last interaction =
// Online, socket set only covers a missing timestamp), so the number
// agrees with Home/Members. onlineFriends/following are computed from
// the requester's own following list for the Apps header tiles.
router.get('/online-count', authenticateToken, async (req, res) => {
  try {
    const users = await User.find({}).select('id username isBot userId lastInteractionAt lastActiveTime following').lean();
    const socketIds = socketOnlineIds();
    const now = Date.now();
    const me = users.find(u => u.id === req.user.id);
    const following = new Set((Array.isArray(me?.following) ? me.following : []).map(String));
    let online = 0;
    let onlineFriends = 0;
    for (const u of users) {
      if (isOnlineNow(u, socketIds, now)) {
        online += 1;
        if (following.has(String(u.id))) onlineFriends += 1;
      }
    }
    res.json({ online, total: users.length, onlineFriends, following: following.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/online — live Socket.io presence (source of truth)
// Returns the ids whose socket is connected to THIS server process right
// now. The frontend (Members page) polls this every 5s and ORs it with
// the 5-minute recency rule. MUST be registered BEFORE /:userId below,
// otherwise Express would treat "online" as a user id. Public by design:
// presence is already visible in the (authenticated) user listing, and
// socket ids alone reveal nothing else.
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

// GET next sequential user ID — M-4: admin-only, and READ-ONLY. The old
// code incremented the global counter on every read (anyone could inflate
// it). The counter now advances only inside registration
// (server/routes/auth.js getNextUserId).
// NOTE: registered BEFORE /:userId — Express matches in order, and
// otherwise "meta" would be swallowed as a user id.
router.get('/meta/next-user-id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const meta = await Meta.findOne({ id: 'user_counter' }).lean();
    // The counter can lag the highest existing serial (seeded accounts
    // predate it); the next registration self-heals above that floor,
    // so report the same floor here — still read-only.
    const floor = Math.max(validSerial(meta && meta.count), await highestExistingSerial(User));
    res.json({ nextId: floor + 1 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/meta/fix-serials { dryRun } — admin-only serial
// renumber (user rule 2026-12-13: Chatgirl #1, System Admin #2,
// everyone else by registration time). Registered BEFORE /:userId so
// "meta" is not swallowed as a user id. requireAdmin checks the DB
// role, so moderators/members get 403.
//
// dryRun defaults to TRUE: only an explicit { dryRun: false }
// writes. The dry-run returns the full old → new mapping and writes
// nothing. Execute applies the mapping (two-phase, so serial swaps
// cannot collide with the unique index a previous run created),
// sets user_counter so the next registration continues after the
// last serial, audit-logs the run, and tries to create the unique
// serial index (failure is reported, never rolled back). Running it
// again produces the identical mapping (changed: 0).
router.post('/meta/fix-serials', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const dryRun = !req.body || req.body.dryRun !== false;
    const users = await User.find({})
      .select('id username name userId createdAt isBot')
      .lean();
    const { mapping, warnings, total, changed, maxSerial } = buildSerialMapping(users);

    if (dryRun) {
      return res.json({ success: true, dryRun: true, total, changed, mapping, warnings, counter: null, index: null });
    }

    const toChange = mapping.filter(m => m.changed);
    if (toChange.length) {
      // Phase 1: park changed users on unique negative serials so no
      // intermediate state duplicates a serial (unique-index safe).
      await User.bulkWrite(toChange.map(m => ({
        updateOne: { filter: { id: m.id }, update: { $set: { userId: -m.newSerial } } },
      })));
      // Phase 2: final serials.
      await User.bulkWrite(toChange.map(m => ({
        updateOne: { filter: { id: m.id }, update: { $set: { userId: m.newSerial } } },
      })));
    }

    // Counter = last assigned serial (= total user count in the
    // normal Chatgirl+Admin case), so the next registration — via
    // the self-healing allocator — continues at counter + 1.
    const counter = Math.max(total, maxSerial);
    await Meta.findOneAndUpdate(
      { id: 'user_counter' },
      { $set: { id: 'user_counter', count: counter } },
      { upsert: true, setDefaultsOnInsert: true }
    );

    try {
      await AdminLog.create({
        id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: 'User Serials Fixed',
        targetId: 'user_counter',
        targetType: 'system',
        deletedBy: req.user.id,
        deletedByName: (req.adminUser && req.adminUser.name) || 'System Admin',
        details: `Renumbered ${changed} of ${total} users (Chatgirl #1, Admin #2, rest by registration time). Counter set to ${counter}.`,
      });
    } catch (logErr) {
      warnings.push(`AdminLog write failed: ${logErr.message}`);
    }

    // Unique serial index — partial on numeric userId so a future
    // account created before serial assignment cannot break inserts.
    let index;
    try {
      const name = await User.collection.createIndex(
        { userId: 1 },
        { unique: true, name: 'userId_unique_serial', partialFilterExpression: { userId: { $type: 'number' } } }
      );
      index = { created: true, name };
    } catch (indexErr) {
      index = { created: false, error: indexErr.message };
      warnings.push(`Unique serial index not created: ${indexErr.message}`);
    }

    res.json({ success: true, dryRun: false, total, changed, renumbered: changed, mapping, warnings, counter, index });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/premium — admin only: premium users + expiry, for the
// Elite/Premium manage screen. Registered BEFORE /:userId.
// NOTE: registered BEFORE /:userId — Express matches in order, and
// otherwise "premium" would be swallowed as a user id.
// FIX-09: uses the shared active-premium query (flag set AND not
// expired; no expiry = never expires) — the same definition as
// /api/stats/overview and the Profile badges — so the Wallet tab list
// and the Dashboard/Stats premium counts can never disagree.
router.get('/premium', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const users = await User.find(premiumQuery(Date.now()))
      .sort({ premiumExpiry: 1 })
      .select({ id: 1, name: 1, username: 1, avatar: 1, isPremium: 1, premiumExpiry: 1, premiumPlan: 1, createdAt: 1 })
      .lean();
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Site features (2026-12-06) ─────────────────────────────────────
// NOTE: these routes are registered BEFORE /:userId below — Express
// matches in order, otherwise "birthdays"/"me" would be swallowed as a
// user id.

// GET /api/users/birthdays — users with a birthday this month
// (Asia/Dhaka calendar month). Returns [{userId, username, name, avatar,
// day}]. The Home birthday wish card filters this list to TODAY's day
// client-side and needs name + avatar for the card.
router.get('/birthdays', authenticateToken, async (req, res) => {
  try {
    const nowMonth = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(5, 7));
    const users = await User.find({ dateOfBirth: { $ne: null } }).lean().select('id username name avatar dateOfBirth');
    const out = [];
    for (const u of users) {
      if (!u.dateOfBirth) continue;
      const parts = new Date(Number(u.dateOfBirth)).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).split('-');
      const month = Number(parts[1]);
      const day = Number(parts[2]);
      if (month === nowMonth) {
        out.push({ userId: u.id, username: u.username || u.name || '', name: u.name || '', avatar: u.avatar || '', day });
      }
    }
    out.sort((a, b) => a.day - b.day);
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/users/me/profile {dateOfBirth?, status?, mood?, coverPhoto?, coverType?}
// coverPhoto must be an uploaded URL only (https URL or /uploads/ path).
// coverType 'video' is an Elite-only animated cover: the effective cover
// URL must be an uploaded mp4/webm and the caller must be active Elite
// (403 otherwise — an expired Elite keeps the stored video URL but the
// client renders it as a static image). coverType 'image' requires an
// image URL. Either field may be sent alone; the pair is validated
// against the stored value when only one is sent.
router.patch('/me/profile', authenticateToken, async (req, res) => {
  try {
    const { dateOfBirth, status, mood, coverPhoto, coverType } = req.body || {};
    const updates = {};
    if (dateOfBirth !== undefined) {
      const dob = Number(dateOfBirth);
      if (!Number.isFinite(dob) || dob <= 0 || dob > Date.now()) {
        return res.status(400).json({ error: 'dateOfBirth must be a past epoch-ms timestamp.' });
      }
      if (dob < Date.parse('1900-01-01')) {
        return res.status(400).json({ error: 'dateOfBirth is too far in the past.' });
      }
      updates.dateOfBirth = dob;
    }
    if (status !== undefined) {
      if (!isValidStatus(status)) {
        return res.status(400).json({ error: 'status must be a string of at most 120 characters.' });
      }
      updates.status = status;
    }
    if (mood !== undefined) {
      if (!isValidMood(mood)) {
        return res.status(400).json({ error: 'mood must be a string of at most 50 characters.' });
      }
      updates.mood = mood;
    }
    if (coverPhoto !== undefined) {
      if (!isValidCoverPhoto(coverPhoto)) {
        return res.status(400).json({ error: 'coverPhoto must be an uploaded URL (https://… or /uploads/…).' });
      }
      // A video URL is only storable as an animated cover (coverType
      // 'video', Elite-gated below) — never as a plain static cover.
      if (coverPhoto && isVideoCoverUrl(coverPhoto) && coverType !== 'video') {
        return res.status(400).json({ error: 'Video covers need coverType "video" — an Elite benefit.' });
      }
      updates.coverPhoto = coverPhoto;
    }
    if (coverType !== undefined) {
      if (coverType !== 'image' && coverType !== 'video') {
        return res.status(400).json({ error: "coverType must be 'image' or 'video'." });
      }
      const me = await User.findOne({ id: req.user.id }).lean();
      if (!me) return res.status(404).json({ error: 'User not found' });
      const effectiveUrl = coverPhoto !== undefined ? coverPhoto : (me.coverPhoto || '');
      if (coverType === 'video') {
        if (!isPremiumActive(me)) {
          return res.status(403).json({ error: 'Animated covers are an Elite benefit. Subscribe to unlock them.' });
        }
        if (!isVideoCoverUrl(effectiveUrl)) {
          return res.status(400).json({ error: 'An animated cover needs an uploaded video (mp4 or webm).' });
        }
      } else if (effectiveUrl && !isImageCoverUrl(effectiveUrl)) {
        return res.status(400).json({ error: 'A static cover needs an uploaded image, not a video.' });
      }
      updates.coverType = coverType;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: updates },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json(sanitizeUser(updated, true, true));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/users/me/music {track, artist} — manual entry only (no
// Spotify OAuth on the server). DELETE clears it.
router.patch('/me/music', authenticateToken, async (req, res) => {
  try {
    const { track, artist } = req.body || {};
    if ((track !== undefined && (typeof track !== 'string' || track.length > 200)) ||
        (artist !== undefined && (typeof artist !== 'string' || artist.length > 200))) {
      return res.status(400).json({ error: 'track and artist must be strings of at most 200 characters.' });
    }
    if (!track && !artist) {
      return res.status(400).json({ error: 'track or artist is required.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { musicStatus: { track: track || '', artist: artist || '', updatedAt: Date.now() } } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true, musicStatus: updated.musicStatus });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/me/music', authenticateToken, async (req, res) => {
  try {
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $unset: { musicStatus: '' } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Shout notification prefs (idea 7, server-enforced, 2026-12-06) ──
// GET /api/users/me/notif-prefs returns the three booleans with
// defaults (true when missing). PATCH sets only those three booleans —
// every other body key is ignored. Self only (token holder).
// Placed above GET /:userId so '/me/...' is never swallowed by it.
const NOTIF_PREF_KEYS = ['shoutReaction', 'shoutReply', 'shoutMention'];
function resolveNotifPrefs(user) {
  const prefs = (user && user.notifPrefs) || {};
  const out = {};
  for (const k of NOTIF_PREF_KEYS) out[k] = prefs[k] !== false;
  return out;
}

router.get('/me/notif-prefs', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found' });
    res.json(resolveNotifPrefs(me));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/me/notif-prefs', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const updates = {};
    for (const k of NOTIF_PREF_KEYS) {
      if (body[k] !== undefined) {
        if (typeof body[k] !== 'boolean') return res.status(400).json({ error: `${k} must be a boolean.` });
        updates[`notifPrefs.${k}`] = body[k];
      }
    }
    // Legacy Settings `pushNotifications` flag keeps working: it maps to
    // the browser-push master toggle (pushPrefs.master). Old callers that
    // only know the single flag still turn all push off/on.
    if (body.pushNotifications !== undefined) {
      if (typeof body.pushNotifications !== 'boolean') return res.status(400).json({ error: 'pushNotifications must be a boolean.' });
      updates['pushPrefs.master'] = body.pushNotifications;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nothing to update.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: updates },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json(resolveNotifPrefs(updated));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Elite Member Tools (Phase 2: IDENTITY) ─────────────────────────────
// PATCH /api/users/me/profile-theme {theme} — Elite-only profile theme.
// The theme id is validated against the fixed set (validation.js
// PROFILE_THEMES); an unknown id is 400, a non-Elite / expired Elite
// caller is 403. Themes are an Elite benefit, not a purchase — any
// active Elite member may apply any theme, no category purchase needed.
// (Until 2026-12-10 a non-default theme also required an unexpired
// Identity-category purchase; the Identity category no longer exists.)
// The client renders the theme only while the profile owner is active
// Elite, so an expired Elite falls back to 'default' without any extra
// write.
router.patch('/me/profile-theme', authenticateToken, async (req, res) => {
  try {
    const { theme } = req.body || {};
    if (!isValidProfileTheme(theme)) {
      return res.status(400).json({ error: 'Unknown profile theme.' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found' });
    if (!isPremiumActive(me)) {
      return res.status(403).json({ error: 'Profile themes are an Elite benefit. Subscribe to unlock them.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { profileTheme: theme } },
      { new: true }
    ).lean();
    res.json({ success: true, profileTheme: updated.profileTheme });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/me/name-color {colorId} — equip a nickname colour.
// 'default' clears back to the plain name. Any other id must be a real
// shop name-colour item (SHOP_CATALOG kind 'nameColor'), and the caller
// must OWN it (cosmetics[]) — or be active Elite, for whom shop name
// colours are free. An arbitrary colour string can never be set: the
// client only ever sends a catalog id and the server re-checks it.
// (Frames stay on the existing POST /shop/activate flow, which already
// equips any owned item — including frames — for the owner.)
router.post('/me/name-color', authenticateToken, async (req, res) => {
  try {
    const { colorId } = req.body || {};
    if (colorId === 'default' || colorId === '' || colorId === 'none') {
      const updated = await User.findOneAndUpdate(
        { id: req.user.id },
        { $set: { 'activeCosmetics.nameColor': '' } },
        { new: true }
      ).lean();
      if (!updated) return res.status(404).json({ error: 'User not found' });
      return res.json({ success: true, activeCosmetics: updated.activeCosmetics || {} });
    }
    const { SHOP_CATALOG } = require('./shop');
    const item = SHOP_CATALOG.find((i) => i.id === colorId && i.kind === 'nameColor');
    if (!item) return res.status(400).json({ error: 'Unknown nickname colour.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found' });
    const owns = (me.cosmetics || []).includes(colorId);
    if (!owns && !isPremiumActive(me)) {
      return res.status(403).json({ error: 'You do not own this nickname colour yet. Buy it in the Shop or subscribe to Elite to use it free.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { 'activeCosmetics.nameColor': colorId } },
      { new: true }
    ).lean();
    res.json({ success: true, activeCosmetics: updated.activeCosmetics || {} });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ── Account lifecycle: timed deactivation + admin-reviewed delete ──
async function requireAdminWithPin(req, res) {
  const admin = await User.findOne({ id: req.user.id }).lean();
  if (!admin || admin.role !== 'admin') { res.status(403).json({ error: 'Admin access required.' }); return null; }
  const pinCheck = checkStaffPinUnlock(req, admin);
  if (!pinCheck.ok) { res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil }); return null; }
  return admin;
}
router.get('/me/account-status', authenticateToken, async (req, res) => {
  try {
    const [me, request] = await Promise.all([
      User.findOne({ id: req.user.id }).select('deactivatedAt deactivatedUntil').lean(),
      AccountDeleteRequest.findOne({ userId: req.user.id }).lean(),
    ]);
    if (!me) return res.status(404).json({ error: 'User not found' });
    res.json({ deactivatedAt: me.deactivatedAt || null, deactivatedUntil: me.deactivatedUntil || null,
      deleteRequest: request && request.status === 'pending' ? { status: request.status, requestedAt: request.requestedAt, reason: request.reason || '' } : null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/me/deactivate', authenticateToken, async (req, res) => {
  try {
    const days = req.body && req.body.days;
    if (!validDeactivateDays(days)) return res.status(400).json({ error: 'Deactivation is available for 7 or 15 days only.' });
    const now = Date.now(); const until = deactivatedUntil(days, now);
    const updated = await User.findOneAndUpdate({ id: req.user.id },
      { $set: { deactivatedAt: now, deactivatedUntil: until, isOnline: false }, $inc: { tokenVersion: 1 } }, { new: true }).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true, days: Number(days), deactivatedUntil: until });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/me/delete-request', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found' });
    if (me.role === 'admin') return res.status(403).json({ error: 'Admin accounts cannot request deletion here.' });
    const existing = await AccountDeleteRequest.findOne({ userId: me.id }).lean();
    if (existing && existing.status === 'pending') return res.json({ success: true, status: 'pending', requestedAt: existing.requestedAt, duplicate: true });
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
    const doc = { id: existing ? existing.id : `delreq_${Date.now()}_${Math.random().toString(36).slice(2,8)}`, userId: me.id,
      username: me.username || '', name: me.name || '', email: me.email || '', reason, status: 'pending', requestedAt: Date.now(),
      reviewedAt: null, reviewedBy: '', reviewedByName: '' };
    await AccountDeleteRequest.findOneAndUpdate({ userId: me.id }, { $set: doc }, { upsert: true, new: true, setDefaultsOnInsert: true });
    res.json({ success: true, status: 'pending', requestedAt: doc.requestedAt });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.delete('/me/delete-request', authenticateToken, async (req, res) => {
  try {
    const updated = await AccountDeleteRequest.findOneAndUpdate({ userId: req.user.id, status: 'pending' },
      { $set: { status: 'cancelled', reviewedAt: Date.now() } }, { new: true }).lean();
    if (!updated) return res.status(404).json({ error: 'No pending delete request.' });
    res.json({ success: true, status: 'cancelled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get('/admin/delete-requests', authenticateToken, async (req, res) => {
  try {
    if (!(await requireAdminWithPin(req, res))) return;
    const requests = await AccountDeleteRequest.find({ status: 'pending' }).sort({ requestedAt: 1 }).lean();
    res.json({ requests });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.post('/admin/delete-requests/:userId/:action', authenticateToken, async (req, res) => {
  try {
    const admin = await requireAdminWithPin(req, res); if (!admin) return;
    const action = req.params.action;
    if (!['accept','reject'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
    const request = await AccountDeleteRequest.findOne({ userId: req.params.userId, status: 'pending' }).lean();
    if (!request) return res.status(404).json({ error: 'No pending delete request for this user.' });
    if (action === 'reject') {
      await AccountDeleteRequest.findOneAndUpdate({ userId: request.userId, status: 'pending' },
        { $set: { status: 'rejected', reviewedAt: Date.now(), reviewedBy: admin.id, reviewedByName: admin.name || admin.username || '' } });
      await notifyUser(request.userId, 'Your account delete request was rejected by Admin. Your account remains active.', '/settings');
      await logAdminAction({ byId: admin.id, byName: admin.name || admin.username, action: 'delete_request_reject', targetId: request.userId, targetType: 'user', details: `@${request.username || ''}` });
      return res.json({ success: true, status: 'rejected' });
    }
    const deleted = await User.findOneAndDelete({ id: request.userId });
    if (!deleted) return res.status(404).json({ error: 'User not found' });
    await AccountDeleteRequest.findOneAndUpdate({ userId: request.userId },
      { $set: { status: 'accepted', reviewedAt: Date.now(), reviewedBy: admin.id, reviewedByName: admin.name || admin.username || '' } });
    await logAdminAction({ byId: admin.id, byName: admin.name || admin.username, action: 'delete_request_accept', targetId: request.userId, targetType: 'user', details: `@${request.username || ''}` });
    res.json({ success: true, status: 'accepted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/users/:id/restrict {reason, until?} (admin) — restricted
// users get 403 {error:'restricted'} on shouts + forum posts while
// restrictedUntil is in the future. POST /:id/unrestrict clears it.
router.post('/:id/restrict', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    const { reason, until } = req.body || {};
    if (!reason || typeof reason !== 'string') {
      return res.status(400).json({ error: 'reason is required.' });
    }
    const untilMs = until === undefined || until === null ? Date.now() + 7 * 24 * 3600 * 1000 : Number(until);
    if (!Number.isFinite(untilMs) || untilMs <= Date.now()) {
      return res.status(400).json({ error: 'until must be a future epoch-ms timestamp.' });
    }
    const target = await User.findOneAndUpdate(
      { id: req.params.id },
      { $set: { restrictedUntil: untilMs, restrictedReason: reason.slice(0, 500) } },
      { new: true }
    ).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: 'User Restricted',
      targetId: req.params.id,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: reason,
    }).catch(() => {});
    await notifyUser(req.params.id, `Your account has been restricted by an admin. Reason: ${reason}`);
    res.json({ success: true, restrictedUntil: untilMs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/unrestrict', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    const target = await User.findOneAndUpdate(
      { id: req.params.id },
      { $unset: { restrictedUntil: '', restrictedReason: '' } },
      { new: true }
    ).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: 'User Unrestricted',
      targetId: req.params.id,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: '',
    }).catch(() => {});
    await notifyUser(req.params.id, 'Your account restriction has been lifted by an admin.');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:id/trial-moderator {days=7} (admin) — grants the
// moderator role with a server-side expiry. Expiry is enforced in
// requirePermission (middleware/admin.js) and a 5-min interval demotes
// expired trials back to role user (see utils/trialModerator.js).
router.post('/:id/trial-moderator', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    const days = req.body?.days === undefined ? 7 : Number(req.body.days);
    if (!Number.isFinite(days) || days < 1 || days > 90) {
      return res.status(400).json({ error: 'days must be between 1 and 90.' });
    }
    const until = Date.now() + days * 24 * 3600 * 1000;
    const target = await User.findOneAndUpdate(
      { id: req.params.id },
      { $set: { role: 'moderator', trialModeratorUntil: until }, $inc: { tokenVersion: 1 } },
      { new: true }
    ).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: `Trial Moderator Granted (${days}d)`,
      targetId: req.params.id,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: `Expires ${new Date(until).toISOString()}`,
    }).catch(() => {});
    await notifyUser(req.params.id, `You are now a trial moderator for ${days} day(s). Your moderator powers expire on ${new Date(until).toLocaleDateString()}.`);
    res.json({ success: true, role: target.role, trialModeratorUntil: until });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:userId/manage — full manage record for the Manage User
// page (Profile Design 2026-12-07). Admin/moderator ONLY via
// requireAdminOrMod (DB-backed role, not the JWT claim). A normal user gets
// 403 even for their own record — the public GET /:userId is the read path
// for non-staff. Returns the sanitized full record (wallet, bans, strikes,
// permissions) plus a hasActiveSession boolean. sessionToken /
// passwordHash are NEVER sent — sanitizeUser strips them; the page only
// needs to know IF a session exists, not the token itself.
router.get('/:userId/manage', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const user = await User.findOne({
      $or: [ { id: req.params.userId }, { username: req.params.userId } ]
    }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const safe = sanitizeUser(user, false, true);
    safe.hasActiveSession = !!user.sessionToken;
    res.json(safe);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Template Shop (2026-12-10): resolve a profile's EFFECTIVE templates
// for a single-profile response. A stored non-default profileTheme is
// validated (unknown ids fall back to 'default'; themes are Elite-only
// with no purchase gate), and stored uiTemplates choices are resolved
// to the site defaults where they are unowned or expired. List
// endpoints (GET /) do not pay this cost — profiles are the only place
// the theme renders (the identity card itself has no template variants).
async function applyEffectiveTemplates(view, user, reqUserId) {
  if (!view || !user) return view;
  try {
    const now = Date.now();
    const purchases = await TemplatePurchase.find({ userId: user.id, expiresAt: { $gt: now } }).lean();
    const cfg = await SiteConfig.findOne({ id: 'site' }).lean();
    const defaults = tpl.resolveDefaults(cfg && cfg.templateDefaults);
    if (view.profileTheme !== undefined) {
      view.profileTheme = tpl.effectiveProfileTheme(user);
    }
    // Profile Design = Only Me: effective uiTemplates are the OWNER's
    // site-layout choices — only the owner receives them. A visitor's
    // response carries no uiTemplates at all (profileTheme above stays:
    // it renders the visited profile itself).
    if (reqUserId === user.id) {
      view.uiTemplates = tpl.effectiveTemplates(user, purchases, defaults, now);
    } else {
      delete view.uiTemplates;
    }
  } catch (err) {
    // Never fail a profile load over template resolution: fall back to
    // the built-in defaults so the page still renders.
    if (reqUserId === user.id) {
      view.uiTemplates = { ...tpl.DEFAULT_TEMPLATES };
    } else {
      delete view.uiTemplates;
    }
    if (view.profileTheme !== undefined && view.profileTheme !== 'default') {
      view.profileTheme = 'default';
    }
  }
  return view;
}

// GET single user by id field — H-7: authenticated only; others get the
// public projection (moderation fields self/admin only; wallet balances
// public since 2026-12-12, Profile Design data owner-only).
router.get('/:userId', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({
      $or: [ { id: req.params.userId }, { username: req.params.userId } ]
    }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const admin = await isAdminUser(req.user.id);
    const view = await applyEffectiveTemplates(viewOf(user, req.user.id, admin), user, req.user.id);
    // Combined User Rank (2026-12-13) — own and visited profiles alike.
    attachUserRank(view, await rankMapForAllUsers(User));
    // Achievements (2026-12-14): real shout count for Shout Star /
    // Flame / Emperor — live shouts attributed to this user.
    // Anonymous shouts carry userId 'anonymous' (real author in
    // anonAuthorId, never exposed), so they are not counted here.
    view.shoutCount = await Shout.countDocuments({
      userId: user.id,
      status: { $ne: 'pending' },
      isSystem: { $ne: true },
      id: { $not: /^(dcshout_|sysshout_)/ },
    });
    res.json(view);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET user by username — H-7: authenticated only, public projection.
router.get('/by-username/:username', authenticateToken, async (req, res) => {
  try {
    const users = await User.find({ username: req.params.username }).lean();
    const admin = await isAdminUser(req.user.id);
    const ranks = await rankMapForAllUsers(User);
    const views = [];
    for (const u of users) views.push(attachUserRank(await applyEffectiveTemplates(viewOf(u, req.user.id, admin), u, req.user.id), ranks));
    res.json(views);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ── Durable profile photo (2026-12-26 save-network fix) ─────────────
// The browser first tries its direct photo route; when that network
// path fails (or is not configured) the cropped JPEG lands here and
// the bytes live in MongoDB — never on the host's ephemeral disk.
// The public serving URL is versioned, so it can cache immutably and
// a new photo busts the cache by changing ?v=.
const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 2 } });
function sniffImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
router.post('/me/avatar-photo', authenticateToken,
  avatarUpload.fields([{ name: 'main', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]),
  async (req, res) => {
    try {
      const mainFile = req.files?.main?.[0];
      const thumbFile = req.files?.thumb?.[0];
      const mainType = mainFile && sniffImageType(mainFile.buffer);
      if (!mainFile || !mainType) {
        return res.status(415).json({ success: false, message: 'Please choose a JPG, PNG or WebP photo.' });
      }
      const thumbType = thumbFile ? sniffImageType(thumbFile.buffer) : null;
      const now = Date.now();
      await AvatarPhoto.findOneAndUpdate(
        { userId: req.user.id },
        { $set: {
          main: mainFile.buffer,
          thumb: thumbType ? thumbFile.buffer : mainFile.buffer,
          contentType: mainType,
          thumbContentType: thumbType || mainType,
          updatedAt: now,
        } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      const host = req.get('host');
      const protocol = req.headers['x-forwarded-proto'] || req.protocol;
      const base = `${protocol}://${host}/api/users/${encodeURIComponent(req.user.id)}/avatar-photo`;
      const avatarUrl = `${base}?v=${now}`;
      const thumbUrl = `${base}?size=thumb&v=${now}`;
      const before = await User.findOne({ id: req.user.id }).select('avatar').lean();
      const updated = await User.findOneAndUpdate(
        { id: req.user.id },
        { $set: { avatar: avatarUrl, avatarThumb: thumbUrl } },
        { new: true }
      ).lean();
      if (!updated) return res.status(404).json({ success: false, message: 'User not found' });
      if (!before || before.avatar !== avatarUrl) {
        try {
          const exists = await Photo.findOne({ uploadedBy: req.user.id, url: avatarUrl, kind: 'profile' }).lean();
          if (!exists) {
            const photoId = 'ph_' + now + '_' + Math.random().toString(36).substr(2, 6);
            await Photo.findOneAndUpdate(
              { id: photoId },
              { $set: { id: photoId, url: avatarUrl, caption: '', uploadedBy: req.user.id, privacy: 'public', kind: 'profile', timestamp: now },
                $setOnInsert: { likes: 0, lovedBy: [], comments: [], downloads: 0 } },
              { upsert: true, new: true, setDefaultsOnInsert: true }
            );
          }
        } catch (e) { console.warn('Gallery profile-photo auto-post failed (non-fatal):', e.message); }
      }
      res.json({ success: true, data: { avatarUrl, thumbUrl } });
    } catch (err) {
      console.error('avatar-photo save failed:', err.message);
      res.status(500).json({ success: false, message: 'Could not save your photo. Please try again.' });
    }
  });

router.get('/:userId/avatar-photo', async (req, res) => {
  try {
    const photo = await AvatarPhoto.findOne({ userId: req.params.userId }).lean();
    if (!photo || !photo.main) return res.status(404).json({ error: 'Photo not found' });
    const thumb = req.query.size === 'thumb' && photo.thumb;
    const body = thumb ? photo.thumb : photo.main;
    const etag = `"avatar-${req.params.userId}-${photo.updatedAt}-${thumb ? 't' : 'm'}"`;
    res.set('Content-Type', thumb ? (photo.thumbContentType || photo.contentType) : photo.contentType);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('ETag', etag);
    res.set('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.send(Buffer.isBuffer(body) ? body : Buffer.from(body.buffer || body));
  } catch (err) {
    res.status(500).json({ error: 'Could not load photo' });
  }
});

// POST create/upsert user (authenticated users only)
router.post('/', authenticateToken, async (req, res) => {
  try {
    // NOTE: 'username' is deliberately NOT in this list. Renames go through
    // the paid POST /api/username-change route; this upsert must never
    // become a free rename (Home calls addUser on every session restore
    // with the full session user, username included). Username is only
    // set on INSERT for a doc that does not exist yet.
    const allowedFields = ['name', 'avatar', 'avatarThumb', 'bio', 'gender', 'fromCountry', 'currentLocation', 'customStatus'];
    const safeData = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) safeData[key] = req.body[key];
    }
    // Session-restore upsert must never erase a real uploaded photo:
    // Home posts the local session snapshot on mount, and a stale
    // empty/placeholder avatar there used to overwrite the ImgBB
    // photo in DB (own profile fell back to the gender silhouette).
    const isPlaceholder = (v) => !v || /picsum\.photos\/seed\//i.test(String(v)) || /ui-avatars\.com/i.test(String(v)) || /robohash\.org/i.test(String(v));
    if (isPlaceholder(safeData.avatar)) delete safeData.avatar;
    if (isPlaceholder(safeData.avatarThumb)) delete safeData.avatarThumb;
    safeData.id = req.body.id;
    if (!safeData.id) return res.status(400).json({ error: 'User ID required' });
    if (safeData.id !== req.user.id) {
      return res.status(403).json({ error: 'Cannot create/modify another user' });
    }
    // Ghost mode: do not store the visited page (see PATCH guard).
    if (safeData.currentLocation !== undefined) {
      const existing = await User.findOne({ id: safeData.id }).select('ghostMode').lean();
      if (existing && existing.ghostMode) delete safeData.currentLocation;
    }
    const update = { $set: safeData };
    if (typeof req.body.username === 'string' && req.body.username.trim()) {
      update.$setOnInsert = { username: req.body.username.toLowerCase().trim() };
    }
    await User.findOneAndUpdate(
      { id: safeData.id },
      update,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update user (own profile only, field whitelist)
// C-3 / H-9: the allow-list is profile fields ONLY. Economy
// (isPremium, points, plusses, ap, totalAp, weeklyAp, balance_ap),
// presence (isOnline, lastActiveTime) and social-graph fields
// (following, followers — managed only by the /follow routes) are NOT
// client-settable any more. Premium comes from payment/admin only;
// points/AP only from server-side award routes with fixed deltas.
// (Callers that used to PATCH economy fields — Lotto/Premium/Shop pages
// and the apService local sync — now get those fields silently dropped;
// they need server-side endpoints, which is follow-up work, not a
// regression of any server-enforced rule: the old behaviour was the bug.)
router.patch('/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'You can only update your own profile.' });
    }
    const ALLOWED_UPDATE_FIELDS = [
      'name', 'avatar', 'avatarThumb', 'bio', 'gender', 'fromCountry', 'currentLocation',
      'customStatus', 'ghostMode', 'hiddenVisit', 'education', 'work',
      'e2ePublicKey',
    ];
    const STRING_FIELDS = ['name', 'avatar', 'avatarThumb', 'bio', 'gender', 'fromCountry', 'currentLocation', 'customStatus', 'education', 'work', 'e2ePublicKey'];
    const BOOLEAN_FIELDS = ['ghostMode', 'hiddenVisit'];
    for (const f of STRING_FIELDS) {
      if (req.body[f] !== undefined && typeof req.body[f] !== 'string') {
        return res.status(400).json({ error: `Invalid ${f}: must be a string.` });
      }
    }
    for (const f of BOOLEAN_FIELDS) {
      if (req.body[f] !== undefined && typeof req.body[f] !== 'boolean') {
        return res.status(400).json({ error: `Invalid ${f}: must be a boolean.` });
      }
    }
    // Elite Tools (Phase 2): custom status is plain text, at most 80
    // characters, no HTML — enforced here so Settings and the Elite
    // Tools editor share one rule. (The status stays settable from
    // Settings for every member — pre-existing behaviour — while the
    // Elite Tools page presents its editor as an Elite showcase.)
    if (req.body.customStatus !== undefined && !isValidCustomStatus(req.body.customStatus)) {
      return res.status(400).json({ error: 'Custom status must be plain text of at most 80 characters (no HTML).' });
    }
    // Elite Tools (Phase 1): Ghost Mode / Hidden Visits are Elite
    // benefits (advertised on Subscribe; Profile's Elite Tools section
    // already gates its toggles by premiumActive). Turning them ON is
    // Elite-or-staff only — the server enforces it here, not the UI.
    // Turning them OFF is always allowed, so nobody can get stuck in
    // Ghost Mode after their Elite expires.
    if (req.body.ghostMode === true || req.body.hiddenVisit === true) {
      const me = await User.findOne({ id: req.params.userId }).lean();
      if (!me) return res.status(404).json({ error: 'User not found' });
      if (!isPremiumActive(me) && !isStaffUser(me)) {
        return res.status(403).json({ error: 'Ghost Mode and Hidden Visits are Elite benefits. Subscribe to unlock them.' });
      }
    }
    // Username changes are NOT allowed here — they go through the paid
    // POST /api/username-change route (500 points, max once a month, with
    // the same uniqueness + restricted-word rules). A 'username' key in
    // this PATCH is silently dropped by the allow-list above, so the old
    // free rename via Settings no longer works.
    const safeData = {};
    for (const key of ALLOWED_UPDATE_FIELDS) {
      if (req.body[key] !== undefined) safeData[key] = req.body[key];
    }
    // Ghost mode: never store the visited page while ghost is on
    // (turning it on in this same PATCH counts) — defence in depth
    // behind the viewOf strip, so a stale page label cannot resurface.
    if (safeData.currentLocation !== undefined || safeData.ghostMode === true) {
      const meNow = await User.findOne({ id: req.params.userId }).select('ghostMode').lean();
      const ghostOn = safeData.ghostMode !== undefined ? safeData.ghostMode : !!(meNow && meNow.ghostMode);
      if (ghostOn) delete safeData.currentLocation;
    }
    const before = safeData.avatar !== undefined
      ? await User.findOne({ id: req.params.userId }).select('avatar').lean()
      : null;
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: safeData },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    if (safeData.avatar === '') {
      try { await AvatarPhoto.deleteOne({ userId: req.params.userId }); } catch { /* best effort */ }
    }
    // Gallery (2026-12-14): a new profile picture auto-posts to the
    // Gallery as a public 'profile' photo. Only on an actual change to
    // a non-empty URL, deduped by (user, url, kind) so session restores
    // and re-saves never duplicate it. Best-effort: never fail the
    // profile update because the gallery post failed.
    if (safeData.avatar && before && safeData.avatar !== before.avatar) {
      try {
        const exists = await Photo.findOne({ uploadedBy: req.params.userId, url: safeData.avatar, kind: 'profile' }).lean();
        if (!exists) {
          const photoId = 'ph_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
          await Photo.findOneAndUpdate(
            { id: photoId },
            { $set: { id: photoId, url: safeData.avatar.slice(0, 1000), caption: '', uploadedBy: req.params.userId, privacy: 'public', kind: 'profile', timestamp: Date.now() },
              $setOnInsert: { likes: 0, lovedBy: [], comments: [], downloads: 0 } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
          );
        }
      } catch (e) { console.warn('Gallery profile-photo auto-post failed (non-fatal):', e.message); }
    }
    // Self view: the user sees their own assigned powers.
    res.json(sanitizeUser(updated, false, true));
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

// PATCH increment online time — server-authoritative: client-sent
// seconds/dateStr are IGNORED (console tampering cannot mint online
// time). The server credits the capped elapsed gap since the previous
// heartbeat into todayOnlineTime and pays any full-hour reward buckets.
router.patch('/:userId/online-time', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) return res.status(403).json({ error: 'Not authorized.' });
    const result = await recordOnlineHeartbeat(req.params.userId);
    if (!result) return res.status(404).json({ error: 'User not found' });
    await recordMmcOnlineHeartbeat(req.params.userId);
    res.json({ success: true, ...result });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/users/:userId/heartbeat — presence + online-time accrual +
// hourly reward buckets, all server-stamped. { offline: true } marks a
// clean disconnect and credits nothing for the offline gap.
router.post('/:userId/heartbeat', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) return res.status(403).json({ error: 'You can only heartbeat your own presence.' });
    const before = await User.findOne({ id: req.params.userId }).select('isOnline').lean();
    if (!before) return res.status(404).json({ error: 'User not found' });
    const offline = req.body && req.body.offline === true;
    const result = await recordOnlineHeartbeat(req.params.userId, { offline, activeInteraction: req.body?.activeInteraction === true });
    if (!offline && !before.isOnline) notifyFollowersOnline(req.params.userId).catch(() => {});
    if (!offline) await recordMmcOnlineHeartbeat(req.params.userId);
    res.json({ success: true, isOnline: !offline, lastActiveTime: Date.now(), ...result });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/users/:userId/award-points - Increment points (daily/weekly/all-time)
// C-3: capped — max 100 points per call, max 500 per day (Dhaka date,
// tracked server-side in awardPointsDay/awardPointsToday), and a reason
// string is required so awards are attributable. The only in-repo caller
// is mongoService.awardPoints, which must now pass { points, reason }.
// Unbounded self-awards were the bug: +999,999,999 points in one call.
const AWARD_POINTS_MAX_PER_CALL = 100;
const AWARD_POINTS_MAX_PER_DAY = 500;
router.post('/:userId/award-points', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { points, reason } = req.body;
    if (!points || typeof points !== 'number' || !Number.isFinite(points) || points <= 0 || points > AWARD_POINTS_MAX_PER_CALL) {
      return res.status(400).json({ error: `Invalid points value: must be a number between 1 and ${AWARD_POINTS_MAX_PER_CALL}.` });
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'A reason is required for awarding points.' });
    }
    const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const weekKey = dhakaWeekKey();
    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    // Per-day cap, enforced atomically: the update only applies while the
    // stored daily total for today is still under the cap, so concurrent
    // calls cannot both slip through. A new day resets the counter.
    const alreadyToday = user.awardPointsDay === bd ? (user.awardPointsToday || 0) : 0;
    if (alreadyToday + points > AWARD_POINTS_MAX_PER_DAY) {
      return res.status(429).json({ error: `Daily award limit reached (${AWARD_POINTS_MAX_PER_DAY} points/day).`, awardedToday: alreadyToday });
    }
    // Wallet audit E14+E22: ONE aggregation-pipeline update, so the
    // day/week rollover zeroes and the daily-cap accounting are atomic.
    // The old read-then-branch code let two concurrent NEW-DAY calls
    // both $set awardPointsToday=points while $inc-ing points twice;
    // the pipeline $cond derives everything from the stored doc at
    // write time, and the filter only matches while today is still
    // under the cap (same-day) or the stored day is not today (new
    // day — the first writer flips awardPointsDay, the second then
    // matches the same-day branch and is capped correctly).
    const pipelineUpdate = [{
      $set: {
        points: { $add: [{ $ifNull: ['$points', 0] }, points] },
        todayXp: { $cond: [{ $eq: ['$todayXpDate', bd] }, { $add: [{ $ifNull: ['$todayXp', 0] }, points] }, points] }, todayXpDate: bd,
        dailyPoints: { $cond: [{ $eq: ['$lastDailyReset', bd] }, { $add: [{ $ifNull: ['$dailyPoints', 0] }, points] }, points] },
        weeklyPoints: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, { $add: [{ $ifNull: ['$weeklyPoints', 0] }, points] }, points] },
        weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, { $ifNull: ['$weeklyAp', 0] }, 0] },
        awardPointsToday: { $cond: [{ $eq: ['$awardPointsDay', bd] }, { $add: [{ $ifNull: ['$awardPointsToday', 0] }, points] }, points] },
        awardPointsDay: bd,
        lastDailyReset: bd,
        lastWeeklyReset: weekKey,
      },
    }];
    const filter = {
      id: req.params.userId,
      $or: [
        { awardPointsDay: bd, awardPointsToday: { $lte: AWARD_POINTS_MAX_PER_DAY - points } },
        { awardPointsDay: { $ne: bd } },
      ],
    };
    const updated = await User.findOneAndUpdate(filter, pipelineUpdate, { new: true }).lean();
    if (!updated) {
      return res.status(429).json({ error: `Daily award limit reached (${AWARD_POINTS_MAX_PER_DAY} points/day).` });
    }
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('users', 'user:points', { userId: req.params.userId, points: updated?.points, dailyPoints: updated?.dailyPoints, weeklyPoints: updated?.weeklyPoints });
    }
    // Level-up browser push (fire-and-forget; fires only on a real level
    // increase — 150 XP / level — and only once per level).
    maybeNotifyLevelUp(req.params.userId, user.points || 0, updated.points || 0).catch(() => {});
    res.json({ success: true, points, awardedToday: updated.awardPointsToday || alreadyToday + points });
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
//
// H-4: silver and color coins now get the SAME treatment as golden:
// a 5/day cap with an atomic filter guard, AND the claim is verified
// against the Game document first — the coin must currently be spawned
// (active, with this spawnTime) and is atomically claimed on the Game doc
// (active -> false, claimedBy = token holder) before any credit is
// applied, so a coin that never spawned (or was already claimed) pays
// nothing, no matter what spawnTime the client sends.
//
// Phase 3 (Elite economy): active Elite members (isPremiumActive —
// isPremium + unexpired, incl. the VIP day pass) get DOUBLE AP per grab
// (Golden +20, Silver/Color +10) and a HIGHER daily limit (7/day instead
// of 5/day). Both are read from the claimant's server-side User doc on
// every claim — never from the client — and the awarded AP / limit are
// returned so the client only ever DISPLAYS the server's numbers.
const DAILY_COIN_LIMIT = 5;   // free members (Elite: ELITE_DAILY_LIMIT)
const ELITE_DAILY_LIMIT = 7;
const AP_GOLDEN = 10;
const AP_SILVER_COLOR = 5;
const AP_GOLDEN_ELITE = 20;
const AP_SILVER_COLOR_ELITE = 10;
const COIN_GAME_IDS = { golden: 'golden_coin', silver: 'silver_coin', color: 'color_ball' };

router.post('/:userId/claim-coin', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const { type, spawnTime } = req.body;
    if (!['golden', 'silver', 'color'].includes(type)) {
      return res.status(400).json({ error: 'Invalid coin type' });
    }
    const spawnMs = Number(spawnTime);
    if (!Number.isFinite(spawnMs) || spawnMs <= 0) {
      return res.status(400).json({ error: 'spawnTime is required: claim only a coin that actually spawned.' });
    }

    // AUDIT-D: enforce the event windows server-side. A coin dropped just
    // before the window ended stays `active` in the Game doc until
    // claimed, so without this a 23:59 coin was still claimable (and paid
    // out) at 00:46 AM. Windows mirror server/routes/games.js SPAWN_RULES
    // (Dhaka time): golden/color 5 PM–12 AM, silver 10 AM–3 PM. The
    // server spawn timer also expires live coins at window end; this is
    // the guarantee that a closed-window claim is rejected even in the
    // ≤60s before that tick runs.
    const CLAIM_WINDOWS = { golden: [17, 24], silver: [10, 15], color: [17, 24] };
    const dhakaHour = new Date(Date.now() + 6 * 3600 * 1000).getUTCHours();
    const [winStart, winEnd] = CLAIM_WINDOWS[type];
    const outsideWindow = dhakaHour < winStart || dhakaHour >= winEnd;
    const gameId = COIN_GAME_IDS[type];
    if (outsideWindow) {
      // Sole exception: an admin Force Drop (game.manage) stamped this
      // exact spawn forceOpen with an unexpired 30-minute expiry. A
      // normal leftover coin, a forged spawnTime, or an expired force
      // coin is still closed. The atomic claim below re-checks the
      // expiry in its filter, so this read cannot race the credit.
      const liveGame = await Game.findOne({ id: gameId, active: true, spawnTime: spawnMs }).lean();
      if (!isForceOpen(liveGame)) {
        return res.status(409).json({ error: 'This event is closed right now. Coins drop daily 5:00 PM to 12:00 AM BDT (silver 10:00 AM to 3:00 PM BDT).' });
      }
    }

    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Phase 3: the claimant's Elite status decides BOTH the AP award and
    // the daily limit for this claim. Read once, from the server doc.
    const isElite = isPremiumActive(user);
    const dailyLimit = isElite ? ELITE_DAILY_LIMIT : DAILY_COIN_LIMIT;
    const apAward = type === 'golden'
      ? (isElite ? AP_GOLDEN_ELITE : AP_GOLDEN)
      : (isElite ? AP_SILVER_COLOR_ELITE : AP_SILVER_COLOR);

    const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const weekKey = dhakaWeekKey();

    // Server-side daily-limit pre-checks (the atomic filter on the update
    // below is the backstop against concurrent claims).
    const todayGrabs = (user.dailyGrabs && user.dailyGrabs[bd]) || 0;
    const dayRolledOver = user.lastDailyReset !== bd;
    if (type === 'golden' && todayGrabs >= dailyLimit) {
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${todayGrabs}/${dailyLimit} coins today.`, dailyGrabs: todayGrabs, dailyGrabLimit: dailyLimit });
    }
    if (type === 'silver' && !dayRolledOver && (user.dailySilverPoints || 0) >= dailyLimit) {
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${dailyLimit}/${dailyLimit} silver coins today.`, dailyGrabLimit: dailyLimit });
    }
    if (type === 'color' && !dayRolledOver && (user.dailyColorBalls || 0) >= dailyLimit) {
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${dailyLimit}/${dailyLimit} color balls today.`, dailyGrabLimit: dailyLimit });
    }

    // H-4: verify the spawn against the Game doc and atomically claim it.
    // The claim only succeeds while the coin is still active with exactly
    // this spawnTime — a second claimant (or a fabricated spawnTime) gets
    // nothing. Claims are stamped here, never via PATCH /games.
    // Preserve force state for release-on-credit-failure below: the
    // claim update clears it, so a failed credit must restore the same
    // unexpired force coin rather than a normal closed-window coin.
    const forceStateBeforeClaim = outsideWindow
      ? await Game.findOne({ id: gameId, active: true, spawnTime: spawnMs }).select('forceOpen forceExpiresAt forceOpenedBy').lean()
      : null;
    const claimFilter = { id: gameId, active: true, spawnTime: spawnMs };
    if (outsideWindow) {
      claimFilter.forceOpen = true;
      claimFilter.forceExpiresAt = { $gt: Date.now() };
    }
    const claimedGame = await Game.findOneAndUpdate(
      claimFilter,
      { $set: { active: false, claimedBy: req.user.id, claimedByName: user.name || user.username || '', claimedByAvatar: user.avatar || '', claimTime: Date.now(), ...clearedForceOpenFields() } },
      { new: true }
    );
    if (!claimedGame) {
      return res.status(400).json({ error: 'Coin is not active or was already claimed.' });
    }

    const update = { $inc: {}, $set: {} };

    // Reset daily/weekly logic for all coins.
    // BUG FIX (2026-12-16, coin/AP not adding to Profile): on a day/week
    // rollover the reset $set the claimed type's counter to 0 AND the
    // credit below $inc-ed the SAME path — MongoDB rejects that update
    // ("Updating the path 'dailySilverPoints' would create a conflict"),
    // so the whole credit (coin + AP) failed AFTER the Game doc had
    // already been claimed: toast, coin gone, Profile/Home unchanged.
    // It bites whenever the midnight reset job (server/index.js) has not
    // run first — e.g. the Render backend slept overnight. Same correct
    // pattern as activities.js/shouts.js: on rollover the claimed
    // counter lands in $set as 1 (= this claim), other counters $set 0,
    // and only same-period counters are $inc-ed.
    const DAILY_FIELD = { golden: 'dailyGoldenCoins', silver: 'dailySilverPoints', color: 'dailyColorBalls' };
    const WEEKLY_FIELD = { golden: 'weeklyGoldenCoins', silver: 'weeklySilverPoints', color: 'weeklyColorBalls' };
    const dailyReset = user.lastDailyReset !== bd;
    if (dailyReset) {
        update.$set.lastDailyReset = bd;
        for (const f of Object.values(DAILY_FIELD)) update.$set[f] = f === DAILY_FIELD[type] ? 1 : 0;
        // dailyGrabs is keyed by Dhaka date, so no reset is needed for it.
    }
    // Wallet audit E14: weeklyAp ALSO resets on week rollover (it
    // accumulated forever before). The reset lands in $set (= this
    // claim's award) instead of $inc, so no $inc/$set conflict.
    let weeklyApReset = false;
    const weeklyReset = user.lastWeeklyReset !== weekKey;
    if (weeklyReset) {
        update.$set.lastWeeklyReset = weekKey;
        for (const f of Object.values(WEEKLY_FIELD)) update.$set[f] = f === WEEKLY_FIELD[type] ? 1 : 0;
        update.$set.weeklyAp = apAward;
        weeklyApReset = true;
    }
    // Daily/weekly counters: $inc only when the period did NOT roll
    // over (on rollover they were $set to 1 above).
    if (!dailyReset) update.$inc[DAILY_FIELD[type]] = 1;
    if (!weeklyReset) update.$inc[WEEKLY_FIELD[type]] = 1;

    if (type === 'golden') {
        update.$inc.goldenCoins = 1;
        // Atomic daily-grab counter, keyed by the server-computed Dhaka date.
        update.$inc[`dailyGrabs.${bd}`] = 1;
        // AP granted atomically with the coin (same update) — doubled
        // for active Elite (Phase 3).
        update.$inc.ap = apAward;
        update.$inc.balance_ap = apAward; // M11 mirror of canonical `ap`
        update.$inc.totalAp = apAward;
        if (!weeklyApReset) update.$inc.weeklyAp = apAward; // E14: on week rollover weeklyAp was $set above (= apAward)
    } else if (type === 'silver') {
        update.$inc.silverPoints = 1;
        // AP (SILVER_COIN_COLOR_BALL) granted atomically with the coin,
        // so the client needs no separate /ap/adjust call — doubled for
        // active Elite (Phase 3).
        update.$inc.ap = apAward;
        update.$inc.balance_ap = apAward;
        update.$inc.totalAp = apAward;
        if (!weeklyApReset) update.$inc.weeklyAp = apAward; // E14: on week rollover weeklyAp was $set above (= apAward)
    } else if (type === 'color') {
        update.$inc.colorBalls = 1;
        // AP (SILVER_COIN_COLOR_BALL) granted atomically with the ball —
        // doubled for active Elite (Phase 3).
        update.$inc.ap = apAward;
        update.$inc.balance_ap = apAward;
        update.$inc.totalAp = apAward;
        if (!weeklyApReset) update.$inc.weeklyAp = apAward; // E14: on week rollover weeklyAp was $set above (= apAward)
    }

    if (spawnTime) {
       update.$set.lastClaimId = `${type}_coin_${spawnTime}`;
    }

    if (Object.keys(update.$inc).length === 0) delete update.$inc;
    if (Object.keys(update.$set).length === 0) delete update.$set;

    // Atomic guard: the update only applies while today's count is still
    // below the limit, so two concurrent claims cannot both slip through.
    // The limit is the claimant's own (7 for active Elite, 5 otherwise).
    const filter = { id: req.params.userId };
    if (type === 'golden') {
      filter.$or = [
        { [`dailyGrabs.${bd}`]: { $exists: false } },
        { [`dailyGrabs.${bd}`]: { $lt: dailyLimit } },
      ];
    } else if (type === 'silver') {
      // Day rolled over: the $set above zeroes the counter, so no guard
      // is needed; otherwise the stored counter must still be below the
      // claimant's limit (a missing counter counts as 0).
      if (!dayRolledOver) {
        filter.$or = [
          { dailySilverPoints: { $exists: false } },
          { dailySilverPoints: { $lt: dailyLimit } },
        ];
      }
    } else if (type === 'color') {
      if (!dayRolledOver) {
        filter.$or = [
          { dailyColorBalls: { $exists: false } },
          { dailyColorBalls: { $lt: dailyLimit } },
        ];
      }
    }

    let updated;
    try {
      updated = await User.findOneAndUpdate(filter, update, { new: true }).lean();
    } catch (creditErr) {
      // Credit write failed AFTER the Game doc was claimed (2026-12-16
      // rollover-conflict bug): release the coin so it is not silently
      // eaten with nobody credited, then surface the error.
      await Game.findOneAndUpdate(
        { id: gameId, claimedBy: req.user.id, spawnTime: spawnMs },
        { $set: {
          active: true, claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0,
          ...(forceStateBeforeClaim && isForceOpen({ ...forceStateBeforeClaim, active: true })
            ? { forceOpen: true, forceExpiresAt: forceStateBeforeClaim.forceExpiresAt, forceOpenedBy: forceStateBeforeClaim.forceOpenedBy || null }
            : clearedForceOpenFields()),
        } }
      ).catch(() => {});
      throw creditErr;
    }
    if (!updated) {
      // Daily cap hit concurrently: release the Game claim so the coin can
      // still be claimed by someone else (nobody was credited).
      await Game.findOneAndUpdate(
        { id: gameId, claimedBy: req.user.id, spawnTime: spawnMs },
        { $set: {
          active: true, claimedBy: null, claimedByName: null, claimedByAvatar: null, claimTime: 0,
          ...(forceStateBeforeClaim && isForceOpen({ ...forceStateBeforeClaim, active: true })
            ? { forceOpen: true, forceExpiresAt: forceStateBeforeClaim.forceExpiresAt, forceOpenedBy: forceStateBeforeClaim.forceOpenedBy || null }
            : clearedForceOpenFields()),
        } }
      );
      return res.status(429).json({ error: `Daily limit reached! You've grabbed ${dailyLimit}/${dailyLimit} coins today.`, dailyGrabs: dailyLimit, dailyGrabLimit: dailyLimit });
    }
    // Track AP earned today (Dhaka day). Nothing displays todayAp any
    // more (the identity card's "Today Active Point" box is gone since
    // 2026-12-10) — kept because it is harmless and may be used later.
    // Best-effort — never breaks the claim.
    await recordApEarned(req.params.userId, apAward);
    // Wallet audit F6/#11: record the claim server-side so GET
    // /api/games/winners can serve the real apAwarded per claim.
    // Best-effort — a failed write must never break the claim.
    try {
      const claimId = `gclaim_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const GameClaim = require('../models/GameClaim');
      await GameClaim.findOneAndUpdate(
        { id: claimId },
        { $set: { id: claimId, userId: req.params.userId, name: user.name || '', username: user.username || '', avatar: user.avatar || '', type, apAwarded: apAward, createdAt: Date.now() } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (e) {
      console.warn('[claim-coin] GameClaim write failed (non-fatal):', e.message);
    }
    // Today's count for this coin type, from the post-update doc — the
    // coin pages render their "Today's Grabs" pips from this, never from
    // a client-side count.
    const dailyCount = type === 'golden'
      ? ((updated.dailyGrabs && updated.dailyGrabs[bd]) || 0)
      : type === 'silver' ? (updated.dailySilverPoints || 0) : (updated.dailyColorBalls || 0);
    res.json({ success: true, updated, dailyGrabs: (updated.dailyGrabs && updated.dailyGrabs[bd]) || 0, dailyCount, dailyGrabLimit: dailyLimit, apAwarded: apAward, isElite });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/users/:userId - Delete user permanently (own account or admin only)
router.delete('/:userId', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (req.params.userId === req.user.id) {
      return res.status(403).json({ error: 'You cannot delete your own account directly. Send a delete request from Settings; Admin must accept it.' });
    }
    if (!user || user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to delete this user.' });
    }
    {
      const pinCheck = checkStaffPinUnlock(req, user);
      if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    }
    const deleted = await User.findOneAndDelete({ id: req.params.userId });
    if (!deleted) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// (GET /meta/next-user-id now lives above GET /:userId — see the M-4 note
// there. It is admin-only and read-only; the counter advances only in
// registration.)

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
    const alreadyFollowing = following.includes(req.params.id);
    if (!following.includes(req.params.id)) following.push(req.params.id);
    if (!followers.includes(followerId)) followers.push(followerId);

    await User.findOneAndUpdate({ id: followerId }, { $set: { following } });
    await User.findOneAndUpdate({ id: req.params.id }, { $set: { followers } });

    if (global.__socketEmitter) {
      global.__socketEmitter.emitToUser(req.params.id, 'user:followed', { followerId, followerName: follower.name });
    }

    // Browser push: new follower (only on a fresh follow, not a re-follow).
    // Fire-and-forget; the target's pref gates it.
    if (!alreadyFollowing) {
      firePush(req.params.id, 'new-follower', {
        title: `${follower.name || follower.username || 'Someone'} started following you`,
        body: `${follower.name || follower.username || 'Someone'} is now following you on FriendsBD.`,
        url: `/profile/${followerId}`,
        tag: `friendsbd:follow:${followerId}`,
      });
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

// GET /api/users/:id/suggested - Get suggested users to follow — H-7:
// authenticated only, public projection.
router.get('/:id/suggested', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const following = user.following || [];
    const allUsers = await User.find({}).lean();
    const admin = await isAdminUser(req.user.id);
    const suggested = allUsers
      .filter(u => u.id !== req.params.id && !following.includes(u.id) && !u.isBot)
      .sort(() => Math.random() - 0.5)
      .slice(0, 10)
      .map(u => viewOf(u, req.user.id, admin));

    res.json(suggested);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Moderator Tools permissions (P1) ─────────────────────────────────────
// PATCH /api/users/:id/mod-tool-permissions — admin only. Replaces the
// target's per-tool visibility list (validated against the 26-key
// registry; an unknown key or a non-array is rejected, never silently
// stored). Takes effect on the target's next GET /api/mod-tools fetch —
// the list endpoint reads the DB fresh every time, so no re-login is
// needed. Admins never need entries (they see every implemented tool);
// assigning tools to a plain member stores the list but changes nothing
// until the account is made a moderator. Demoting to role 'user' clears
// the list (see the admin-update route below).
router.patch('/:id/mod-tool-permissions', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { tools } = req.body || {};
    if (!Array.isArray(tools) || tools.some((t) => typeof t !== 'string' || !MOD_TOOL_KEYS.includes(t))) {
      return res.status(400).json({ error: `tools must be an array of known tool keys: ${MOD_TOOL_KEYS.join(', ')}.` });
    }
    const deduped = [...new Set(tools)];
    const updated = await User.findOneAndUpdate(
      { id: req.params.id },
      { $set: { modToolPermissions: deduped } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: `Mod Tool Permissions: ${deduped.join(', ') || '(none)'}`,
      targetId: req.params.id,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser?.name || 'Admin',
      details: 'Moderator Tools permissions updated',
    });
    res.json({ id: updated.id, modToolPermissions: updated.modToolPermissions || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:id/mod-tools-preview — admin only (Moderator Tools
// P3). The tools the target would see on /mod-tools (implemented ∩
// permitted, via the same visibleModToolsFor() the list endpoint uses),
// so the admin ticking permissions sees the resulting visible set
// without logging in as that moderator.
router.get('/:id/mod-tools-preview', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const target = await User.findOne({ id: req.params.id }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    res.json({ id: target.id, username: target.username || '', name: target.name || '', role: target.role, tools: visibleModToolsFor(target) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/admin-identity — Admin only: change ANY
// user's username and/or display name from the Manage page
// (2026-12-13). Dedicated route, not an admin-update allow-list
// addition: identity fields need their own validation + audit shape.
//   - Username: same format as the paid rename route
//     (server/routes/usernameChange.js — 3–20 chars, letters/numbers/
//     underscore), stored lowercase, restricted words rejected,
//     unique case-insensitively across other users. Registration
//     itself only lowercases/trims client-side, so this is the
//     strictest existing username rule, applied server-side.
//   - Display name: 1–100 chars, plain text (no angle brackets),
//     unique case-insensitively across other users (registration
//     rejects duplicate full names; login-by-name needs it too).
//   - Unchanged values skip validation, so an admin can edit one
//     field of a legacy account (e.g. @admin / "System Admin")
//     without the other tripping restricted-word rules.
//   - Old username is kept in previousUsernames[] (same history the
//     paid rename writes). usernameChangedAt is NOT stamped: an admin
//     correction does not consume the user's paid monthly change.
//   - Internal `id` never changes — data, URLs by id, referral code
//     and sessions stay linked. Historical shout/activity username
//     snapshots are not rewritten; by-username lookup and login use
//     the new username immediately.
// { username?, name?, reason } — reason required (audit log).
router.post('/:userId/admin-identity', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { username, name, reason } = req.body || {};
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    if (username === undefined && name === undefined) {
      return res.status(400).json({ error: 'Provide a username and/or display name to change.' });
    }
    if (username !== undefined && typeof username !== 'string') {
      return res.status(400).json({ error: 'Username must be a string.' });
    }
    if (name !== undefined && typeof name !== 'string') {
      return res.status(400).json({ error: 'Display name must be a string.' });
    }
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });

    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const updates = {};
    const changes = [];

    if (username !== undefined) {
      const nextUsername = username.trim().toLowerCase();
      if (nextUsername !== String(target.username || '').toLowerCase()) {
        if (!isValidUsername(nextUsername)) {
          return res.status(400).json({ error: 'Username must be 3–20 characters, letters, numbers and underscore only.' });
        }
        if (containsRestrictedWord(nextUsername)) {
          return res.status(400).json({ error: "You cannot use restricted words like admin, moderator, staff, or the founder's name." });
        }
        const clash = await User.findOne({
          username: { $regex: `^${escapeRe(nextUsername)}$`, $options: 'i' },
          id: { $ne: target.id },
        }).lean();
        if (clash) return res.status(409).json({ error: 'This Username is already taken! Please choose another one.' });
        updates.username = nextUsername;
        changes.push(`username @${target.username || '—'} -> @${nextUsername}`);
      }
    }

    if (name !== undefined) {
      const nextName = name.trim();
      if (nextName !== String(target.name || '')) {
        if (!nextName || nextName.length > 100 || /[<>]/.test(nextName)) {
          return res.status(400).json({ error: 'Display name must be 1–100 characters of plain text (no HTML).' });
        }
        const clash = await User.findOne({
          name: { $regex: `^${escapeRe(nextName)}$`, $options: 'i' },
          id: { $ne: target.id },
        }).lean();
        if (clash) return res.status(409).json({ error: 'This Display Name is already registered! Please use a different name.' });
        updates.name = nextName;
        changes.push(`display name "${target.name || '—'}" -> "${nextName}"`);
      }
    }

    if (changes.length === 0) {
      return res.status(400).json({ error: 'No identity changes to save.' });
    }

    const update = { $set: updates };
    if (updates.username && target.username) {
      update.$push = { previousUsernames: target.username };
    }
    const updated = await User.findOneAndUpdate(
      { id: target.id },
      update,
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });

    await logAdminAction({
      byId: req.user.id,
      byName: req.adminUser?.name || req.adminUser?.username || 'System Admin',
      action: `Admin Identity Change: ${changes.join(', ')}`,
      targetId: target.id,
      targetType: 'user',
      details: reason.trim(),
    });
    await notifyUser(target.id, `An admin updated your profile identity: ${changes.join(', ')}.`);
    res.json({ success: true, changes, user: sanitizeUser(updated, false, true) });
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
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });

    const { reason, updates } = req.body;
    if (!reason) return res.status(400).json({ error: 'Reason is required' });
    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'updates object is required' });
    }

    // Auto 7-day ban trigger
    if (updates.strikes >= 3) {
      updates.isBanned = true;
    }

    // Only allow specific fields for admin update. This is the ADMIN list:
    // it may include economy fields (points, reputation_points, balls,
    // stamina, AP) that the SELF-update allow-list must never contain
    // (C-3) - the ExecutiveApprovalDashboard RP credit and the AdminPanel
    // stat edits go through here (H-8 final sweep: reputation_points,
    // goldenBalls, colorBalls, totalAp and stamina were
    // missing, so those credits were silently dropped server-side).
    // Phase 1 adds premiumExpiry (Premium extend: set isPremium +
    // premiumExpiry together) and badges (ManageUser badge toggles were
    // silently dropped by this list).
    const ALLOWED_ADMIN_UPDATES = ['role', 'user_role', 'isPremium', 'premiumExpiry', 'premiumUntil', 'isBanned', 'isShadowBanned', 'pmBan', 'shoutBan', 'chatBan', 'strikes', 'isVerified', 'level', 'points', 'silverPoints', 'goldenCoins', 'ap', 'plusses', 'balance_ap', 'balance_taka', 'reputation_points', 'goldenBalls', 'colorBalls', 'totalAp', 'stamina', 'badges', 'permissions', 'trialModeratorUntil', 'restrictedUntil', 'restrictedReason'];
    const safeUpdates = {};
    for (const key of ALLOWED_ADMIN_UPDATES) {
      if (updates[key] !== undefined) safeUpdates[key] = updates[key];
    }
    // Power Checklist: only known keys may be assigned, and only as an
    // array of strings — an unknown key or a non-array is rejected, never
    // silently stored.
    if (safeUpdates.permissions !== undefined) {
      if (!Array.isArray(safeUpdates.permissions) || safeUpdates.permissions.some(p => typeof p !== 'string' || !PERMISSION_KEYS.includes(p))) {
        return res.status(400).json({ error: `permissions must be an array of known keys: ${PERMISSION_KEYS.join(', ')}.` });
      }
      safeUpdates.permissions = [...new Set(safeUpdates.permissions)];
    }
    // Demoting to a plain user clears the checklist — powers must never
    // silently reappear if the person is made a moderator again later.
    // Same for the Moderator Tools list: a demoted account keeps no tool
    // visibility to regain on re-promotion.
    if (safeUpdates.role === 'user') {
      safeUpdates.permissions = [];
      safeUpdates.modToolPermissions = [];
    }

    const beforeRp = safeUpdates.reputation_points !== undefined
      ? await User.findOne({ id: req.params.userId }).select('reputation_points').lean() : null;
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      // H-2: a ban or a role change revokes the target's sessions, so a
      // banned/demoted user cannot keep using an old JWT.
      { $set: safeUpdates, ...((safeUpdates.isBanned !== undefined || safeUpdates.role !== undefined || safeUpdates.user_role !== undefined) ? { $inc: { tokenVersion: 1 } } : {}) },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });

    if (beforeRp && Number(safeUpdates.reputation_points) !== Number(beforeRp.reputation_points || 0)) {
      await recordRpHistory({
        userId: req.params.userId,
        amount: Number(safeUpdates.reputation_points) - Number(beforeRp.reputation_points || 0),
        sourceType: 'admin_set',
        reason: `Admin RP adjustment: ${reason}`,
        actorId: req.user.id, actorName: adminUser.name || adminUser.username || 'Admin',
        balanceAfter: updated.reputation_points,
      });
    }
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

    res.json(sanitizeUser(updated, false, true));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/equip-frame — Admin only. Template-match
// (2026-12-07): equip a profile-shop frame for a user for FREE — no
// points / RP are deducted. The frameId is validated against the
// profile-shop catalog (server/routes/shop.js) so only real frames can
// be equipped; ownership (cosmetics[]) and the equipped frame
// (activeCosmetics.frame) are set in one atomic update, and the grant
// is written to AdminLog like admin-update. Trigger: the admin's own
// profile calls this once on load (Profile.tsx, localStorage-flagged)
// to equip the Golden Frame for @admin, whose live record has no
// activeCosmetics. This is the ONLY new server write in this build;
// shop prices and the RP economy are untouched.
router.post('/:userId/equip-frame', authenticateToken, async (req, res) => {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    const { frameId, reason } = req.body || {};
    const { SHOP_CATALOG } = require('./shop');
    const frame = SHOP_CATALOG.find((i) => i.id === frameId && i.kind === 'frame');
    if (!frame) return res.status(400).json({ error: 'Unknown frame id.' });
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $addToSet: { cosmetics: frameId }, $set: { 'activeCosmetics.frame': frameId } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: `Equip Frame: ${frame.name} (${frameId}) — free grant`,
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser.name || 'System Admin',
      details: reason || 'Template-match golden frame grant',
    });
    res.json({ success: true, frame: frameId, activeCosmetics: updated.activeCosmetics || {} });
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
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });

    const { reason } = req.body;
    if (!reason) return res.status(400).json({ error: 'Reason is required' });

    // H-2: force-logout now actually revokes JWT sessions by bumping
    // tokenVersion (nulling the legacy sessionToken alone was a no-op —
    // JWT auth never read it).
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: { sessionToken: null, sessionExpiry: 0 }, $inc: { tokenVersion: 1 } },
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

// POST /api/users/:userId/change-password — admin only: set a user's
// password (account recovery, compromised account). There was no endpoint
// for this before — admin-update's allow-list must never contain
// passwordHash (C-3), so this is a dedicated route, not an allow-list
// addition. { newPassword, reason }.
//   - bcryptjs, 12 salt rounds, minimum 6 characters — the same rules
//     as registration / reset / self-service change (auth.js).
//   - H-2: tokenVersion is bumped, so the user's old sessions (all
//     devices) are revoked immediately; any pending reset token is cleared.
//   - mustChangePassword is set, so on next login the user is routed to
//     pick their own password (the admin-set one is temporary).
//   - The password value is never returned, never logged, and never stored
//     in the audit log — only the action + reason are logged.
//   - An admin cannot change their OWN password here (that would revoke
//     their own session mid-action); own password changes go through
//     POST /api/auth/change-password.
router.post('/:userId/change-password', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { newPassword, reason } = req.body;
    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    if (req.params.userId === req.user.id) {
      return res.status(400).json({ error: 'Use your own account settings to change your own password.' });
    }
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    const target = await User.findOne({ id: req.params.userId });
    if (!target) return res.status(404).json({ error: 'User not found' });
    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await User.findOneAndUpdate(
      { id: target.id },
      {
        $set: { passwordHash: newHash, mustChangePassword: true },
        $inc: { tokenVersion: 1 },
        $unset: { resetToken: '', resetTokenExpiry: '' },
      }
    );
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action: 'Admin Password Change',
      targetId: target.id,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: adminUser?.name || adminUser?.username || 'System Admin',
      details: reason.trim(),
    });
    res.json({ success: true, message: 'Password changed. The user must log in with the new password and will be asked to set their own.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/adjust-balance — admin only: signed delta for
// one economy field, applied atomically with a non-negative guard, so a
// balance can never go below zero (the guard is in the update filter, so
// concurrent adjustments cannot race past zero either). This is the
// DELTA endpoint; admin-update above is the ABSOLUTE-value endpoint —
// both exist because ExecutiveApprovalDashboard / ManageUser need deltas
// while role/premium/ban management needs absolute sets.
// { field, delta, reason }. `ap` deltas also mirror to balance_ap (the
// M11 canonical mirror, same as claim-coin).
const ADJUSTABLE_FIELDS = ['points', 'ap', 'plusses', 'goldenCoins', 'silverPoints', 'colorBalls', 'goldenBalls', 'balance_ap', 'balance_taka', 'reputation_points'];
router.post('/:userId/adjust-balance', authenticateToken, requirePermission('balance.adjust'), async (req, res) => {
  try {
    const { field, delta, reason } = req.body;
    if (!ADJUSTABLE_FIELDS.includes(field)) {
      return res.status(400).json({ error: `field must be one of: ${ADJUSTABLE_FIELDS.join(', ')}.` });
    }
    if (typeof delta !== 'number' || !Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) {
      return res.status(400).json({ error: 'delta must be a non-zero integer.' });
    }
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    // Admin-only give (2026-12-13, user rule): ADDING AP, Golden Balls
    // or Taka Balance is Admin-only. A moderator holding balance.adjust
    // may still Take (delta < 0) those and adjust every other currency;
    // only the give direction is gated, checked against the actor's DB
    // role (req.adminUser is loaded fresh by requirePermission).
    // balance_ap is the AP mirror field, so it carries the same gate —
    // otherwise a moderator could give AP through the mirror.
    const ADMIN_ONLY_GIVE = {
      ap: 'AP can only be added by an Admin.',
      balance_ap: 'AP can only be added by an Admin.',
      goldenBalls: 'Golden Balls can only be added by an Admin.',
      balance_taka: 'Taka Balance can only be added by an Admin.',
    };
    if (ADMIN_ONLY_GIVE[field] && delta > 0 && req.adminUser?.role !== 'admin') {
      return res.status(403).json({ error: ADMIN_ONLY_GIVE[field] });
    }
    const inc = { [field]: delta };
    const filter = { id: req.params.userId };
    // Non-negative guard on every field the delta touches.
    if (delta < 0) {
      filter[field] = { $gte: -delta };
      if (field === 'ap') filter.balance_ap = { $gte: -delta };
    }
    if (field === 'ap') inc.balance_ap = delta;
    // AP-17: a positive `ap` grant is earned AP — the lifetime
    // (`totalAp`) and current-week (`weeklyAp`) mirrors must move with
    // it, or the Profile/leaderboard week figures drift below the
    // spendable balance. (Deductions leave lifetime/week untouched:
    // they record what was earned, not what remains.) Week rollover
    // follows the claim-coin pattern: on a new week weeklyAp is $set
    // to this grant (= the week's first AP) instead of $inc-ed.
    let weeklyResetSet = null;
    if (field === 'ap' && delta > 0) {
      const target = await User.findOne({ id: req.params.userId }).lean();
      if (!target) return res.status(404).json({ error: 'User not found' });
      inc.totalAp = delta;
      const weekKey = dhakaWeekKey();
      if (target.lastWeeklyReset !== weekKey) {
        weeklyResetSet = { lastWeeklyReset: weekKey, weeklyAp: delta };
      } else {
        inc.weeklyAp = delta;
      }
    }
    const update = { $inc: inc };
    if (weeklyResetSet) update.$set = weeklyResetSet;
    const updated = await User.findOneAndUpdate(filter, update, { new: true }).lean();
    if (!updated) {
      const exists = await User.findOne({ id: req.params.userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.status(400).json({ error: `Insufficient balance: cannot apply ${delta} to ${field}.` });
    }
    const admin = req.adminUser;
    if (field === 'reputation_points') {
      await recordRpHistory({
        userId: req.params.userId, amount: delta,
        sourceType: delta > 0 ? 'admin_grant' : 'admin_adjust',
        reason: `Admin RP ${delta > 0 ? 'grant' : 'deduction'}: ${reason}`,
        actorId: req.user.id, actorName: admin?.name || admin?.username || 'Admin',
        balanceAfter: updated.reputation_points,
      });
    }
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      action: `Balance Adjust: ${field} ${delta > 0 ? '+' : ''}${delta}`,
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: admin?.name || admin?.username || 'System Admin',
      details: reason,
    });
    // Template Shop: track AP earned today for the identity card's
    // "Today Active Point" box — same as every other grant path.
    // Best-effort; never breaks the adjustment.
    if (field === 'ap' && delta > 0) await recordApEarned(req.params.userId, delta);
    if (field === 'ap' && delta < 0) await recordApDeducted(req.params.userId, -delta);
    res.json({
      success: true,
      userId: req.params.userId,
      field,
      delta,
      balances: { [field]: updated[field], ...(field === 'ap' ? { balance_ap: updated.balance_ap } : {}) },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/strike — admin only: issue one strike. Shared
// logic with the automatic word-filter violation path (utils/moderation
// applyStrike): increments strikes, auto-bans at 3 (with tokenVersion
// bump, revoking the user's sessions), logs to adminLogs, notifies user.
// { reason }
router.post('/:userId/strike', authenticateToken, requirePermission('user.strike'), async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    const admin = req.adminUser;
    const result = await applyStrike(req.params.userId, {
      reason: reason.trim(),
      by: { id: req.user.id, name: admin?.name || admin?.username || 'Admin' },
    });
    if (!result) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true, userId: req.params.userId, strikes: result.strikes, banned: result.banned });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/warn — Power Checklist `user.warn`: send a
// system warning to a user (no strike, no ban). Admins hold every power;
// a moderator needs the `user.warn` tick. { reason }
router.post('/:userId/warn', authenticateToken, requireModTool('warning-system', ['user.warn']), async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    const admin = req.adminUser;
    await notifyUser(req.params.userId, `⚠️ Warning from FriendsBD moderation: ${reason.trim()}`);
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      action: `Warn User: ${reason.trim()}`,
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: admin?.name || admin?.username || 'Admin',
      details: reason.trim(),
    });
    res.json({ success: true, userId: req.params.userId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/ban — Power Checklist `user.ban`: ban or unban
// a user. Admins hold every power; a moderator needs the `user.ban`
// tick. Banning bumps tokenVersion (H-2), revoking the user's sessions
// immediately. { reason, isBanned: boolean }
router.post('/:userId/ban', authenticateToken, requirePermission('user.ban'), async (req, res) => {
  try {
    const { reason, isBanned } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    if (typeof isBanned !== 'boolean') {
      return res.status(400).json({ error: 'isBanned must be a boolean.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.params.userId },
      { $set: { isBanned }, ...(isBanned ? { $inc: { tokenVersion: 1 } } : {}) },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'User not found' });
    const admin = req.adminUser;
    await notifyUser(req.params.userId, isBanned ? `⛔ Your FriendsBD account has been banned. Reason: ${reason.trim()}` : '✅ Your FriendsBD account has been unbanned.');
    await AdminLog.create({
      id: `audit_${Date.now()}_${Math.floor(Math.random()*1000)}`,
      action: isBanned ? 'Ban User' : 'Unban User',
      targetId: req.params.userId,
      targetType: 'user',
      deletedBy: req.user.id,
      deletedByName: admin?.name || admin?.username || 'Admin',
      details: reason.trim(),
    });
    res.json({ success: true, userId: req.params.userId, isBanned });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Fake-ID detection: Linked Accounts (2026-12-09) ─────────────────
// A match is a suspicion, never proof — these endpoints only surface
// candidates for an admin/moderator to review. No raw IP is ever in a
// response (login-history IPs are full for admins, masked for mods).
// GET /api/users/:userId/linked-accounts — candidates across all users,
// excluding self and dismissed targets, cap 20, strongest first.
router.get('/:userId/linked-accounts', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    const all = await User.find({}).lean();
    const links = computeLinkedAccounts(target, all);
    res.json({
      user: { id: target.id, userId: target.userId, username: target.username },
      links: links.map((l) => ({
        user: {
          id: l.user.id,
          userId: l.user.userId,
          username: l.user.username,
          avatar: l.user.avatar || '',
          createdAt: l.user.createdAt,
          lastActiveTime: l.user.lastActiveTime,
          isBanned: !!l.user.isBanned,
          isVerified: !!l.user.isVerified,
        },
        reasons: l.reasons,
        strength: l.strength,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/:userId/login-history — newest first, cap 20.
// IP is full for admins, masked for moderators.
router.get('/:userId/login-history', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    const isAdmin = req.adminUser && req.adminUser.role === 'admin';
    const history = [...(target.loginHistory || [])]
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 20)
      .map((h) => ({
        at: h.at,
        ip: ipForRole(h.ip || '', isAdmin),
        device: h.device || '',
        userAgent: h.userAgent || '',
      }));
    res.json({ userId: target.id, loginHistory: history });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/dismiss-link {targetUserId} — the target
// never appears as a linked candidate for this account again.
router.post('/:userId/dismiss-link', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const { targetUserId } = req.body;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId is required.' });
    }
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    const other = await User.findOne({ id: targetUserId }).lean();
    if (!other) return res.status(404).json({ error: 'Target user not found.' });
    if (targetUserId === req.params.userId) {
      return res.status(400).json({ error: 'A user cannot dismiss a link to themself.' });
    }
    // Atomic dedupe: push only when this target is not already dismissed.
    await User.updateOne(
      { id: req.params.userId, 'dismissedLinks.userId': { $ne: targetUserId } },
      { $push: { dismissedLinks: { userId: targetUserId, at: Date.now() } } }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/bulk-ban {reason?} — admin only. Bans the
// target AND all its current linked accounts (same computation as
// linked-accounts, excluding dismissed). Reuses the existing ban
// implementation exactly: isBanned=true + tokenVersion +1 (revokes
// sessions), SYSTEM notification, one AdminLog 'Ban User' entry per
// banned user. Staff/admin accounts are skipped, never banned; the
// requesting admin themself is never banned.
router.post('/:userId/bulk-ban', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (req.params.userId === req.user.id) {
      return res.status(400).json({ error: 'You cannot bulk-ban yourself.' });
    }
    const reason = (typeof req.body.reason === 'string' && req.body.reason.trim())
      ? req.body.reason.trim()
      : 'Bulk ban: linked accounts';
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    const all = await User.find({}).lean();
    const linked = computeLinkedAccounts(target, all);
    const candidates = [target, ...linked.map((l) => l.user)];
    const banned = [];
    const skipped = [];
    // The local requireAdmin above does not set req.adminUser (unlike
    // requirePermission), so fetch the admin record for the log name.
    const admin = await User.findOne({ id: req.user.id }).lean();
    const byName = admin?.name || admin?.username || 'Admin';
    for (const c of candidates) {
      // Staff/admin accounts are never banned; neither is an account
      // that is already banned (no duplicate notice / log entry).
      if (c.role === 'admin' || c.role === 'moderator' || c.id === req.user.id || c.isBanned) {
        if (!skipped.includes(c.id)) skipped.push(c.id);
        continue;
      }
      await User.findOneAndUpdate(
        { id: c.id },
        { $set: { isBanned: true }, $inc: { tokenVersion: 1 } }
      );
      await notifyUser(c.id, `⛔ Your FriendsBD account has been banned. Reason: ${reason}`);
      await AdminLog.create({
        id: `audit_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: 'Ban User',
        targetId: c.id,
        targetType: 'user',
        deletedBy: req.user.id,
        deletedByName: byName,
        details: reason,
      });
      banned.push(c.id);
    }
    res.json({ banned, skipped });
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
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    const logs = await AdminLog.find({ targetId: req.params.userId, targetType: 'user' })
      .sort({ timestamp: -1 })
      .lean();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/users/:userId/subscribe-reveal — Coin & Ball Reveal
// (2026-12-24), Elite only. Two pack types (user-final prices):
//  - Combo Pack (Golden + Silver + Color), RP: 3d/5, 5d/7, 7d/10.
//    Body { pkg: 1|2|3 } (legacy) or { pack: 'combo', days }.
//  - Single Pack (one game), Plusses: 3d/30, 5d/45, 7d/60 each.
//    Body { pack: 'golden'|'silver'|'color', days }.
// Gold Tick 50% off (ceil) on both. Non-Elite gets 403 — UI lock
// alone is never trusted. While a Reveal is active, any pack that
// overlaps an active game is blocked (409 REVEAL_ACTIVE) until that
// expiry — no stacking/extension. The atomic write re-checks the
// overlap in its filter, so concurrent buys cannot both land, and
// the $gte guard can never overdraw RP/Plusses. No auto-renew.
router.post('/:userId/subscribe-reveal', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const plan = resolveRevealPlan(req.body || {});
    if (!plan) {
      return res.status(400).json({ error: 'Invalid reveal pack. Choose Combo (3/5/7 days) or a Golden/Silver/Color Single Pack (3/5/7 days).' });
    }

    const user = await User.findOne({ id: req.params.userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (!isPremiumActive(user)) {
      return res.status(403).json({
        error: 'Coin & Ball Reveal packs are Elite only. Get Elite first, then subscribe.',
        code: 'ELITE_ONLY',
      });
    }

    const now0 = Date.now();
    const overlap = overlappingActiveReveal(user, plan, now0);
    if (overlap) {
      const untilText = new Date(overlap.until).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      return res.status(409).json({
        error: `${overlap.games.map((g) => g.label).join(', ')} Reveal is already active until ${untilText}. You can buy again after it expires.`,
        code: 'REVEAL_ACTIVE',
        activeUntil: overlap.until,
        games: overlap.games,
      });
    }

    const revealCost = revealPrice(plan, user);
    const balanceBefore = Number(user[plan.currency]) || 0;
    if (balanceBefore < revealCost) {
      return res.status(400).json({ error: `Insufficient ${plan.currencyLabel}. You need ${revealCost} ${plan.currencyLabel} but have ${balanceBefore} ${plan.currencyLabel}.` });
    }

    const now = Date.now();
    const extendMs = plan.days * 24 * 60 * 60 * 1000;
    const extendFrom = (field) => ({
      $add: [
        { $max: [{ $ifNull: [`$${field}`, 0] }, { $ifNull: ['$ballRevealUntil', 0] }, now] },
        extendMs,
      ],
    });
    const setFields = {
      [plan.currency]: { $subtract: [{ $ifNull: [`$${plan.currency}`, 0] }, revealCost] },
    };
    for (const gameId of plan.games) {
      setFields[REVEAL_GAMES[gameId].field] = extendFrom(REVEAL_GAMES[gameId].field);
    }
    if (plan.pack === 'combo') {
      setFields.ballRevealUntil = {
        $add: [{ $max: [{ $ifNull: ['$ballRevealUntil', 0] }, now] }, extendMs],
      };
    }
    // Atomic overlap guard: every covered game's own field AND the
    // Combo field must be expired/absent at write time, so two
    // concurrent buys of overlapping packs cannot both land.
    const expiredOrAbsent = (field) => ({ $or: [{ [field]: { $exists: false } }, { [field]: null }, { [field]: { $lte: now } }] });
    const updated = await User.findOneAndUpdate(
      {
        id: req.params.userId,
        [plan.currency]: { $gte: revealCost },
        $and: [expiredOrAbsent('ballRevealUntil'), ...plan.games.map((g) => expiredOrAbsent(REVEAL_GAMES[g].field))],
      },
      [{ $set: setFields }],
      { new: true }
    ).lean();
    if (!updated) {
      const fresh = await User.findOne({ id: req.params.userId }).lean();
      const raced = fresh && overlappingActiveReveal(fresh, plan, Date.now());
      if (raced) {
        const untilText = new Date(raced.until).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        return res.status(409).json({
          error: `${raced.games.map((g) => g.label).join(', ')} Reveal is already active until ${untilText}. You can buy again after it expires.`,
          code: 'REVEAL_ACTIVE',
          activeUntil: raced.until,
          games: raced.games,
        });
      }
      return res.status(400).json({ error: `Insufficient ${plan.currencyLabel}. You need ${revealCost} ${plan.currencyLabel}.` });
    }
    const balanceAfter = Number(updated[plan.currency]) || 0;
    const expiries = {};
    for (const gameId of Object.keys(REVEAL_GAMES)) {
      expiries[gameId] = effectiveRevealUntil(updated, gameId);
    }
    const newUntil = Math.min(...plan.games.map((g) => expiries[g]));

    if (plan.currency === 'reputation_points') {
      await recordRpHistory({
        userId: req.params.userId, amount: -revealCost,
        sourceType: 'reveal_combo',
        reason: `Coin & Ball Reveal Combo: ${plan.label} — Golden + Silver + Color countdown (${plan.days} days)`,
        actorName: 'System',
        balanceAfter,
      });
    } else {
      await recordRewardHistory({
        userId: req.params.userId, currency: 'plusses', amount: -revealCost,
        sourceType: 'reveal_single', sourceLabel: 'Reveal Single Pack',
        reason: `Coin & Ball Reveal: ${plan.label} — ${REVEAL_GAMES[plan.games[0]].label} countdown (${plan.days} days)`,
        actorName: 'System',
        balanceAfter,
      });
    }

    res.json({
      success: true,
      pack: plan.pack,
      games: plan.games,
      paid: revealCost,
      chargedCost: revealCost,
      listCost: plan.cost,
      currency: plan.currency,
      currencyLabel: plan.currencyLabel,
      discountApplied: revealCost < plan.cost,
      balance: balanceAfter,
      newRp: updated.reputation_points,
      newPlusses: updated.plusses,
      days: plan.days,
      revealUntil: newUntil,
      expiries,
      ballRevealUntil: updated.ballRevealUntil || 0,
      goldenRevealUntil: updated.goldenRevealUntil || 0,
      silverRevealUntil: updated.silverRevealUntil || 0,
      colorRevealUntil: updated.colorRevealUntil || 0,
      message: `Subscribed! ${plan.label} active until ${new Date(newUntil).toLocaleString()} (${plan.days} days). Paid ${revealCost} ${plan.currencyLabel}. Balance: ${balanceAfter} ${plan.currencyLabel}.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
