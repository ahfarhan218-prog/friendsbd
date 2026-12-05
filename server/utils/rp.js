// RP (Reputation Points) helpers — single source of truth for the Forum
// Quiz RP Reward System. Pure functions only: requireable without mongoose
// so the harness can unit-test them with plain node (no DB).
//
// RP MATH (master spec):
// - Position presets (base RP): 1→100, 2→70, 3→50, 4→30, 5→20, 6+→10.
// - Difficulty multiplier: easy ×1, normal ×1.5, hard ×2.
//   RP = Math.round(base × mult). Max single grant 200.
// - Participation RP = 5. First-win bonus = +30. Streak bonus = +50 at
//   3 consecutive placement wins.

const POSITION_PRESETS = { 1: 100, 2: 70, 3: 50, 4: 30, 5: 20 };
const POSITION_DEFAULT = 10; // 6th place and beyond
const DIFFICULTY_MULTIPLIERS = { easy: 1, normal: 1.5, hard: 2 };
const MAX_SINGLE_GRANT = 200;
const PARTICIPATION_RP = 5;
const FIRST_WIN_BONUS = 30;
const STREAK_BONUS = 50;
const STREAK_TARGET = 3;
const MIN_REASON_LENGTH = 3;
const MAX_RP_POOL = 5000;
const DEFAULT_RP_POOL = 220;

const RP_CATEGORIES = ['general', 'sports', 'entertainment', 'other'];
const RP_DIFFICULTIES = ['easy', 'normal', 'hard'];

// Title thresholds — auto-granted on approve when the user's all-time RP
// (reputation_points) crosses the threshold.
const TITLE_THRESHOLDS = [
  { rp: 100, title: 'Rising Star' },
  { rp: 250, title: 'Quiz Challenger' },
  { rp: 500, title: 'Quiz Master' },
  { rp: 1000, title: 'Forum Legend' },
];

function baseRpForPosition(position) {
  const p = Number(position);
  if (!Number.isInteger(p) || p < 1) return null;
  return POSITION_PRESETS[p] !== undefined ? POSITION_PRESETS[p] : POSITION_DEFAULT;
}

function difficultyMultiplier(difficulty) {
  return DIFFICULTY_MULTIPLIERS[difficulty] !== undefined
    ? DIFFICULTY_MULTIPLIERS[difficulty]
    : DIFFICULTY_MULTIPLIERS.normal;
}

// RP = Math.round(base × mult), capped at MAX_SINGLE_GRANT. Returns null
// for an invalid position.
function computeQuizRp(position, difficulty) {
  const base = baseRpForPosition(position);
  if (base === null) return null;
  return Math.min(Math.round(base * difficultyMultiplier(difficulty)), MAX_SINGLE_GRANT);
}

// Pool rule: sum of Pending+Approved RP already committed for the quiz
// plus the new grant must be <= rpPool.
function poolAllows(rpPool, committedRp, newRp) {
  return (Number(committedRp) || 0) + (Number(newRp) || 0) <= (Number(rpPool) || 0);
}

function poolRemaining(rpPool, committedRp) {
  return Math.max(0, (Number(rpPool) || 0) - (Number(committedRp) || 0));
}

// Titles the user has earned at a given all-time RP total.
function titlesForRp(totalRp) {
  return TITLE_THRESHOLDS.filter(t => (Number(totalRp) || 0) >= t.rp).map(t => t.title);
}

// Streak rule (pragmatic, documented): a placement win extends the streak
// only when the user ALSO won a placement in the immediately previous quiz
// they submitted to (consecutive-quiz wins). Otherwise the streak resets
// to 1 for this win. `wonPreviousQuiz` is computed by the caller from the
// user's submissions + approved placement approvals.
function nextStreak(currentStreak, wonPreviousQuiz) {
  return wonPreviousQuiz ? (Number(currentStreak) || 0) + 1 : 1;
}

// Anti-cheat: answered impossibly fast — under 2000ms per question.
function isSuspiciousDuration(durationMs, questionCount) {
  const d = Number(durationMs);
  const q = Number(questionCount);
  if (!Number.isFinite(d) || !Number.isFinite(q) || q <= 0) return false;
  return d / q < 2000;
}

// In-app link only: single leading '/', no '//', no scheme, max 500 chars.
// Same rule as activities.js link validation (there max 200).
function isValidInAppLink(link) {
  return typeof link === 'string' && /^\/[^/].{0,498}$/.test(link.trim());
}

function isValidReason(reason) {
  return typeof reason === 'string' && reason.trim().length >= MIN_REASON_LENGTH;
}

// Quarter season derived from a date (Asia/Dhaka calendar quarters):
// Q1 Jan–Mar, Q2 Apr–Jun, Q3 Jul–Sep, Q4 Oct–Dec.
// Returns { id e.g. '2026-Q1', name, startAt, endAt } (epoch ms, UTC).
function seasonForDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth(); // 0-based
  const q = Math.floor(month / 3) + 1;
  const startMonth = (q - 1) * 3;
  const startAt = Date.UTC(year, startMonth, 1, 0, 0, 0, 0);
  const endAt = Date.UTC(year, startMonth + 3, 1, 0, 0, 0, 0) - 1;
  return { id: `${year}-Q${q}`, name: `${year} Season ${q}`, startAt, endAt };
}

// Start of the current calendar month (UTC ms) — for monthly champion.
function monthStartMs(date) {
  const d = date instanceof Date ? date : new Date(date);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0);
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

module.exports = {
  POSITION_PRESETS, POSITION_DEFAULT, DIFFICULTY_MULTIPLIERS,
  MAX_SINGLE_GRANT, PARTICIPATION_RP, FIRST_WIN_BONUS, STREAK_BONUS,
  STREAK_TARGET, MIN_REASON_LENGTH, MAX_RP_POOL, DEFAULT_RP_POOL,
  RP_CATEGORIES, RP_DIFFICULTIES, TITLE_THRESHOLDS,
  baseRpForPosition, difficultyMultiplier, computeQuizRp,
  poolAllows, poolRemaining, titlesForRp, nextStreak,
  isSuspiciousDuration, isValidInAppLink, isValidReason,
  seasonForDate, monthStartMs, ordinal,
};
