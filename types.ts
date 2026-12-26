
export interface User {
  id: string;
  name: string;
  username: string;
  avatar: string;
  avatarThumb?: string;
  avatarCandidates?: string[];
  gender?: string;
  level: number;
  mutualFriends?: number;
  points: number;
  claimedRewards?: string[]; // Rewards Hub items redeemed via POST /api/rewards/redeem
  lastCheckIn?: number; // epoch ms of the last daily-bonus check-in (Asia/Dhaka day)
  silverPoints: number;
  isOnline: boolean;
  isPremium?: boolean;
  // Elite Tools (Phase 2): coverType / profileTheme are new server
  // fields (premiumExpiry, premiumUntil, customStatus, coverPhoto and
  // activeCosmetics already exist further down this interface).
  coverType?: 'image' | 'video';
  profileTheme?: string;
  // Elite Tools (Phase 3: ECONOMY): daily coin counters, read from the
  // fresh server profile by the coin pages (Today's Grabs pips).
  // lastDailyReset is the Asia/Dhaka date the counters were last reset.
  dailyGrabs?: Record<string, number>;
  dailySilverPoints?: number;
  dailyColorBalls?: number;
  lastDailyReset?: string;
  isVerified?: boolean;
  // Verified tick (2026-12-13): server-computed effective tick.
  verifiedTick?: 'blue' | 'gold' | null;
  isShadowBanned?: boolean;
  isBanned?: boolean;
  role?: 'admin' | 'moderator' | 'user';
  // Public display tier (server PUBLIC_FIELDS; admin/moderator tiers/
  // elite_vip/…) — drives the status badge (utils/authorStatus.ts) on
  // Top Members, forum posts, and Today Active List.
  user_role?: string;
  // Power Checklist (per-user moderator powers, assigned by an admin in
  // Manage User). Admins hold every power implicitly; a moderator holds
  // only the ticked keys. Comes from GET /auth/me for the logged-in user
  // and from GET /users/:id for self/admin views only — never from other
  // users' public projections.
  permissions?: string[];
  isBot?: boolean;
  fromCountry?: string;
  currentLocation?: string;
  lastActiveTime?: number;
  lastInteractionAt?: number;
  presenceState?: 'online' | 'idle' | 'offline';
  // Fake-ID detection (2026-12-09): account creation time (epoch ms),
  // returned by the server for users — drives the NEW badge (created
  // within 7 days) on member cards and profile headers.
  createdAt?: number;
  // Profile Design 2026-12-07: rendered by Profile/UserProfile (Total
  // Online Time box, Last Show box, Daily Streak row) and now included in
  // PUBLIC_FIELDS — the type must carry them too.
  totalOnlineTime?: number; // seconds, server heartbeat increments
  todayOnlineTime?: number; // seconds today
  lastOnlineDate?: string; // Asia/Dhaka date todayOnlineTime belongs to
  // Combined User Rank (2026-12-13): server-computed unique rank from
  // RP/AP/Plusses/XP/online-time (server/utils/userRank.js), attached
  // to profile + list payloads. Absent = unknown → render "—".
  userRank?: number;
  userRankScore?: number;
  userRankTotal?: number;
  // Template Shop (2026-12-10): Today Active Point (AP earned today,
  // Asia/Dhaka day — server-tracked, never invented client-side) and the
  // active template choices per slot (server-resolved).
  todayAp?: number;
  todayApDate?: string;
  todayXp?: number;
  todayXpDate?: string;
  dailyPoints?: number; // XP earned today (Asia/Dhaka day)
  uiTemplates?: { sidebar?: string; mobileNav?: string; homeTitle?: string; homeCard?: string; homeProfileCard?: string };
  dailyStreakCount?: number;
  plusses: number;
  goldenCoins: number;
  colorBalls?: number;
  ap?: number;
  weeklyAp?: number;
  lastWeeklyReset?: string; // Dhaka Monday YYYY-MM-DD weeklyAp/weeklyPoints belong to
  weeklyPoints?: number;
  lastDailyReset?: string;
  totalAp?: number;
  lastApReset?: number; // Active Points
  balance_ap?: number;
  last_archive_created_at?: any;
  bio?: string;
  subscriptionStatus?: {
    type: string;
    expiry: number;
  };
  dailyMissions?: {
    date: string;
    completed: string[];
  };
  lotto_active_until?: number;
  premiumExpiry?: number;
  goldenRevealUntil?: number;
  silverRevealUntil?: number;
  colorRevealUntil?: number;
  ballRevealUntil?: number;
  premiumPlan?: string;
  userId?: number;
  ghostMode?: boolean;
  hiddenVisit?: boolean;
  customStatus?: string;
  balance_taka?: number;
  reputation_points?: number;
  total_rp?: number; // all-time RP (server field; was read via `any` before)
  total_plusses?: number; // lifetime plusses (server field)
  sessionToken?: string;     // unique token per login session (single-device enforcement)
  sessionExpiry?: number;    // epoch ms — session expires after 3 hours
  following?: string[];
  e2ePublicKey?: any;
  // ── 47 site features (server fields; see services/siteFeatures.ts) ──
  dateOfBirth?: number; // epoch ms
  status?: string; // short status line, max 120 chars
  mood?: string;
  coverPhoto?: string; // uploaded image URL
  musicStatus?: { track: string; artist: string; updatedAt?: number };
  cosmetics?: string[]; // owned shop item ids
  activeCosmetics?: { frame?: string; badgeColor?: string; nameColor?: string; theme?: string; shoutStyle?: string };
  restrictedUntil?: number; // epoch ms — posting blocked while in the future
  restrictedReason?: string;
  trialModeratorUntil?: number; // epoch ms — moderator trial expiry
  premiumUntil?: number; // epoch ms — VIP day pass / premium expiry
  previousUsernames?: string[];
  usernameChangedAt?: number;
  twoFactorEnabled?: boolean;
  receivedGifts?: { giftId: string; fromUserId: string; at: number }[];
}

