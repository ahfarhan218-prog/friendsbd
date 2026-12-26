require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const connectDB = require('./db');

// Set by the Vercel platform (VERCEL=1) when this app runs as a Vercel
// Serverless Function (api/index.js). Serverless functions are short-lived:
// they cannot hold a Socket.io connection, run setInterval/setTimeout jobs,
// or keep files on disk. In that mode the HTTP server, Socket.io, seeds and
// schedulers below are all skipped; api/index.js awaits the DB connection
// and runs the one-time seeds on cold start instead.
// Railway / `node server/index.js` still runs the full long-lived server.
const IS_VERCEL = process.env.VERCEL === '1';

const app = express();
// H-10: behind Render's proxy, Express must trust the proxy or req.ip is
// the proxy's IP for every request — which makes the rate limiters below
// shared buckets for ALL users (one attacker burning requests locks
// everyone out of login). Must be set before any limiter is created.
app.set('trust proxy', 1);
// CORS allow-list, used by both Express and Socket.io below. Set
// CORS_ORIGIN (or CORS_ORIGINS) to a comma-separated list of frontend
// origins, e.g. CORS_ORIGIN=https://friendsbd-hasu.vercel.app,http://localhost:5173
// A '*' value is ignored: credentials are enabled, so a wildcard origin
// would be rejected by browsers anyway and would defeat the allow-list.
// Default includes the production Vercel frontend plus local dev origins,
// so login works even if CORS_ORIGIN is not set in the hosting env.
const DEFAULT_CORS_ORIGINS = [
  'https://friendsbd-hasu.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5000',
  'http://127.0.0.1:5000',
];
const CORS_ORIGINS = (() => {
  const raw = process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || '';
  const fromEnv = raw.split(',').map(s => s.trim()).filter(s => s && s !== '*');
  return fromEnv.length > 0 ? fromEnv : DEFAULT_CORS_ORIGINS;
})();

// ── HTTP server + Socket.io (long-lived servers only) ────────────────
// On Vercel serverless there is no long-lived process to attach Socket.io
// to, so skip the HTTP server entirely and give routes no-op emitters
// instead (routes guard with `if (global.__socketEmitter)`). Live updates
// then fall back to the frontend's polling, as they already do when no
// socket is connected.
let server = null;
let io = null;
if (!IS_VERCEL) {
  const http = require('http');
  const { Server } = require('socket.io');
  server = http.createServer(app);
  io = new Server(server, {
    cors: {
      origin: CORS_ORIGINS,
      methods: ['GET', 'POST'],
      credentials: true
    }
  });
  const setupSocket = require('./socketHandler');
  const { emitToUser, emitToRoom, emitToAll, getOnlineUsers } = setupSocket(io);
  global.__socketEmitter = { emitToUser, emitToRoom, emitToAll, getOnlineUsers };
} else {
  const noop = () => {};
  global.__socketEmitter = { emitToUser: noop, emitToRoom: noop, emitToAll: noop, getOnlineUsers: () => [] };
}
const path = require('path');

// ── Middleware ──────────────────────────────────────
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');

// Global rate limiter: 200 req/min per IP
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  message: { error: 'Too many requests, please try again later.' }
});

// Strict auth rate limiter: 10 attempts per 15 min
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts. Please try again later.' }
});

// H-10: per-route limiters on the sensitive endpoints. These are applied
// at mount time below (not inside the route files) so B-owned route files
// are never edited for limiter reasons.
//  - Account recovery (forgot / reset password): 5 attempts / 15 min.
//  - Email verification: 10 attempts / 15 min.
//  - AP adjust (server-side deltas, but still callable): 60 / 15 min.
//  - Economy self-actions (award-points, claim-coin): 30 / 15 min — the
//    limiter only fires for those two paths (skip: everything else).
//  - AI chat (Gemini quota burn): 20 / 15 min.
const recoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'Too many attempts. Please try again later.' }
});
const verifyEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many attempts. Please try again later.' }
});
const apLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { error: 'Too many requests, please try again later.' }
});
const economyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: (req) => !/(award-points|claim-coin)$/.test(req.path || ''),
  message: { error: 'Too many requests, please try again later.' }
});
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many requests, please try again later.' }
});

app.use(cors({
  origin: CORS_ORIGINS,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Staff-Pin-Unlock'],
  credentials: true
}));
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));
app.use('/api/', globalLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
// H-10: per-route limiters (defined above) — registered before the
// routers they guard so they run first.
app.use('/api/auth/forgot-password', recoveryLimiter);
app.use('/api/auth/reset-password', recoveryLimiter);
app.use('/api/auth/verify-email', verifyEmailLimiter);
app.use('/api/ap/adjust', apLimiter);
app.use('/api/users', economyLimiter);
app.use('/api/ai/chat', aiLimiter);
app.use(express.json({ limit: '1mb' }));
// Bandwidth Phase 1 (2026-12-26): gzip API JSON (built-in zlib, see
// middleware/compression.js) + cache policy. Allow-listed public-ish
// GETs may be stored by the browser as `private, no-cache` so repeat
// polls revalidate with If-None-Match and unchanged data returns a
// body-less 304 instead of the full payload. Everything else under
// /api (wallet, inbox, notifications, admin, balances) is
// `private, no-store` — never stored, never shared-cached.
app.use('/api', require('./middleware/compression').compression);
const REVALIDATE_PATHS = ['/api/users', '/api/shouts', '/api/photos', '/api/activities', '/api/rules', '/api/bb-guide', '/api/site-config', '/api/forum/threads', '/api/announcements', '/api/special-days'];
app.use('/api', (req, res, next) => {
  if (req.method === 'GET') {
    const pathOnly = String(req.originalUrl || '').split('?')[0];
    const revalidate = REVALIDATE_PATHS.some((p) => pathOnly === p);
    res.setHeader('Cache-Control', revalidate ? 'private, no-cache' : 'private, no-store');
    if (revalidate) res.setHeader('Vary', 'Accept-Encoding, Authorization');
  }
  next();
});
// Anti-spam: external links in user content blocked (internal only).
app.use(require('./middleware/externalLinkBlock').externalLinkBlock);
// C-5: serve uploads defensively. Uploaded files are user-controlled
// bytes served from the API origin, so: CSP sandbox (an uploaded HTML /
// SVG can never run scripts), nosniff (no MIME guessing), and
// Content-Disposition: attachment for anything that is not an image
// (a video / unknown file downloads instead of rendering in the origin).
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  setHeaders: (res, filePath) => {
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Upload filenames are server-generated UUIDs (routes/upload.js),
    // so a URL's bytes never change: cache for a year, immutable.
    // Repeat avatar/gallery views then cost zero Render bandwidth.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    const ext = path.extname(filePath).toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    }
  }
}));

// ── Connect to MongoDB ──────────────────────────────
// On Vercel, api/index.js awaits connectDB() on cold start instead, so the
// first request never races the connection.
if (!IS_VERCEL) connectDB();

