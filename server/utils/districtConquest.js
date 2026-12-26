// District Conquest BD — server-authoritative rules engine (2026-12-22).
// Pure state-in/state-out functions: the route persists the whole season
// state as one document with a version CAS, so every action is atomic
// and idempotent, and this file is harness-testable without a database.
// Jela Points are a persistent game currency (milli-points internally):
// the balance and point ledger carry across weekly seasons, while
// districts and season score reset. They never convert to RP/AP/coins.
// RP prizes stay manual/admin-approved, except the user-approved weekly
// champion auto-reward below.
// Backend deploys server/ only (Render root/Docker COPY server/), so the
// district data must live inside server/ — requiring ../../shared crashes
// startup with MODULE_NOT_FOUND on Render. Slim copy without polygons;
// keep in sync with shared/districtConquest.json (frontend map data).
const DISTRICTS = require('../data/districtConquest.json').districts;
const BY_ID = Object.fromEntries(DISTRICTS.map((d) => [d.id, d]));
const DHAKA_MS = 6 * 60 * 60 * 1000; // Asia/Dhaka, no DST
const DAY = 24 * 60 * 60 * 1000;
const RATE_MILLI_PER_MIN = { 1: 200, 2: 100, 3: 50 };
const LOCK_TOTAL = { 1: 40, 2: 60, 3: 80 };
const SIEGE_PRICE = { 1: 75, 2: 100, 3: 125 }; // user rule 2026-12-23
const REVENGE_PROTECTION_MS = 12 * 60 * 60 * 1000;
const DISTRICT_VALUE = { 1: 100, 2: 60, 3: 40 };
// User rule 2026-12-26: one full minute for every Daily Quiz question.
// The short grace only covers a tap made before the deadline whose
// request reaches the server just after it; it does not extend the
// visible countdown or allow a fresh answer to be chosen late.
const QUIZ_QUESTION_MS = 60 * 1000;
const QUIZ_ANSWER_GRACE_MS = 5 * 1000;
// Brief right/wrong feedback before the next question becomes tappable.
// The next server deadline starts after this pause, so feedback never
// eats into that question's full visible minute.
const QUIZ_FEEDBACK_MS = 900;
// User rule 2026-12-26: weekly/season winner auto-reward. This is the
// only automatic District Conquest RP grant; extra season prizes remain
// manual/admin-approved.
const WEEKLY_WINNER_REWARD = { rp: 2, goldenBalls: 2, plusses: 10 };
// User rule 2026-12-26: district income earns only while the member is
// online/active. A server-stamped interaction opens a five-minute
// earning window; continued interaction extends it. More than five
// minutes idle, or an explicit offline heartbeat, pauses income with no
// backfill for the gap. The 100-point grant is first-ever-player only:
// weekly reset carries the existing balance and grants no new 100.
const INCOME_IDLE_MS = 5 * 60 * 1000;
const STARTING_WALLET_MILLI = 100000;

const LEGACY_QUIZ_SEED = [
  ['What is the capital of Bangladesh?', ['Dhaka', 'Chattogram', 'Khulna', 'Rajshahi'], 0, 'Bangladesh'],
  ['How many districts are there in Bangladesh?', ['56', '60', '64', '68'], 2, 'Bangladesh'],
  ['How many divisions are there in Bangladesh?', ['6', '7', '8', '9'], 2, 'Bangladesh'],
  ['Which is the longest river in Bangladesh?', ['Padma', 'Jamuna', 'Meghna', 'Surma'], 1, 'Geography'],
  ['In which year did Bangladesh become independent?', ['1947', '1952', '1971', '1975'], 2, 'History'],
  ['Victory Day of Bangladesh is on which date?', ['26 March', '16 December', '21 February', '14 April'], 1, 'History'],
  ['Independence Day of Bangladesh is on which date?', ['16 December', '26 March', '15 August', '7 March'], 1, 'History'],
  ['Which district is known as the tea capital of Bangladesh?', ['Sylhet', 'Moulvibazar', 'Habiganj', 'Sunamganj'], 1, 'Bangladesh'],
  ["Cox's Bazar is famous for what?", ['Tea gardens', 'The longest sea beach', 'Mangrove forest', 'Hill tracks'], 1, 'Geography'],
  ['The Sundarbans is mainly in which division?', ['Barishal', 'Khulna', 'Dhaka', 'Sylhet'], 1, 'Geography'],
  ['Which is the largest district of Bangladesh by area?', ['Dhaka', 'Rangamati', 'Bandarban', 'Khulna'], 1, 'Geography'],
  ['Which is the smallest district of Bangladesh by area?', ['Narayanganj', 'Dhaka', 'Munshiganj', 'Gazipur'], 0, 'Geography'],
  ['The Padma Bridge connects which two districts?', ['Dhaka and Faridpur', 'Munshiganj and Shariatpur', 'Rajbari and Kushtia', 'Barishal and Bhola'], 1, 'Bangladesh'],
  ['What is the national flower of Bangladesh?', ['Rose', 'Water lily', 'Marigold', 'Jasmine'], 1, 'Bangladesh'],
  ['What is the national fish of Bangladesh?', ['Rui', 'Katla', 'Hilsa', 'Pangas'], 2, 'Bangladesh'],
  ['What is the national bird of Bangladesh?', ['Magpie robin', 'Crow', 'Parrot', 'Eagle'], 0, 'Bangladesh'],
  ['Who wrote the national anthem of Bangladesh?', ['Kazi Nazrul Islam', 'Rabindranath Tagore', 'Jasimuddin', 'Sukanta'], 1, 'Culture'],
  ['Who is the national poet of Bangladesh?', ['Rabindranath Tagore', 'Kazi Nazrul Islam', 'Michael Madhusudan', 'Jibanananda Das'], 1, 'Culture'],
  ['Language Movement Day is observed on which date?', ['21 February', '26 March', '16 December', '1 May'], 0, 'History'],
  ['Which river flows through Dhaka?', ['Padma', 'Buriganga', 'Jamuna', 'Teesta'], 1, 'Geography'],
  ['Which division has the most districts?', ['Chattogram', 'Khulna', 'Dhaka', 'Rajshahi'], 2, 'Bangladesh'],
  ['Saint Martin Island belongs to which district?', ['Noakhali', "Cox's Bazar", 'Chattogram', 'Bhola'], 1, 'Geography'],
  ['Which district is famous for the Sixty Dome Mosque?', ['Bagerhat', 'Satkhira', 'Jashore', 'Kushtia'], 0, 'Culture'],
  ['The haor wetlands are mainly found in which division?', ['Sylhet', 'Rangpur', 'Rajshahi', 'Khulna'], 0, 'Geography'],
  ['What is the currency of Bangladesh?', ['Rupee', 'Taka', 'Dinar', 'Ringgit'], 1, 'Bangladesh'],
  ['Which colour is the circle in the flag of Bangladesh?', ['Yellow', 'White', 'Red', 'Blue'], 2, 'Bangladesh'],
  ['Pohela Boishakh is celebrated on which date?', ['14 April', '1 January', '21 February', '16 December'], 0, 'Culture'],
  ['Which is the main sea port of Bangladesh?', ['Mongla', 'Payra', 'Chattogram', 'Narayanganj'], 2, 'Bangladesh'],
  ['The Jamuna Bridge connects which districts?', ['Tangail and Sirajganj', 'Dhaka and Gazipur', 'Pabna and Kushtia', 'Bogura and Gaibandha'], 0, 'Bangladesh'],
  ['Which district is known for silk production?', ['Rajshahi', 'Rangpur', 'Dinajpur', 'Pabna'], 0, 'Bangladesh'],
  ['Kaptai Lake is in which district?', ['Bandarban', 'Khagrachhari', 'Rangamati', 'Chattogram'], 2, 'Geography'],
  ['Which is the highest peak area of Bangladesh?', ['Bandarban hills', 'Sylhet hills', 'Mymensingh hills', 'Rangamati hills'], 0, 'Geography'],
  ['The Teesta River enters Bangladesh through which district area?', ['Panchagarh', 'Nilphamari', 'Lalmonirhat', 'Kurigram'], 1, 'Geography'],
  ['Which fruit is Rajshahi famous for?', ['Jackfruit', 'Mango', 'Litchi', 'Banana'], 1, 'Bangladesh'],
  ['Dinajpur is famous for which fruit?', ['Mango', 'Litchi', 'Pineapple', 'Orange'], 1, 'Bangladesh'],
  ['How many players are in a District Conquest squad?', ['2', '3', '4', '5'], 1, 'Game'],
].map(([text, options, correctIndex, category], i) => ({ id: `seed_${i + 1}`, text, options, correctIndex, category, difficulty: i % 3 === 2 ? 'Normal' : 'Easy', active: true }));
// 964 additional Bangladesh questions (total bank: 1,000). Server-only
// data file: backend deploys server/ only, and answers must never be
// bundled into the frontend.
const BANGLADESH_QUIZ_QUESTIONS = require('../data/districtQuizQuestions.json');
const QUIZ_SEED = [...LEGACY_QUIZ_SEED, ...BANGLADESH_QUIZ_QUESTIONS];
const cloneQuizSeed = () => QUIZ_SEED.map((q) => ({ ...q, options: [...q.options] }));
const quizTextKey = (text) => String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
// Merge newly shipped seed questions into a persisted bank without
// touching admin edits, disabled questions, or custom additions.
function mergeQuizSeed(state) {
  // Once the shipped 1,000-question seed has been merged, do not rebuild
  // id/text sets for all 1,000 questions on every state load/answer.
  // Admin edits/custom questions already in the bank are preserved.
  if (state.quizSeedVersion >= 1 && Array.isArray(state.quizBank) && state.quizBank.length) return state.quizBank;
  if (!Array.isArray(state.quizBank) || !state.quizBank.length) {
    state.quizBank = cloneQuizSeed();
    state.quizSeedVersion = 1;
    return state.quizBank;
  }
  for (const q of state.quizBank) if (q && !q.difficulty) q.difficulty = 'Normal';
  const ids = new Set(state.quizBank.map((q) => q && q.id).filter(Boolean));
  const texts = new Set(state.quizBank.map((q) => quizTextKey(q && q.text)).filter(Boolean));
  for (const q of QUIZ_SEED) {
    if (ids.has(q.id) || texts.has(quizTextKey(q.text))) continue;
    state.quizBank.push({ ...q, options: [...q.options] });
    ids.add(q.id); texts.add(quizTextKey(q.text));
  }
  state.quizSeedVersion = 1;
  return state.quizBank;
}

function sameQuizQuestion(a, b) {
  return !!a && !!b && a.id === b.id && a.text === b.text
    && JSON.stringify(a.options || []) === JSON.stringify(b.options || [])
    && Number(a.correctIndex) === Number(b.correctIndex)
    && (a.category || '') === (b.category || '')
    && (a.difficulty || 'Normal') === (b.difficulty || 'Normal')
    && (a.active !== false) === (b.active !== false);
}
// The 1,000-question seed already ships in server code. Persisting a
// second copy inside the single game-state document made every load and
// CAS save carry ~241KB before any player data. Persist only admin
// edits, disabled seed questions and custom questions; expand the full
// bank in memory for the rules engine/admin overview.
function expandQuizBank(state) {
  if (!state || (Array.isArray(state.quizBank) && state.quizBank.length)) return state;
  if (!Array.isArray(state.quizBankOverrides) && !(state.quizSeedVersion >= 1)) return state;
  const overrides = new Map((state.quizBankOverrides || []).filter((q) => q && q.id).map((q) => [q.id, q]));
  const bank = QUIZ_SEED.map((seed) => {
    const override = overrides.get(seed.id);
    overrides.delete(seed.id);
    const q = override || seed;
    return { ...q, options: [...(q.options || [])] };
  });
  for (const q of overrides.values()) bank.push({ ...q, options: [...(q.options || [])] });
  state.quizBank = bank;
  delete state.quizBankOverrides;
  state.quizSeedVersion = 1;
  return state;
}
function compactStateForSave(state) {
  if (!state || !Array.isArray(state.quizBank)) return state;
  const seedById = new Map(QUIZ_SEED.map((q) => [q.id, q]));
  const overrides = state.quizBank.filter((q) => {
    const seed = q && seedById.get(q.id);
    return !seed || !sameQuizQuestion(q, seed);
  }).map((q) => ({ ...q, options: [...(q.options || [])] }));
  const { quizBank, ...rest } = state;
  return { ...rest, quizBankOverrides: overrides, quizSeedVersion: 1 };
}

