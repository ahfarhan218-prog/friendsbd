// Anti-spam: external website links in user content are rejected for
// everyone, Admin included. Only FriendsBD internal links are allowed
// (relative paths, friendsbd-hasu.vercel.app, [rules]/[rule=slug] tags).
// Media fields/tags ([img], [youtube], avatar/photo uploads) are exempt —
// they are embeds, not clickable spam links.
const { findExternalLink } = require('../utils/linkPolicy');

const CONTENT_PREFIXES = [
  '/api/shouts', '/api/messages', '/api/forum', '/api/conference',
  '/api/blog', '/api/groups', '/api/rooms', '/api/scheduled-shouts',
  '/api/visitor-messages', '/api/announcements', '/api/activities',
  '/api/stories', '/api/support', '/api/rules', '/api/templates',
  '/api/clan', '/api/events', '/api/marketplace',
];
// Media/avatar fields are embeds, never clickable content. Match the
// suffix too: forum payloads carry authorAvatar/senderAvatar/userAvatar
// (default avatars are external picsum URLs) — scanning those blocked
// every topic create as 'external-link-blocked' (2026-12-24).
const SKIP_KEYS = /(avatar|image|photo|cover|banner|screenshot|media|attachment|icon|logo|streamurl|video|audio|file|upload|thumbnail)(url)?$/i;

function scan(value, key = '') {
  if (typeof value === 'string') {
    if (SKIP_KEYS.test(key)) return null;
    return findExternalLink(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) { const hit = scan(item, key); if (hit) return hit; }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { const hit = scan(v, k); if (hit) return hit; }
  }
  return null;
}

function externalLinkBlock(req, res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  const path = req.path || '';
  if (!CONTENT_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return next();
  const hit = scan(req.body || {});
  if (hit) {
    return res.status(400).json({
      error: 'external-link-blocked',
      message: 'External website links are blocked to stop spam. Only FriendsBD internal links are allowed — use [rules]FriendsBD Rules[/rules] for the Rules page.',
    });
  }
  return next();
}

module.exports = { externalLinkBlock, scan, CONTENT_PREFIXES };