export interface DailyMission {
  id: string;
  title: string;
  description: string;
  rewardType: 'points' | 'goldenCoins' | 'silverPoints';
  rewardAmount: number;
}

export interface UserReminder {
  id: string;
  title: string;
  description: string;
  dueTime: number;
  isNotified: boolean;
}

export interface LottoPackage {
  id: string;
  name: string;
  cost: number;
  durationDays: number;
  coinsType: 'gold' | 'silver';
}

export enum AppRoute {
  TOURNAMENT = 'tournament',
  RANKS = 'ranks',
  MOST_LOVED = 'most-loved',
  REWARDS = 'rewards',
  CONFERENCE = 'conference',
  NOTIFICATIONS = 'notifications',
  FRIENDS = 'friends',
  QUIZ = 'quiz',
  SHOP = 'shop',
  PREMIUM = 'premium',
  SUPPORT = 'support',
  SHOUTS = 'shouts',
  SMILEY = 'smiley',
  ADMIN = 'admin',
  BB_EDITOR = 'bb-editor',
  BB_DASHBOARD = 'bb-dashboard',
  BB_GUIDE = 'bb-guide',
  FORUM_HOME = 'forum',
  FORUM_CREATE = 'forum/create',
  COIN_GAME = 'coin-game',
  COIN_LEADERBOARD = 'coin-leaderboard',
  SILVER_GAME = 'silver-game',
  SILVER_LEADERBOARD = 'silver-leaderboard',
  LOTTO = 'lotto',
  REMINDERS = 'reminders',
  MISSIONS = 'missions',
  AP_LEADERBOARD = 'ap-leaderboard',
  // Profile Design 2026-12-07: was 'profile/me' — no such route exists,
  // so the Apps Center tile matched /profile/:userId with userId 'me' and
  // showed "User not found" (Mobile-View-Full-Site-Report #1). /profile is
  // the real own-profile route; /profile/me is kept as a redirect alias in
  // App.tsx for old links/bookmarks.
  MY_PROFILE = 'profile',
  MONSTER_CATCHER = 'monster-catcher',
  // Top Members (2026-12-13): Apps Center tile → full User-Rank list.
  TOP_MEMBERS = 'top-members',
  // Achievements (2026-12-14): Apps Center full list of 35 at
  // /achievements; profiles show unlocked only + View All.
  ACHIEVEMENTS = 'achievements',
  // District Conquest BD (2026-12-22): 64-district territory game.
  DISTRICT_CONQUEST = 'district-conquest'
}