// ── Routes ─────────────────────────────────────────
app.use('/api/auth',           require('./routes/auth'));
app.use('/api/users',          require('./routes/users'));
app.use('/api/missions',       require('./routes/missions'));
app.use('/api/shouts',         require('./routes/shouts'));
app.use('/api/photos',         require('./routes/photos'));
app.use('/api/activities',     require('./routes/activities'));
app.use('/api/notifications',  require('./routes/notifications'));
app.use('/api/messages',       require('./routes/messages'));
app.use('/api/forum',          require('./routes/forum'));
app.use('/api/games',          require('./routes/games'));
app.use('/api/matches',        require('./routes/matches'));
app.use('/api/ap',             require('./routes/ap'));
app.use('/api/system-matches', require('./routes/systemMatch'));
app.use('/api/upload',         require('./routes/upload'));
app.use('/api/conference',     require('./routes/conference'));
app.use('/api/quizzes',        require('./routes/quizzes'));
app.use('/api/manual-quizzes', require('./routes/manualQuizzes'));
app.use('/api/tournament-announcements', require('./routes/tournamentAnnouncements'));
app.use('/api/lotto',          require('./routes/lotto'));
app.use('/api/reports',        require('./routes/reports'));
app.use('/api/marketplace',    require('./routes/marketplace'));
app.use('/api/inventory',      require('./routes/inventory'));
app.use('/api/blog',           require('./routes/blog'));
app.use('/api/clan',           require('./routes/clan'));
app.use('/api/events',         require('./routes/events'));
app.use('/api/groups',         require('./routes/groups'));
app.use('/api/albums',         require('./routes/albums'));
app.use('/api/stories',        require('./routes/stories'));
app.use('/api/reward-approvals', require('./routes/rewardApprovals'));
app.use('/api/rp',                require('./routes/rp'));
app.use('/api/rewards',          require('./routes/rewards'))
app.use('/api/smileys',          require('./routes/smileys'));
app.use('/api/admin-logs',       require('./routes/adminLogs'));
app.use('/api/admin/banned-devices', require('./routes/bannedDevices'));
app.use('/api/elite',            require('./routes/elite'));
app.use('/api/templates',        require('./routes/templates'));
app.use('/api/reminders',        require('./routes/reminders'));
app.use('/api/challenges',       require('./routes/challenges'));
app.use('/api/achievements',     require('./routes/achievements'));
app.use('/api/search',           require('./routes/search'));
app.use('/api/reputation',       require('./routes/reputation'));
app.use('/api/announcements',    require('./routes/announcements'));
app.use('/api/monster',          require('./routes/monster'));
app.use('/api/district-conquest', require('./routes/districtConquest'));
app.use('/api/mmc',              require('./routes/mmc'));
app.use('/api/stats',            require('./routes/stats'));
app.use('/api/proxy',            require('./routes/proxy'));
app.use('/api/channels',         require('./routes/channels'));
app.use('/api/ai',               require('./routes/ai'));
app.use('/api/clan-wars',        require('./routes/clanWars'));
app.use('/api/wallet',           require('./routes/wallet'));
app.use('/api/referrals',        require('./routes/referrals'));
app.use('/api/cricket-multiplayer', require('./routes/cricketMultiplayer'));
app.use('/api/moderation',       require('./routes/moderation'));
app.use('/api/push',             require('./routes/push'));
app.use('/api/visitor-messages', require('./routes/visitorMessages'));
app.use('/api/leaderboard',      require('./routes/leaderboard'));
app.use('/api/site-config',      require('./routes/siteConfig'));
app.use('/api/special-days',     require('./routes/specialDays'));
app.use('/api/word-filters',     require('./routes/wordFilters'));
app.use('/api/appeals',          require('./routes/appeals'));
app.use('/api/support',          require('./routes/support'));
app.use('/api/rules',            require('./routes/rules'));
app.use('/api/bb-guide',         require('./routes/bbGuide'));
app.use('/api/admin',            require('./routes/admin'));
// ── Site features (2026-12-06) ──────────────────────────────────────
app.use('/api/mod-queue',        require('./routes/modQueue'));
app.use('/api/mod-tools',        require('./routes/modTools'));
app.use('/api/staff-pin',        require('./routes/staffPin'));
app.use('/api/keyword-alerts',   require('./routes/keywordAlerts'));
app.use('/api/scheduled',        require('./routes/scheduled'));
app.use('/api/scheduled-shouts', require('./routes/scheduledShouts'));
app.use('/api/verification',     require('./routes/verification'));
app.use('/api/staff-stats',      require('./routes/staffStats'));
app.use('/api/digest',           require('./routes/digest'));
app.use('/api/welcome',          require('./routes/welcome'));
app.use('/api/saved',            require('./routes/saved'));
app.use('/api/suggestions',      require('./routes/suggestions'));
app.use('/api/visitors',         require('./routes/visitors'));
app.use('/api/blocks',           require('./routes/blocks'));
app.use('/api/follows',          require('./routes/follows'));
app.use('/api/memories',         require('./routes/memories'));
app.use('/api/rooms',            require('./routes/rooms'));
app.use('/api/2fa',              require('./routes/twoFactor'));
app.use('/api/shop',             require('./routes/shop'));
app.use('/api/gifts',            require('./routes/gifts'));
app.use('/api/spin',             require('./routes/spin'));
app.use('/api/username-change',  require('./routes/usernameChange'));
app.use('/api/duels',            require('./routes/duels'));
app.use('/api/feature-flags',   require('./routes/featureFlags'));
app.use('/api/featured',         require('./routes/featured'));
app.use('/api/verified',         require('./routes/verified'));

// ── Health Check ────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// M-6: central error handler (registered after all routes). The full
// error — message, stack, route — is logged server-side only; the client
// gets a generic message, so Mongoose CastError / validation internals
// (schema paths, values) never leak. NODE_ENV=production must be set on
// the host (see server/.env.example) so Express's default HTML error
// pages are also off.
app.use((err, req, res, next) => {
  console.error(`[Error] ${req.method} ${req.originalUrl}:`, err && err.stack ? err.stack : err);
  if (res.headersSent) return next(err);
  const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  const message = process.env.NODE_ENV === 'production'
    ? 'Something went wrong.'
    : (err && err.message ? err.message : 'Something went wrong.');
  res.status(status).json({ error: message });
});

