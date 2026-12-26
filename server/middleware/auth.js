const jwt = require('jsonwebtoken');
const User = require('../models/User');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not set. Set JWT_SECRET in server/.env before starting the server.');
}

// tokenVersion (H-2): a per-user session version embedded in the JWT and
// verified against the DB on every authenticated request. Bumping it
// (logout, password change/reset, force-logout, ban, role change) instantly
// revokes every previously issued token for that user, even though JWTs
// are otherwise stateless. Tokens issued before tokenVersion existed carry
// no `tv` claim and are treated as version 0 (the DB default).
function generateToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, user_role: user.user_role, tv: user.tokenVersion ?? 0 },
    JWT_SECRET,
    // M-1 (final sweep): 1h, down from 3h — a bearer token in localStorage
    // should be short-lived; revocation (tokenVersion) still applies.
    { expiresIn: '1h' }
  );
}

// Routes a user who must change their password may still call. Everything
// else is blocked (403 MUST_CHANGE_PASSWORD) until the password is changed
// — via POST /auth/change-password (logged in) or the emailed reset link
// (POST /auth/reset-password, public). /auth/me is allowed so the client
// can learn the flag; /auth/logout is allowed so the user can sign out.
const MUST_CHANGE_ALLOWED = [
  /^\/api\/auth\/change-password$/,
  /^\/api\/auth\/reset-password$/,
  /^\/api\/auth\/forgot-password$/,
  /^\/api\/auth\/verify-email$/,
  /^\/api\/auth\/logout$/,
  /^\/api\/auth\/me$/,
];

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  jwt.verify(token, JWT_SECRET, async (err, decoded) => {
    if (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'Session expired. Please log in again.' });
      }
      return res.status(403).json({ error: 'Invalid authentication token.' });
    }
    // Purpose-scoped tokens (ban-appeal, 2fa) are NOT sessions: they may
    // only be presented to their own flow, never as a login token.
    if (decoded.purpose) {
      return res.status(403).json({ error: 'Invalid authentication token.' });
    }
    try {
      // H-2: a valid signature is not enough — the account must still
      // exist, must not be banned, and the token's version must match the
      // DB (a bump revokes all older tokens immediately).
      const dbUser = await User.findOne({ id: decoded.id }).lean();
      if (!dbUser) {
        return res.status(401).json({ error: 'Account no longer exists. Please log in again.' });
      }
      if (dbUser.isBanned) {
        return res.status(403).json({ error: 'This account has been banned.' });
      }
      const tokenVersion = decoded.tv ?? 0;
      if (tokenVersion !== (dbUser.tokenVersion ?? 0)) {
        return res.status(401).json({ error: 'Session revoked. Please log in again.', code: 'SESSION_REVOKED' });
      }
      req.user = decoded;
      req.user.mustChangePassword = !!dbUser.mustChangePassword;
      if (dbUser.mustChangePassword) {
        const url = req.originalUrl || '';
        const allowed = MUST_CHANGE_ALLOWED.some((re) => re.test(url.split('?')[0]));
        if (!allowed) {
          return res.status(403).json({
            error: 'You must change your password before using FriendsBD.',
            code: 'MUST_CHANGE_PASSWORD',
            mustChangePassword: true,
          });
        }
      }
      next();
    } catch (dbErr) {
      return res.status(500).json({ error: 'Authentication check failed. Please try again.' });
    }
  });
}

async function optionalAuth(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      if (!decoded.purpose) req.user = decoded;
    } catch (_) {}
  }
  next();
}

module.exports = { generateToken, authenticateToken, optionalAuth, JWT_SECRET };