export interface ForumCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
  subCategories: ForumSubCategory[];
  isHidden?: boolean;
  allowedRoles?: string[];
}

export interface ForumSubCategory {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  threadCount: number;
}

export interface ForumThread {
  id: string;
  categoryId: string;
  subCategoryId?: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  title: string;
  tags?: string[];
  isPinned: boolean;
  pinExpiry?: number;
  isLocked: boolean;
  lockedBy?: string;
  lockedAt?: number;
  repliesHidden?: boolean;
  repliesHiddenBy?: string;
  repliesHiddenAt?: number;
  views: number;
  replyCount: number;
  lastActivity: number;
  lastPostAuthor?: string;
  createdAt: number;
}

export interface ForumPost {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  // Elite Tools (Phase 2): live Elite status of the author, enriched
  // server-side in GET /forum/posts — drives the crown badge.
  authorIsPremium?: boolean;
  // Forum redesign (2026-12-13): author's actual profile status,
  // enriched server-side in GET /forum/posts — drives the status
  // badge next to the author's name (no "OP" badge). Null when the
  // author account no longer exists.
  authorUsername?: string | null;
  authorRole?: string | null;
  authorUserRole?: string | null;
  authorVerifiedTick?: 'blue' | 'gold' | null;
  content: string;
  timestamp: number;
  updated_at?: number;
  is_deleted?: boolean;
  topicHidden?: boolean;
  _isHiddenFromViewer?: boolean;
  hiddenBy?: string;
  hiddenAt?: number;
  editedBy?: string;
  editedByAvatar?: string;
  editedAt?: number;
  isSystemPost?: boolean;
  systemAction?: string;
  reactions: Record<string, number>;
  userReactions: Record<string, string>;
  likedBy?: string[];
}

export interface BBCodePost {
  id: string;
  author: string;
  authorId: string;
  avatar: string;
  content: string;
  timestamp: number;
  type: 'shout' | 'forum' | 'announcement';
}

export interface Conversation {
  id: string;
  participants: User[];
  lastMessage: string;
  timestamp: string;
  unreadCount: number;
  isGroup: boolean;
  groupName?: string;
  icon?: string;
}

export interface RoomMessage {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  text: string;
  timestamp: number;
  isPinned: boolean;
  reactions: Record<string, string>;
  seenBy: string[];
  isEdited?: boolean;
}

export interface ConferenceRoom {
  id: string;
  name: string;
  creatorId: string;
  creatorSerialUserId?: number;
  creatorName: string;
  members: string[];
  invites: string[];
  createdAt: number;
  lastMessage?: string;
  lastMessageAt?: number;
  lastSenderName?: string;
  unreadCount?: number;
  pinnedCount?: number;
  memberProfiles?: { id: string; name: string; avatar: string; username?: string; lastActiveTime?: number; lastInteractionAt?: number; isBot?: boolean }[];
}

export interface ShoutReply {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  timestamp: number;
  // Quote reply: snippet of the parent shout this reply answers.
  quote?: string;
  // Reply reactions: same shapes as shout userReactions — plain type
  // strings for legacy rows, {reaction, at} objects for new ones.
  // Read only via getReactionEmoji() (utils/shoutReactions).
  reactions?: Record<string, string | { reaction: string; at?: number }>;
  // Elite Tools (Phase 2): live Elite status of the reply author,
  // enriched server-side in GET /shouts — drives the crown badge.
  isPremium?: boolean;
  // Animated name colour id ('name_gold'|'name_rainbow'|''), live-Elite
  // gated server-side in GET /shouts; '' for non-Elite/anonymous.
  nameColor?: string;
  // Presence of the reply author, enriched server-side in GET /shouts
  // (shared rule: bot online, ghost offline, socket/fresh heartbeat).
  // null = anonymous reply — no indicator shown.
  authorOnline?: boolean | null;
  authorPresence?: 'online' | 'idle' | 'offline' | null;
  authorVerifiedTick?: 'blue' | 'gold' | null;
}

