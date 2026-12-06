// Pure validation helpers (site-features build, 2026-12-06). No DB, no
// I/O — unit-testable in the harness, and the single source of truth for
// the rules enforced in routes/users.js and routes/usernameChange.js.
const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const RESTRICTED_KEYWORDS = ['admin', 'moderator', 'staff', 'hasu', 'shahriar', 'hasmot', 'founder'];

function isValidUsername(name) {
  return typeof name === 'string' && USERNAME_RE.test(name.trim());
}

function containsRestrictedWord(name) {
  const lower = String(name || '').toLowerCase();
  return RESTRICTED_KEYWORDS.some(kw => lower.includes(kw));
}

// Cover photo must be an uploaded URL only: an https URL or an
// /uploads/ path (empty string clears it).
function isValidCoverPhoto(url) {
  if (typeof url !== 'string' || url.length > 500) return false;
  return url === '' || url.startsWith('/uploads/') || /^https?:\/\/.+/.test(url);
}

function isValidStatus(status) {
  return typeof status === 'string' && status.length <= 120;
}

function isValidMood(mood) {
  return typeof mood === 'string' && mood.length <= 50;
}

module.exports = { USERNAME_RE, RESTRICTED_KEYWORDS, isValidUsername, containsRestrictedWord, isValidCoverPhoto, isValidStatus, isValidMood };