function dhakaParts(ts) {
  const d = new Date(ts + DHAKA_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), dow: d.getUTCDay() };
}
function dhakaDateStr(ts) {
  const p = dhakaParts(ts);
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
function dhakaMidnight(ts) {
  const p = dhakaParts(ts);
  return Date.UTC(p.y, p.m, p.day) - DHAKA_MS;
}
function is2x(ts) {
  const dow = dhakaParts(ts).dow;
  return dow === 3 || dow === 4; // Wednesday-Thursday Dhaka
}
function is2xAt(state, ts) {
  if (state && (state.events || []).some((e) => e.type === '2x' && e.startsAt <= ts && ts < e.endsAt)) return true;
  if (state && state.suppress2xUntil && ts < state.suppress2xUntil) return false;
  return is2x(ts);
}
function assertNotFrozen(player) {
  if (player && player.frozen) throw { status: 403, error: `Your District Conquest account is frozen by Admin. Reason: ${player.frozen.reason || 'Under review.'} You cannot earn, spend or claim until Admin unfreezes you.` };
}
function seasonWindow(now) {
  const midnight = dhakaMidnight(now);
  const dow = dhakaParts(now).dow; // 0 Sun .. 6 Sat
  const sinceSaturday = (dow + 1) % 7;
  const startsAt = midnight - sinceSaturday * DAY;
  return { startsAt, freezeAt: startsAt + 7 * DAY };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function uid(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }

function emptyDistrictState() {
  return { ownerId: null, firstOwnerId: null, firstOwnerAt: null, revengeUsed: false, revengeUsedAt: null, revengeUsedBy: null, lockLevel: 0, shieldType: null, shieldExpiresAt: null, pendingShield: null, shieldCooldownUntil: 0, siegeBy: null, siegeUntil: 0, heldSince: null, revengeProtectedUntil: 0 };
}
function newPlayer(user, now) {
  return {
    id: user.id, name: user.name || user.username || 'Member', username: user.username || '', avatar: user.avatar || '',
    serial: Number(user.userId) || 999999,
    walletMilli: STARTING_WALLET_MILLI, incomeMilli: 0, bonusMilli: 0, firstPickUsed: false, lastSettleAt: now,
    incomeWindows: [{ from: now, until: now + INCOME_IDLE_MS }], pendingIncomeSegments: [],
    streak: 0, lastActiveDate: null, streak3Paid: false, streak7Paid: false,
    underdogChoice: null, underdogDiscountPending: false,
    borderTrioPaid: false, holdingPaid: {}, divisionPaid: {},
    quiz: null, quizCorrectTotal: 0, revengeCount: 0, captureCount: 0,
    missions: { date: dhakaDateStr(now), counters: {}, claimed: {} },
    supplyClaimed: {}, squadId: null, championFrame: false, adminFrame: false,
    frozen: null, warnings: [],
    lastPaidActionAt: 0, scoreReachedAt: now,
  };
}
function createState(now) {
  const w = seasonWindow(now);
  return {
    season: { id: `season_${w.startsAt}`, name: `Season of ${dhakaDateStr(w.startsAt)}`, startsAt: w.startsAt, freezeAt: w.freezeAt, status: 'active' },
    players: {}, districts: Object.fromEntries(DISTRICTS.map((d) => [d.id, emptyDistrictState()])),
    squads: {}, revengeRights: [], warLog: [], ledger: [], events: [], quizBank: cloneQuizSeed(),
    hallOfFame: [], idempotency: {}, treasureClaimedDate: null, treasureOverride: null, flags: [], audit: [],
    // Admin Panel specials (2026-12-23): controls live in Admin Panel
    // only; these are the player-facing effects shown in the game.
    announcement: null, boss: null, giftDrop: null, divisionWar: null,
    prizes: [], schedules: [], adminIds: [], suppress2xUntil: 0,
    quizSeedVersion: 1, revengeMigrationVersion: 1,
    economy: { treasureBonus: 30, supplyBonus: 25, bossBonus: 100, giftBonus: 50 },
  };
}
// Heal a persisted state whose empty objects were stripped (Mongoose
// minimize on first create dropped players/squads/idempotency, which
// crashed every load). Safe/idempotent: only fills missing containers.
function ensureStateShape(state, now) {
  if (!state.players) state.players = {};
  if (!state.squads) state.squads = {};
  if (!state.idempotency) state.idempotency = {};
  if (!state.championFrames) state.championFrames = {};
  if (!state.districts) state.districts = {};
  for (const d of DISTRICTS) if (!state.districts[d.id]) state.districts[d.id] = emptyDistrictState();
  // Heal inconsistent shield fields so a shield can never display/act
  // without a valid paid type + expiry (e.g. type set, expiry stripped).
  // A valid expired shield is left for normalize() (cooldown/pending).
  for (const d of DISTRICTS) {
    const s = state.districts[d.id];
    if (s.shieldType && !['12h', '24h'].includes(s.shieldType)) { s.shieldType = null; s.shieldExpiresAt = null; }
    if (s.shieldType && !s.shieldExpiresAt) s.shieldType = null;
    if (!s.shieldType && s.shieldExpiresAt && s.shieldExpiresAt > (now || Date.now())) s.shieldExpiresAt = null;
    if (s.pendingShield && (!['12h', '24h'].includes(s.pendingShield.type) || !s.pendingShield.startsAt)) s.pendingShield = null;
    if (!Number.isFinite(s.revengeProtectedUntil) || s.revengeProtectedUntil < 0) s.revengeProtectedUntil = 0;
  }
  for (const k of ['revengeRights', 'warLog', 'ledger', 'events', 'hallOfFame', 'flags', 'audit', 'prizes', 'schedules', 'adminIds']) {
    if (!Array.isArray(state[k])) state[k] = [];
  }
  // Revenge-once migration (user rule 2026-12-23): only the season's
  // first occupier may revenge, and only once. Infer both from war log
  // once for legacy states; new actions maintain these fields directly.
  // The old code filtered/sorted the whole war log 64 times per request.
  if (!(state.revengeMigrationVersion >= 1)) {
    const firstByDistrict = {};
    const revengeByDistrict = {};
    for (const w of state.warLog) {
      if (!w.districtId || !w.actorId || !['claim', 'capture', 'revenge'].includes(w.type)) continue;
      const first = firstByDistrict[w.districtId];
      if (!first || (w.at || 0) < (first.at || 0)) firstByDistrict[w.districtId] = w;
      if (w.type === 'revenge') {
        const prior = revengeByDistrict[w.districtId];
        if (!prior || (w.at || 0) < (prior.at || 0)) revengeByDistrict[w.districtId] = w;
      }
    }
    for (const d of DISTRICTS) {
      const ds = state.districts[d.id];
      const first = firstByDistrict[d.id];
      const priorRevenge = revengeByDistrict[d.id];
      if (!ds.firstOwnerId) ds.firstOwnerId = first ? first.actorId : (ds.ownerId || null);
      if (!ds.firstOwnerAt && first) ds.firstOwnerAt = first.at || null;
      if (priorRevenge) { ds.revengeUsed = true; ds.revengeUsedAt = ds.revengeUsedAt || priorRevenge.at || null; ds.revengeUsedBy = ds.revengeUsedBy || priorRevenge.actorId; }
      ds.revengeUsed = !!ds.revengeUsed;
    }
    state.revengeMigrationVersion = 1;
  }
  state.revengeRights = state.revengeRights.filter((r) => {
    const ds = state.districts[r.districtId];
    return ds && !ds.revengeUsed && ds.firstOwnerId === r.holderId;
  });
  mergeQuizSeed(state);
  if (!state.season) state.season = createState(now || Date.now()).season;
  if (!state.economy) state.economy = { treasureBonus: 30, supplyBonus: 25, bossBonus: 100, giftBonus: 50 };
  if (!(state.quizSeedVersion >= 1)) for (const q of state.quizBank || []) if (!q.difficulty) q.difficulty = 'Normal';
  for (const p of Object.values(state.players)) {
    // Income silently never accrues if these are missing/NaN (wholeMinutes
    // becomes NaN) — heal them so settle always works.
    if (!Number.isFinite(p.walletMilli)) p.walletMilli = 0; // never mint a fresh 100 while healing an existing player
    p.incomeWindows = normalizeIncomeWindows(p.incomeWindows);
    if (!Array.isArray(p.pendingIncomeSegments)) p.pendingIncomeSegments = [];
    if (!Number.isFinite(p.incomeMilli)) p.incomeMilli = 0;
    if (!Number.isFinite(p.bonusMilli)) p.bonusMilli = 0;
    if (!Number.isFinite(p.lastSettleAt) || !p.lastSettleAt) p.lastSettleAt = now || Date.now();
    if (!p.holdingPaid) p.holdingPaid = {};
    if (!p.divisionPaid) p.divisionPaid = {};
    if (!p.supplyClaimed) p.supplyClaimed = {};
    if (!p.missions) p.missions = { date: dhakaDateStr(now || Date.now()), counters: {}, claimed: {} };
    if (!p.missions.counters) p.missions.counters = {};
    if (!p.missions.claimed) p.missions.claimed = {};
    if (!Array.isArray(p.warnings)) p.warnings = [];
    if (p.frozen === undefined) p.frozen = null;
  }
  for (const s of Object.values(state.squads)) {
    if (!Array.isArray(s.memberIds)) s.memberIds = [];
    if (!Array.isArray(s.invites)) s.invites = [];
    if (!Array.isArray(s.chat)) s.chat = [];
    if (!Array.isArray(s.allianceIds)) s.allianceIds = [];
    if (!s.divisionPaid) s.divisionPaid = {};
  }
  return state;
}

function normalizeIncomeWindows(windows) {
  const list = (Array.isArray(windows) ? windows : [])
    .map((w) => ({ from: Number(w && w.from), until: Number(w && w.until) }))
    .filter((w) => Number.isFinite(w.from) && Number.isFinite(w.until) && w.until > w.from)
    .sort((a, b) => a.from - b.from || a.until - b.until);
  const merged = [];
  for (const w of list) {
    const last = merged[merged.length - 1];
    if (last && w.from <= last.until) last.until = Math.max(last.until, w.until);
    else merged.push({ ...w });
  }
  // Bound persisted activity history. Fourteen days covers a weekly
  // season plus a delayed finalize; older unsettled windows cannot be
  // reconstructed safely and are not backfilled.
  return merged.slice(-500);
}
function recordIncomeActivity(player, at) {
  if (!player || !Number.isFinite(at)) return player;
  player.incomeWindows = normalizeIncomeWindows([
    ...(player.incomeWindows || []),
    { from: at, until: at + INCOME_IDLE_MS },
  ]);
  return player;
}
function recordIncomeOffline(player, at) {
  if (!player || !Number.isFinite(at)) return player;
  player.incomeWindows = normalizeIncomeWindows((player.incomeWindows || [])
    .map((w) => ({ from: w.from, until: Math.min(w.until, at) })));
  return player;
}
function incomeActiveUntil(player, now) {
  const windows = normalizeIncomeWindows(player && player.incomeWindows);
  const active = windows.find((w) => w.from <= now && w.until > now);
  return active ? active.until : null;
}
function syncIncomeActivity(player, user, now) {
  if (!player || !user) return player;
  const windows = [...(player.incomeWindows || []), ...(user.districtIncomeWindows || [])];
  // Legacy users have no stored windows yet. Their latest server
  // interaction proves activity only from that instant, never before it;
  // an explicit offline stamp after it closes the window immediately.
  if (Number.isFinite(user.lastInteractionAt)
    && !(Number.isFinite(user.districtIncomeOfflineAt) && user.districtIncomeOfflineAt >= user.lastInteractionAt)) {
    windows.push({ from: user.lastInteractionAt, until: user.lastInteractionAt + INCOME_IDLE_MS });
  }
  player.incomeWindows = normalizeIncomeWindows(windows);
  if (Number.isFinite(user.districtIncomeOfflineAt)) {
    const offlineAt = user.districtIncomeOfflineAt;
    const laterActivity = player.incomeWindows.some((w) => w.from > offlineAt);
    if (!laterActivity) recordIncomeOffline(player, offlineAt);
  }
  return player;
}
function ensurePlayer(state, user, now, opts = {}) {
  let p = state.players[user.id];
  if (!p) { p = newPlayer(user, now); state.players[user.id] = p; }
  else { p.name = user.name || p.name; p.username = user.username || p.username; p.avatar = user.avatar || p.avatar; if (user.userId) p.serial = Number(user.userId); }
  if (opts.syncIncome !== false) syncIncomeActivity(p, user, now);
  return p;
}
function ownedIds(state, userId) {
  return DISTRICTS.filter((d) => state.districts[d.id].ownerId === userId).map((d) => d.id);
}
function squadOf(state, userId) {
  const p = state.players[userId];
  return p && p.squadId ? state.squads[p.squadId] || null : null;
}
function sameSquad(state, a, b) {
  const pa = state.players[a]; const pb = state.players[b];
  return !!(pa && pb && pa.squadId && pa.squadId === pb.squadId);
}
function ledger(state, player, changeMilli, reason, now) {
  player.walletMilli += changeMilli;
  const prevHash = state.ledgerHash || 'genesis';
  const hash = hashStr(`${prevHash}|${player.id}|${changeMilli}|${player.walletMilli}|${reason}|${now}`).toString(16);
  state.ledgerHash = hash;
  state.ledger.push({ id: uid('led'), userId: player.id, changeMilli, balanceMilli: player.walletMilli, reason, at: now, prevHash, hash });
  if (state.ledger.length > 5000) state.ledger = state.ledger.slice(-5000);
}
function credit(state, player, points, reason, now, isBonus = true, allowFrozen = false) {
  if (!points) return;
  if (player.frozen && points > 0 && !allowFrozen) assertNotFrozen(player);
  // Balance can never go negative (e.g. admin negative adjustment).
  if (player.walletMilli + Math.round(points * 1000) < 0) {
    throw { status: 400, error: `Not enough Jela Points. ${player.name} has ${Math.floor(player.walletMilli / 1000)}.` };
  }
  if (isBonus) player.bonusMilli += Math.round(points * 1000);
  ledger(state, player, Math.round(points * 1000), reason, now);
  player.scoreReachedAt = now;
}
function war(state, type, actor, target, district, points, text, now) {
  state.warLog.push({
    id: uid('war'), type, actorId: actor ? actor.id : null, actorName: actor ? actor.name : 'System',
    targetId: target ? target.id : null, targetName: target ? target.name : null,
    districtId: district ? district.id : null, districtName: district ? district.name : null,
    division: district ? district.division : null, points: points || 0, text, at: now,
  });
  if (state.warLog.length > 2000) state.warLog = state.warLog.slice(-2000);
}
function activeEvent(state, type, now) {
  return state.events.find((e) => e.type === type && e.startsAt <= now && now < e.endsAt) || null;
}
function treasureDistrictId(state, now) {
  if (state.treasureOverride && state.treasureOverride.date === dhakaDateStr(now)) return state.treasureOverride.districtId;
  return DISTRICTS[hashStr(state.season.id + dhakaDateStr(now)) % DISTRICTS.length].id;
}

// Lazy expiry: shields (+cooldown/pending renewal), siege windows, revenge.
function divisionWarScores(state) {
  const war = state.divisionWar;
  return [...new Set(DISTRICTS.map((d) => d.division))].map((name) => {
    const owned = DISTRICTS.filter((d) => d.division === name && state.districts[d.id].ownerId).length;
    const captures = war ? state.warLog.filter((w) => w.division === name && w.at >= war.startsAt && ['claim','capture','revenge'].includes(w.type)).length : 0;
    return { name, owned, captures, score: owned * 10 + captures * 5 };
  }).sort((a,b) => b.score - a.score);
}
function finalizeDivisionWar(state, now) {
  const war = state.divisionWar;
  if (!war || war.status !== 'active') return [];
  const scores = divisionWarScores(state);
  const winner = scores[0] && scores[0].score > 0 ? scores[0].name : null;
  war.status = 'finished'; war.endedAt = now; war.winningDivision = winner; war.finalScores = scores;
  const effects = [];
  if (winner) {
    const winners = [...new Set(DISTRICTS.filter((d) => d.division === winner && state.districts[d.id].ownerId).map((d) => state.districts[d.id].ownerId))];
    for (const id of winners) {
      effects.push({ kind: 'division-badge', userId: id, division: winner });
      effects.push({ kind: 'notify', userId: id, message: `${winner} Division won the Division War! You earned the Division War Winner badge.` });
    }
    state.announcement = { text: `${winner} Division won the Division War!`, expiresAt: now + DAY, by: 'system', at: now };
  }
  warLogPush(state, 'division-war', null, null, null, 0, winner ? `${winner} Division won the Division War.` : 'Division War ended with no winner.', now);
  return effects;
}
function warLogPush(state, type, actor, target, district, points, text, now) { war(state, type, actor, target, district, points, text, now); }
function normalize(state, now) {
  const effects = [];
  if (state.announcement && state.announcement.expiresAt && state.announcement.expiresAt <= now) state.announcement = null;
  for (const sch of state.schedules || []) {
    if (!sch.done && sch.startsAt <= now) {
      sch.done = true;
      if (sch.kind === 'treasure' && BY_ID[sch.districtId]) {
        state.treasureOverride = { districtId: sch.districtId, date: dhakaDateStr(now) };
        state.treasureClaimedDate = null;
        war(state, 'flash-event', null, null, BY_ID[sch.districtId], 0, `Treasure District: ${BY_ID[sch.districtId].name}. Capture it for the bonus!`, now);
      } else if (sch.kind === 'supply') {
        state.events.push({ id: uid('ev'), type: 'supply-drop', label: 'Supply Drop: bonus on first action', startsAt: now, endsAt: now + (sch.minutes || 60) * 60000 });
        war(state, 'flash-event', null, null, null, 0, 'Supply Drop is live!', now);
      }
    }
  }
  if (state.divisionWar && state.divisionWar.status === 'active' && state.divisionWar.endsAt <= now) effects.push(...finalizeDivisionWar(state, now));
  for (const d of DISTRICTS) {
    const s = state.districts[d.id];
    if (s.shieldExpiresAt && s.shieldExpiresAt <= now) {
      const expiredType = s.shieldType; const expiredAt = s.shieldExpiresAt;
      s.shieldType = null; s.shieldExpiresAt = null;
      if (s.pendingShield && s.pendingShield.startsAt <= now) {
        s.shieldType = s.pendingShield.type;
        s.shieldExpiresAt = s.pendingShield.startsAt + (s.pendingShield.type === '24h' ? DAY : DAY / 2);
        s.pendingShield = null;
        if (s.shieldExpiresAt <= now) { // both expired while away
          s.shieldCooldownUntil = s.shieldExpiresAt + (s.shieldType === '24h' ? 4 * 3600000 : 2 * 3600000);
          s.shieldType = null; s.shieldExpiresAt = null;
        }
      } else {
        s.shieldCooldownUntil = expiredAt + (expiredType === '24h' ? 4 * 3600000 : 2 * 3600000);
      }
    }
    if (s.siegeUntil && s.siegeUntil <= now) {
      const by = state.players[s.siegeBy];
      war(state, 'siege-expired', by, state.players[s.ownerId], d, 0, `Siege window on ${d.name} expired without capture.`, now);
      s.siegeBy = null; s.siegeUntil = 0;
    }
  }
  state.revengeRights = state.revengeRights.filter((r) => {
    const ds = state.districts[r.districtId];
    return !r.used && r.expiresAt > now && ds && !ds.revengeUsed && ds.firstOwnerId === r.holderId;
  });
  return effects;
}
function incomeMilliExact(tier, from, to, state = null) {
  // Milli-point precision per Dhaka-day segment (2X splits at midnight).
  // Fractional segment minutes count, so crossing midnight never drops
  // the partial minute before it.
  let total = 0; let cursor = from;
  while (cursor < to) {
    const nextMidnight = dhakaMidnight(cursor) + DAY;
    const segEnd = Math.min(to, nextMidnight);
    const minutes = (segEnd - cursor) / 60000;
    if (minutes > 0) total += minutes * RATE_MILLI_PER_MIN[tier] * (is2xAt(state, cursor) ? 2 : 1);
    cursor = segEnd;
  }
  return total;
}
function incomeMilli(tier, from, to) { return Math.round(incomeMilliExact(tier, from, to)); }
function fmtPoints(milli) {
  const v = Math.round(milli) / 1000;
  return String(parseFloat(v.toFixed(2)));
}
function settlePlayer(state, player, now) {
  if (!player) return 0;
  if (player.frozen) { player.lastSettleAt = now; player.settleCarryMilli = 0; return 0; }
  if (!Number.isFinite(player.lastSettleAt) || !player.lastSettleAt) player.lastSettleAt = now;
  player.incomeWindows = normalizeIncomeWindows(player.incomeWindows);
  if (!Array.isArray(player.pendingIncomeSegments)) player.pendingIncomeSegments = [];
  let gained = 0;
  if (now > player.lastSettleAt) {
    // Exact accrual only inside server-stamped active windows. Idle
    // time after the five-minute window and offline time earn zero and
    // are never backfilled when the member returns. A fractional milli
    // carry means frequent reads neither lose nor invent income.
    let exact = Number.isFinite(player.settleCarryMilli) ? player.settleCarryMilli : 0;
    const segments = [];
    for (const id of ownedIds(state, player.id)) {
      const st = state.districts[id];
      segments.push({
        tier: BY_ID[id].tier,
        from: Math.max(player.lastSettleAt, st.heldSince || player.lastSettleAt),
        to: now,
      });
    }
    // A district captured while its owner was away leaves a pending
    // ownership segment. It settles later from that owner's real active
    // windows, so capture never credits offline time or erases active
    // income earned before the transfer.
    for (const seg of player.pendingIncomeSegments) {
      if (!seg || !RATE_MILLI_PER_MIN[seg.tier]) continue;
      segments.push({
        tier: seg.tier,
        from: Math.max(player.lastSettleAt, Number(seg.from) || player.lastSettleAt),
        to: Math.min(now, Number(seg.to) || now),
      });
    }
    for (const seg of segments) {
      if (!(seg.to > seg.from)) continue;
      for (const w of player.incomeWindows) {
        const from = Math.max(seg.from, w.from);
        const to = Math.min(seg.to, w.until);
        if (to > from) exact += incomeMilliExact(seg.tier, from, to, state);
      }
    }
    gained = Math.floor(exact + 1e-9); // epsilon: exact minute boundaries must not lose 1 milli to float error
    player.settleCarryMilli = exact - gained;
    player.lastSettleAt = now;
    player.pendingIncomeSegments = player.pendingIncomeSegments
      .filter((seg) => seg && Number(seg.to) > now);
    // Keep a window ending exactly at the settle stamp: a no-gain state
    // poll restores the old stamp/carry to avoid rewriting the document,
    // and that fractional segment must remain computable.
    player.incomeWindows = player.incomeWindows.filter((w) => w.until >= now);
    if (gained > 0) {
      player.incomeMilli += gained;
      ledger(state, player, gained, 'District income', now);
      player.scoreReachedAt = now;
    }
  }
  // 24h holding bonus, Tier 1/2, once per district per season. It is
  // Jela income, so it pays only on an active settle; returning later
  // can collect it, but it is not credited during idle/offline time.
  if (incomeActiveUntil(player, now)) {
    for (const id of ownedIds(state, player.id)) {
      const s = state.districts[id];
      if (BY_ID[id].tier <= 2 && s.heldSince && now - s.heldSince >= DAY && !player.holdingPaid[id]) {
        player.holdingPaid[id] = true;
        credit(state, player, 10, `Holding bonus: ${BY_ID[id].name}`, now);
        war(state, 'holding-bonus', player, null, BY_ID[id], 10, `${player.name} held ${BY_ID[id].name} for 24 hours (+10).`, now);
      }
    }
  }
  return gained;
}
function missionCounter(state, player, key, now, by = 1) {
  const today = dhakaDateStr(now);
  if (player.missions.date !== today) player.missions = { date: today, counters: {}, claimed: {} };
  player.missions.counters[key] = (player.missions.counters[key] || 0) + by;
}
function markActive(state, player, now) {
  const today = dhakaDateStr(now);
  if (player.lastActiveDate !== today) {
    const yesterday = dhakaDateStr(now - DAY);
    player.streak = player.lastActiveDate === yesterday ? player.streak + 1 : 1;
    player.lastActiveDate = today;
    if (player.streak >= 3 && !player.streak3Paid) { player.streak3Paid = true; credit(state, player, 20, '3-day streak bonus', now); }
    if (player.streak >= 7 && !player.streak7Paid) { player.streak7Paid = true; credit(state, player, 50, '7-day streak bonus', now); }
  }
}
function scoreOf(state, player) {
  const districtValue = ownedIds(state, player.id).reduce((sum, id) => sum + DISTRICT_VALUE[BY_ID[id].tier], 0);
  return Math.round((districtValue + player.incomeMilli / 1000 + player.bonusMilli / 1000) * 10) / 10;
}
function leaderboard(state) {
  const rows = Object.values(state.players).map((p) => {
    const owned = ownedIds(state, p.id);
    return { player: p, score: scoreOf(state, p), districts: owned.length, tier1: owned.filter((id) => BY_ID[id].tier === 1).length };
  });
  rows.sort((a, b) => b.score - a.score || b.districts - a.districts || b.tier1 - a.tier1
    || (a.player.scoreReachedAt || 0) - (b.player.scoreReachedAt || 0) || (a.player.serial || 999999) - (b.player.serial || 999999));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
function bordersMine(state, userId, district) {
  return district.neighbors.some((id) => state.districts[id].ownerId === userId);
}
function divisionEmpty(state, district) {
  // User rule 2026-12-23: a completely empty division needs no border.
  return DISTRICTS.filter((d) => d.division === district.division)
    .every((d) => !state.districts[d.id].ownerId);
}
function myRevenge(state, userId, districtId, now) {
  const ds = state.districts[districtId];
  if (!ds || ds.revengeUsed || ds.firstOwnerId !== userId) return null;
  return state.revengeRights.find((r) => r.holderId === userId && r.districtId === districtId && !r.used && r.expiresAt > now) || null;
}
function priceFor(state, player, type, district, s, now) {
  let price = 0;
  if (type === 'claim') price = 30; // empty district always 30, occupied capture 60 (user rule 2026-12-23)
  else if (type === 'capture') price = activeEvent(state, 'border-rush', now) ? 40 : 60;
  else if (type === 'revenge') price = activeEvent(state, 'revenge-hour', now) ? 15 : 30;
  else if (type === 'shield12') price = 50; // user price increase 2026-12-23 (was 20)
  else if (type === 'shield24') price = 100; // user price increase 2026-12-23 (was 40)
  else if (type === 'lock') {
    price = (LOCK_TOTAL[s.lockLevel + 1] || 80) - (LOCK_TOTAL[s.lockLevel] || 0);
    if (activeEvent(state, 'lock-sale', now)) price = Math.ceil(price * 0.75);
  } else if (type === 'siege') price = SIEGE_PRICE[s.lockLevel] + (s.shieldType === '12h' ? 25 : 0);
  if (player.underdogDiscountPending && ['claim', 'capture', 'revenge', 'siege'].includes(type)) {
    price = Math.max(1, Math.floor(price * 0.85));
  }
  return price;
}
const ACTION_LABELS = { claim: 'Claim', capture: 'Capture', revenge: 'Revenge', shield12: 'Shield 12h', shield24: 'Shield 24h', lock: 'Buy / Upgrade Lock', siege: 'Siege (break Lock)' };
function validate(state, player, type, district, now) {
  const s = state.districts[district.id];
  const fail = (reason) => ({ type, label: ACTION_LABELS[type], price: priceFor(state, player, type, district, s, now), enabled: false, affordable: false, reason });
  const ok = () => {
    const price = priceFor(state, player, type, district, s, now);
    // No points = no claim/capture/revenge/shield/lock/siege. Blocked here
    // so the UI disables the button before tap, and again in performAction.
    if (player.walletMilli < price * 1000) {
      const have = Math.floor(player.walletMilli / 1000);
      return { type, label: ACTION_LABELS[type], price, enabled: false, affordable: false,
        reason: `Not enough Jela Points. Need ${price}, you have ${have}. Earn more from the Daily Quiz, Missions, or district income.` };
    }
    return { type, label: ACTION_LABELS[type], price, enabled: true, affordable: true, reason: '' };
  };
  if (player.frozen) return fail(`Frozen by Admin: ${player.frozen.reason || 'under review'}. You cannot earn, spend or claim.`);
  if (state.season.status === 'paused') return fail('The season is paused by Admin.');
  if (state.season.status !== 'active') return fail('The season is frozen.');
  const shieldActive = s.shieldExpiresAt && s.shieldExpiresAt > now;
  const siegeMine = s.siegeBy === player.id && s.siegeUntil > now;
  const siegeOther = s.siegeBy && s.siegeBy !== player.id && s.siegeUntil > now;
  const revengeProtected = s.revengeProtectedUntil && s.revengeProtectedUntil > now && s.ownerId !== player.id;
  const protectionReason = () => `Revenge protection: nobody can claim or capture this district for 12 hours after revenge. ${Math.max(1, Math.ceil((s.revengeProtectedUntil - now) / 60000))} minutes left.`;
  if (type === 'claim') {
    if (revengeProtected) return fail(protectionReason());
    if (s.ownerId) return fail('This district already has an owner.');
    if (player.firstPickUsed && ownedIds(state, player.id).length > 0 && !bordersMine(state, player.id, district) && !divisionEmpty(state, district)) {
      return fail(`Must border your district. ${district.division} division already has an owner, so border is required here. (A completely empty division needs no border.)`);
    }
    return ok();
  }
  if (type === 'capture' || type === 'revenge') {
    if (!s.ownerId) return fail('This district is empty. Claim it instead.');
    if (s.ownerId === player.id) return fail('You already own this district.');
    if (revengeProtected) return fail(protectionReason());
    if (sameSquad(state, player.id, s.ownerId)) return fail('Squad members cannot attack each other.');
    if (type === 'revenge' && !myRevenge(state, player.id, district.id, now)) {
      if (s.revengeUsed) return fail('Revenge already used on this district this season. No revenge back is allowed.');
      const first = s.firstOwnerId ? state.players[s.firstOwnerId] : null;
      return fail(first ? `Only the first occupier (${first.name}) can take revenge on this district, once per season.` : 'No active revenge right on this district.');
    }
    if (siegeOther) return fail('Another player holds the siege capture window.');
    // A paid siege through a 12h Shield opens the capture window: the
    // 12h Shield no longer blocks that attacker's capture/revenge.
    if (shieldActive && !(siegeMine && s.shieldType === '12h')) return fail(s.shieldType === '24h' ? 'Blocked by 24-hour Shield.' : 'Blocked by 12-hour Shield.');
    if (s.lockLevel > 0 && !siegeMine) return fail('Locked. Break the Lock with Siege first.');
    if (type === 'capture' && !siegeMine && !bordersMine(state, player.id, district)) return fail('Must border your district.');
    return ok();
  }
  if (type === 'shield12' || type === 'shield24') {
    if (s.ownerId !== player.id) return fail('Only the owner can buy a Shield.');
    if (siegeOther) return fail('Cannot buy Shield during an enemy siege window.');
    if (shieldActive && s.shieldExpiresAt - now > 2 * 3600000) return fail('Shield already active. Renewal opens in the final 2 hours.');
    if (shieldActive && s.pendingShield) return fail('Shield renewal already queued.');
    if (!shieldActive && s.shieldCooldownUntil > now) return fail('Shield is on cooldown for this district.');
    return ok();
  }
  if (type === 'lock') {
    if (s.ownerId !== player.id) return fail('Only the owner can buy a Lock.');
    if (s.lockLevel >= 3) return fail('Lock is already Level 3.');
    if (siegeOther) return fail('Cannot buy Lock during an enemy siege window.');
    return ok();
  }
  if (type === 'siege') {
    if (!s.ownerId || s.ownerId === player.id) return fail('Siege needs an enemy district.');
    if (sameSquad(state, player.id, s.ownerId)) return fail('Squad members cannot attack each other.');
    if (revengeProtected) return fail(protectionReason());
    if (s.lockLevel === 0) return fail('No Lock to break. Capture directly.');
    if (siegeOther || siegeMine) return fail('A siege window is already open.');
    if (shieldActive && s.shieldType === '24h') return fail('Blocked by 24-hour Shield.');
    if (!bordersMine(state, player.id, district) && !myRevenge(state, player.id, district.id, now)) return fail('Must border your district (or hold revenge).');
    return ok();
  }
  return fail('Unknown action.');
}
function actionsFor(state, player, district, now) {
  const s = state.districts[district.id];
  const types = [];
  if (!s.ownerId) types.push('claim');
  else if (s.ownerId === player.id) types.push('shield12', 'shield24', 'lock');
  else {
    if (myRevenge(state, player.id, district.id, now)) types.push('revenge');
    types.push('capture');
    if (s.lockLevel > 0) types.push('siege');
  }
  return types.map((t) => validate(state, player, t, district, now));
}
function checkDivisionBonus(state, player, district, now, effects) {
  const divisionDistricts = DISTRICTS.filter((d) => d.division === district.division);
  const owners = divisionDistricts.map((d) => state.districts[d.id].ownerId);
  if (owners.every((o) => o === player.id) && !player.divisionPaid[district.division]) {
    player.divisionPaid[district.division] = true;
    credit(state, player, 50, `Full Division Bonus: ${district.division}`, now);
    war(state, 'division-bonus', player, null, district, 50, `${player.name} completed ${district.division} Division solo (+50).`, now);
    effects.push({ kind: 'notify', userId: player.id, message: `You completed ${district.division} Division (+50 Jela Points).` });
    effects.push({ kind: 'shout', userId: player.id, message: `🏆 District Conquest: ${player.name} completed ${district.division} Division!` });
    return;
  }
  const squad = squadOf(state, player.id);
  if (squad && squad.memberIds.length === 3 && !squad.divisionPaid[district.division]) {
    const memberSet = new Set(squad.memberIds);
    const counts = {};
    let complete = true;
    for (const o of owners) { if (!o || !memberSet.has(o)) { complete = false; break; } counts[o] = (counts[o] || 0) + 1; }
    if (complete && squad.memberIds.every((id) => counts[id] >= 1) && Object.keys(counts).length > 1) {
      squad.divisionPaid[district.division] = true;
      for (const id of squad.memberIds) {
        const member = state.players[id];
        if (member) credit(state, member, id === squad.captainId ? 20 : 15, `Squad Division Bonus: ${district.division}`, now);
        effects.push({ kind: 'notify', userId: id, message: `Your squad completed ${district.division} Division.` });
      }
      war(state, 'division-bonus', player, null, district, 50, `Squad ${squad.name} completed ${district.division} Division (20/15/15).`, now);
    }
  }
}
function checkBorderTrio(state, player, now) {
  if (player.borderTrioPaid) return;
  const owned = new Set(ownedIds(state, player.id));
  const seen = new Set();
  for (const id of owned) {
    if (seen.has(id)) continue;
    const stack = [id]; const comp = [];
    while (stack.length) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur); comp.push(cur);
      for (const n of BY_ID[cur].neighbors) if (owned.has(n) && !seen.has(n)) stack.push(n);
    }
    if (comp.length >= 3) {
      player.borderTrioPaid = true;
      credit(state, player, 15, 'Border Trio bonus', now);
      war(state, 'combo', player, null, BY_ID[comp[0]], 15, `${player.name} earned the Border Trio bonus (+15).`, now);
      return;
    }
  }
}
// Returns {ok, message, price, effects[]} or throws {status,error}
function performAction(state, player, type, districtId, now) {
  const district = BY_ID[districtId];
  if (!district) throw { status: 400, error: 'Unknown district.' };
  const normalizeFx = normalize(state, now) || [];
  settlePlayer(state, player, now);
  if (now - (player.lastPaidActionAt || 0) < 400) throw { status: 429, error: 'Too fast. Please wait a moment.' };
  const check = validate(state, player, type, district, now);
  if (!check.enabled) throw { status: 400, error: check.reason };
  const price = check.price;
  if (player.walletMilli < price * 1000) throw { status: 400, error: `Not enough Jela Points. Need ${price}, you have ${Math.floor(player.walletMilli / 1000)}. Earn more from the Daily Quiz, Missions, or district income.` };
  const s = state.districts[districtId];
  const effects = [...normalizeFx];
  const defender = s.ownerId ? state.players[s.ownerId] : null;
  ledger(state, player, -price * 1000, `${ACTION_LABELS[type]}: ${district.name}`, now);
  if (player.underdogDiscountPending && ['claim', 'capture', 'revenge', 'siege'].includes(type)) player.underdogDiscountPending = false;
  player.lastPaidActionAt = now;
  markActive(state, player, now);
  missionCounter(state, player, 'actions', now);
  const squad = squadOf(state, player.id);
  let message = '';

  if (type === 'shield12' || type === 'shield24') {
    const shieldType = type === 'shield12' ? '12h' : '24h';
    if (s.shieldExpiresAt && s.shieldExpiresAt > now) {
      s.pendingShield = { type: shieldType, startsAt: s.shieldExpiresAt };
      message = `${shieldType} Shield queued for ${district.name}.`;
    } else {
      s.shieldType = shieldType;
      s.shieldExpiresAt = now + (shieldType === '24h' ? DAY : DAY / 2);
      message = `${shieldType} Shield active on ${district.name}.`;
    }
    missionCounter(state, player, 'defense', now);
    war(state, 'shield', player, null, district, price, `${player.name} shielded ${district.name} (${shieldType}).`, now);
    effects.push({ kind: 'shout', userId: player.id, message: `🛡️ District Conquest: ${player.name} protected ${district.name} with a ${shieldType} shield.` });
  } else if (type === 'lock') {
    s.lockLevel += 1;
    missionCounter(state, player, 'defense', now);
    message = `${district.name} Lock is now Level ${s.lockLevel}.`;
    war(state, 'lock', player, null, district, price, `${player.name} upgraded ${district.name} to Lock Level ${s.lockLevel}.`, now);
  } else if (type === 'siege') {
    const broken = s.lockLevel;
    s.lockLevel = 0; s.siegeBy = player.id; s.siegeUntil = now + 30 * 60000;
    if (squad) squad.rosterLocked = true;
    message = `Lock Level ${broken} broken on ${district.name}. You have 30 minutes to capture it.`;
    war(state, 'siege', player, defender, district, price, `${player.name} broke the Lock on ${district.name}. 30-minute capture window open.`, now);
    if (defender) effects.push({ kind: 'notify', userId: defender.id, message: `Your Lock on ${district.name} was broken by ${player.name}. Capture window: 30 minutes.` });
  } else { // claim / capture / revenge — ownership transfer
    const wasFirst = type === 'claim' && !player.firstPickUsed;
    if (type === 'claim') player.firstPickUsed = true;
    if (!s.firstOwnerId) { s.firstOwnerId = player.id; s.firstOwnerAt = now; }
    if (defender) {
      if (!Array.isArray(defender.pendingIncomeSegments)) defender.pendingIncomeSegments = [];
      defender.pendingIncomeSegments.push({
        districtId, tier: district.tier,
        from: Math.max(defender.lastSettleAt || now, s.heldSince || defender.lastSettleAt || now),
        to: now,
      });
      const canRevenge = type !== 'revenge' && !s.revengeUsed && defender.id === s.firstOwnerId;
      if (canRevenge) {
        state.revengeRights = state.revengeRights.filter((r) => r.districtId !== districtId);
        state.revengeRights.push({ id: uid('rev'), districtId, holderId: defender.id, expiresAt: now + DAY, used: false });
        effects.push({ kind: 'notify', userId: defender.id, message: `${player.name} took ${district.name} from you. As its first occupier, your one revenge is open for 24 hours (30 points).` });
        effects.push({ kind: 'push', userId: defender.id, title: 'District lost', message: `${district.name} was captured. Your one first-occupier revenge window is open for 24 hours.` });
      } else {
        effects.push({ kind: 'notify', userId: defender.id, message: type === 'revenge'
          ? `${player.name} took revenge and recaptured ${district.name} from you. It is protected for 12 hours, and no revenge back is allowed.`
          : `${player.name} took ${district.name} from you. Only its first occupier can take revenge, once per season.` });
        effects.push({ kind: 'push', userId: defender.id, title: 'District lost', message: `${district.name} was captured.` });
      }
    }
    if (type === 'revenge') {
      const right = myRevenge(state, player.id, districtId, now);
      if (right) right.used = true;
      s.revengeUsed = true; s.revengeUsedAt = now; s.revengeUsedBy = player.id;
      state.revengeRights = state.revengeRights.filter((r) => r.districtId !== districtId);
      player.revengeCount += 1;
    } else if (player.id === s.firstOwnerId) {
      // First occupier regained it normally; stale right is not needed
      // while they own it. Their one revenge remains unused.
      state.revengeRights = state.revengeRights.filter((r) => !(r.districtId === districtId && r.holderId === player.id));
    }
    s.ownerId = player.id; s.lockLevel = 0; s.shieldType = null; s.shieldExpiresAt = null; s.pendingShield = null;
    s.siegeBy = null; s.siegeUntil = 0; s.heldSince = now;
    s.revengeProtectedUntil = type === 'revenge' ? now + REVENGE_PROTECTION_MS : 0;
    if (type !== 'claim') { player.captureCount += 1; missionCounter(state, player, 'captures', now); if (squad) squad.rosterLocked = true; }
    message = type === 'claim' ? `${district.name} claimed.` : type === 'revenge' ? `Revenge complete. ${district.name} is yours again and protected from claim/capture for 12 hours.` : `${district.name} captured.`;
    war(state, type, player, defender, district, price,
      type === 'claim' ? `${player.name} claimed ${district.name}${wasFirst ? ' (first pick)' : ''}.`
        : type === 'revenge' ? `${player.name} took revenge and reclaimed ${district.name}.`
          : `${player.name} captured ${district.name}${defender ? ` from ${defender.name}` : ''}.`, now);
    effects.push({ kind: 'shout', userId: player.id, message: type === 'claim'
      ? `🗺️ District Conquest: ${player.name} claimed ${district.name}! ${price} pts paid.`
      : type === 'revenge'
        ? `🔥 District Conquest: ${player.name} took revenge and recaptured ${district.name}${defender ? ` from ${defender.name}` : ''}! ${price} pts paid. 12-hour protection active — nobody can capture it.`
        : `🗺️ District Conquest: ${player.name} captured ${district.name}${defender ? ` from ${defender.name}` : ''}! ${price} pts paid.` });
    // Treasure district daily bonus
    if (treasureDistrictId(state, now) === districtId && state.treasureClaimedDate !== dhakaDateStr(now)) {
      state.treasureClaimedDate = dhakaDateStr(now);
      const tb = (state.economy && state.economy.treasureBonus) ?? 30;
      if (tb > 0) credit(state, player, tb, `Treasure district: ${district.name}`, now);
      message += ` Treasure bonus +${tb}!`;
      war(state, 'treasure', player, null, district, tb, `${player.name} found the treasure in ${district.name} (+${tb}).`, now);
    }
    // Admin Boss District: bonus once, never to the admin who set it.
    if (state.boss && state.boss.districtId === districtId && !state.boss.claimedBy) {
      const boss = state.boss; state.boss = null;
      if (player.id !== boss.setBy) {
        credit(state, player, boss.bonus, `Boss District bonus: ${district.name}`, now);
        message += ` Boss District bonus +${boss.bonus}!`;
        war(state, 'boss', player, null, district, boss.bonus, `${player.name} defeated the Boss District ${district.name} (+${boss.bonus}).`, now);
        effects.push({ kind: 'shout', userId: player.id, message: `🏆 District Conquest: ${player.name} defeated the Boss District ${district.name} and won +${boss.bonus} Jela Points!` });
        if (boss.setBy) effects.push({ kind: 'notify', userId: boss.setBy, message: `${player.name} captured your Boss District ${district.name}.` });
      } else {
        message += ' Boss District cleared (no bonus for the admin who set it).';
      }
    }
    // Admin Gift Drop: first capture/claim after start wins, once.
    if (state.giftDrop && state.giftDrop.districtId === districtId && state.giftDrop.startsAt <= now && !state.giftDrop.claimedBy) {
      const gift = state.giftDrop;
      if (player.id !== gift.setBy) {
        gift.claimedBy = player.id; gift.claimedAt = now;
        credit(state, player, gift.bonus, `Gift Drop: ${district.name}`, now);
        message += ` Gift Drop bonus +${gift.bonus}!`;
        war(state, 'gift-drop', player, null, district, gift.bonus, `${player.name} won the Gift Drop in ${district.name} (+${gift.bonus}).`, now);
        effects.push({ kind: 'shout', userId: player.id, message: `🏆 District Conquest: ${player.name} won the Gift Drop in ${district.name} (+${gift.bonus} Jela Points)!` });
      } else { state.giftDrop = null; message += ' Gift Drop cleared (no bonus for the admin who set it).'; }
    }
    checkBorderTrio(state, player, now);
    checkDivisionBonus(state, player, district, now, effects);
  }
  // Supply Drop flash event: first action during window pays +25 once.
  const supply = activeEvent(state, 'supply-drop', now);
  if (supply && !player.supplyClaimed[supply.id]) {
    player.supplyClaimed[supply.id] = true;
    const sb = (state.economy && state.economy.supplyBonus) ?? 25;
    if (sb > 0) credit(state, player, sb, 'Supply Drop', now);
    message += ` Supply Drop +${sb}!`;
  }
  // Always show the charge + resulting balance: a shield (or any paid
  // action) must never look free, even when a reward offsets the cost.
  message += ` Paid ${price} Jela Points. Balance: ${fmtPoints(player.walletMilli)} pts.`;
  return { ok: true, message, price, effects };
}

const MISSIONS = [
  { id: 'actions-3', label: 'Take 3 game actions today', target: 3, reward: 15, counter: 'actions' },
  { id: 'capture-1', label: 'Capture or revenge 1 district today', target: 1, reward: 20, counter: 'captures' },
  { id: 'quiz-5', label: 'Answer 5 quiz questions correctly today', target: 5, reward: 15, counter: 'quizCorrect' },
  { id: 'defense-1', label: 'Buy a Shield or Lock today', target: 1, reward: 10, counter: 'defense' },
  { id: 'squad-chat-1', label: 'Send 1 squad chat message today', target: 1, reward: 5, counter: 'chat' },
];
function missionsFor(player, now) {
  const today = dhakaDateStr(now);
  const m = player.missions.date === today ? player.missions : { counters: {}, claimed: {} };
  return MISSIONS.map((def) => {
    const progress = Math.min(def.target, m.counters[def.counter] || 0);
    const claimed = !!m.claimed[def.id];
    return { id: def.id, label: def.label, target: def.target, progress, reward: def.reward, claimed, claimable: !claimed && progress >= def.target };
  });
}
function claimMission(state, player, missionId, now) {
  assertNotFrozen(player);
  const def = MISSIONS.find((m) => m.id === missionId);
  if (!def) throw { status: 400, error: 'Unknown mission.' };
  const view = missionsFor(player, now).find((m) => m.id === missionId);
  if (!view.claimable) throw { status: 400, error: view.claimed ? 'Mission reward already claimed.' : 'Mission not complete yet.' };
  missionCounter(state, player, '__touch', now, 0);
  player.missions.claimed[missionId] = true;
  credit(state, player, def.reward, `Daily mission: ${def.label}`, now);
  markActive(state, player, now);
  return { ok: true, message: `Mission reward +${def.reward} Jela Points.`, effects: [] };
}
function startQuiz(state, player, now) {
  assertNotFrozen(player);
  const today = dhakaDateStr(now);
  if (player.quiz && player.quiz.date === today) {
    // Heal only a missing/invalid start stamp. A refresh or re-entry must
    // never restart the current question's server-side minute.
    if (!player.quiz.finished && !Number.isFinite(player.quiz.questionStartedAt)) {
      player.quiz.questionStartedAt = now;
    }
    return player.quiz;
  }
  const bank = state.quizBank.filter((q) => q.active !== false);
  if (bank.length < 10) throw { status: 400, error: 'Quiz question bank is not ready yet.' };
  const seed = hashStr(`${state.season.id}|${today}|${player.id}`);
  const shuffled = [...bank].sort((a, b) => hashStr(seed + a.id) - hashStr(seed + b.id));
  player.quiz = {
    date: today, questionIds: shuffled.slice(0, 10).map((q) => q.id), answers: [],
    correct: 0, earned: 0, startedAt: now, questionStartedAt: now, finished: false, lastAnswer: null,
  };
  return player.quiz;
}
function answerQuiz(state, player, optionIndex, now, expectedQuestionId, expectedIndex) {
  assertNotFrozen(player);
  const quiz = startQuiz(state, player, now);
  if (quiz.finished) throw { status: 400, error: 'Today\'s quiz is already finished.' };
  const currentIndex = quiz.answers.length;
  const qid = quiz.questionIds[currentIndex];
  // The client names the exact question it tapped. If that answer already
  // landed but its response was lost, a retry must not answer (and skip)
  // the next question.
  if ((expectedQuestionId !== undefined && expectedQuestionId !== null && String(expectedQuestionId) !== String(qid))
    || (expectedIndex !== undefined && expectedIndex !== null && Number(expectedIndex) !== currentIndex)) {
    throw { status: 409, error: 'That quiz question has already moved on. Please answer the current question.' };
  }
  const question = state.quizBank.find((q) => q.id === qid);
  if (!question) throw { status: 400, error: 'Quiz question missing.' };
  const picked = Number(optionIndex);
  if (now < quiz.questionStartedAt) {
    throw { status: 409, error: 'Please wait for the answer feedback before answering the next question.' };
  }
  const elapsed = now - quiz.questionStartedAt;
  // -1 is the client's explicit no-answer timeout skip. It is accepted
  // only after the visible minute has ended; a real option gets the
  // small network grace above.
  const timeoutSkip = picked === -1;
  if (timeoutSkip && elapsed < QUIZ_QUESTION_MS) {
    throw { status: 409, error: 'That quiz question still has time left.' };
  }
  if (!timeoutSkip && (!Number.isInteger(picked) || picked < 0 || picked >= (question.options || []).length)) {
    throw { status: 400, error: 'Choose one of the quiz answers.' };
  }
  if (quiz.answers.length && now - quiz.answers[quiz.answers.length - 1].at < 500) throw { status: 429, error: 'Too fast. Please wait a moment.' };
  const timedOut = timeoutSkip || elapsed > QUIZ_QUESTION_MS + QUIZ_ANSWER_GRACE_MS;
  const correct = !timedOut && picked === question.correctIndex;
  let earned = 0;
  if (correct) {
    earned = is2xAt(state, now) ? 20 : 10;
    quiz.correct += 1; quiz.earned += earned; player.quizCorrectTotal += 1;
    credit(state, player, earned, 'Daily quiz', now);
    missionCounter(state, player, 'quizCorrect', now);
  }
  const wrong = !correct;
  quiz.answers.push({ qid, optionIndex: timeoutSkip ? null : picked, correct, wrong, timedOut, at: now });
  quiz.lastAnswer = {
    questionId: qid, optionIndex: timeoutSkip ? null : picked,
    correct, wrong, timedOut, earned, at: now,
    currentIndex,
    // Snapshot so a refresh during the feedback pause shows the answered
    // question, not the next question painted with the previous result.
    question: { id: question.id, text: question.text, options: [...(question.options || [])], category: question.category },
  };
  if (quiz.answers.length >= quiz.questionIds.length) quiz.finished = true;
  // Next question starts after the brief feedback pause. A refresh in
  // that pause shows the feedback state and cannot answer early or
  // extend the next question beyond its own full minute.
  quiz.questionStartedAt = quiz.finished ? now : now + QUIZ_FEEDBACK_MS;
  markActive(state, player, now);
  missionCounter(state, player, 'actions', now);
  return { ok: true, correct, wrong, timedOut, earned, finished: quiz.finished, feedbackMs: QUIZ_FEEDBACK_MS, message: timedOut ? 'Time up — counted as wrong.' : correct ? `Correct! +${earned} Jela Points.` : 'Wrong answer.', effects: [] };
}
function claimUnderdog(state, player, choice, now) {
  assertNotFrozen(player);
  if (player.underdogChoice) throw { status: 400, error: 'Underdog benefit already used this season.' };
  if (now < state.season.startsAt + 48 * 3600000) throw { status: 400, error: 'Underdog Catch-Up opens Monday (48 hours into the season).' };
  const row = leaderboard(state).find((r) => r.player.id === player.id);
  if (row && row.rank <= 10) throw { status: 400, error: 'Underdog Catch-Up is for players outside the Top 10.' };
  if (choice === 'credit') {
    player.underdogChoice = 'credit';
    credit(state, player, 20, 'Underdog starter credit', now);
    return { ok: true, message: 'Underdog credit +20 Jela Points.', effects: [] };
  }
  if (choice === 'discount') {
    player.underdogChoice = 'discount';
    player.underdogDiscountPending = true;
    return { ok: true, message: '15% discount ready for your next claim, capture, revenge or siege.', effects: [] };
  }
  throw { status: 400, error: 'Choose discount or credit.' };
}
// ── Squads ──────────────────────────────────────────────────────────
function createSquad(state, player, name, now) {
  const clean = String(name || '').trim().slice(0, 40);
  if (clean.length < 3) throw { status: 400, error: 'Squad name needs at least 3 characters.' };
  if (player.squadId) throw { status: 400, error: 'You are already in a squad.' };
  if (Object.values(state.squads).some((s) => s.name.toLowerCase() === clean.toLowerCase())) throw { status: 400, error: 'That squad name is taken this season.' };
  const squad = { id: uid('squad'), name: clean, captainId: player.id, memberIds: [player.id], invites: [], chat: [], allianceIds: [], rosterLocked: false, divisionPaid: {}, createdAt: now };
  state.squads[squad.id] = squad;
  player.squadId = squad.id;
  war(state, 'squad', player, null, null, 0, `${player.name} created squad ${clean}.`, now);
  return { ok: true, message: `Squad ${clean} created. Invite 2 more players.`, effects: [] };
}
function inviteSquad(state, player, target, now) {
  const squad = squadOf(state, player.id);
  if (!squad) throw { status: 400, error: 'Create a squad first.' };
  if (squad.captainId !== player.id) throw { status: 403, error: 'Only the captain can invite.' };
  if (squad.rosterLocked) throw { status: 400, error: 'Roster is locked for this season.' };
  if (squad.memberIds.length >= 3) throw { status: 400, error: 'Squad is full (3 players).' };
  if (!target) throw { status: 404, error: 'Player not found.' };
  const targetPlayer = ensurePlayer(state, target, now);
  if (targetPlayer.squadId) throw { status: 400, error: 'That player is already in a squad.' };
  if (!squad.invites.some((i) => i.userId === target.id)) squad.invites.push({ userId: target.id, name: targetPlayer.name, at: now });
  return { ok: true, message: `Invited ${targetPlayer.name} to ${squad.name}.`, effects: [{ kind: 'notify', userId: target.id, message: `${player.name} invited you to squad ${squad.name} in District Conquest BD.` }] };
}
function respondSquad(state, player, squadId, accept, now) {
  const squad = state.squads[squadId];
  if (!squad) throw { status: 404, error: 'Squad not found.' };
  const idx = squad.invites.findIndex((i) => i.userId === player.id);
  if (idx < 0) throw { status: 400, error: 'No invite from this squad.' };
  squad.invites.splice(idx, 1);
  if (!accept) return { ok: true, message: 'Invite declined.', effects: [] };
  if (player.squadId) throw { status: 400, error: 'You are already in a squad.' };
  if (squad.memberIds.length >= 3) throw { status: 400, error: 'Squad is full.' };
  squad.memberIds.push(player.id);
  player.squadId = squad.id;
  war(state, 'squad', player, null, null, 0, `${player.name} joined squad ${squad.name}.`, now);
  return { ok: true, message: `Joined squad ${squad.name}.`, effects: [] };
}
function leaveSquad(state, player, now) {
  const squad = squadOf(state, player.id);
  if (!squad) throw { status: 400, error: 'You are not in a squad.' };
  if (squad.rosterLocked) throw { status: 400, error: 'Roster is locked after the first attack this season.' };
  squad.memberIds = squad.memberIds.filter((id) => id !== player.id);
  player.squadId = null;
  if (squad.memberIds.length === 0) delete state.squads[squad.id];
  else if (squad.captainId === player.id) squad.captainId = squad.memberIds[0];
  return { ok: true, message: 'Left the squad.', effects: [] };
}
function removeFromSquad(state, player, userId) {
  const squad = squadOf(state, player.id);
  if (!squad || squad.captainId !== player.id) throw { status: 403, error: 'Only the captain can remove members.' };
  if (squad.rosterLocked) throw { status: 400, error: 'Roster is locked.' };
  if (userId === player.id) throw { status: 400, error: 'Use Leave instead.' };
  squad.memberIds = squad.memberIds.filter((id) => id !== userId);
  if (state.players[userId]) state.players[userId].squadId = null;
  return { ok: true, message: 'Member removed.', effects: [] };
}
function squadChat(state, player, text, now) {
  const squad = squadOf(state, player.id);
  if (!squad) throw { status: 400, error: 'Join a squad first.' };
  const clean = String(text || '').trim().slice(0, 240);
  if (!clean) throw { status: 400, error: 'Message is empty.' };
  squad.chat.push({ id: uid('chat'), userId: player.id, name: player.name, avatar: player.avatar, text: clean, at: now });
  if (squad.chat.length > 200) squad.chat = squad.chat.slice(-200);
  missionCounter(state, player, 'chat', now);
  markActive(state, player, now);
  return { ok: true, message: 'Sent.', effects: [] };
}
function squadAlliance(state, player, otherSquadId) {
  const squad = squadOf(state, player.id);
  const other = state.squads[otherSquadId];
  if (!squad || squad.captainId !== player.id) throw { status: 403, error: 'Only the captain can set alliances.' };
  if (!other || other.id === squad.id) throw { status: 400, error: 'Choose another squad.' };
  if (!squad.allianceIds.includes(other.id)) squad.allianceIds.push(other.id);
  if (!other.allianceIds.includes(squad.id)) other.allianceIds.push(squad.id);
  return { ok: true, message: `Alliance formed with ${other.name}.`, effects: other.memberIds.map((id) => ({ kind: 'notify', userId: id, message: `Squad ${squad.name} formed an alliance with your squad.` })) };
}
// ── Season lifecycle ────────────────────────────────────────────────
function weeklyRewardEffect(prize) {
  return {
    kind: 'district-weekly-reward',
    prizeId: prize.id,
    seasonId: prize.seasonId,
    seasonName: prize.seasonName,
    userId: prize.userId,
    name: prize.name,
    reward: { ...WEEKLY_WINNER_REWARD },
  };
}
function pendingWeeklyRewardEffects(state) {
  return (state.prizes || [])
    .filter((p) => p.kind === 'district-weekly-auto' && p.status === 'pending-auto')
    .map(weeklyRewardEffect);
}
function finalizeSeason(state, now) {
  const existingEntry = (state.hallOfFame || []).find((h) => h.seasonId === state.season.id);
  if (state.season.finalizedAt || existingEntry) {
    // Duplicate freeze/ceremony/reset retries only re-offer a still
    // pending auto-reward; Hall of Fame, shout, notify and war log are
    // never duplicated.
    return {
      entry: existingEntry || {
        seasonId: state.season.id, seasonName: state.season.name,
        championId: state.season.championId || null,
        championName: state.season.championName || null,
        score: state.season.championScore || 0,
      },
      effects: pendingWeeklyRewardEffects(state),
      alreadyFinalized: true,
    };
  }
  for (const p of Object.values(state.players)) settlePlayer(state, p, Math.min(now, state.season.freezeAt));
  const rows = leaderboard(state);
  // Carried balances keep existing players in the next season. A player
  // with zero season score is not a valid winner, so an immediate or
  // duplicate reset of an empty season cannot mint the weekly reward.
  const champion = rows[0] && rows[0].score > 0 ? rows[0] : null;
  const mostDistricts = [...rows].sort((a, b) => b.districts - a.districts)[0] || null;
  const quizMaster = [...Object.values(state.players)].sort((a, b) => b.quizCorrectTotal - a.quizCorrectTotal)[0] || null;
  const bestRevenge = [...Object.values(state.players)].sort((a, b) => b.revengeCount - a.revengeCount)[0] || null;
  const squadRows = Object.values(state.squads).map((s) => ({
    squad: s, score: s.memberIds.reduce((sum, id) => sum + (state.players[id] ? scoreOf(state, state.players[id]) : 0), 0),
  })).sort((a, b) => b.score - a.score);
  const entry = {
    seasonId: state.season.id,
    seasonName: state.season.name, at: now,
    championId: champion ? champion.player.id : null, championName: champion ? champion.player.name : null,
    score: champion ? champion.score : 0,
    mostDistrictsName: mostDistricts ? mostDistricts.player.name : null,
    bestSquadName: squadRows[0] ? squadRows[0].squad.name : null,
    quizMasterName: quizMaster && quizMaster.quizCorrectTotal > 0 ? quizMaster.name : null,
    bestRevengeName: bestRevenge && bestRevenge.revengeCount > 0 ? bestRevenge.name : null,
    autoReward: champion ? { ...WEEKLY_WINNER_REWARD } : null,
    prizeNote: champion
      ? 'Weekly winner auto-reward: +2 RP, +2 Golden Balls and +10 Plusses. Extra season prizes are manual by Admin.'
      : 'No weekly winner this season. Extra season prizes are manual by Admin.',
  };
  state.hallOfFame.unshift(entry);
  state.season.finalizedAt = now;
  state.season.championId = entry.championId;
  state.season.championName = entry.championName;
  state.season.championScore = entry.score;
  const effects = [];
  if (champion) {
    state.season.ceremonyDone = true;
    // Replace the old system-created pending-manual champion record with
    // the auto-reward record. Admin-created manual prizes stay separate
    // extra prizes and are never converted or double-counted as this one.
    let prize = (state.prizes || []).find((p) => p.seasonId === state.season.id
      && p.userId === champion.player.id
      && (p.kind === 'district-weekly-auto' || p.by === 'system'));
    if (!prize) {
      prize = {
        id: uid('prize'), seasonId: state.season.id, seasonName: state.season.name,
        userId: champion.player.id, name: champion.player.name, at: now, by: 'system',
      };
      state.prizes.unshift(prize);
    }
    if (prize.status !== 'paid-auto') {
      Object.assign(prize, {
        kind: 'district-weekly-auto',
        rp: WEEKLY_WINNER_REWARD.rp,
        goldenBalls: WEEKLY_WINNER_REWARD.goldenBalls,
        plusses: WEEKLY_WINNER_REWARD.plusses,
        note: 'Weekly winner auto-reward: +2 RP, +2 Golden Balls and +10 Plusses.',
        status: 'pending-auto',
      });
      effects.push(weeklyRewardEffect(prize));
    }
    effects.push({ kind: 'shout', userId: champion.player.id, message: `🏆 District Conquest Champion: ${champion.player.name} won ${state.season.name}! Weekly winner reward: +2 RP, +2 Golden Balls and +10 Plusses.` });
    state.announcement = { text: `${champion.player.name} won ${state.season.name}! Weekly reward: +2 RP, +2 Golden Balls and +10 Plusses.`, expiresAt: now + 3 * DAY, by: 'system', at: now };
    champion.player.championFrame = true;
    effects.push({ kind: 'champion-badge', userId: champion.player.id });
    effects.push({ kind: 'notify', userId: champion.player.id, message: `You are the District Conquest BD champion of ${state.season.name}! Weekly winner reward added: +2 RP, +2 Golden Balls and +10 Plusses.` });
    war(state, 'season', champion.player, null, null, 0, `${champion.player.name} won ${state.season.name}.`, now);
  }
  return { entry, effects };
}
function resetSeason(state, now, immediate = false) {
  const { effects } = state.season.status === 'active' || state.season.status === 'frozen' ? finalizeSeason(state, now) : { effects: [] };
  const w = immediate
    ? { startsAt: now, freezeAt: seasonWindow(now).freezeAt === now ? now + 7 * DAY : seasonWindow(now).freezeAt }
    : { startsAt: state.season.freezeAt, freezeAt: state.season.freezeAt + 7 * DAY };
  if (w.freezeAt <= w.startsAt) w.freezeAt = w.startsAt + 7 * DAY;
  const championFrames = {};
  for (const p of Object.values(state.players)) if (p.championFrame) championFrames[p.id] = true;
  const fresh = createState(w.startsAt);
  fresh.season = { id: `season_${w.startsAt}`, name: `Season of ${dhakaDateStr(w.startsAt)}`, startsAt: w.startsAt, freezeAt: w.freezeAt, status: 'active' };
  // Weekly competition resets; earned Jela Points do not. Existing
  // players carry their exact wallet and point ledger into the new
  // season and receive no weekly +100. Only a genuinely first-ever
  // player created later by ensurePlayer receives the 100 starting grant.
  fresh.players = Object.fromEntries(Object.values(state.players).map((p) => [p.id, {
    ...p,
    incomeMilli: 0,
    bonusMilli: 0,
    firstPickUsed: false,
    lastSettleAt: now,
    incomeWindows: normalizeIncomeWindows(p.incomeWindows).filter((win) => win.until > now),
    pendingIncomeSegments: [],
    underdogChoice: null,
    underdogDiscountPending: false,
    borderTrioPaid: false,
    holdingPaid: {},
    divisionPaid: {},
    quizCorrectTotal: 0,
    revengeCount: 0,
    captureCount: 0,
    supplyClaimed: {},
    squadId: null,
    lastPaidActionAt: 0,
    scoreReachedAt: now,
  }]));
  fresh.hallOfFame = state.hallOfFame;
  fresh.quizBank = state.quizBank;
  fresh.prizes = state.prizes || [];
  fresh.adminIds = state.adminIds || [];
  fresh.economy = state.economy || fresh.economy;
  fresh.quizSeedVersion = state.quizSeedVersion || 1;
  fresh.revengeMigrationVersion = state.revengeMigrationVersion || 1;
  fresh.audit = state.audit || [];
  fresh.flags = state.flags || [];
  fresh.ledger = state.ledger || [];
  fresh.ledgerHash = state.ledgerHash;
  fresh.warLog = state.warLog || [];
  fresh.idempotency = state.idempotency || {};
  fresh.announcement = state.announcement || null;
  fresh.championFrames = championFrames;
  fresh.suppress2xUntil = state.suppress2xUntil || 0;
  Object.assign(state, fresh);
  war(state, 'season', null, null, null, 0, `${state.season.name} has started. Jela Point balances carried over with no weekly grant. Empty districts claim for 30 points, occupied capture is 60.`, now);
  return { effects };
}
// Auto-rollover when the freeze time passes; safe to call on every load.
function ensureSeason(state, now) {
  ensureStateShape(state, now);
  const effects = [...(normalize(state, now) || []), ...securitySweep(state, now)];
  if (state.season.status === 'active' && now >= state.season.freezeAt) {
    const r = resetSeason(state, now, false);
    return { effects: [...effects, ...(r.effects || [])] };
  }
  return { effects };
}

// ── Admin Panel specials + anti-cheat (2026-12-23) ─────────────────
// Controls are called ONLY from Admin Panel routes (Staff PIN +
// game.manage). The game page renders player-facing effects only.
function clampInt(v, lo, hi, fallback) { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback; }
function auditLog(state, admin, action, now, extra = {}) {
  state.audit.push({ id: uid('audit'), by: admin.id, byName: admin.name, action, at: now, ...extra });
  if (state.audit.length > 1000) state.audit = state.audit.slice(-1000);
}
// One ledger pass shared by every player in a sweep. The old sweep
// filtered the ledger and re-walked the whole hash chain once per
// player (O(players x ledger)) on every game load/answer.
function ledgerIndex(state) {
  const entriesByUser = new Map();
  const sumByUser = new Map();
  const hashFlagsByUser = new Map();
  let prev = null;
  for (const e of state.ledger || []) {
    if (!entriesByUser.has(e.userId)) entriesByUser.set(e.userId, []);
    entriesByUser.get(e.userId).push(e);
    sumByUser.set(e.userId, (sumByUser.get(e.userId) || 0) + e.changeMilli);
    if (!e.hash || hashFlagsByUser.has('__stopped')) continue;
    if (prev && e.prevHash !== prev) {
      hashFlagsByUser.set(e.userId, 'Ledger hash chain broken (impossible)');
      hashFlagsByUser.set('__stopped', true);
      continue;
    }
    const expect = hashStr(`${e.prevHash}|${e.userId}|${e.changeMilli}|${e.balanceMilli}|${e.reason}|${e.at}`).toString(16);
    if (expect !== e.hash) {
      hashFlagsByUser.set(e.userId, 'Ledger entry hash mismatch (impossible)');
      hashFlagsByUser.set('__stopped', true);
      continue;
    }
    prev = e.hash;
  }
  return { entriesByUser, sumByUser, hashFlagsByUser };
}
function hardIntegrityFlags(state, player, now, index = ledgerIndex(state)) {
  const flags = [];
  const entries = index.entriesByUser.get(player.id) || [];
  const last = entries[entries.length - 1];
  if (player.walletMilli < 0) flags.push('Negative wallet balance (impossible)');
  if (last && last.balanceMilli !== player.walletMilli) flags.push(`Ledger balance mismatch: ledger ${last.balanceMilli} vs wallet ${player.walletMilli} (impossible)`);
  const hashFlag = index.hashFlagsByUser.get(player.id);
  if (hashFlag) flags.push(hashFlag);
  const elapsedMin = Math.max(0, (now - state.season.startsAt) / 60000);
  const maxIncomeMilli = DISTRICTS.reduce((sum, d) => sum + RATE_MILLI_PER_MIN[d.tier], 0) * elapsedMin * 2;
  if (player.incomeMilli > maxIncomeMilli + 10000) flags.push('Income exceeds theoretical maximum for all 64 districts at 2X (impossible)');
  return flags;
}
function auditPlayers(state, now) {
  const index = ledgerIndex(state);
  const flags = [];
  const push = (p, reason, severity = 'review') => flags.push({ userId: p.id, name: p.name, username: p.username, reason, severity });
  for (const p of Object.values(state.players)) {
    for (const f of hardIntegrityFlags(state, p, now, index)) push(p, f, 'impossible');
    const entries = index.entriesByUser.get(p.id) || [];
    if (state.ledger.length < 5000 && entries.length) {
      const expected = STARTING_WALLET_MILLI + (index.sumByUser.get(p.id) || 0);
      if (expected !== p.walletMilli) push(p, `Reconciliation mismatch: first-ever start 100 + carried ledger = ${expected / 1000}, wallet = ${p.walletMilli / 1000}`, 'impossible');
    }
    if (p.quiz && p.quiz.finished && p.quiz.correct === 10 && p.quiz.answers.length === 10) {
      const dur = p.quiz.answers[9].at - p.quiz.startedAt;
      if (dur < 15000) push(p, `Quiz 10/10 in ${Math.round(dur / 1000)}s (too fast)`);
    }
    // Burst: 12+ ledger entries inside any 60s window.
    const times = entries.map((l) => l.at).sort((a, b) => a - b);
    for (let i = 0; i + 11 < times.length; i++) if (times[i + 11] - times[i] < 60000) { push(p, 'Burst activity: 12+ point movements in 60 seconds'); break; }
    const owned = ownedIds(state, p.id).length;
    const rate = ownedIds(state, p.id).reduce((sum, id) => sum + RATE_MILLI_PER_MIN[BY_ID[id].tier], 0);
    const income24 = entries.filter((l) => l.reason === 'District income' && l.at > now - DAY).reduce((sum, l) => sum + l.changeMilli, 0);
    if (owned === 0 && income24 > 0 && !p.frozen) push(p, 'District income in last 24h while holding 0 districts now (review: may have lost districts)');
    if (rate > 0 && income24 > rate * 1440 * 2 + 50000) push(p, 'Income in last 24h above current-district maximum (review)');
  }
  // Capture/revenge funnel between same pair.
  const pairCounts = {};
  for (const w of state.warLog) {
    if (!['capture', 'revenge'].includes(w.type) || !w.actorId || !w.targetId || w.at < now - 7 * DAY) continue; // 12h revenge protection makes 24h funnel impossible
    const key = [w.actorId, w.targetId].sort().join('|');
    pairCounts[key] = (pairCounts[key] || 0) + 1;
  }
  for (const [key, count] of Object.entries(pairCounts)) {
    if (count >= 4) for (const id of key.split('|')) if (state.players[id]) push(state.players[id], `Capture/revenge funnel: ${count} transfers with same player in 7 days`);
  }
  return flags;
}
// Auto-freeze ONLY on impossible integrity mismatch, alert admins.
function securitySweep(state, now) {
  const effects = [];
  const index = ledgerIndex(state);
  for (const p of Object.values(state.players)) {
    if (p.frozen) continue;
    const hard = hardIntegrityFlags(state, p, now, index);
    // Reconciliation is hard only when ledger is untrimmed.
    const entries = index.entriesByUser.get(p.id) || [];
    if (state.ledger.length < 5000 && entries.length) {
      const expected = STARTING_WALLET_MILLI + (index.sumByUser.get(p.id) || 0);
      if (expected !== p.walletMilli) hard.push('Ledger reconciliation mismatch (impossible)');
    }
    if (hard.length) {
      p.frozen = { reason: `Auto-freeze: ${hard[0]}`, by: 'system', at: now, auto: true };
      auditLog(state, { id: 'system', name: 'Anti-Cheat' }, 'player:auto-freeze', now, { targetId: p.id, reason: hard.join('; ') });
      war(state, 'anti-cheat', null, p, null, 0, `${p.name} was auto-frozen by anti-cheat for review.`, now);
      effects.push({ kind: 'notify', userId: p.id, message: 'Your District Conquest account was auto-frozen for an impossible point mismatch. Admin will review.' });
      for (const adminId of state.adminIds || []) effects.push({ kind: 'notify', userId: adminId, message: `Anti-cheat auto-froze ${p.name}: ${hard[0]}` });
    }
  }
  return effects;
}
function buildAdminOverview(state, now) {
  for (const p of Object.values(state.players)) settlePlayer(state, p, now);
  const rows = leaderboard(state);
  const earnMilli = state.ledger.filter((l) => l.changeMilli > 0).reduce((s, l) => s + l.changeMilli, 0);
  const spendMilli = -state.ledger.filter((l) => l.changeMilli < 0).reduce((s, l) => s + l.changeMilli, 0);
  const ownedCount = DISTRICTS.filter((d) => state.districts[d.id].ownerId).length;
  const today = dhakaDateStr(now);
  return {
    ok: true, serverNow: now,
    season: { ...state.season, is2x: is2xAt(state, now) },
    announcement: state.announcement, boss: state.boss, giftDrop: state.giftDrop,
    divisionWar: state.divisionWar ? { ...state.divisionWar, scores: divisionWarScores(state) } : null,
    events: state.events.filter((e) => e.endsAt > now), schedules: (state.schedules || []).filter((x) => !x.done),
    prizes: state.prizes || [], hallOfFame: state.hallOfFame.slice(0, 10),
    economy: { ...(state.economy || {}), totalEarnPoints: earnMilli / 1000, totalSpendPoints: spendMilli / 1000,
      ownedDistricts: ownedCount, ownershipPercent: Math.round((ownedCount / 64) * 1000) / 10,
      players: Object.keys(state.players).length,
      inactivePlayers: Object.values(state.players).filter((p) => p.lastActiveDate !== today).length,
      totalWalletPoints: Object.values(state.players).reduce((s, p) => s + p.walletMilli, 0) / 1000 },
    championPreview: rows.slice(0, 5).map((r) => ({ id: r.player.id, name: r.player.name, score: r.score, districts: r.districts, rank: r.rank })),
    resetPreview: { players: Object.keys(state.players).length, ownedDistricts: ownedCount, squads: Object.keys(state.squads).length,
      championName: rows[0] ? rows[0].player.name : null },
    districts: DISTRICTS.map((d) => ({ id: d.id, name: d.name, division: d.division, tier: d.tier,
      ownerId: state.districts[d.id].ownerId, ownerName: state.districts[d.id].ownerId && state.players[state.districts[d.id].ownerId] ? state.players[state.districts[d.id].ownerId].name : null })),
    players: rows.map((r) => { const p = r.player; const squad = squadOf(state, p.id); return {
      id: p.id, name: p.name, username: p.username, avatar: p.avatar, rank: r.rank, score: r.score,
      walletPointsExact: p.walletMilli / 1000, districts: ownedIds(state, p.id), districtCount: r.districts,
      incomePoints: p.incomeMilli / 1000, bonusPoints: p.bonusMilli / 1000, streak: p.streak,
      squadId: p.squadId, squadName: squad ? squad.name : null, frozen: p.frozen, warnings: p.warnings || [],
      lastActiveDate: p.lastActiveDate, quizCorrectTotal: p.quizCorrectTotal, captureCount: p.captureCount, revengeCount: p.revengeCount,
      ledger: state.ledger.filter((l) => l.userId === p.id).slice(-50).reverse(),
      war: state.warLog.filter((w) => w.actorId === p.id || w.targetId === p.id).slice(-50).reverse(),
    }; }),
    flags: auditPlayers(state, now),
    warMonitor: [...state.warLog].slice(-100).reverse(),
    quizBank: state.quizBank,
    audit: [...state.audit].slice(-100).reverse(),
  };
}
const EVENT_LABELS = { 'border-rush': 'Border Rush: capture 40 points', 'supply-drop': 'Supply Drop: bonus on first action', 'lock-sale': 'Lock Sale: 25% off Locks', 'revenge-hour': 'Revenge Hour: revenge 15 points', '2x': '2X Event: double income and quiz points' };
function adminControl(state, admin, payload, now) {
  ensureStateShape(state, now);
  const action = String(payload.action || '');
  const reason = String(payload.reason || '').trim().slice(0, 200);
  const effects = [];
  const district = payload.districtId ? BY_ID[payload.districtId] : null;
  const needDistrict = () => { if (!district) throw { status: 400, error: 'Choose a valid district.' }; return district; };
  const needReason = () => { if (!reason) throw { status: 400, error: 'A reason is required.' }; return reason; };
  const targetPlayer = () => { const p = state.players[payload.targetId]; if (!p) throw { status: 404, error: 'Player not found in this season.' }; return p; };
  let message = 'Done.';
  if (action === 'announcement') {
    const text = String(payload.text || '').trim().slice(0, 240);
    if (!text) { state.announcement = null; message = 'Announcement cleared.'; }
    else { state.announcement = { text, expiresAt: now + clampInt(payload.hours, 1, 168, 24) * 3600000, by: admin.id, at: now }; message = 'Announcement posted to the game page.'; }
  } else if (action === 'event-start') {
    const type = String(payload.type || '');
    if (type === 'treasure') { needDistrict(); state.treasureOverride = { districtId: district.id, date: dhakaDateStr(now) }; state.treasureClaimedDate = null; message = `Treasure district set to ${district.name}.`; }
    else if (EVENT_LABELS[type]) {
      const mins = clampInt(payload.minutes, 5, 10080, 60);
      state.events.push({ id: uid('ev'), type, label: EVENT_LABELS[type], startsAt: now, endsAt: now + mins * 60000 });
      if (type === '2x') state.suppress2xUntil = 0;
      war(state, 'flash-event', admin, null, null, 0, `Flash Event: ${EVENT_LABELS[type]} (${mins} minutes).`, now);
      message = `Event started: ${EVENT_LABELS[type]}.`;
    } else throw { status: 400, error: 'Unknown event type.' };
  } else if (action === 'event-stop') {
    const type = String(payload.type || '');
    state.events = state.events.map((e) => e.type === type && e.endsAt > now ? { ...e, endsAt: now } : e);
    if (type === '2x') state.suppress2xUntil = dhakaMidnight(now) + DAY;
    message = 'Event stopped.';
  } else if (action === 'boss-set') {
    needDistrict();
    const bonus = clampInt(payload.bonus, 10, 500, (state.economy || {}).bossBonus || 100);
    state.boss = { districtId: district.id, bonus, setBy: admin.id, setAt: now, claimedBy: null };
    state.announcement = { text: `Boss District: ${district.name} — capture it for +${bonus} Jela Points!`, expiresAt: now + DAY, by: admin.id, at: now };
    war(state, 'boss', admin, null, district, bonus, `Boss District set on ${district.name} (+${bonus} to whoever captures it).`, now);
    effects.push({ kind: 'shout', userId: admin.id, message: `🗺️ District Conquest: Boss District ${district.name} is live — capture it for +${bonus} Jela Points!` });
    message = `Boss District set: ${district.name} (+${bonus}).`;
  } else if (action === 'boss-clear') { state.boss = null; message = 'Boss District cleared.'; }
  else if (action === 'gift-schedule') {
    needDistrict();
    const bonus = clampInt(payload.bonus, 10, 200, (state.economy || {}).giftBonus || 50);
    const startsAt = now + clampInt(payload.startsInMinutes, 0, 10080, 0) * 60000;
    state.giftDrop = { districtId: district.id, bonus, startsAt, setBy: admin.id, claimedBy: null };
    war(state, 'gift-drop', admin, null, district, bonus, `Gift Drop scheduled in ${district.name} (+${bonus}, first capture wins).`, now);
    effects.push({ kind: 'shout', userId: admin.id, message: `🗺️ District Conquest: Gift Drop in ${district.name} (+${bonus}) — first capture wins!` });
    message = `Gift Drop scheduled: ${district.name} (+${bonus}).`;
  } else if (action === 'gift-clear') { state.giftDrop = null; message = 'Gift Drop cleared.'; }
  else if (action === 'division-war-start') {
    if (state.divisionWar && state.divisionWar.status === 'active') throw { status: 400, error: 'Division War is already active.' };
    const hours = clampInt(payload.hours, 1, 168, 48);
    state.divisionWar = { status: 'active', startsAt: now, endsAt: now + hours * 3600000, setBy: admin.id, winningDivision: null };
    state.announcement = { text: 'Division War is LIVE — capture districts for your division!', expiresAt: now + hours * 3600000, by: admin.id, at: now };
    war(state, 'division-war', admin, null, null, 0, `Division War started for ${hours} hours.`, now);
    message = 'Division War started.';
  } else if (action === 'division-war-stop') {
    effects.push(...finalizeDivisionWar(state, now));
    message = state.divisionWar && state.divisionWar.winningDivision ? `${state.divisionWar.winningDivision} Division won the Division War.` : 'Division War stopped.';
  } else if (action === 'prize-select') {
    const p = targetPlayer();
    const rp = clampInt(payload.rp, 0, 10000, 0);
    const prize = { id: uid('prize'), kind: 'manual-extra', seasonId: state.season.id, seasonName: state.season.name, userId: p.id, name: p.name, rp, note: String(payload.note || 'Extra season prize — RP given manually by Admin.').slice(0, 200), status: 'pending-manual', at: now, by: admin.id };
    state.prizes.unshift(prize);
    effects.push({ kind: 'notify', userId: p.id, message: `Admin selected you for an extra District Conquest season prize${rp ? ` (${rp} RP)` : ''}. RP is given manually by Admin.` });
    message = `Extra prize recorded for ${p.name} (pending manual RP — separate from the weekly winner auto-reward).`;
  } else if (action === 'prize-status') {
    const prize = (state.prizes || []).find((x) => x.id === payload.prizeId);
    if (!prize) throw { status: 404, error: 'Prize not found.' };
    if (prize.kind === 'district-weekly-auto') throw { status: 400, error: 'Weekly winner auto-reward status is system-controlled and cannot be marked manually.' };
    prize.status = payload.status === 'paid-manual' ? 'paid-manual' : 'pending-manual';
    prize.statusBy = admin.id; prize.statusAt = now;
    message = `Prize marked ${prize.status}. (RP transfer itself is manual, outside the game.)`;
  } else if (action === 'season-pause') {
    if (state.season.status !== 'active') throw { status: 400, error: 'Season is not active.' };
    state.season.status = 'paused'; message = 'Season paused. Actions are blocked until resumed.';
  } else if (action === 'season-resume') {
    if (state.season.status !== 'paused') throw { status: 400, error: 'Season is not paused.' };
    state.season.status = 'active'; message = 'Season resumed.';
  } else if (action === 'season-freeze') {
    if (state.season.status === 'frozen') throw { status: 400, error: 'Season is already frozen.' };
    state.season.status = 'frozen';
    const fin = finalizeSeason(state, now); effects.push(...fin.effects);
    message = `Season frozen. Champion: ${fin.entry.championName || 'none'}. Weekly winner auto-reward: +2 RP, +2 Golden Balls and +10 Plusses.`;
  } else if (action === 'season-reset') {
    if (!payload.confirm) throw { status: 400, error: 'Reset needs explicit confirmation.' };
    if (state.season.status === 'frozen') state.season.status = 'archived';
    const r = resetSeason(state, now, true); effects.push(...(r.effects || []));
    message = `New season started: ${state.season.name}.`;
  } else if (action === 'champion-ceremony') {
    const fin = finalizeSeason(state, now); effects.push(...fin.effects);
    message = `Champion ceremony done: ${fin.entry.championName || 'no champion yet'}. Badge, frame, Hall of Fame and weekly winner auto-reward recorded.`;
  } else if (action === 'quiz-add' || action === 'quiz-edit') {
    const opts = Array.isArray(payload.options) ? payload.options.map((o) => String(o || '').trim()).filter(Boolean) : [];
    const text = String(payload.text || '').trim().slice(0, 300);
    if (!text || opts.length !== 4 || !(payload.correctIndex >= 0 && payload.correctIndex < 4)) throw { status: 400, error: 'Question needs text, 4 options and a correct answer.' };
    const data = { text, options: opts, correctIndex: Number(payload.correctIndex), category: String(payload.category || 'General').slice(0, 40),
      difficulty: ['Easy', 'Normal', 'Hard'].includes(payload.difficulty) ? payload.difficulty : 'Normal', active: payload.active !== false };
    if (action === 'quiz-add') { state.quizBank.push({ id: uid('q'), ...data }); message = 'Quiz question added.'; }
    else { const q = state.quizBank.find((x) => x.id === payload.questionId); if (!q) throw { status: 404, error: 'Question not found.' }; Object.assign(q, data); message = 'Quiz question updated.'; }
  } else if (action === 'quiz-toggle') {
    const q = state.quizBank.find((x) => x.id === payload.questionId);
    if (!q) throw { status: 404, error: 'Question not found.' };
    q.active = payload.active !== false && q.active === false ? true : payload.active === true;
    if (payload.active === undefined) q.active = !q.active;
    message = `Question ${q.active ? 'enabled' : 'disabled'}.`;
  } else if (action === 'schedule') {
    const kind = payload.kind === 'supply' ? 'supply' : 'treasure';
    if (kind === 'treasure') needDistrict();
    const startsAt = now + clampInt(payload.startsInMinutes, 0, 10080, 60) * 60000;
    state.schedules.push({ id: uid('sch'), kind, districtId: kind === 'treasure' ? district.id : null, startsAt, minutes: clampInt(payload.minutes, 5, 1440, 60), done: false, setBy: admin.id });
    message = `${kind === 'treasure' ? 'Treasure' : 'Supply Drop'} scheduled.`;
  } else if (action === 'schedule-cancel') {
    state.schedules = state.schedules.filter((x) => x.id !== payload.scheduleId);
    message = 'Schedule cancelled.';
  } else if (action === 'player-warn') {
    const p = targetPlayer(); needReason();
    p.warnings.push({ reason, by: admin.id, at: now });
    effects.push({ kind: 'notify', userId: p.id, message: `District Conquest warning from Admin: ${reason}` });
    message = `${p.name} warned.`;
  } else if (action === 'player-freeze') {
    const p = targetPlayer(); needReason();
    if (p.id === admin.id) throw { status: 400, error: 'You cannot freeze yourself.' };
    p.frozen = { reason, by: admin.id, at: now };
    effects.push({ kind: 'notify', userId: p.id, message: `Your District Conquest account is frozen by Admin. Reason: ${reason}` });
    message = `${p.name} frozen in District Conquest only (FriendsBD account unaffected).`;
  } else if (action === 'player-unfreeze') {
    const p = targetPlayer();
    p.frozen = null; p.lastSettleAt = now;
    effects.push({ kind: 'notify', userId: p.id, message: 'Your District Conquest account was unfrozen by Admin.' });
    message = `${p.name} unfrozen.`;
  } else if (action === 'player-adjust' || action === 'player-remove-points') {
    const p = targetPlayer(); needReason();
    if (p.id === admin.id) throw { status: 400, error: 'Admins cannot adjust their own Jela Points.' };
    let pts = clampInt(payload.points, -1000, 1000, 0);
    if (action === 'player-remove-points') pts = -Math.abs(pts);
    if (!pts) throw { status: 400, error: 'Enter points.' };
    credit(state, p, pts, `Admin adjustment: ${reason}`, now, false, true);
    effects.push({ kind: 'notify', userId: p.id, message: `Admin adjusted your Jela Points by ${pts}. Reason: ${reason}` });
    message = `${pts > 0 ? '+' : ''}${pts} Jela Points for ${p.name}. Balance: ${fmtPoints(p.walletMilli)} pts.`;
  } else if (action === 'economy') {
    state.economy = {
      treasureBonus: clampInt(payload.treasureBonus, 0, 100, 30),
      supplyBonus: clampInt(payload.supplyBonus, 0, 100, 25),
      bossBonus: clampInt(payload.bossBonus, 10, 500, 100),
      giftBonus: clampInt(payload.giftBonus, 10, 200, 50),
    };
    message = 'Economy rates saved within safe limits.';
  } else {
    throw { status: 400, error: 'Unknown admin action.' };
  }
  auditLog(state, admin, action, now, { targetId: payload.targetId || null, districtId: payload.districtId || null, reason: reason || null, message });
  return { ok: true, message, effects };
}

// ── Public view ─────────────────────────────────────────────────────
function buildPublicQuiz(state, me, now) {
  const quizToday = me.quiz && me.quiz.date === dhakaDateStr(now) ? me.quiz : null;
  const currentQuestion = quizToday && !quizToday.finished
    ? state.quizBank.find((q) => q.id === quizToday.questionIds[quizToday.answers.length]) : null;
  return {
    date: dhakaDateStr(now), attempted: !!quizToday, finished: !!(quizToday && quizToday.finished),
    correct: quizToday ? quizToday.correct : 0, total: 10, earned: quizToday ? quizToday.earned : 0,
    currentIndex: quizToday ? quizToday.answers.length : 0,
    question: currentQuestion ? { id: currentQuestion.id, text: currentQuestion.text, options: currentQuestion.options, category: currentQuestion.category } : null,
    questionTimeMs: QUIZ_QUESTION_MS,
    feedbackMs: QUIZ_FEEDBACK_MS,
    startsAt: quizToday && !quizToday.finished ? quizToday.questionStartedAt : null,
    deadlineAt: quizToday && !quizToday.finished ? quizToday.questionStartedAt + QUIZ_QUESTION_MS : null,
    lastAnswer: quizToday && quizToday.lastAnswer ? { ...quizToday.lastAnswer } : null,
  };
}
// Quiz start/answer only needs the quiz, wallet/streak and mission
// progress to unlock the next question. Returning all districts,
// players, squads and war log made every tap wait on a ~47KB+ payload
// and a full-page re-render; this patch is about 1KB.
function buildQuizPatch(state, me, now) {
  settlePlayer(state, me, now);
  return {
    serverNow: now,
    quiz: buildPublicQuiz(state, me, now),
    missions: missionsFor(me, now),
    me: {
      walletMilli: me.walletMilli,
      walletPoints: Math.floor(me.walletMilli / 1000),
      walletPointsExact: Math.round(me.walletMilli) / 1000,
      streak: me.streak,
    },
  };
}
function buildPublicState(state, meId, now, canManage = false) {
  const me = state.players[meId];
  settlePlayer(state, me, now);
  const rows = leaderboard(state);
  const myRow = rows.find((r) => r.player.id === meId);
  const treasureId = treasureDistrictId(state, now);
  const players = rows.map((r) => {
    const squad = squadOf(state, r.player.id);
    return {
      id: r.player.id, name: r.player.name, username: r.player.username, avatar: r.player.avatar,
      score: r.score, rank: r.rank, districts: r.districts, tier1: r.tier1,
      squadId: squad ? squad.id : null, squadName: squad ? squad.name : null,
      isCaptain: squad ? squad.captainId === r.player.id : false,
      championFrame: !!r.player.championFrame, adminFrame: !!r.player.adminFrame, frozen: !!r.player.frozen,
    };
  });
  const squads = Object.values(state.squads).map((s) => ({
    id: s.id, name: s.name, captainId: s.captainId, memberIds: s.memberIds,
    members: s.memberIds.map((id) => state.players[id] ? { id, name: state.players[id].name, avatar: state.players[id].avatar } : { id, name: 'Member', avatar: '' }),
    score: Math.round(s.memberIds.reduce((sum, id) => sum + (state.players[id] ? scoreOf(state, state.players[id]) : 0), 0) * 10) / 10,
    districts: s.memberIds.reduce((sum, id) => sum + ownedIds(state, id).length, 0),
    rosterLocked: s.rosterLocked, allianceIds: s.allianceIds,
  })).sort((a, b) => b.score - a.score);
  const mySquadRaw = squadOf(state, meId);
  const invitesReceived = Object.values(state.squads)
    .filter((s) => s.invites.some((i) => i.userId === meId))
    .map((s) => ({ squadId: s.id, squadName: s.name, captainName: state.players[s.captainId] ? state.players[s.captainId].name : '' }));
  const mySquad = mySquadRaw ? {
    ...squads.find((s) => s.id === mySquadRaw.id),
    chat: mySquadRaw.chat.slice(-100),
    invites: mySquadRaw.invites,
    invitesReceived,
  } : (invitesReceived.length ? { id: null, name: null, memberIds: [], members: [], chat: [], invites: [], invitesReceived, allianceIds: [], rosterLocked: false, score: 0, districts: 0, captainId: null } : null);
  const divisions = [...new Set(DISTRICTS.map((d) => d.division))].map((name) => {
    const list = DISTRICTS.filter((d) => d.division === name);
    const counts = {};
    for (const d of list) { const o = state.districts[d.id].ownerId; if (o) counts[o] = (counts[o] || 0) + 1; }
    const leaderId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const mySquadMembers = mySquadRaw ? new Set(mySquadRaw.memberIds) : new Set();
    return {
      name, total: list.length,
      leaderName: leaderId && state.players[leaderId[0]] ? state.players[leaderId[0]].name : null,
      leaderCount: leaderId ? leaderId[1] : 0,
      myCount: list.filter((d) => state.districts[d.id].ownerId === meId).length,
      squadCount: list.filter((d) => mySquadMembers.has(state.districts[d.id].ownerId)).length,
    };
  });
  const potentialRateMilliPerMin = me.frozen ? 0 : ownedIds(state, meId).reduce((sum, id) => sum + RATE_MILLI_PER_MIN[BY_ID[id].tier], 0) * (is2xAt(state, now) ? 2 : 1);
  const activeUntil = me.frozen ? null : incomeActiveUntil(me, now);
  const incomeActive = !!activeUntil && potentialRateMilliPerMin > 0;
  const rateMilliPerMin = incomeActive ? potentialRateMilliPerMin : 0;
  const incomePerHour = rateMilliPerMin * 60 / 1000;
  // Income accrues in milli-points (Tier 3 = +0.05/min, so the integer
  // balance only ticks +1 every 20 min). Expose the exact fractional
  // balance + next-point ETA so players can SEE income adding.
  const milliToNextPoint = 1000 - (Math.abs(me.walletMilli) % 1000);
  const nextPointCandidate = rateMilliPerMin > 0
    ? now + Math.ceil((milliToNextPoint / rateMilliPerMin) * 60000)
    : null;
  // ETA assumes the member stays active; once idle/offline the public
  // state flips to Paused and this ETA disappears.
  const nextPointAt = nextPointCandidate;
  return {
    serverNow: now,
    season: {
      ...state.season, is2x: is2xAt(state, now),
      phase: now >= state.season.freezeAt - DAY ? 'Final Push' : is2xAt(state, now) ? '2X Event' : 'Active',
      finalPush: now >= state.season.freezeAt - DAY,
      underdogOpen: now >= state.season.startsAt + 48 * 3600000,
    },
    me: {
      id: me.id, name: me.name, username: me.username, avatar: me.avatar,
      walletMilli: me.walletMilli, walletPoints: Math.floor(me.walletMilli / 1000),
      walletPointsExact: Math.round(me.walletMilli) / 1000,
      incomePerMinute: rateMilliPerMin / 1000,
      incomeRatePerMinute: potentialRateMilliPerMin / 1000,
      incomeActive,
      incomePaused: potentialRateMilliPerMin > 0 && !incomeActive,
      incomeActiveUntil: activeUntil,
      incomePerHour: Math.round(incomePerHour * 10) / 10,
      incomeEarnedPoints: Math.round(me.incomeMilli) / 1000,
      nextPointAt,
      score: myRow ? myRow.score : 0, rank: myRow ? myRow.rank : null,
      districts: ownedIds(state, meId), firstPickUsed: me.firstPickUsed, streak: me.streak,
      underdog: { eligible: now >= state.season.startsAt + 48 * 3600000 && !me.underdogChoice && (!myRow || myRow.rank > 10), choice: me.underdogChoice, discountPending: me.underdogDiscountPending },
      squadId: me.squadId, canManage, championFrame: !!me.championFrame, adminFrame: !!me.adminFrame,
      frozen: me.frozen || null, warnings: (me.warnings || []).slice(-5),
    },
    districts: DISTRICTS.map((d) => {
      const s = state.districts[d.id];
      const owner = s.ownerId ? state.players[s.ownerId] : null;
      const revenge = myRevenge(state, meId, d.id, now);
      // Sparse payload: static neighbours/centroid already ship with
      // the frontend map, and empty optional fields are omitted.
      const out = {
        id: d.id, name: d.name, division: d.division, tier: d.tier,
        lockLevel: s.lockLevel || 0,
        actions: actionsFor(state, me, d, now),
      };
      if (s.ownerId) {
        out.ownerId = s.ownerId;
        out.ownerName = owner ? owner.name : null;
        if (owner && owner.avatar) out.ownerAvatar = owner.avatar;
        if ((state.adminIds || []).includes(s.ownerId)) out.ownerIsAdmin = true;
      }
      if (s.firstOwnerId) {
        out.firstOwnerId = s.firstOwnerId;
        out.firstOwnerName = state.players[s.firstOwnerId] ? state.players[s.firstOwnerId].name : null;
      }
      if (s.revengeUsed) { out.revengeUsed = true; out.revengeUsedAt = s.revengeUsedAt || null; }
      if (s.shieldExpiresAt && s.shieldExpiresAt > now && ['12h', '24h'].includes(s.shieldType)) {
        out.shield = { type: s.shieldType, expiresAt: s.shieldExpiresAt };
      }
      if (s.pendingShield) out.pendingShield = s.pendingShield;
      if (s.shieldCooldownUntil) out.shieldCooldownUntil = s.shieldCooldownUntil;
      if (s.siegeUntil > now) out.siege = { byId: s.siegeBy, byName: state.players[s.siegeBy] ? state.players[s.siegeBy].name : '', until: s.siegeUntil };
      if (s.heldSince) out.heldSince = s.heldSince;
      if (s.revengeProtectedUntil && s.revengeProtectedUntil > now) out.revengeProtectedUntil = s.revengeProtectedUntil;
      if (d.id === treasureId) out.treasure = true;
      if (state.boss && state.boss.districtId === d.id) { out.boss = true; out.bossBonus = state.boss.bonus; }
      if (state.giftDrop && state.giftDrop.districtId === d.id && !state.giftDrop.claimedBy) {
        out.gift = true; out.giftBonus = state.giftDrop.bonus; out.giftStartsAt = state.giftDrop.startsAt;
      }
      if (revenge) out.myRevengeExpiresAt = revenge.expiresAt;
      return out;
    }),
    players, squads, mySquad, divisions,
    warLog: [...state.warLog].slice(-120).reverse(),
    events: state.events.filter((e) => e.endsAt > now).map((e) => ({ ...e, active: e.startsAt <= now && now < e.endsAt })),
    treasure: { districtId: treasureId, districtName: BY_ID[treasureId].name, bonus: 30, claimed: state.treasureClaimedDate === dhakaDateStr(now) },
    quiz: buildPublicQuiz(state, me, now),
    missions: missionsFor(me, now),
    hallOfFame: state.hallOfFame.slice(0, 10),
    prizeNote: 'Weekly winner auto-reward: +2 RP, +2 Golden Balls and +10 Plusses. Extra season prizes are manual by Admin. Jela Points never convert to RP/AP/coins.',
    ledger: state.ledger.filter((l) => l.userId === meId).slice(-30).reverse(),
    announcement: state.announcement && (!state.announcement.expiresAt || state.announcement.expiresAt > now) ? state.announcement : null,
    boss: state.boss ? { districtId: state.boss.districtId, districtName: BY_ID[state.boss.districtId]?.name, bonus: state.boss.bonus } : null,
    giftDrop: state.giftDrop && !state.giftDrop.claimedBy ? { districtId: state.giftDrop.districtId, districtName: BY_ID[state.giftDrop.districtId]?.name, bonus: state.giftDrop.bonus, startsAt: state.giftDrop.startsAt, live: state.giftDrop.startsAt <= now } : null,
    divisionWar: state.divisionWar ? { ...state.divisionWar, scores: divisionWarScores(state) } : null,
    schedules: (state.schedules || []).filter((x) => !x.done).map((x) => ({ id: x.id, kind: x.kind, districtId: x.districtId || null, districtName: x.districtId ? BY_ID[x.districtId]?.name : null, startsAt: x.startsAt })),
  };
}
module.exports = {
  DISTRICTS, BY_ID, QUIZ_SEED, QUIZ_QUESTION_MS, QUIZ_ANSWER_GRACE_MS, QUIZ_FEEDBACK_MS, WEEKLY_WINNER_REWARD, INCOME_IDLE_MS, STARTING_WALLET_MILLI, normalizeIncomeWindows, recordIncomeActivity, recordIncomeOffline, incomeActiveUntil, syncIncomeActivity, mergeQuizSeed, expandQuizBank, compactStateForSave, createState, ensureStateShape, ensurePlayer, ensureSeason, normalize, settlePlayer,
  performAction, claimMission, startQuiz, answerQuiz, claimUnderdog, pendingWeeklyRewardEffects,
  createSquad, inviteSquad, respondSquad, leaveSquad, removeFromSquad, squadChat, squadAlliance,
  finalizeSeason, resetSeason, buildPublicState, buildPublicQuiz, buildQuizPatch, leaderboard, scoreOf, ownedIds,
  dhakaDateStr, dhakaMidnight, is2x, is2xAt, seasonWindow, incomeMilli, treasureDistrictId, war, credit,
  adminControl, buildAdminOverview, auditPlayers, hardIntegrityFlags, securitySweep, divisionWarScores, finalizeDivisionWar, EVENT_LABELS,
};
