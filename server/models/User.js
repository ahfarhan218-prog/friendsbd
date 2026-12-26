const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  email: { type: String, index: true },
  passwordHash: String,
  name: String,
  username: { type: String, index: true },
  avatar: String,
  avatarThumb: String,
  level: { type: Number, default: 1 },
  points: { type: Number, default: 0 },
  claimedRewards: [{ type: String }], // Rewards Hub items redeemed via POST /api/rewards/redeem
  lastCheckIn: Number, // epoch ms of the last daily-bonus check-in (Asia/Dhaka day)
  silverPoints: { type: Number, default: 0 },
  goldenCoins: { type: Number, default: 0 },
  colorBalls: { type: Number, default: 0 },
  plusses: { type: Number, default: 0 },
  ap: { type: Number, default: 0 },
  weeklyAp: { type: Number, default: 0 },
  totalAp: { type: Number, default: 0 },
  balance_ap: { type: Number, default: 0 },
  balance_taka: { type: Number, default: 0 },
  reputation_points: { type: Number, default: 0 },
  // ── Forum Quiz RP Reward System (2026-12-06) ──────────────────────
  // reputation_points stays the all-time RP balance. The fields below
  // track seasons, categories, streaks and cosmetics for the RP system.
  rpSeason: { type: Number, default: 0 }, // RP earned in the current quarter season
  rpByCategory: {
    general: { type: Number, default: 0 },
    sports: { type: Number, default: 0 },
    entertainment: { type: Number, default: 0 },
    other: { type: Number, default: 0 },
  },
  rpTitles: { type: [String], default: [] }, // earned titles, incl. 'Season Champion'
  rpStreak: { type: Number, default: 0 }, // consecutive placement-win streak
  rpWins: { type: Number, default: 0 }, // placement wins (bonusType null approvals)
  rpCosmetics: {
    frame: { type: String, default: 'none' },
    badgeColor: { type: String, default: '' },
    title: { type: String, default: '' },
  },
  rpLastWinAt: Number,
  lastApReset: Number,
  isOnline: { type: Boolean, default: false },
  isPremium: { type: Boolean, default: false },
  isVerified: { type: Boolean, default: false },
  // ── Verified ticks (2026-12-13) — see server/utils/verifiedTick.js.
  // isVerified above is the legacy mirror; the fields below are the
  // authority and the effective tick is computed at read time.
  verifiedBlueApplied: { type: Boolean, default: false },
  verifiedBlueSince: Number,
  verifiedBought: {
    type: { type: String, enum: ['blue', 'gold'] },
    since: Number,
    expiresAt: Number,
  },
  verifiedApplication: {
    status: { type: String, enum: ['pending', 'approved', 'rejected'] },
    reason: String,
    appliedAt: Number,
    reviewedBy: String,
    reviewedAt: Number,
    rejectReason: String,
  },
  verifiedRemoved: {
    at: Number,
    by: String,
    reason: String,
  },
  mustChangePassword: { type: Boolean, default: false },
  isShadowBanned: { type: Boolean, default: false },
  isBanned: { type: Boolean, default: false },
  pmBan: { type: Boolean, default: false },
  shoutBan: { type: Boolean, default: false },
  chatBan: { type: Boolean, default: false },
  strikes: { type: Number, default: 0 },
  isBot: { type: Boolean, default: false },
  role: { type: String, enum: ['admin', 'moderator', 'user'], default: 'user' },
  // Per-user moderator powers (Power Checklist): admin ticks these when
  // making someone a moderator; default [] = no powers. Admins hold every
  // power implicitly and never need entries here. Enforced server-side by
  // requirePermission() in middleware/admin.js — never trusted from the
  // JWT claim. See PERMISSION_KEYS there for the full key list.
  permissions: { type: [String], default: [] },
  // Moderator Tools visibility (P1): per-tool keys from the 26-tool
  // registry (server/utils/modTools.js). Admins see every implemented
  // tool implicitly and never need entries here; moderators see only the
  // implemented tools whose key is in this list; members see none.
  // Enforced server-side by GET /api/mod-tools — never trusted from the
  // client. Assigned via PATCH /users/:id/mod-tool-permissions (admin
  // only); cleared when the account is demoted to role 'user'.
  modToolPermissions: { type: [String], default: [] },
  user_role: { 
    type: String, 
    enum: [
      'staff', 'admin', 'user', 'trusted_member', 'starter', 'veteran_member', 'premium', 'elite_vip',
      'junior_moderator', 'moderator', 'senior_moderator', 'head_moderator',
      'content_creator', 'event_organizer', 'support_staff', 'system_bot'
    ], 
    default: 'user' 
  },
  badges: [{ type: String }],
  favouriteSmileys: { type: [String], default: [] }, // starred smiley codes (:gm: -> 'gm')
  profile_url: String,
  total_rp: { type: Number, default: 0 },
  total_plusses: { type: Number, default: 0 },
  fromCountry: String,
  gender: String,
  education: String,
  work: String,
  currentLocation: String,
  lastActiveTime: Number,
  lastInteractionAt: Number,
  // District Conquest income activity (2026-12-26): server-stamped
  // active windows from the presence heartbeat. District income earns
  // only inside a window (last interaction + 5 minutes); explicit
  // offline truncates it. Never client-set or exposed publicly.
  districtIncomeWindows: [{ from: Number, until: Number, _id: false }],
  districtIncomeOfflineAt: Number,
  bio: String,
  customStatus: String,
  ghostMode: { type: Boolean, default: false },
  hiddenVisit: { type: Boolean, default: false },
  userId: { type: Number, index: true },
  sessionToken: String,
  sessionExpiry: Number,
  // H-2 session revocation: embedded in the JWT as `tv` and verified in
  // authenticateToken. Bumped on logout, password change/reset,
  // force-logout, ban and role change — instantly revoking older tokens.
  tokenVersion: { type: Number, default: 0 },
  // C-3 award-points per-day cap bookkeeping (Dhaka date + points awarded
  // via POST /users/:userId/award-points that day). Internal only.
  awardPointsDay: String,
  awardPointsToday: { type: Number, default: 0 },
  verificationToken: String,
  verificationTokenExpiry: Date,
  resetToken: String,
  resetTokenExpiry: Date,
  following: [{ type: String }],
  followers: [{ type: String }],
  e2ePublicKey: String,
  premiumExpiry: Number,
  elite_active_until: Number,
  premiumPlan: String,
  todayOnlineTime: { type: Number, default: 0 },
  totalOnlineTime: { type: Number, default: 0 },
  lastOnlineDate: String,
  // ── Hourly online reward claim (2026-12-10) ─────────────────────────
  // Atomic claim bookkeeping for ONLINE_TIME_PER_HOUR (server/routes/
  // ap.js). lastOnlineHourGrantAt is the epoch ms of the last hourly
  // grant; onlineHourGrantDay / onlineHourGrantsToday count grants on
  // the current Asia/Dhaka day. The grant's findOneAndUpdate filter
  // enforces the 55-minute cooldown and the 12/day cap AT WRITE TIME,
  // so concurrent calls cannot double-grant — these fields are the
  // authority for that, not the ApTransaction log (which is only the
  // friendly pre-check). Never set from the client.
  lastOnlineHourGrantAt: Number,
  // Server heartbeat stamp for online-time accumulation (hourly reward).
  lastOnlineHeartbeatAt: Number,
  onlineHourGrantDay: String,
  onlineHourGrantsToday: { type: Number, default: 0 },
  // Pending Chatgirl inbox messages for hourly grants whose send has
  // not landed yet ({ key, text, createdAt }). Written atomically with
  // the grant, flushed on the next heartbeat/grant call, removed once
  // sent — a failed send never blocks or duplicates the credit.
  hourlyRewardChatgirlPending: [{ key: String, text: String, createdAt: Number, _id: false }],
  // ── Template Shop (2026-12-10) ──────────────────────────────────────
  // uiTemplates: the user's ACTIVE template choices, one design id per
  // slot (server/utils/templates.js DESIGNS). A choice only renders when
  // it is the site default or its category is owned unexpired — see
  // effectiveTemplates(); expiry falls back to the default with no write.
  uiTemplates: {
    sidebar: String,
    mobileNav: String,
    homeTitle: String,
    homeCard: String,
    homeProfileCard: String,
  },
  // Today Active Point: AP earned today (Asia/Dhaka day), kept by
  // server/utils/apToday.js from the existing AP-grant paths. `ap` is
  // the spendable balance, `totalAp` lifetime, `weeklyAp` the week —
  // none of them is "today", so this pair exists. todayApDate is the
  // Dhaka YYYY-MM-DD the counter belongs to.
  todayAp: { type: Number, default: 0 },
  todayApDate: String,
  // Today XP: XP earned today (Asia/Dhaka), server/utils/xp.js.
  todayXp: { type: Number, default: 0 },
  todayXpDate: String,
  last_archive_created_at: mongoose.Schema.Types.Mixed,
  subscriptionStatus: {
    type: { type: String },
    expiry: Number
  },
  dailyMissions: {
    date: String,
    completed: [String]
  },
  // Weekly missions (economy B): week = Dhaka Monday YYYY-MM-DD.
  weeklyMissions: {
    week: String,
    completed: [String]
  },
  // Challenge claims (economy B): one row per (challengeId, period);
  // period is a Dhaka date for daily challenges, 'once' for lifetime.
  // The claim update filters on no matching row, so a reward can never
  // be credited twice for the same period.
  challengeClaims: [{
    challengeId: Number,
    period: String,
    claimedAt: Number,
    _id: false
  }],
  // Lotto subscription expiry (epoch ms). This field was missing from
  // the schema, so Mongoose strict updates silently dropped every
  // subscribe/gift extension — the subscription never persisted.
  lotto_active_until: { type: Number, default: 0 },
  // Idempotency keys of lotto gifts this user already paid for (sender)
  // or already received (receiver), capped to the last 100. The gift
  // debit/credit filters on the key being absent, making a retried
  // gift resumable without double-charging or double-extending.
  lottoGiftKeys: { type: [String], default: [] },
  // District Conquest weekly winner auto-reward claim keys. The grant
  // update filters on the season key being absent and adds it in the
  // same atomic update as the balances, so restart/retry/duplicate
  // season reset can never pay the same week twice. Server-only.
  districtWeeklyRewardKeys: { type: [String], default: [] },
  dailyGrabs: mongoose.Schema.Types.Mixed,
  createdAt: { type: Number, default: () => Date.now() },
  lastClaimId: String,
  mutualFriends: Number,
  monsters: [{
    monsterName: String,
    rarity: String,
    element: String,
    count: { type: Number, default: 1 }
  }],
  lastMonsterLogin: Number,
  stamina: { type: Number, default: 100 },
  maxStamina: { type: Number, default: 100 },
  lastStaminaUpdate: { type: Number, default: () => Date.now() },
  goldenBalls: { type: Number, default: 0 },
  dailyStreakCount: { type: Number, default: 0 },
  dailyPoints: { type: Number, default: 0 },
  weeklyPoints: { type: Number, default: 0 },
  dailyGoldenCoins: { type: Number, default: 0 },
  weeklyGoldenCoins: { type: Number, default: 0 },
  dailySilverPoints: { type: Number, default: 0 },
  weeklySilverPoints: { type: Number, default: 0 },
  dailyColorBalls: { type: Number, default: 0 },
  weeklyColorBalls: { type: Number, default: 0 },
  lastDailyReset: String,
  lastWeeklyReset: String,
  favoriteChannels: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Channel' }],
  // Coin & Ball Reveal (2026-12-24): Elite-only next-drop countdowns.
  // Per-game Single Pack expiries + ballRevealUntil for the Combo
  // Pack period; a game's effective expiry is max(own field,
  // ballRevealUntil) (server/utils/revealSubscription.js). The old
  // Golden-only paid time lives in goldenRevealUntil (Golden only).
  goldenRevealUntil: { type: Number, default: 0 },
  silverRevealUntil: { type: Number, default: 0 },
  colorRevealUntil: { type: Number, default: 0 },
  ballRevealUntil: { type: Number, default: 0 },
  // ── Site features (2026-12-06) ──────────────────────────────────────
  dateOfBirth: Number, // epoch ms
  status: { type: String, maxlength: 120 }, // profile status line
  mood: String,
  coverPhoto: String, // uploaded URL only (validated string)
  // ── Elite Member Tools (Phase 2: IDENTITY) ─────────────────────────
  // profileTheme: fixed Elite theme set (validation.js PROFILE_THEMES);
  // 'default' for everyone, the other four Elite-only (server-enforced
  // in PATCH /me/profile-theme). Rendering gates on active Elite too,
  // so an expired Elite falls back to 'default' without a DB write.
  profileTheme: { type: String, default: 'default' },
  // coverType: 'image' (static photo / slideshow, everyone) or 'video'
  // (animated cover, Elite-only — server-enforced in PATCH /me/profile).
  // The video itself is the coverPhoto URL (uploaded mp4/webm).
  coverType: { type: String, enum: ['image', 'video'], default: 'image' },
  // ── Elite Member Tools (Phase 3: ECONOMY) ────────────────────────────
  // eliteSince: epoch ms when the CURRENT continuous Elite tenure began.
  // Set on first upgrade, preserved across renewals while Elite stays
  // unexpired, reset to now if the tenure lapsed before re-upgrading
  // (server/routes/elite.js applyUpgrade). Drives the 1-year Elite
  // anniversary reward — never set from the client.
  eliteSince: Number,
  // eliteMonthlyGiftClaimed: Asia/Dhaka YYYY-MM of the last monthly Elite
  // gift claimed (POST /api/elite/monthly-gift). One gift per Elite user
  // per calendar month; the claim filter is atomic ($ne current month).
  eliteMonthlyGiftClaimed: String,
  // eliteAnniversaryClaimed: the one-time 1-year Elite anniversary gift
  // (POST /api/elite/anniversary) was granted. Set atomically with the
  // grant so it can never re-grant. The badge itself lives in `badges`.
  eliteAnniversaryClaimed: { type: Boolean, default: false },
  premiumUntil: Number, // VIP day pass: effective premium while in future (see utils/membership.isPremiumActive)
  twoFactorSecret: String, // TOTP base32 secret (stored only after verify)
  twoFactorEnabled: { type: Boolean, default: false },
  twoFactorBackupCodes: { type: [String], default: [] }, // bcrypt hashes
  restrictedUntil: Number, // restricted mode: cannot post while in future
  restrictedReason: String,
  trialModeratorUntil: Number, // trial moderator expiry (server-enforced in requirePermission)
  // ── Staff PIN gate (2026-12-22) — see server/utils/staffPin.js.
  // Admin/Moderator Tools require a 4-6 digit PIN on top of login.
  // Only the bcrypt hash is stored; the whole `staffPin` object is
  // server-side only and stripped from every user payload
  // (SENSITIVE_FIELDS in routes/auth.js + routes/users.js).
  // failedAttempts/lockUntil implement the 5-wrong → 15-min lock;
  // version is bumped on PIN set/change/reset, explicit lock and
  // logout, revoking every outstanding PIN-unlock token.
  staffPin: {
    hash: String,
    failedAttempts: { type: Number, default: 0 },
    lockUntil: { type: Number, default: 0 },
    version: { type: Number, default: 0 },
    updatedAt: Number,
    updatedBy: String,
  },
  usernameChangedAt: Number, // last paid username change (max 1/month)
  previousUsernames: { type: [String], default: [] },
  cosmetics: { type: [String], default: [] }, // owned shop item ids
  activeCosmetics: {
    frame: String,
    badgeColor: String,
    nameColor: String,
    theme: String,
    shoutStyle: String,
  },
  receivedGifts: [{
    giftId: String,
    fromUserId: String,
    at: Number,
  }],
  devices: [{ // login-alert device fingerprints
    fingerprint: String,
    name: String,
    lastSeen: Number,
  }],
  prefs: {
    massAnnouncements: { type: Boolean, default: true },
  },
  musicStatus: {
    track: String,
    artist: String,
    updatedAt: Number,
  },
  approvalStatus: { type: String, enum: ['approved', 'pending-approval', 'rejected'], default: 'approved' }, // join approval
  deactivatedAt: Number,
  deactivatedUntil: Number, // epoch ms; login blocked until this time (7/15 days only)
  castleAttempts: { type: Number, default: 0 }, // legacy Mystery Castle (removed 2026-12-23) — harmless, no reward path reads it
  castleAttemptsDate: String, // legacy, see castleAttempts
  // ── Economy caps (2026-12-23, group A; server/utils/economyCaps.js) ──
  arenaBattlesToday: { type: Number, default: 0 }, // Monster Arena battles today (max 5, Dhaka day)
  arenaBattlesDate: String, // Dhaka YYYY-MM-DD arenaBattlesToday belongs to
  lastArenaBattleAt: Number, // epoch ms of last arena battle (1h cooldown)
  duelRewardDate: String, // Dhaka YYYY-MM-DD the duel reward counters belong to
  duelRewardedWins: { type: Number, default: 0 }, // rewarded duel wins today (max 3)
  duelRewardedPairs: { type: [String], default: [] }, // pair keys rewarded today (same pair once/day)
  tournamentDate: String, // Dhaka YYYY-MM-DD the tournament counter belongs to
  tournamentMatchesToday: { type: Number, default: 0 }, // paid Cricket Tournament matches today (max 5, utils/tournamentMatch.js)
  spinsToday: { type: Number, default: 0 },
  anonShoutDay: String, // Asia/Dhaka YYYY-MM-DD of the last anonymous shout (1/day)
  lastAnonShoutAt: Number,
  // ── Shout notifications (2026-12-06) ─────────────────────────────
  mutedShoutIds: { type: [String], default: [] }, // per-shout mute (idea 6)
  // Server-enforced notification prefs (idea 7): keys shoutReaction /
  // shoutReply / shoutMention; each defaults to true when missing.
  notifPrefs: { type: mongoose.Schema.Types.Mixed, default: {} },
  // ── Browser push notifications (2026-12-10) ──────────────────────
  // pushPrefs: { master?: boolean, types?: { [pushType]: boolean } } —
  // master defaults true, every type defaults true except friend-online
  // (default false, opt-in). Legacy notifPrefs still gates the three
  // shout types when no explicit pushPrefs.types entry exists (see
  // utils/pushSender.js resolvePushPrefs).
  pushPrefs: { type: mongoose.Schema.Types.Mixed, default: {} },
  // pushQuietHours: { enabled, start, end } — HH:MM 24h, Asia/Dhaka.
  // Default enabled 00:00–06:00; suppresses ALL pushes, no bypass.
  pushQuietHours: { type: mongoose.Schema.Types.Mixed, default: { enabled: true, start: '00:00', end: '06:00' } },
  // lastPushLevel: legacy watermark (pre-badge Level pushes) — kept for
  // old docs, no longer read. lastPushBadge: highest XP badge index a
  // badge-up push was already sent for (utils/xpBadge thresholds).
  lastPushLevel: { type: Number, default: 1 },
  lastPushBadge: { type: Number, default: -1 },
  // ── Fake-ID detection (2026-12-09) ───────────────────────────────
  // Server-side only — never in PUBLIC_FIELDS, never sent to the client.
  // Old accounts get partial data (only what is recorded from now on).
  // signupIp / lastLoginIp come from req.ip (trust proxy 1, Render).
  // deviceFingerprints holds client-supplied deviceIds (req.body.deviceId,
  // sanitized, ≤128 chars), most-recent first, capped at 10. This is
  // separate from `devices` above, which holds sha256(UA|IP) login-alert
  // fingerprints and is keyed by hash, not by client device id.
  signupIp: String,
  lastLoginIp: String,
  deviceFingerprints: { type: [String], default: [] },
  loginHistory: [{
    at: Number, // epoch ms
    ip: String,
    device: String, // sanitized client deviceId ('' when not supplied)
    userAgent: String,
  }],
  // Links this account's owner/admin dismissed in the Linked Accounts
  // tool — dismissed targets never appear as candidates again.
  dismissedLinks: [{
    userId: String, // target user's `id` (string, e.g. 'user_...')
    at: Number, // epoch ms when dismissed
  }]
});

module.exports = mongoose.model('User', userSchema);