export interface ShoutEntry {
  id: string;
  displayId: number; 
  user: string;
  username?: string;
  userId: string;
  avatar: string;
  content: string;
  time: string;
  timestamp: number;
  // userReactions values are plain type strings on legacy rows and
  // {reaction, at} objects on new rows — read only via
  // getReactionEmoji() (utils/shoutReactions), never a raw comparison.
  userReactions: Record<string, string | { reaction: string; at?: number }>;
  replies: ShoutReply[];
  isPremium: boolean;
  isPinned: boolean;
  isClosed: boolean; 
  pinExpiry?: number;
  isQuiz?: boolean;
  // ── 47 site features ──
  boostUntil?: number; // boosted-first while in the future
  boostedBy?: string;
  shoutStyle?: string; // owned shop shout-style item id
  isAnonymous?: boolean; // author shown as "Anonymous"
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────
  // Elite shout style: gold border + crown. Set ONLY by the server,
  // and only when the author is active Elite at post time.
  eliteStyle?: boolean;
  // Animated name colour id ('name_gold'|'name_rainbow'|''), live-Elite
  // gated server-side on feed/top-reacted/socket payloads.
  nameColor?: string;
  // Presence of the shout author, enriched server-side on feed/
  // top-reacted/socket payloads (shared rule: bot online, ghost
  // offline, socket/fresh heartbeat). null = anonymous shout — the
  // indicator is suppressed so presence cannot leak identity.
  authorOnline?: boolean | null;
  authorPresence?: 'online' | 'idle' | 'offline' | null;
  authorVerifiedTick?: 'blue' | 'gold' | null;
  // Special Day auto-wish (2026-12-16): server-set only on the official
  // auto shout (OFFICIAL badge); specialDayId is the catalog day id.
  isOfficial?: boolean;
  isSystem?: boolean;
  systemSource?: string;
  specialDayId?: string;
}

export interface SiteNotification {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  type: 'MENTION' | 'LIKE' | 'REWARD' | 'FRIEND_REQ' | 'SYSTEM' | 'REACTION' | 'GAME_ALERT' | 'MESSAGE' | 'REPLY' | 'LEVEL_UP';
  message: string;
  timestamp: number;
  isRead: boolean;
  link?: string;
  shoutId?: string;
}

// Added GameLog and CoinStats interfaces to support gamification and statistics tracking
export interface GameLog {
  id: string;
  userId: string;
  username: string;
  avatar: string;
  pointsWon: number;
  grabTime: number;
  timestamp: number;
}

export interface CoinStats {
  userId: string;
  username: string;
  avatar: string;
  totalGrabbed: number;
  totalValue: number;
  fastestGrab: number;
  lastWin: number;
}

export interface HighlightPhoto {
  id: string;
  url: string;
  caption: string;
  uploadedBy?: string;
  likes?: number;
  timestamp?: number;
}



// --- Automated Match System ---
export type MatchStatus = 'WAITING_LINEUPS' | 'TOSS' | 'IN_PROGRESS' | 'COMPLETED' | 'WALKOVER';

export interface MatchScore {
  runs: number;
  wickets: number;
  extras: number;
  oversBowled: number;
  ballsBowled: number;
}

export interface MatchLineup {
  captain: string;
  players: string[];
  backupBowler: string;
}

export interface CurrentOver {
  bowlerId: string | null;
  activeBatsmanId: string | null;
  ballsBowled: number;
  overStartTime: any | null; // Firestore Timestamp
  batsmanPost: string | null;
  bowlerPost: string | null;
  batsmanPostTime: any | null;
  bowlerPostTime: any | null;
}

export interface MatchState {
  id?: string;
  kind?: 'tournament' | 'forum';
  status: 'WAITING' | 'STARTING' | 'LIVE' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED';
  topicId: string;
  // Paid Cricket Tournament fields (server-decided; see
  // server/utils/tournamentMatch.js). Secret posts are never sent
  // before an innings resolves — only submitted flags.
  player1?: { id: string; name: string; username?: string; avatar?: string } | null;
  player2?: { id: string; name: string; username?: string; avatar?: string } | null;
  entryFeeGolden?: number;
  prizeGolden?: number;
  paidBy?: string[];
  winnerId?: string | null;
  resultReason?: string | null;
  payoutStatus?: 'none' | 'pending' | 'paid' | 'refunded';
  moveDeadlineAt?: number | null;
  posts?: Record<string, any>;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  scores: Record<string, MatchScore>;
  lineups: Record<string, MatchLineup>;
  currentOver: CurrentOver;
  logs: { timestamp: any, message: string }[];
  createdAt?: number;
  updatedAt?: number;
}
