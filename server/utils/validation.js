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

// ── Elite Member Tools (Phase 2: IDENTITY) ─────────────────────────────
// Custom status: at most 80 characters, plain text only — no HTML tags
// (angle brackets are rejected, never stripped silently, so a caller
// always knows the save did not land).
const CUSTOM_STATUS_MAX_LENGTH = 80;
function isValidCustomStatus(status) {
  return typeof status === 'string' && status.length <= CUSTOM_STATUS_MAX_LENGTH
    && !/[<>]/.test(status);
}

// Profile themes: the fixed Elite theme set. 'default' is the only theme
// a non-Elite profile ever renders; the other four are Elite-only and
// the server endpoint enforces that. Keep in sync with
// components/EliteIdentity.tsx PROFILE_THEMES.
const PROFILE_THEMES = ['default', 'ocean', 'midnight', 'sunset', 'royal'];
function isValidProfileTheme(theme) {
  return typeof theme === 'string' && PROFILE_THEMES.includes(theme);
}

// Animated (video) cover URL: an uploaded video only — https URL or
// /uploads/ path ending .mp4 / .webm (query string ignored). Images
// must never be stored as a video cover and vice versa.
function stripQuery(url) {
  return String(url || '').split('?')[0].split('#')[0];
}
function isVideoCoverUrl(url) {
  if (typeof url !== 'string' || url.length > 500 || !url) return false;
  const clean = stripQuery(url);
  if (!/\.(mp4|webm)$/i.test(clean)) return false;
  return clean.startsWith('/uploads/') || /^https?:\/\/.+/.test(clean);
}
function isImageCoverUrl(url) {
  if (!isValidCoverPhoto(url)) return false;
  return !/\.(mp4|webm)$/i.test(stripQuery(url));
}

module.exports = { USERNAME_RE, RESTRICTED_KEYWORDS, isValidUsername, containsRestrictedWord, isValidCoverPhoto, isValidStatus, isValidMood, CUSTOM_STATUS_MAX_LENGTH, isValidCustomStatus, PROFILE_THEMES, isValidProfileTheme, isVideoCoverUrl, isImageCoverUrl };
