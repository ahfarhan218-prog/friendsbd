const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const { isDeactivated } = require('../utils/accountLifecycle');
const AdminLog = require('../models/AdminLog');
const { Meta } = require('../models/ApTransaction');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../mailService');
const { generateToken, authenticateToken, JWT_SECRET } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const { logAdminAction, notifyUser } = require('../middleware/admin');
const { requireModTool } = require('../middleware/admin');
const { isPremiumActive } = require('../utils/membership');
const { loadSiteConfig } = require('./siteConfig');
// Fake-ID detection (2026-12-09): recording + enforcement.
const BannedDevice = require('../models/BannedDevice');
const { isDisposableEmail } = require('../utils/disposableDomains');
const { sanitizeDeviceId } = require('../utils/fakeId');
const { getNextSerialUserId } = require('../utils/userSerial');
const { effectiveTick } = require('../utils/verifiedTick');
const { revokeStaffPinUnlock } = require('../utils/staffPin');
const { buildWelcomeMessage } = require('../utils/welcomeMessage');

const SALT_ROUNDS = 12;
// Minimum password length is 6 characters (matches the registration UI).
const MIN_PASSWORD_LENGTH = 6;
// C-1: reset / verification tokens are crypto.randomBytes(32).toString('hex')
// — exactly 64 lowercase hex chars. Anything else is rejected before it
// ever reaches a Mongoose query, so an object like {"$ne": null} can never
// be interpreted as query operators.
const TOKEN_RE = /^[a-f0-9]{64}$/;
const RESTRICTED_KEYWORDS = ['admin', 'moderator', 'staff', 'hasu', 'shahriar', 'hasmot'];

// H-12: strict register rate limiting — 5 accounts per hour per IP.
// (The global auth limiter in server/index.js also applies; this is the
// tighter, register-specific bucket.) No CAPTCHA is added: there is no
// CAPTCHA key configured — see the PR report; that remains an open gap.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'Too many accounts created from this address. Please try again later.' },
});
// M-3: check-username is an account-existence oracle — rate-limit it.
const checkUsernameLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  message: { error: 'Too many username checks. Please try again later.' },
});

// Serial allocation self-heals the counter against the highest
// existing serial before incrementing (server/utils/userSerial.js) —
// the seed's serials (up to 11) previously sat above a fresh counter,
// so early registrations duplicated them.
const getNextUserId = () => getNextSerialUserId(User, Meta);

const SENSITIVE_FIELDS = ['passwordHash', 'verificationToken', 'verificationTokenExpiry', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry', 'tokenVersion', 'awardPointsDay', 'awardPointsToday', 'twoFactorSecret', 'twoFactorBackupCodes', 'staffPin',
// Fake-ID detection: server-side only — never sent to any client.
'signupIp', 'lastLoginIp', 'deviceFingerprints', 'loginHistory', 'dismissedLinks'];

function sanitizeUser(user) {
  const safe = { ...user };
  for (const field of SENSITIVE_FIELDS) {
    delete safe[field];
  }
  safe.verifiedTick = effectiveTick(user);
  return safe;
}