// ── Seed initial data ───────────────────────────────
const seedIfEmpty = async () => {
  try {
    const User = require('./models/User');
    const Shout = require('./models/Shout');
    const Photo = require('./models/Photo');
    const Activity = require('./models/Activity');

    const userCount = await User.countDocuments();
    const now = Date.now();

    // Seed ONLY when the database has no users at all. The old code ran a
    // re-seed loop on every restart that re-hashed a hard-coded password for
    // 6 accounts whenever the hash check failed; that loop has been removed
    // entirely, so existing users' passwords are never touched by seeding.
    if (userCount === 0) {
      // No hard-coded seed password: the initial accounts' passwords come
      // from SEED_ADMIN_PASSWORD / SEED_STAFF_PASSWORD (see server/seed.js).
      // If the admin password is unset, skip seeding entirely rather than
      // creating accounts with a known password.
      // M-7 leftover: the two seed admins and the demo users must NEVER
      // share one password — each account gets its own hash (admin and
      // staff from env, everyone else a fresh random one-time password).
      const { getSeedPasswords, randomPassword } = require('./seed');
      const { adminPassword, staffPassword } = getSeedPasswords();
      if (!adminPassword) {
        console.warn('SEED_ADMIN_PASSWORD is not set — skipping user seed. Set it to a strong one-time password to seed the initial admin accounts.');
        return;
      }
      const bcrypt = require('bcryptjs');
      const adminHash = bcrypt.hashSync(adminPassword, 10);
      const staffHash = bcrypt.hashSync(staffPassword, 10);

      // mustChangePassword is set on the seeded admin accounts below, so the
      // one-time seed password must be changed on first login.
      console.log('🌱 Seeding initial data...');

      const seedUsers = [
        // NOTE: seeded accounts start OFFLINE (isOnline: false). The old
        // seed set the bot and both admins isOnline: true — with no
        // lastActiveTime for the admins — so they showed as "online" on
        // the Members page forever, even if they never logged in. Real
        // presence is set by login / socket connect / heartbeat instead.
        { id: 'bot_chatgirl', userId: 1, name: 'Chatgirl', username: 'chatgirl', avatar: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%20200%20200%27%3E%3Cdefs%3E%3ClinearGradient%20id%3D%27g%27%20x1%3D%270%27%20y1%3D%270%27%20x2%3D%271%27%20y2%3D%271%27%3E%3Cstop%20offset%3D%270%27%20stop-color%3D%27%232563eb%27%2F%3E%3Cstop%20offset%3D%271%27%20stop-color%3D%27%231e3a8a%27%2F%3E%3C%2FlinearGradient%3E%3C%2Fdefs%3E%3Crect%20width%3D%27200%27%20height%3D%27200%27%20rx%3D%2742%27%20fill%3D%27url%28%23g%29%27%2F%3E%3Ccircle%20cx%3D%27100%27%20cy%3D%2734%27%20r%3D%2710%27%20fill%3D%27%23fbbf24%27%2F%3E%3Crect%20x%3D%2796%27%20y%3D%2742%27%20width%3D%278%27%20height%3D%2722%27%20rx%3D%274%27%20fill%3D%27%23bfdbfe%27%2F%3E%3Crect%20x%3D%2742%27%20y%3D%2764%27%20width%3D%27116%27%20height%3D%2796%27%20rx%3D%2734%27%20fill%3D%27%23eff6ff%27%2F%3E%3Ccircle%20cx%3D%2776%27%20cy%3D%27106%27%20r%3D%2711%27%20fill%3D%27%231e3a8a%27%2F%3E%3Ccircle%20cx%3D%27124%27%20cy%3D%27106%27%20r%3D%2711%27%20fill%3D%27%231e3a8a%27%2F%3E%3Cpath%20d%3D%27M76%20134q24%2020%2048%200%27%20fill%3D%27none%27%20stroke%3D%27%232563eb%27%20stroke-width%3D%279%27%20stroke-linecap%3D%27round%27%2F%3E%3Ccircle%20cx%3D%2758%27%20cy%3D%27128%27%20r%3D%279%27%20fill%3D%27%23fda4af%27%2F%3E%3Ccircle%20cx%3D%27142%27%20cy%3D%27128%27%20r%3D%279%27%20fill%3D%27%23fda4af%27%2F%3E%3C%2Fsvg%3E', level: 99, points: 9999, silverPoints: 9999, goldenCoins: 999, plusses: 999, isOnline: false, isPremium: false, isVerified: true, isBot: true, fromCountry: 'India', currentLocation: 'Home Page', lastActiveTime: now - 1000, bio: 'Hello! I am Chatgirl, the official assistant bot of FriendsBD 🇧🇩', createdAt: now },
        { id: 'admin_user', userId: 10, name: 'System Admin', username: 'admin', email: 'admin@friendsbd.com', passwordHash: adminHash, avatar: 'https://picsum.photos/seed/admin/200', level: 15, points: 1250, silverPoints: 450, goldenCoins: 25, plusses: 85, isOnline: false, isPremium: true, isVerified: true, mustChangePassword: true, role: 'admin', user_role: 'admin', createdAt: now },
        { id: 'user_shahriar', userId: 11, name: 'Shahriar Rahman', username: 'shahriar', email: 'shahriar@friendsbd.com', passwordHash: staffHash, avatar: 'https://picsum.photos/seed/shahriar/200', level: 13, points: 940, silverPoints: 310, goldenCoins: 12, plusses: 45, isOnline: false, isPremium: false, isVerified: true, mustChangePassword: true, role: 'admin', user_role: 'admin', createdAt: now },
        { id: 'user_smsumonhossain', userId: 2, name: 'smsumonhossain', username: 'smsumonhossain', email: 'smsumon@friendsbd.com', passwordHash: bcrypt.hashSync(randomPassword(), 10), avatar: 'https://picsum.photos/seed/smsumon/200', level: 8, points: 650, silverPoints: 120, goldenCoins: 4, plusses: 15, isOnline: false, isPremium: true, isVerified: true, role: 'user', fromCountry: 'Bangladesh', createdAt: now },
        { id: 'user_taaj', userId: 4, name: 'Taaj', username: 'Taaj', email: 'taaj@friendsbd.com', passwordHash: bcrypt.hashSync(randomPassword(), 10), avatar: 'https://picsum.photos/seed/taaj/200', level: 12, points: 1100, silverPoints: 240, goldenCoins: 9, plusses: 38, isOnline: false, isPremium: true, isVerified: true, role: 'user', fromCountry: 'Bangladesh', createdAt: now },
        { id: 'user_mahim', userId: 3, name: 'Mahim Ahmed', username: 'mahim_sis', email: 'mahim@friendsbd.com', passwordHash: bcrypt.hashSync(randomPassword(), 10), avatar: 'https://picsum.photos/seed/mahim/200', level: 9, points: 720, silverPoints: 180, goldenCoins: 5, plusses: 23, isOnline: false, isPremium: true, isVerified: false, role: 'user', createdAt: now },
        { id: 'user_tanvir', userId: 5, name: 'Tanvir Hossain', username: 'tanvir', email: 'tanvir@friendsbd.com', passwordHash: bcrypt.hashSync(randomPassword(), 10), avatar: 'https://picsum.photos/seed/tanvir/200', level: 5, points: 410, silverPoints: 95, goldenCoins: 2, plusses: 10, isOnline: false, isPremium: false, isVerified: false, role: 'user', createdAt: now },
      ];
      for (const u of seedUsers) {
        await User.findOneAndUpdate({ id: u.id }, { $set: u }, { upsert: true });
      }
      // Serial User IDs: seeded accounts carry serials up to 11, so the
      // registration counter must start at/above that floor or the first
      // signups duplicate seeded serials (the live #2–#5 duplicates).
      // $max only ever raises it — an existing higher counter is kept.
      const { Meta } = require('./models/ApTransaction');
      await Meta.findOneAndUpdate(
        { id: 'user_counter' },
        { $max: { count: Math.max(...seedUsers.map(u => u.userId || 0)) }, $setOnInsert: { id: 'user_counter' } },
        { upsert: true, setDefaultsOnInsert: true }
      );

      const seedShouts = [
        { id: 'sh1', displayId: 101, user: 'System Admin', userId: 'admin_user', avatar: 'https://picsum.photos/seed/admin/200', content: 'Cricket match tournament registrations are closing soon! Register today 🏏', time: '1h ago', timestamp: now - 3600000, userReactions: {}, replies: [], isPremium: true, isPinned: true, isClosed: false },
        { id: 'sh2', displayId: 102, user: 'shahriar', userId: 'user_shahriar', avatar: 'https://picsum.photos/seed/shahriar/200', content: 'What a game! Completed the quiz tournament with full score! 🥇🏆', time: '3h ago', timestamp: now - 10800000, userReactions: {}, replies: [], isPremium: false, isPinned: false, isClosed: false },
        { id: 'sh3', displayId: 103, user: 'mahim_sis', userId: 'user_mahim', avatar: 'https://picsum.photos/seed/mahim/200', content: 'Just uploaded our meetup pictures in the forum. Check them out under General lounge.', time: '5h ago', timestamp: now - 18000000, userReactions: {}, replies: [], isPremium: true, isPinned: false, isClosed: false },
      ];
      for (const s of seedShouts) {
        await Shout.findOneAndUpdate({ id: s.id }, { $set: s }, { upsert: true });
      }

      const seedPhotos = [
        { id: 'p1', url: 'https://picsum.photos/seed/cricket1/600/400', caption: 'Lords Ground Champions Team Cup celebration! 🏆🏏', uploadedBy: 'shahriar', likes: 24, timestamp: now - 14400000 },
        { id: 'p2', url: 'https://picsum.photos/seed/tech/600/400', caption: 'Our setup workspace and custom community avatars display.', uploadedBy: 'mahim_sis', likes: 18, timestamp: now - 18000000 },
        { id: 'p3', url: 'https://picsum.photos/seed/sunset/600/400', caption: 'A beautiful afternoon in Dhaka after a friendly game 🌅', uploadedBy: 'system', likes: 12, timestamp: now - 25200000 },
        { id: 'p4', url: 'https://picsum.photos/seed/gaming/600/400', caption: 'Magic Mystery Castle cleared. Ultimate badge obtained!', uploadedBy: 'admin', likes: 35, timestamp: now - 32400000 },
      ];
      for (const ph of seedPhotos) {
        await Photo.findOneAndUpdate({ id: ph.id }, { $set: ph }, { upsert: true });
      }

      const seedActivities = [
        { id: 'act1', time: '11:11 PM', username: 'shahriar', msg: 'Updated their profile information.', timestamp: now - 600000 },
        { id: 'act2', time: '04:41 PM', username: 'shahriar', isTopic: true, topicTitle: 'Community Update', msg: 'Created By shahriar', timestamp: now - 14400000 },
        { id: 'act3', time: '08:22 PM', username: 'mahim_sis', msg: 'Changed their profile picture.', timestamp: now - 43200000 },
      ];
      for (const act of seedActivities) {
        await Activity.findOneAndUpdate({ id: act.id }, { $set: act }, { upsert: true });
      }

      console.log('✅ Seed complete!');
    }
  } catch (err) {
    console.warn('Seed error (non-fatal):', err.message);
  }
};

// ── Seed channels if empty ────────────────────────────
const STATIC_CHANNELS = [
  // ===== 🇧🇩 BANGLADESHI TV =====
  { channelId: 'bd_gtv',          name: 'GTV',                   category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/gtv.png' },
  { channelId: 'bd_channel9',     name: 'Channel 9',             category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/channel9.png' },
  { channelId: 'bd_atn_bangla',   name: 'ATN Bangla',            category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/atnbangla.png' },
  { channelId: 'bd_ntv',          name: 'NTV',                   category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/ntv.png' },
  { channelId: 'bd_rtv',          name: 'RTV',                   category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/rtv.png' },
  { channelId: 'bd_channel_i',    name: 'Channel i',             category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/channeli.png' },
  { channelId: 'bd_maasranga',    name: 'Maasranga TV',          category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/maasranga.png' },
  { channelId: 'bd_banglavision', name: 'Banglavision',          category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/banglavision.png' },
  { channelId: 'bd_ekushey',      name: 'Ekushey TV',            category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/ekushey.png' },
  { channelId: 'bd_desh_tv',      name: 'Desh TV',               category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/deshtv.png' },
  { channelId: 'bd_boishakhi',    name: 'Boishakhi TV',          category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/boishakhi.png' },
  { channelId: 'bd_asian_tv',     name: 'Asian TV',              category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/asian.png' },
  { channelId: 'bd_bijoy',        name: 'Bijoy TV',              category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/bijoy.png' },
  { channelId: 'bd_satv',         name: 'SA TV',                 category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/satv.png' },
  { channelId: 'bd_my_tv',        name: 'My TV',                 category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/mytv.png' },
  { channelId: 'bd_ananda',       name: 'Ananda TV',             category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/ananda.png' },
  { channelId: 'bd_bangla_tv',    name: 'Bangla TV',             category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/bangla.png' },
  { channelId: 'bd_mohona',       name: 'Mohona TV',             category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/mohona.png' },
  { channelId: 'bd_nagorik',      name: 'Nagorik TV',            category: ['All','BD','Entertainment'], logoUrl: 'https://img.iptv.design/logo/nagorik.png' },
  { channelId: 'bd_somoy',        name: 'Somoy TV',              category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/somoy.png' },
  { channelId: 'bd_independent',  name: 'Independent TV',        category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/independent.png' },
  { channelId: 'bd_jamuna',       name: 'Jamuna TV',             category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/jamuna.png' },
  { channelId: 'bd_dbc_news',     name: 'DBC News',              category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/dbcnews.png' },
  { channelId: 'bd_atn_news',     name: 'ATN News',              category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/atnnews.png' },
  { channelId: 'bd_channel24',    name: 'Channel 24',            category: ['All','BD','News'],          logoUrl: 'https://img.iptv.design/logo/channel24.png' },

  // ===== 🇮🇳 HINDI ENTERTAINMENT =====
  { channelId: 'in_star_plus',        name: 'Star Plus',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starplus.png' },
  { channelId: 'in_colors',           name: 'Colors TV',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colors.png' },
  { channelId: 'in_sony_tv',          name: 'Sony TV',             category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sony.png' },
  { channelId: 'in_zee_tv',           name: 'Zee TV',             category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeetv.png' },
  { channelId: 'in_star_bharat',      name: 'Star Bharat',         category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starbharat.png' },
  { channelId: 'in_andtv',            name: '&TV',                 category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/andtv.png' },
  { channelId: 'in_sab_tv',           name: 'SAB TV',             category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sabtv.png' },
  { channelId: 'in_sony_sab',         name: 'Sony SAB',            category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sonysab.png' },
  { channelId: 'in_colors_rishtey',   name: 'Colors Rishtey',      category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colorsrishtey.png' },
  { channelId: 'in_star_plus_hd',     name: 'Star Plus HD',        category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starplushd.png' },
  { channelId: 'in_zee_anmol',        name: 'Zee Anmol',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeeanmol.png' },
  { channelId: 'in_dangal',           name: 'Dangal TV',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/dangal.png' },
  { channelId: 'in_big_magic',        name: 'Big Magic',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/bigmagic.png' },
  { channelId: 'in_b4u_kadak',        name: 'B4U Kadak',           category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/b4ukadak.png' },
  { channelId: 'in_dd_national',      name: 'DD National',         category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/ddnational.png' },
  { channelId: 'in_sony_pal',         name: 'Sony Pal',            category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sonypal.png' },
  { channelId: 'in_colors_infinity',  name: 'Colors Infinity',     category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colorsinfinity.png' },
  { channelId: 'in_comedy_central',   name: 'Comedy Central',      category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/comedycentral.png' },
  { channelId: 'in_sony_bbc_earth',   name: 'Sony BBC Earth',     category: ['All','Hindi','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sonybbcearth.png' },

  // ===== 🇮🇳 HINDI MOVIES =====
  { channelId: 'in_star_gold',        name: 'Star Gold',           category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/stargold.png' },
  { channelId: 'in_sony_max',         name: 'Sony Max',            category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/sonymax.png' },
  { channelId: 'in_zee_cinema',       name: 'Zee Cinema',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/zeecinema.png' },
  { channelId: 'in_pictures',         name: '& Pictures',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/andpictures.png' },
  { channelId: 'in_star_gold_2',      name: 'Star Gold 2',         category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/stargold2.png' },
  { channelId: 'in_sony_max_2',       name: 'Sony Max 2',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/sonymax2.png' },
  { channelId: 'in_zee_action',       name: 'Zee Action',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/zeeaction.png' },
  { channelId: 'in_zee_anmol_cinema', name: 'Zee Anmol Cinema',    category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/zeeanmolcinema.png' },
  { channelId: 'in_utv_movies',       name: 'UTV Movies',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/utvmovies.png' },
  { channelId: 'in_utv_hd',           name: 'UTV HD',              category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/utvhd.png' },
  { channelId: 'in_movies_ok',        name: 'Movies OK',           category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/moviesok.png' },
  { channelId: 'in_b4u_movies',       name: 'B4U Movies',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/b4umovies.png' },
  { channelId: 'in_shemaroo',         name: 'Shemaroo TV',         category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/shemaroo.png' },
  { channelId: 'in_colors_cineplex',  name: 'Colors Cineplex',     category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/colorscineplex.png' },
  { channelId: 'in_dangal_2',         name: 'Dangal 2',            category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/dangal2.png' },
  { channelId: 'in_wow_cinema',       name: 'Wow Cinema',          category: ['All','Hindi','Movies'], logoUrl: 'https://img.iptv.design/logo/wowcinema.png' },

  // ===== 🇮🇳 HINDI NEWS =====
  { channelId: 'in_aaj_tak',          name: 'Aaj Tak',             category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/aajtak.png' },
  { channelId: 'in_abp_news',         name: 'ABP News',            category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/abpnews.png' },
  { channelId: 'in_india_tv',         name: 'India TV',            category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/indiatv.png' },
  { channelId: 'in_news18',           name: 'News18 India',        category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/news18.png' },
  { channelId: 'in_republic',         name: 'Republic TV',         category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/republic.png' },
  { channelId: 'in_times_now',        name: 'Times Now',           category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/timesnow.png' },
  { channelId: 'in_ndtv',             name: 'NDTV 24x7',           category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/ndtv.png' },
  { channelId: 'in_zee_news',         name: 'Zee News',            category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/zeenews.png' },
  { channelId: 'in_news_nation',      name: 'News Nation',         category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/newsnation.png' },
  { channelId: 'in_tv9_bharatvarsh',  name: 'TV9 Bharatvarsh',     category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/tv9bharatvarsh.png' },
  { channelId: 'in_cnn_news18',       name: 'CNN-News18',          category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/cnnnews18.png' },
  { channelId: 'in_india_today',      name: 'India Today TV',      category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/indiatoday.png' },
  { channelId: 'in_dd_news',          name: 'DD News',             category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/ddnews.png' },
  { channelId: 'in_republic_bharat',  name: 'Republic Bharat',     category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/republicbharat.png' },
  { channelId: 'in_bharat_24',        name: 'Bharat 24',           category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/bharat24.png' },
  { channelId: 'in_sudarshan',        name: 'Sudarshan News',      category: ['All','Hindi','News'], logoUrl: 'https://img.iptv.design/logo/sudarshan.png' },

  // ===== 🇮🇳 HINDI MUSIC =====
  { channelId: 'in_mtv_india',        name: 'MTV India',           category: ['All','Hindi','Music','Entertainment'], logoUrl: 'https://img.iptv.design/logo/mtvindia.png' },
  { channelId: 'in_b4u_music',        name: 'B4U Music',           category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/b4umusic.png' },
  { channelId: 'in_9xm',              name: '9XM',                 category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/9xm.png' },
  { channelId: 'in_zoom',             name: 'Zoom TV',             category: ['All','Hindi','Music','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zoom.png' },
  { channelId: 'in_zing',             name: 'Zing',                category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/zing.png' },
  { channelId: 'in_mastiii',          name: 'Mastiii',             category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/mastiii.png' },
  { channelId: 'in_dhamaal',          name: 'Dhamaal',             category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/dhamaal.png' },
  { channelId: 'in_sony_mix',         name: 'Sony Mix',            category: ['All','Hindi','Music'], logoUrl: 'https://img.iptv.design/logo/sonymix.png' },

  // ===== 🇮🇳 REGIONAL BENGALI =====
  { channelId: 'ben_star_jalsha',     name: 'Star Jalsha',         category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starjalsha.png' },
  { channelId: 'ben_zee_bangla',      name: 'Zee Bangla',          category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeebangla.png' },
  { channelId: 'ben_colors_bangla',   name: 'Colors Bangla',       category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colorsbangla.png' },
  { channelId: 'ben_sony_aath',       name: 'Sony Aath',           category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sonyaath.png' },
  { channelId: 'ben_sun_bangla',      name: 'Sun Bangla',          category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/sunbangla.png' },
  { channelId: 'ben_akash_aath',      name: 'Akash Aath',          category: ['All','Regional','Bengali','Entertainment'], logoUrl: 'https://img.iptv.design/logo/akashaath.png' },
  { channelId: 'ben_abp_ananda',      name: 'ABP Ananda',          category: ['All','Regional','Bengali','News'], logoUrl: 'https://img.iptv.design/logo/abpananda.png' },
  { channelId: 'ben_news18_bangla',   name: 'News18 Bangla',       category: ['All','Regional','Bengali','News'], logoUrl: 'https://img.iptv.design/logo/news18bangla.png' },
  { channelId: 'ben_tara_music',      name: 'Tara Music',          category: ['All','Regional','Bengali','Music'], logoUrl: 'https://img.iptv.design/logo/tara.png' },

  // ===== 🇮🇳 REGIONAL TAMIL =====
  { channelId: 'tam_sun_tv',          name: 'Sun TV',              category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/suntv.png' },
  { channelId: 'tam_star_vijay',      name: 'Star Vijay',          category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starvijay.png' },
  { channelId: 'tam_zee_tamil',       name: 'Zee Tamil',           category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeetamil.png' },
  { channelId: 'tam_colors_tamil',    name: 'Colors Tamil',        category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colorstamil.png' },
  { channelId: 'tam_polimer',         name: 'Polimer TV',          category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/polimer.png' },
  { channelId: 'tam_raj_tv',          name: 'Raj TV',              category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/rajtv.png' },
  { channelId: 'tam_kalaignar',       name: 'Kalaignar TV',        category: ['All','Regional','Tamil','Entertainment'], logoUrl: 'https://img.iptv.design/logo/kalaignar.png' },
  { channelId: 'tam_news18_tamil',    name: 'News18 Tamil',        category: ['All','Regional','Tamil','News'], logoUrl: 'https://img.iptv.design/logo/news18tamil.png' },

  // ===== 🇮🇳 REGIONAL TELUGU =====
  { channelId: 'tel_gemini',          name: 'Gemini TV',           category: ['All','Regional','Telugu','Entertainment'], logoUrl: 'https://img.iptv.design/logo/gemini.png' },
  { channelId: 'tel_maa_tv',          name: 'Maa TV',              category: ['All','Regional','Telugu','Entertainment'], logoUrl: 'https://img.iptv.design/logo/maatv.png' },
  { channelId: 'tel_zee_telugu',      name: 'Zee Telugu',          category: ['All','Regional','Telugu','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeetelugu.png' },
  { channelId: 'tel_star_maa',        name: 'Star Maa',            category: ['All','Regional','Telugu','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starmaa.png' },
  { channelId: 'tel_etv_andhra',      name: 'ETV Andhra',          category: ['All','Regional','Telugu','Entertainment'], logoUrl: 'https://img.iptv.design/logo/etv.png' },
  { channelId: 'tel_ntv_telugu',      name: 'NTV Telugu',          category: ['All','Regional','Telugu','News'], logoUrl: 'https://img.iptv.design/logo/ntvtelugu.png' },
  { channelId: 'tel_tv9_telugu',      name: 'TV9 Telugu',          category: ['All','Regional','Telugu','News'], logoUrl: 'https://img.iptv.design/logo/tv9telugu.png' },

  // ===== 🇮🇳 REGIONAL MALAYALAM =====
  { channelId: 'mal_asianet',         name: 'Asianet',             category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/asianet.png' },
  { channelId: 'mal_surya_tv',        name: 'Surya TV',            category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/suryatv.png' },
  { channelId: 'mal_mazhavil',        name: 'Mazhavil Manorama',   category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/mazhavil.png' },
  { channelId: 'mal_flowers',         name: 'Flowers TV',          category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/flowers.png' },
  { channelId: 'mal_kairali',         name: 'Kairali TV',          category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/kairali.png' },
  { channelId: 'mal_amrita',          name: 'Amrita TV',           category: ['All','Regional','Malayalam','Entertainment'], logoUrl: 'https://img.iptv.design/logo/amrita.png' },
  { channelId: 'mal_manorama_news',   name: 'Manorama News',       category: ['All','Regional','Malayalam','News'], logoUrl: 'https://img.iptv.design/logo/manoramanews.png' },
  { channelId: 'mal_reporter_tv',     name: 'Reporter TV',         category: ['All','Regional','Malayalam','News'], logoUrl: 'https://img.iptv.design/logo/reporter.png' },

  // ===== 🇮🇳 REGIONAL KANNADA =====
  { channelId: 'kan_star_suvarna',    name: 'Star Suvarna',        category: ['All','Regional','Kannada','Entertainment'], logoUrl: 'https://img.iptv.design/logo/starsuvarna.png' },
  { channelId: 'kan_udaya_tv',        name: 'Udaya TV',            category: ['All','Regional','Kannada','Entertainment'], logoUrl: 'https://img.iptv.design/logo/udaya.png' },
  { channelId: 'kan_zee_kannada',     name: 'Zee Kannada',         category: ['All','Regional','Kannada','Entertainment'], logoUrl: 'https://img.iptv.design/logo/zeekannada.png' },
  { channelId: 'kan_colors_kannada',  name: 'Colors Kannada',      category: ['All','Regional','Kannada','Entertainment'], logoUrl: 'https://img.iptv.design/logo/colorskannada.png' },
  { channelId: 'kan_tv9_kannada',     name: 'TV9 Kannada',         category: ['All','Regional','Kannada','News'], logoUrl: 'https://img.iptv.design/logo/tv9kannada.png' },
  { channelId: 'kan_public_tv',       name: 'Public TV',           category: ['All','Regional','Kannada','News'], logoUrl: 'https://img.iptv.design/logo/publictv.png' },

  // ===== 🇮🇳 INFOTAINMENT =====
  { channelId: 'in_discovery',        name: 'Discovery',           category: ['All','Hindi','Infotainment','Nature'], logoUrl: 'https://img.iptv.design/logo/discovery.png' },
  { channelId: 'in_nat_geo',          name: 'National Geographic', category: ['All','Hindi','Infotainment','Nature'], logoUrl: 'https://img.iptv.design/logo/natgeo.png' },
  { channelId: 'in_history_tv',       name: 'History TV18',        category: ['All','Hindi','Infotainment','Nature'], logoUrl: 'https://img.iptv.design/logo/historytv.png' },
  { channelId: 'in_animal_planet',    name: 'Animal Planet',       category: ['All','Hindi','Infotainment','Nature'], logoUrl: 'https://img.iptv.design/logo/animalplanet.png' },
  { channelId: 'in_tlc',              name: 'TLC',                 category: ['All','Hindi','Infotainment'], logoUrl: 'https://img.iptv.design/logo/tlc.png' },
  { channelId: 'in_fyi_tv',           name: 'FYI TV18',            category: ['All','Hindi','Infotainment'], logoUrl: 'https://img.iptv.design/logo/fyi.png' },
  { channelId: 'in_travelxp',         name: 'TravelXP',            category: ['All','Hindi','Infotainment'], logoUrl: 'https://img.iptv.design/logo/travelxp.png' },

  // ===== 🏏 SPORTS =====
  { channelId: 'sports_t_sports',     name: 'T Sports',            category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/tsports.png' },
  { channelId: 'sports_sony_ten1',    name: 'Sony Sports Ten 1',   category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/sonyten1.png' },
  { channelId: 'sports_sony_ten2',    name: 'Sony Sports Ten 2',   category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/sonyten2.png' },
  { channelId: 'sports_sony_ten3',    name: 'Sony Sports Ten 3',   category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/sonyten3.png' },
  { channelId: 'sports_sony_ten4',    name: 'Sony Sports Ten 4',   category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/sonyten4.png' },
  { channelId: 'sports_star_sports1', name: 'Star Sports 1',       category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/starsports1.png' },
  { channelId: 'sports_star_sports2', name: 'Star Sports 2',       category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/starsports2.png' },
  { channelId: 'sports_star_sports3', name: 'Star Sports 3',       category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/starsports3.png' },
  { channelId: 'sports_sports18',     name: 'Sports18',            category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/sports18.png' },
  { channelId: 'sports_dd_sports',    name: 'DD Sports',           category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/ddsports.png' },
  { channelId: 'sports_eurosport',    name: 'Eurosport',           category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/eurosport.png' },
  { channelId: 'sports_espn',         name: 'ESPN',                category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/espn.png' },
  { channelId: 'sports_willow',       name: 'Willow TV',           category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/willow.png' },
  { channelId: 'sports_supersport',   name: 'SuperSport',          category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/supersport.png' },
  { channelId: 'sports_beinsports1',  name: 'beIN Sports 1',       category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/beinsports1.png' },
  { channelId: 'sports_beinsports2',  name: 'beIN Sports 2',       category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/beinsports2.png' },
  { channelId: 'sports_sky_sports',   name: 'Sky Sports',          category: ['All','Sports'], logoUrl: 'https://img.iptv.design/logo/skysports.png' },

  // ===== 🧒 KIDS =====
  { channelId: 'kids_nick',           name: 'Nickelodeon',         category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/nick.png' },
  { channelId: 'kids_cn',             name: 'Cartoon Network',     category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/cartoonnetwork.png' },
  { channelId: 'kids_pogo',           name: 'Pogo',                category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/pogo.png' },
  { channelId: 'kids_disney',         name: 'Disney Channel',      category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/disney.png' },
  { channelId: 'kids_hungama',        name: 'Hungama',             category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/hungama.png' },
  { channelId: 'kids_sonic',          name: 'Sonic',               category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/sonic.png' },
  { channelId: 'kids_discovery_kids', name: 'Discovery Kids',      category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/discoverykids.png' },
  { channelId: 'kids_nick_jr',        name: 'Nick Jr.',            category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/nickjr.png' },
  { channelId: 'kids_babytv',         name: 'BabyTV',              category: ['All','Kids'], logoUrl: 'https://img.iptv.design/logo/babytv.png' },

  // ===== 🌍 INTERNATIONAL NEWS =====
  { channelId: 'intl_bbc_world',      name: 'BBC World News',      category: ['All','International','News'], logoUrl: 'https://img.iptv.design/logo/bbcworld.png' },
  { channelId: 'intl_cnn',            name: 'CNN International',   category: ['All','International','News'], logoUrl: 'https://img.iptv.design/logo/cnn.png' },
  { channelId: 'intl_al_jazeera',     name: 'Al Jazeera',          category: ['All','International','News'], logoUrl: 'https://img.iptv.design/logo/aljazeera.png' },
  { channelId: 'intl_france24',       name: 'France 24',           category: ['All','International','News'], logoUrl: 'https://img.iptv.design/logo/france24.png' },
  { channelId: 'intl_dw',             name: 'DW News',             category: ['All','International','News'], logoUrl: 'https://img.iptv.design/logo/dw.png' },
];
const FALLBACK_STREAM = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';

const seedChannelsIfEmpty = async () => {
  try {
    const Channel = require('./models/Channel');
    const count = await Channel.countDocuments();
    if (count >= STATIC_CHANNELS.length) {
      console.log(`📺 ${count} channels OK (${STATIC_CHANNELS.length} expected), skipping seed.`);
      return;
    }
    console.log(`🌱 Seeding ${STATIC_CHANNELS.length} channels (had ${count})...`);
    await Channel.deleteMany({});
    const docs = STATIC_CHANNELS.map(c => ({ ...c, streamUrl: FALLBACK_STREAM, isPremium: false, status: 'active' }));
    await Channel.insertMany(docs);
    console.log(`✅ Seeded ${docs.length} channels`);
  } catch (err) {
    console.warn('Channel seed error (non-fatal):', err.message);
  }
};

// ── Daily/Weekly Leaderboard Reset ────────────────────────────────
const resetLeaderboardPoints = async () => {
  try {
    const User = require('./models/User');
    const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    // Weekday in Asia/Dhaka (same timezone as the daily reset), not the
    // server's local timezone, so "Monday" means Monday in Dhaka.
    const dhakaNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
    const day = dhakaNow.getDay();
    // Reset daily fields if date changed. NOTE (wallet-audit fix): `ap`
    // must NEVER be zeroed here — it is the spendable canonical AP
    // balance (mirrored by balance_ap), not a daily counter. The old
    // `ap: 0` wiped every user's spendable AP every day (and broke the
    // ap/balance_ap mirror, since balance_ap was not reset). Only the
    // daily counters reset.
    await User.updateMany({ lastDailyReset: { $ne: bd } }, {
      $set: {
        dailyPoints: 0,
        dailyGoldenCoins: 0,
        dailySilverPoints: 0,
        dailyColorBalls: 0,
        lastDailyReset: bd
      }
    });
    // Reset weekly fields on Monday
    if (day === 1) {
      // weekKey is the Monday of the current week (YYYY-MM-DD, Asia/Dhaka),
      // using the same Monday calculation as server/routes/shouts.js,
      // activities.js and users.js. The old code used getDate() - 1, i.e.
      // yesterday's date (Sunday on a Monday), so the stored key never
      // matched a real Monday. Counters are zeroed with $set (not $inc) and
      // lastWeeklyReset is stamped with the Monday key, so the reset fires
      // once per week.
      const weekKey = require('./utils/periodKeys').dhakaWeekKey();
      await User.updateMany({ lastWeeklyReset: { $ne: weekKey } }, {
        $set: {
          weeklyPoints: 0,
          weeklyGoldenCoins: 0,
          weeklySilverPoints: 0,
          weeklyColorBalls: 0,
          weeklyAp: 0,
          lastWeeklyReset: weekKey
        }
      });
    }
  } catch (e) { console.warn('Leaderboard reset error:', e.message); }
};

// ── Long-lived server only (Railway / `node server/index.js`) ─────────
// These timers never reliably fire inside a Vercel Serverless Function
// (the function freezes between requests), so they are skipped on Vercel:
// api/index.js runs the one-time seeds on cold start instead, and the
// daily/weekly point reset also runs lazily from the routes (see
// server/routes/shouts.js, activities.js, users.js). The event scheduler
// and the every-minute reset check do NOT run on Vercel.
if (require.main === module) {
  // Run seed after DB connects
  setTimeout(seedIfEmpty, 2000);
  // Legacy District/winner shouts -> Chatgirl system shouts (idempotent).
  setTimeout(() => require('./utils/systemShout').migrateLegacySystemShouts()
    .then((r) => { if (r.district || r.winner) console.log(`System shout migration: ${r.district} district, ${r.winner} winner`); })
    .catch((e) => console.warn('System shout migration error:', e.message)), 3000);
  setTimeout(seedChannelsIfEmpty, 5000);
  // FIX-14/15/17 (P2): seed official starter content (first album, group,
  // listings, clans, tournament, forum topics) when those collections are
  // empty. Idempotent and safe on every restart — see server/starterSeed.js.
  const { seedStarterContent } = require('./starterSeed');
  setTimeout(seedStarterContent, 8000);
  // Marketplace-upgrade: seed exactly 300 official FriendsBD listings
  // (idempotent $setOnInsert by catalog id — never resets stock/status).
  // The list route also seeds lazily, covering serverless cold starts.
  setTimeout(() => require('./routes/marketplace').seedOfficialMarketplaceItems()
    .then((r) => { if (r && r.seeded) console.log(`🏪 Marketplace official catalog seeded: ${r.seeded} items (${r.total} official rows)`); })
    .catch((e) => console.warn('Marketplace seed error:', e.message)), 9000);
  // Rules page: one-time catalog seed (marker in SiteConfig, so admin
  // edits/deletes survive restarts). GET /api/rules also seeds lazily.
  setTimeout(() => require('./utils/rulesSeed').seedRules()
    .then((r) => { if (r && r.seeded) console.log(`📜 Rules catalog seeded: ${r.seeded} rules`); })
    .catch((e) => console.warn('Rules seed error:', e.message)), 9500);

  // Clear STALE presence flags on (re)start (2026-12-01: offline users
  // showed as online). After a restart/redeploy no socket is connected,
  // so every stored isOnline=true is stale by definition — socket
  // disconnect handlers never ran for the old process, and a Render
  // restart wipes the in-memory socket map but leaves the DB flags true.
  // Genuinely-online users are re-marked within seconds by socket
  // connect / the 60s heartbeat, so this only removes phantoms.
  setTimeout(async () => {
    try {
      const User = require('./models/User');
      const r = await User.updateMany({ isOnline: true }, { $set: { isOnline: false } });
      if (r.modifiedCount) console.log(`🧹 Cleared stale online flags for ${r.modifiedCount} user(s) after restart.`);
    } catch (e) { console.warn('Presence reset error (non-fatal):', e.message); }
  }, 3000);

  // ── Start Automated Events Scheduler ────────────────
  const { startScheduler } = require('./eventScheduler');
  setTimeout(startScheduler, 10000);

  // ── Daily/Weekly Leaderboard Reset Scheduler ─────────
  setInterval(resetLeaderboardPoints, 60000); // Check every minute
  resetLeaderboardPoints();

  // ── Live Quiz start watcher (60s): scheduled live quizzes notify on
  // start + 5-minute bell reminders. Best-effort; never throws.
  setTimeout(() => {
    try { require('./utils/quizWatcher').startQuizWatcher(60000); }
    catch (e) { console.warn('Quiz watcher failed to start (non-fatal):', e.message); }
  }, 15000);

  // ── Reminder watcher (30s, Group D): due reminders notify their
  // owner server-side (atomic claim + notification row + socket
  // toast); >24h stale ones retire silently. Best-effort.
  setTimeout(() => {
    try { require('./utils/reminderWatcher').startReminderWatcher(30000); }
    catch (e) { console.warn('Reminder watcher failed to start (non-fatal):', e.message); }
  }, 16000);

  // ── Site features: shared 60s due-runner ─────────────────────
  // ONE interval publishes due scheduled announcements (as Announcement
  // + shout) and due user scheduled-shouts, and snapshots the weekly
  // digest when the week rolls over (see server/utils/dueRunner.js).
  // Long-lived servers only — Vercel serverless cannot run timers.
  const { runDueTasks } = require('./utils/dueRunner');
  setTimeout(() => runDueTasks().catch((e) => console.warn('Due-runner error:', e.message)), 15000);
  setInterval(() => runDueTasks().catch((e) => console.warn('Due-runner error:', e.message)), 60000);

  // ── Browser push scheduler (60s, 2026-12-10) ───────────────────────
  // Same guard as the jobs above (long-lived servers only — Vercel
  // serverless cannot run timers). runDuePushes fires the due daily
  // pushes (birthday 07:00, memory 07:30, digest 08:00, weekly Monday
  // 08:00, streak 21:00 Dhaka) plus event-countdown and coin-drop
  // (5 min before a scheduled drop), each once via an atomic
  // SiteConfig claim (see server/utils/pushScheduler.js). NOTE: on
  // Render's free tier the instance sleeps when idle, so these pushes
  // can be delayed; POST /api/push/run-scheduled lets an external cron
  // trigger due pushes on schedule instead.
  const { runDuePushes } = require('./utils/pushScheduler');
  setTimeout(() => runDuePushes().catch((e) => console.warn('Push scheduler error:', e.message)), 20000);
  setInterval(() => runDuePushes().catch((e) => console.warn('Push scheduler error:', e.message)), 60000);

  // ── Special Day auto-wish (60s, 2026-12-16) ────────────────────────
  // Startup run + 60s interval: on a special day (Asia/Dhaka) sends the
  // all-member notification + FriendsBD official shout exactly once per
  // occurrence (atomic SiteConfig claims + deterministic ids, see
  // utils/specialDays.js), so a backend that slept overnight or was
  // deployed mid-day still sends that day and never double-sends. The
  // Home banner is pull-based (GET /api/special-days/today, which also
  // lazily triggers this runner for a just-woken instance).
  const { runDueSpecialDays } = require('./utils/specialDays');
  setTimeout(() => runDueSpecialDays().catch((e) => console.warn('Special-day scheduler error:', e.message)), 12000);
  setInterval(() => runDueSpecialDays().catch((e) => console.warn('Special-day scheduler error:', e.message)), 60000);

  // ── Site features: trial-moderator demotion (5 min) ────────────────
  // Demotes moderators whose trialModeratorUntil passed back to role
  // user. Expiry is ALSO enforced synchronously in requirePermission, so
  // an expired trial can never act even between interval runs.
  const { demoteExpiredTrials } = require('./utils/trialModerator');
  setInterval(() => demoteExpiredTrials().catch((e) => console.warn('Trial demotion error:', e.message)), 5 * 60 * 1000);

  // ── Manual Forum Quiz watcher (60s) ─────────────────────────────────
  // Host push T-10, member push T-5, Running push, auto-close + topic
  // lock at end time. Routes also sync lazily, so a slept backend
  // converges on the next request. Best-effort; never throws.
  try { require('./utils/manualQuiz').startManualQuizWatcher(60000); }
  catch (e) { console.warn('Manual quiz watcher failed to start (non-fatal):', e.message); }

  // ── Tournament Announcement watcher (60s) ───────────────────────────
  // Captain push T-10, member push T-5, Running push at match start.
  // Routes also sync lazily. Best-effort; never throws.
  try { require('./utils/tournamentAnnouncement').startTournamentWatcher(60000); }
  catch (e) { console.warn('Tournament watcher failed to start (non-fatal):', e.message); }

  // ── Magic Mystery Castle expiry (60s) ───────────────────────────────
  // Incomplete sessions expire at 20:00 Asia/Dhaka. The routes also
  // expire lazily on every status/action call, so a slept-through
  // interval (Render free tier) can never let a run continue past close.
  const { expireMmcSessions } = require('./utils/magicMysteryCastle');
  setInterval(() => expireMmcSessions().catch((e) => console.warn('MMC expiry error:', e.message)), 60000);

  // ── Start Server ────────────────────────────────────
  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`🚀 FriendsBD API running on http://localhost:${PORT}`);
  });
}

// Exported for the Vercel Serverless Function entry (api/index.js), which
// requires this module without running it as a server.
module.exports = { app, server, io, connectDB, seedIfEmpty, seedChannelsIfEmpty, seedStarterContent: require('./starterSeed').seedStarterContent, seedMarketplaceOfficial: require('./routes/marketplace').seedOfficialMarketplaceItems, resetLeaderboardPoints };
