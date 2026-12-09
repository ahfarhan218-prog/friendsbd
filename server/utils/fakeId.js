// ── Fake-ID detection helpers (2026-12-09) ───────────────────────────
// Shared by server/routes/auth.js (recording + enforcement) and
// server/routes/users.js (linked accounts, login history, bulk ban).
// A match is a suspicion, never proof — these helpers only surface
// candidates; an admin always decides.

const { maskIp, ipForRole } = require('./ipMask');

// Client-supplied device identifier (req.body.deviceId). Missing or
// non-string deviceId is '' — it must NEVER break signup/login.
// Trimmed, control chars stripped, capped at 128 chars.
function sanitizeDeviceId(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/[\x00-\x1f\x7f]/g, '').slice(0, 128);
}

// The default bio every new account is created with (routes/auth.js).
// It is identical for all new users, so it must never count as a
// "Same bio" link — only a bio the user actually wrote counts.
const DEFAULT_BIO = 'Hey there! I am using FriendsBD 🇧🇩';

// Normalised username core: lowercase, alphanumeric only, trailing
// digits stripped — so 'shahriar123' and 'shahriar_99' share the core
// 'shahriar'. '' when nothing meaningful is left.
function usernameCore(username) {
  const s = String(username || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return s.replace(/[0-9]+$/, '');
}

// Classic Levenshtein distance, with an early exit when the length
// gap alone already exceeds maxDist (used with maxDist 2).
function levenshtein(a, b, maxDist) {
  const s = String(a || '');
  const t = String(b || '');
  if (Math.abs(s.length - t.length) > maxDist) return maxDist + 1;
  let prev = [];
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    let rowMin = cur[0];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = cur;
  }
  return prev[t.length];
}

// Similar usernames: same core (≥3 chars) OR Levenshtein ≤ 2 on the
// cores (both ≥3 chars, so short names cannot match everything).
function similarUsername(a, b) {
  const ca = usernameCore(a);
  const cb = usernameCore(b);
  if (!ca || !cb) return false;
  if (ca.length >= 3 && ca === cb) return true;
  if (ca.length < 3 || cb.length < 3) return false;
  return levenshtein(ca, cb, 2) <= 2;
}

// Similar emails: same domain (case-insensitive) AND a similar local
// part — same stripped core (≥3 chars) OR Levenshtein ≤ 2 on the
// alphanumeric local parts (both ≥3 chars).
function emailParts(email) {
  const s = String(email || '').toLowerCase().trim();
  const at = s.lastIndexOf('@');
  if (at === -1) return { local: '', domain: '' };
  return { local: s.slice(0, at), domain: s.slice(at + 1) };
}

function similarEmail(a, b) {
  const ea = emailParts(a);
  const eb = emailParts(b);
  if (!ea.domain || ea.domain !== eb.domain) return false;
  const la = ea.local.replace(/[^a-z0-9]/g, '').replace(/[0-9]+$/, '');
  const lb = eb.local.replace(/[^a-z0-9]/g, '').replace(/[0-9]+$/, '');
  const na = ea.local.replace(/[^a-z0-9]/g, '');
  const nb = eb.local.replace(/[^a-z0-9]/g, '');
  if (la.length >= 3 && la === lb) return true;
  if (na.length < 3 || nb.length < 3) return false;
  return levenshtein(na, nb, 2) <= 2;
}

// ── Linked-account matching ──────────────────────────────────────────
// Reasons (exact strings, as specified) and their strength class.
const STRONG_REASONS = new Set(['Same device', 'Same signup IP']);
const MEDIUM_REASONS = new Set([
  'Same last login IP',
  'Similar username',
  'Similar email',
  'Same photo',
  'Same bio',
]);
// 'Created within 1 hour' is weak — supporting only.

function strengthOf(reasons) {
  if (reasons.some((r) => STRONG_REASONS.has(r))) return 'strong';
  if (reasons.some((r) => MEDIUM_REASONS.has(r))) return 'medium';
  return 'weak';
}

const STRENGTH_RANK = { strong: 0, medium: 1, weak: 2 };

// Find linked-account candidates for `target` among `allUsers` (lean
// user docs). Excludes the target itself and any target the owner
// dismissed (target.dismissedLinks). Cap 20, strongest first, then
// most reasons, then most recently created. Returns
// [{ user, reasons, strength }] — the caller shapes the response and
// must never include raw IPs.
function computeLinkedAccounts(target, allUsers) {
  const dismissed = new Set((target.dismissedLinks || []).map((d) => d.userId));
  const targetDevices = new Set(target.deviceFingerprints || []);
  const out = [];
  for (const c of allUsers) {
    if (!c || c.id === target.id) continue;
    if (dismissed.has(c.id)) continue;
    const reasons = [];
    // Same device: any shared client deviceId.
    if ((c.deviceFingerprints || []).some((d) => targetDevices.has(d))) {
      reasons.push('Same device');
    }
    if (target.signupIp && c.signupIp && target.signupIp === c.signupIp) {
      reasons.push('Same signup IP');
    }
    if (target.lastLoginIp && c.lastLoginIp && target.lastLoginIp === c.lastLoginIp) {
      reasons.push('Same last login IP');
    }
    if (similarUsername(target.username, c.username)) {
      reasons.push('Similar username');
    }
    if (similarEmail(target.email, c.email)) {
      reasons.push('Similar email');
    }
    if (
      typeof target.createdAt === 'number' &&
      typeof c.createdAt === 'number' &&
      Math.abs(target.createdAt - c.createdAt) <= 60 * 60 * 1000
    ) {
      reasons.push('Created within 1 hour');
    }
    // Same photo: identical non-empty avatar (or profilePhoto) URL.
    const photoA = (target.avatar || target.profilePhoto || '').trim();
    const photoB = (c.avatar || c.profilePhoto || '').trim();
    if (photoA && photoA === photoB) reasons.push('Same photo');
    // Same bio: identical non-empty bio/status text the user wrote —
    // the system default bio is excluded (every new account has it).
    const bioA = (target.bio || '').trim();
    const bioB = (c.bio || '').trim();
    const statusA = (target.status || '').trim();
    const statusB = (c.status || '').trim();
    if (
      (bioA && bioA !== DEFAULT_BIO && bioA === bioB) ||
      (statusA && statusA === statusB)
    ) {
      reasons.push('Same bio');
    }
    if (!reasons.length) continue;
    // 'Created within 1 hour' is weak — supporting only: it never
    // creates a link on its own. A pair sharing nothing but a
    // creation window is not a candidate (and must never be bulk-banned).
    if (reasons.every((r) => r === 'Created within 1 hour')) continue;
    out.push({ user: c, reasons, strength: strengthOf(reasons) });
  }
  out.sort((a, b) => {
    const byStrength = STRENGTH_RANK[a.strength] - STRENGTH_RANK[b.strength];
    if (byStrength) return byStrength;
    if (b.reasons.length !== a.reasons.length) return b.reasons.length - a.reasons.length;
    return (b.user.createdAt || 0) - (a.user.createdAt || 0);
  });
  return out.slice(0, 20);
}

module.exports = {
  maskIp,
  ipForRole,
  sanitizeDeviceId,
  DEFAULT_BIO,
  usernameCore,
  levenshtein,
  similarUsername,
  similarEmail,
  computeLinkedAccounts,
  strengthOf,
};