// C-1: every value that is about to be lower-cased / used in a query must
// be a real string first. An object/array in the JSON body previously threw
// a 500 (or worse, became a query operator); now it is a clean 400.
// ── Login alert helpers (site-features) ─────────────────────────────
// Device fingerprint = sha256(userAgent + ip). A fingerprint never seen
// for this user triggers a LOGIN_ALERT notification + {newDevice:true}.
function deviceNameFromUA(ua) {
  const s = String(ua || '');
  let browser = 'Browser';
  if (/Edg\//.test(s)) browser = 'Edge';
  else if (/OPR\//.test(s)) browser = 'Opera';
  else if (/Chrome\//.test(s)) browser = 'Chrome';
  else if (/Firefox\//.test(s)) browser = 'Firefox';
  else if (/Safari\//.test(s)) browser = 'Safari';
  let os = 'Unknown device';
  if (/Android/.test(s)) os = 'Android';
  else if (/iPad/.test(s)) os = 'iPad';
  else if (/iPhone/.test(s)) os = 'iPhone';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/Mac OS/.test(s)) os = 'Mac';
  else if (/Linux/.test(s)) os = 'Linux';
  return `${browser} on ${os}`;
}

// ── Welcome automation (site-features) ───────────────────────────────
// On successful register: a WELCOME notification + a DM Conversation
// from System Admin with a short guide + an Activity entry.
// Best-effort: a failure here must never fail registration.
async function sendWelcomeAutomation(newUser) {
  try {
    const Notification = require('../models/Notification');
    const Conversation = require('../models/Conversation');
    const Message = require('../models/Message');
    const Activity = require('../models/Activity');
    const now = Date.now();
    const notifId = `wel_${newUser.id}`;
    await Notification.findOneAndUpdate(
      { id: notifId },
      { $set: { id: notifId, userId: newUser.id, senderId: 'system', senderName: 'System Admin', senderAvatar: 'https://picsum.photos/seed/admin/200', type: 'WELCOME', message: 'Welcome to FriendsBD! 🎉 Post a shout, join the forum, play a game and earn coins. Check the welcome guide to get started.', timestamp: now, isRead: false } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    const adminId = 'admin_user';
    const convId = `pm_${[adminId, newUser.id].sort().join('_')}`;
    const guideText = buildWelcomeMessage(newUser.name);
    await Conversation.findOneAndUpdate(
      { id: convId },
      { $setOnInsert: { id: convId, participantIds: [adminId, newUser.id], isGroup: false }, $set: { lastMessage: guideText.slice(0, 200), lastTimestamp: now, lastSenderId: adminId } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    const msgId = `M_welcome_${newUser.id}`;
    await Message.findOneAndUpdate(
      { convId, id: msgId },
      { $set: { id: msgId, convId, senderId: adminId, senderName: 'System Admin', senderAvatar: 'https://picsum.photos/seed/admin/200', text: guideText, timestamp: now, isRead: false } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    const actId = `act_welcome_${newUser.id}`;
    await Activity.findOneAndUpdate(
      { id: actId },
      { $set: { id: actId, time: new Date(now).toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }), username: newUser.username, msg: 'Joined FriendsBD 🎉', timestamp: now } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (e) {
    console.warn('Welcome automation failed (non-fatal):', e.message);
  }
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

// ── Fake-ID signup alert (2026-12-09) ───────────────────────────────
// After a successful signup, count accounts created in the last 24h
// sharing the new account's signup IP or any of its device ids. At
// ≥ 3 (including the new account) every admin gets an in-app SYSTEM
// notification (notifyUser, middleware/admin.js) plus one AdminLog
// entry. Best-effort: never fails registration. Deduped — the same
// IP/device alerts at most once per 24h (a recent matching AdminLog
// entry suppresses the repeat). A match is a suspicion, never proof.
async function maybeSignupAlert(newUser, clientIp, deviceId) {
  try {
    const now = Date.now();
    const since = now - 24 * 60 * 60 * 1000;
    const or = [];
    if (clientIp) or.push({ signupIp: clientIp });
    if (deviceId) or.push({ deviceFingerprints: deviceId });
    if (!or.length) return;
    const count = await User.countDocuments({ createdAt: { $gte: since }, $or: or });
    if (count < 3) return;
    const recent = await AdminLog.find({ action: 'Fake-ID Signup Alert', timestamp: { $gte: since } }).lean();
    const alreadyAlerted = recent.some((l) => {
      const details = l.details || '';
      return (clientIp && details.includes(clientIp)) || (deviceId && details.includes(deviceId));
    });
    if (alreadyAlerted) return;
    const message = `⚠️ Possible fake accounts: ${count} accounts were created in the last 24h sharing the same IP/device as new user @${newUser.username}. Please review the Linked Accounts tool.`;
    const admins = await User.find({ role: 'admin' }, { id: 1 }).lean();
    for (const a of admins) await notifyUser(a.id, message);
    await logAdminAction({
      byId: 'system',
      byName: 'System',
      action: 'Fake-ID Signup Alert',
      targetId: newUser.id,
      targetType: 'user',
      details: `${count} accounts in 24h | IP: ${clientIp || '-'} | device: ${deviceId || '-'} | new user @${newUser.username}`,
    });
  } catch (e) {
    console.warn('Signup alert failed (non-fatal):', e.message);
  }
}

function validToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= MIN_PASSWORD_LENGTH && pw.length <= 128;
}

// H-12: signup rewards (100 points / 30 silver / 5 golden) are NOT credited
// at register time any more — they are credited once, in /verify-email,
// when the email is actually verified. Register creates a zero-balance
// pending account.
const SIGNUP_REWARD = { points: 100, silverPoints: 30, goldenCoins: 5 };

// POST /api/auth/register
router.post('/register', registerLimiter, async (req, res) => {
  try {
    const { email, password, fullName, username, gender, dateOfBirth } = req.body;

    if (!isNonEmptyString(email) || !isNonEmptyString(password) || !isNonEmptyString(fullName) || !isNonEmptyString(username) || !isNonEmptyString(gender)) {
      return res.status(400).json({ error: 'All fields are required.' });
    }
    // Birthday at registration (optional): same validation as the
    // profile PATCH — a finite past epoch-ms timestamp.
    let dobMs;
    if (dateOfBirth !== undefined && dateOfBirth !== null && dateOfBirth !== '') {
      const dob = Number(dateOfBirth);
      if (!Number.isFinite(dob) || dob <= 0 || dob > Date.now()) {
        return res.status(400).json({ error: 'dateOfBirth must be a past epoch-ms timestamp.' });
      }
      if (dob < Date.parse('1900-01-01')) {
        return res.status(400).json({ error: 'dateOfBirth is too far in the past.' });
      }
      dobMs = dob;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    if (password.length > 128) {
      return res.status(400).json({ error: 'Password too long (max 128 characters).' });
    }

    const restrictedKeywords = RESTRICTED_KEYWORDS;
    const nameLower = fullName.toLowerCase();
    const usernameLower = username.toLowerCase();
    if (restrictedKeywords.some(kw => nameLower.includes(kw) || usernameLower.includes(kw))) {
      return res.status(400).json({ error: "You cannot use restricted words like admin, moderator, staff, or the founder's name." });
    }

    const existingUsername = await User.findOne({ username: username.toLowerCase().trim() });
    if (existingUsername) {
      return res.status(409).json({ error: 'This Username is already taken! Please choose another one.' });
    }

    const existingName = await User.findOne({ name: fullName.trim() });
    if (existingName) {
      return res.status(409).json({ error: 'This Full Name is already registered! Please use a different name.' });
    }

    const existingEmail = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingEmail) {
      return res.status(409).json({ error: 'This email is already registered.' });
    }

    // Fake-ID detection: device ban + temporary-email block, before the
    // account is created. A missing deviceId never blocks signup.
    const deviceId = sanitizeDeviceId(req.body.deviceId);
    if (deviceId) {
      const banned = await BannedDevice.findOne({ deviceId }).lean();
      if (banned) {
        return res.status(403).json({ error: 'This device is banned.' });
      }
    }
    if (isDisposableEmail(email)) {
      return res.status(400).json({ error: 'Disposable email addresses are not allowed.' });
    }

    const userId = `user_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const serialUserId = await getNextUserId();
    const now = Date.now();

    // Join approval (site-features): when the flag is on, the account is
    // created pending-approval and login returns 403 until an admin
    // approves it (GET /api/auth/pending, POST /:id/approve).
    const cfg = await loadSiteConfig().catch(() => null);
    const joinApprovalRequired = !!cfg?.joinApprovalRequired;

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const verificationToken = crypto.randomBytes(32).toString('hex');
    // Verification tokens expire after 24 hours (see /verify-email expiry check).
    const verificationTokenExpiry = new Date(now + 24 * 60 * 60 * 1000);

    const newUser = {
      id: userId,
      email: email.toLowerCase().trim(),
      passwordHash,
      name: fullName.trim(),
      username: username.toLowerCase().trim(),
      avatar: `https://picsum.photos/seed/${userId}/200`,
      level: 1,
      points: 0,
      silverPoints: 0,
      goldenCoins: 0,
      ap: 0,
      plusses: 0,
      isOnline: true,
      isPremium: false,
      isVerified: false,
      role: 'user',
      user_role: 'user',
      bio: 'Hey there! I am using FriendsBD 🇧🇩',
      gender: gender,
      ...(dobMs !== undefined ? { dateOfBirth: dobMs } : {}),
      createdAt: now,
      userId: serialUserId,
      fromCountry: 'Bangladesh',
      currentLocation: 'Home Page',
      lastActiveTime: now, lastInteractionAt: now,
      verificationToken,
      verificationTokenExpiry,
      approvalStatus: joinApprovalRequired ? 'pending-approval' : 'approved',
      // Fake-ID detection: record the signup IP (req.ip — trust proxy 1,
      // Render) and the client device id, most-recent first.
      signupIp: req.ip || '',
      deviceFingerprints: deviceId ? [deviceId] : []
    };

    await User.findOneAndUpdate(
      { id: userId },
      { $set: newUser },
      { upsert: true, new: true }
    );

    // Welcome automation: WELCOME notification + DM from System Admin +
    // Activity entry (best-effort, never fails registration).
    await sendWelcomeAutomation(newUser);

    // Fake-ID detection: signup alert (best-effort, never fails
    // registration) — see maybeSignupAlert above.
    await maybeSignupAlert(newUser, req.ip || '', deviceId);

    sendVerificationEmail(email, verificationToken, fullName.trim());

    // Do NOT issue a usable JWT until the email is verified. The account is
    // created in a pending state; the client must direct the user to verify
    // their email (POST /auth/verify-email) and then log in for a token.
    const safeUser = sanitizeUser(newUser);
    res.json({ success: true, user: safeUser, emailVerified: false, message: 'Account created. Please verify your email before logging in.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
      return res.status(400).json({ error: 'Email or username and password are required.' });
    }

    // Fake-ID detection: a banned device is rejected at login too.
    // A missing deviceId never blocks login.
    const loginDeviceId = sanitizeDeviceId(req.body.deviceId);
    if (loginDeviceId) {
      const banned = await BannedDevice.findOne({ deviceId: loginDeviceId }).lean();
      if (banned) {
        return res.status(403).json({ error: 'This device is banned.' });
      }
    }

    const query = email.includes('@')
      ? { email: email.toLowerCase().trim() }
      : { $or: [{ username: email.toLowerCase().trim() }, { name: email.trim() }] };
    const user = await User.findOne(query).lean();
    // M-3: one generic error for both "no such account" and "wrong
    // password" — login must not reveal whether an account exists.
    if (!user) {
      return res.status(401).json({ error: 'Invalid email/username or password.' });
    }

    // Some accounts (e.g. seed bot user "chatgirl") have no password hash.
    // That is a bad credential, not a server error — never let
    // bcrypt.compare(undefined) throw a 500 here.
    if (!user.passwordHash) {
      return res.status(401).json({ error: 'Invalid email/username or password.' });
    }

    const passwordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatch) {
      // M-3: no hash logging — failed logins log no password material at all.
      console.log(`🔐 Login FAIL for ${email}`);
      return res.status(401).json({ error: 'Invalid email/username or password.' });
    }

    // Join approval (site-features): a pending-approval account cannot
    // log in until an admin approves it.
    if (user.approvalStatus === 'pending-approval') {
      return res.status(403).json({ error: 'pending-approval' });
    }
    // Banned account: password is verified, so hand back a short-lived
    // appeal token the login page can use to file a ban appeal
    // (POST /api/appeals verifies JWT + tokenVersion and allows banned
    // users). Normal APIs still reject banned accounts, and no session
    // is created. Previously login issued a full token and the app
    // then stranded the member with no appeal path.
    if (user.isBanned) {
      const appealToken = jwt.sign(
        { id: user.id, purpose: 'ban-appeal', tv: user.tokenVersion ?? 0 },
        JWT_SECRET,
        { expiresIn: '15m' }
      );
      return res.status(403).json({ error: 'This account has been banned.', code: 'ACCOUNT_BANNED', appealToken });
    }
    if (isDeactivated(user)) {
      return res.status(403).json({ error: `Your account is deactivated until ${new Date(user.deactivatedUntil).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })}.`, code: 'ACCOUNT_DEACTIVATED', deactivatedUntil: user.deactivatedUntil });
    }
    if (user.deactivatedUntil) await User.findOneAndUpdate({ id: user.id }, { $set: { deactivatedAt: null, deactivatedUntil: null } });

    // 2FA (site-features): with 2FA enabled, login returns a short-lived
    // temp token instead of a full JWT. The frontend completes it via
    // POST /api/2fa/challenge {tempToken, code}.
    if (user.twoFactorEnabled) {
      const tempToken = jwt.sign(
        { id: user.id, purpose: '2fa', tv: user.tokenVersion ?? 0 },
        JWT_SECRET,
        { expiresIn: '5m' }
      );
      return res.json({ success: true, twoFactorRequired: true, tempToken });
    }

    // Fake-ID detection: record last login IP, the client device id
    // (most-recent first, cap 10) and the login-history entry (newest
    // first, cap 20). Runs on the full-login path only — the 2FA
    // temp-token path above returns before this; the same recording
    // runs in POST /api/2fa/challenge once the second factor verifies.
    const loginNow = Date.now();
    const loginFingerprints = [...(user.deviceFingerprints || [])];
    if (loginDeviceId) {
      const at = loginFingerprints.indexOf(loginDeviceId);
      if (at !== -1) loginFingerprints.splice(at, 1);
      loginFingerprints.unshift(loginDeviceId);
    }
    const loginHistoryEntry = {
      at: loginNow,
      ip: req.ip || '',
      device: loginDeviceId,
      userAgent: req.headers['user-agent'] || '',
    };
    const loginHistory = [loginHistoryEntry, ...(user.loginHistory || [])].slice(0, 20);
    await User.findOneAndUpdate(
      { id: user.id },
      { $set: { isOnline: true, lastActiveTime: loginNow, lastInteractionAt: loginNow, lastLoginIp: req.ip || '', deviceFingerprints: loginFingerprints.slice(0, 10), loginHistory } }
    );

    // Login alert (site-features): a never-before-seen device fingerprint
    // triggers a LOGIN_ALERT notification + {newDevice:true} in the
    // response. The fingerprint is sha256(userAgent + ip).
    let newDevice = false;
    try {
      const fingerprint = crypto.createHash('sha256')
        .update(`${req.headers['user-agent'] || ''}|${req.ip || ''}`)
        .digest('hex');
      const devices = user.devices || [];
      const known = devices.some(d => d.fingerprint === fingerprint);
      const deviceName = deviceNameFromUA(req.headers['user-agent']);
      if (!known) {
        newDevice = true;
        await User.findOneAndUpdate(
          { id: user.id },
          { $push: { devices: { fingerprint, name: deviceName, lastSeen: Date.now() } } }
        );
        const Notification = require('../models/Notification');
        const notifId = `login_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
        const when = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
        await Notification.findOneAndUpdate(
          { id: notifId },
          { $set: { id: notifId, userId: user.id, senderId: 'system', senderName: 'System Admin', type: 'LOGIN_ALERT', message: `New login from ${deviceName} — ${when}. Was this you?`, timestamp: Date.now(), isRead: false } },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      } else {
        await User.findOneAndUpdate(
          { id: user.id, 'devices.fingerprint': fingerprint },
          { $set: { 'devices.$.lastSeen': Date.now() } }
        );
      }
    } catch (e) {
      console.warn('Login alert failed (non-fatal):', e.message);
    }

    // Phase 1: admin/mod logins are written to adminLogs (action
    // 'admin_login') so GET /api/admin/login-history can show them.
    // Best-effort only — a logging failure must never fail a login.
    if (user.role === 'admin' || user.role === 'moderator') {
      AdminLog.create({
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        action: 'admin_login',
        targetId: user.id,
        targetType: 'user',
        deletedBy: user.id,
        deletedByName: user.name || user.username || '',
        details: `IP: ${req.ip || ''}`,
        timestamp: Date.now(),
      }).catch((e) => console.warn('admin_login log failed (non-fatal):', e.message));
    }

    const token = generateToken(user);
    const safeUser = sanitizeUser(user);
    safeUser.isOnline = true;
    safeUser.lastActiveTime = Date.now();
    // Effective premium: the ONE shared definition (utils/membership) —
    // isPremium + premiumExpiry, or a live VIP day pass (premiumUntil).
    safeUser.isPremium = isPremiumActive(user);

    // H-2: surface the flag so the client can force the user to the
    // password-change/reset flow. authenticateToken also enforces it
    // server-side on every other route.
    res.json({ success: true, user: safeUser, token, mustChangePassword: !!user.mustChangePassword, newDevice });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me - Get current user from token
router.get('/me', async (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }
  const jwt = require('jsonwebtoken');
  const { JWT_SECRET } = require('../middleware/auth');
  // A bad/expired token is a 401 — but a DB failure is a 500, NOT a 401:
  // the old catch-all returned 401 for every error, so a transient DB
  // hiccup looked like a dead token and the client (validateSession)
  // deleted the token and logged the user out ~10s after login.
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  let user;
  try {
    user = await User.findOne({ id: decoded.id }).lean();
  } catch (dbErr) {
    return res.status(500).json({ error: 'Authentication check failed. Please try again.' });
  }
  if (!user) return res.status(404).json({ error: 'User not found' });
  // H-2: /me honours the same revocation/ban checks as authenticateToken
  // (but not the mustChangePassword gate — the client needs this endpoint
  // to learn the flag).
  if (user.isBanned) return res.status(403).json({ error: 'This account has been banned.' });
  if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    return res.status(401).json({ error: 'Session revoked. Please log in again.', code: 'SESSION_REVOKED' });
  }
  const safeUser = sanitizeUser(user);
  safeUser.mustChangePassword = !!user.mustChangePassword;
  // Effective premium (ONE shared definition — utils/membership).
  safeUser.isPremium = isPremiumActive(user);
  // Sliding session: active users get a fresh 1h token before the
  // current one expires (validateSession calls /me every 30s), so
  // normal browsing never hits a surprise hourly login bounce.
  // Revocation still applies: tokenVersion is unchanged and checked
  // above; logout/password change still kills every token.
  const expiresAt = decoded.exp ? decoded.exp * 1000 : 0;
  if (!expiresAt || expiresAt - Date.now() < 15 * 60 * 1000) {
    safeUser.refreshedToken = generateToken(user);
    safeUser.sessionExpiry = Date.now() + 60 * 60 * 1000;
  }
  res.json(safeUser);
});

// ── Join approval admin endpoints (site-features) ────────────────────
// GET /api/auth/pending — users awaiting join approval.
// POST /api/auth/:id/approve | /reject — approve (login allowed) or
// reject (account stays, login stays blocked).
router.get('/pending', authenticateToken, requireModTool('member-join-approval'), async (req, res) => {
  try {
    const pending = await User.find({ approvalStatus: 'pending-approval' }).sort({ createdAt: -1 }).lean();
    res.json(pending.map(u => sanitizeUser(u, true, false)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/approve', authenticateToken, requireModTool('member-join-approval'), async (req, res) => {
  try {
    const user = await User.findOneAndUpdate(
      { id: req.params.id, approvalStatus: 'pending-approval' },
      { $set: { approvalStatus: 'approved' } },
      { new: true }
    ).lean();
    if (!user) return res.status(404).json({ error: 'Pending user not found.' });
    const { notifyUser, logAdminAction } = require('../middleware/admin');
    await notifyUser(user.id, 'Your FriendsBD account was approved — welcome! You can now log in. 🎉');
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Join Approved', targetId: user.id, targetType: 'user', details: user.username || '',
    });
    res.json({ success: true, user: sanitizeUser(user, true, false) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/reject', authenticateToken, requireModTool('member-join-approval'), async (req, res) => {
  try {
    const { note } = req.body || {};
    const user = await User.findOneAndUpdate(
      { id: req.params.id, approvalStatus: 'pending-approval' },
      { $set: { approvalStatus: 'rejected' } },
      { new: true }
    ).lean();
    if (!user) return res.status(404).json({ error: 'Pending user not found.' });
    const { notifyUser, logAdminAction } = require('../middleware/admin');
    await notifyUser(user.id, `Your FriendsBD join request was rejected. ${note || ''}`);
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Join Rejected', targetId: user.id, targetType: 'user', details: note || '',
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/check-username
router.post('/check-username', checkUsernameLimiter, async (req, res) => {
  try {
    const { username } = req.body;
    if (!isNonEmptyString(username)) {
      return res.status(400).json({ error: 'Username is required.' });
    }
    const existing = await User.findOne({ username: username.toLowerCase().trim() }).lean();
    res.json({ taken: !!existing });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/verify-email
router.post('/verify-email', async (req, res) => {
  try {
    const { token } = req.body;
    // C-1: reject non-string / malformed tokens before querying.
    if (!validToken(token)) return res.status(400).json({ error: 'Invalid token.' });
    // Token must exist AND not be expired; tokens issued before the expiry
    // field existed have no expiry stored and are rejected here.
    const user = await User.findOne({ verificationToken: token, verificationTokenExpiry: { $gt: Date.now() } });
    if (!user) return res.status(400).json({ error: 'Invalid or expired token.' });
    // H-12: signup rewards are credited here, once, on verification —
    // never at register. The token is unset in the same update, so a
    // replayed token cannot credit twice; and an already-verified account
    // (no live token) never reaches this code.
    const update = { $set: { isVerified: true }, $unset: { verificationToken: '', verificationTokenExpiry: '' } };
    if (!user.isVerified) {
      update.$inc = { ...SIGNUP_REWARD };
    }
    await User.findOneAndUpdate({ id: user.id }, update);
    res.json({ success: true, message: 'Email verified!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!isNonEmptyString(email)) return res.status(400).json({ error: 'Email required.' });
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    // Generic response either way: do not reveal whether the email is
    // registered (no account enumeration).
    if (!user) return res.json({ success: true, message: 'If an account exists with that email, a password reset link has been sent.' });
    const resetToken = crypto.randomBytes(32).toString('hex');
    await User.findOneAndUpdate({ id: user.id }, { $set: { resetToken, resetTokenExpiry: Date.now() + 3600000 } });
    sendPasswordResetEmail(email, resetToken);
    res.json({ success: true, message: 'If an account exists with that email, a password reset link has been sent.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    // C-1: reject non-string / malformed tokens before querying.
    if (!validToken(token)) return res.status(400).json({ error: 'Invalid token.' });
    if (!validPassword(newPassword)) return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    const user = await User.findOne({ resetToken: token, resetTokenExpiry: { $gt: Date.now() } });
    if (!user) return res.status(400).json({ error: 'Invalid or expired token.' });
    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    // H-2: a password reset revokes all other sessions and clears the
    // must-change flag (the password has now been changed).
    await User.findOneAndUpdate({ id: user.id }, {
      $set: { passwordHash: newHash, mustChangePassword: false },
      $inc: { tokenVersion: 1 },
      $unset: { resetToken: '', resetTokenExpiry: '' }
    });
    res.json({ success: true, message: 'Password reset successfully!' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/change-password — change password while logged in.
// This is the route authenticateToken allows through for users flagged
// mustChangePassword; it is also the normal in-app change route. On
// success the flag is cleared and every other session is revoked, so a
// fresh token (new tokenVersion) is returned for this session.
router.post('/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!isNonEmptyString(currentPassword) || !validPassword(newPassword)) {
      return res.status(400).json({ error: `Current password is required and the new password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    }
    const user = await User.findOne({ id: req.user.id });
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (!user.passwordHash) {
      return res.status(400).json({ error: 'This account cannot change its password.' });
    }
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Current password is incorrect.' });
    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { passwordHash: newHash, mustChangePassword: false }, $inc: { tokenVersion: 1 } },
      { new: true }
    ).lean();
    const token = generateToken(updated);
    res.json({ success: true, message: 'Password changed successfully!', token });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/logout — H-2: real server-side logout. Bumping
// tokenVersion revokes this JWT and every other session for the user, so
// logout actually ends sessions (previously it was client-side only).
router.post('/logout', authenticateToken, async (req, res) => {
  try {
    await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { sessionToken: null, sessionExpiry: 0 }, $inc: { tokenVersion: 1 } }
    );
    // Staff PIN gate: logout also revokes PIN-unlock tokens server-side
    // (the tokenVersion bump above already invalidates them; this makes
    // the revocation explicit and independent of that mechanism).
    await revokeStaffPinUnlock(req.user.id).catch(() => {});
    res.json({ success: true, message: 'Logged out on all devices.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
