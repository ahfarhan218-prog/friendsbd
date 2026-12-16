// ── Presence (online status) — server copy of the shared rule ──────────
// Mirrors services/presence.ts (client) and the rule formerly inlined in
// routes/admin.js:
//   • Bot accounts (Chatgirl) are ALWAYS online — explicit product rule,
//     matches isBot flag with legacy id/username fallback.
//   • Ghost mode (2026-12-16 rule) hides ONLY which page the user is
//     visiting (currentLocation, stripped in routes/users.js viewOf) —
//     online/offline/idle presence is real and shown like anyone else.
//   • A user whose socket is connected to THIS process is online.
//   • Otherwise stored isOnline must be true AND lastActiveTime within
//     ONLINE_WINDOW_MS (5 min). Missing/old timestamp = OFFLINE, never
//     online by default.
const ONLINE_WINDOW_MS = 5 * 60 * 1000;

function isBotAccount(user) {
  if (!user) return false;
  if (user.isBot === true) return true;
  if (user.id === 'bot_chatgirl') return true;
  if (typeof user.username === 'string' && user.username.toLowerCase() === 'chatgirl') return true;
  return false;
}

function isOnlineNow(user, socketIds, now = Date.now()) {
  if (!user) return false;
  if (isBotAccount(user)) return true;
  if (socketIds && socketIds.has(user.id)) return true;
  if (!user.isOnline) return false;
  const last = typeof user.lastActiveTime === 'number' ? user.lastActiveTime : null;
  if (!last || !Number.isFinite(last) || last <= 0) return false;
  return now - last <= ONLINE_WINDOW_MS;
}

// Live socket-connected user ids for this process (empty set when the
// socket layer is not running, e.g. serverless/tests).
function socketOnlineIds() {
  try {
    const emitter = global.__socketEmitter;
    if (emitter && typeof emitter.getOnlineUsers === 'function') {
      return new Set(emitter.getOnlineUsers());
    }
  } catch { /* presence falls back to stored flag + recency */ }
  return new Set();
}

module.exports = { ONLINE_WINDOW_MS, isBotAccount, isOnlineNow, socketOnlineIds };
