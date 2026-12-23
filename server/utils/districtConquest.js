// District Conquest BD — server-authoritative rules engine (2026-12-22).
// Pure state-in/state-out functions: the route persists the whole season
// state as one document with a version CAS, so every action is atomic
// and idempotent, and this file is harness-testable without a database.
// Jela Points are a season-only currency (milli-points internally) and
// never convert to RP/AP/coins. RP prizes stay manual/admin-approved.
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
const SIEGE_PRICE = { 1: 50, 2: 75, 3: 100 };
const DISTRICT_VALUE = { 1: 100, 2: 60, 3: 40 };

const QUIZ_SEED = [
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
].map(([text, options, correctIndex, category], i) => ({ id: `seed_${i + 1}`, text, options, correctIndex, category, active: true }));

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
  return { ownerId: null, lockLevel: 0, shieldType: null, shieldExpiresAt: null, pendingShield: null, shieldCooldownUntil: 0, siegeBy: null, siegeUntil: 0, heldSince: null };
}
function newPlayer(user, now) {
  return {
    id: user.id, name: user.name || user.username || 'Member', username: user.username || '', avatar: user.avatar || '',
    serial: Number(user.userId) || 999999,
    walletMilli: 100000, incomeMilli: 0, bonusMilli: 0, firstPickUsed: false, lastSettleAt: now,
    streak: 0, lastActiveDate: null, streak3Paid: false, streak7Paid: false,
    underdogChoice: null, underdogDiscountPending: false,
    borderTrioPaid: false, holdingPaid: {}, divisionPaid: {},
    quiz: null, quizCorrectTotal: 0, revengeCount: 0, captureCount: 0,
    missions: { date: dhakaDateStr(now), counters: {}, claimed: {} },
    supplyClaimed: {}, squadId: null, championFrame: false,
    lastPaidActionAt: 0, scoreReachedAt: now,
  };
}
function createState(now) {
  const w = seasonWindow(now);
  return {
    season: { id: `season_${w.startsAt}`, name: `Season of ${dhakaDateStr(w.startsAt)}`, startsAt: w.startsAt, freezeAt: w.freezeAt, status: 'active' },
    players: {}, districts: Object.fromEntries(DISTRICTS.map((d) => [d.id, emptyDistrictState()])),
    squads: {}, revengeRights: [], warLog: [], ledger: [], events: [], quizBank: QUIZ_SEED,
    hallOfFame: [], idempotency: {}, treasureClaimedDate: null, treasureOverride: null, flags: [], audit: [],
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
  }
  for (const k of ['revengeRights', 'warLog', 'ledger', 'events', 'hallOfFame', 'flags', 'audit']) {
    if (!Array.isArray(state[k])) state[k] = [];
  }
  if (!Array.isArray(state.quizBank) || !state.quizBank.length) state.quizBank = QUIZ_SEED;
  if (!state.season) state.season = createState(now || Date.now()).season;
  for (const p of Object.values(state.players)) {
    // Income silently never accrues if these are missing/NaN (wholeMinutes
    // becomes NaN) — heal them so settle always works.
    if (!Number.isFinite(p.walletMilli)) p.walletMilli = 100000;
    if (!Number.isFinite(p.incomeMilli)) p.incomeMilli = 0;
    if (!Number.isFinite(p.bonusMilli)) p.bonusMilli = 0;
    if (!Number.isFinite(p.lastSettleAt) || !p.lastSettleAt) p.lastSettleAt = now || Date.now();
    if (!p.holdingPaid) p.holdingPaid = {};
    if (!p.divisionPaid) p.divisionPaid = {};
    if (!p.supplyClaimed) p.supplyClaimed = {};
    if (!p.missions) p.missions = { date: dhakaDateStr(now || Date.now()), counters: {}, claimed: {} };
    if (!p.missions.counters) p.missions.counters = {};
    if (!p.missions.claimed) p.missions.claimed = {};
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
function ensurePlayer(state, user, now) {
  let p = state.players[user.id];
  if (!p) { p = newPlayer(user, now); state.players[user.id] = p; }
  else { p.name = user.name || p.name; p.username = user.username || p.username; p.avatar = user.avatar || p.avatar; if (user.userId) p.serial = Number(user.userId); }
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
  state.ledger.push({ id: uid('led'), userId: player.id, changeMilli, balanceMilli: player.walletMilli, reason, at: now });
  if (state.ledger.length > 5000) state.ledger = state.ledger.slice(-5000);
}
function credit(state, player, points, reason, now, isBonus = true) {
  if (!points) return;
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
function normalize(state, now) {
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
  state.revengeRights = state.revengeRights.filter((r) => !r.used && r.expiresAt > now);
}
function incomeMilliExact(tier, from, to) {
  // Milli-point precision per Dhaka-day segment (2X splits at midnight).
  // Fractional segment minutes count, so crossing midnight never drops
  // the partial minute before it.
  let total = 0; let cursor = from;
  while (cursor < to) {
    const nextMidnight = dhakaMidnight(cursor) + DAY;
    const segEnd = Math.min(to, nextMidnight);
    const minutes = (segEnd - cursor) / 60000;
    if (minutes > 0) total += minutes * RATE_MILLI_PER_MIN[tier] * (is2x(cursor) ? 2 : 1);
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
  if (!Number.isFinite(player.lastSettleAt) || !player.lastSettleAt) player.lastSettleAt = now;
  let gained = 0;
  if (now > player.lastSettleAt) {
    // Exact accrual to `now` (not whole minutes): the first partial
    // minute after a claim counts, and a fractional milli carry means
    // frequent state reads neither lose nor invent income.
    let exact = Number.isFinite(player.settleCarryMilli) ? player.settleCarryMilli : 0;
    for (const id of ownedIds(state, player.id)) {
      const st = state.districts[id];
      const from = Math.max(player.lastSettleAt, st.heldSince || player.lastSettleAt);
      if (from < now) exact += incomeMilliExact(BY_ID[id].tier, from, now);
    }
    gained = Math.floor(exact);
    player.settleCarryMilli = exact - gained;
    player.lastSettleAt = now;
    if (gained > 0) {
      player.incomeMilli += gained;
      ledger(state, player, gained, 'District income', now);
      player.scoreReachedAt = now;
    }
  }
  // 24h holding bonus, Tier 1/2, once per district per season.
  for (const id of ownedIds(state, player.id)) {
    const s = state.districts[id];
    if (BY_ID[id].tier <= 2 && s.heldSince && now - s.heldSince >= DAY && !player.holdingPaid[id]) {
      player.holdingPaid[id] = true;
      credit(state, player, 10, `Holding bonus: ${BY_ID[id].name}`, now);
      war(state, 'holding-bonus', player, null, BY_ID[id], 10, `${player.name} held ${BY_ID[id].name} for 24 hours (+10).`, now);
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
function myRevenge(state, userId, districtId, now) {
  return state.revengeRights.find((r) => r.holderId === userId && r.districtId === districtId && !r.used && r.expiresAt > now) || null;
}
function priceFor(state, player, type, district, s, now) {
  let price = 0;
  if (type === 'claim') price = 30; // empty district always 30, occupied capture 60 (user rule 2026-12-23)
  else if (type === 'capture') price = activeEvent(state, 'border-rush', now) ? 40 : 60;
  else if (type === 'revenge') price = activeEvent(state, 'revenge-hour', now) ? 15 : 30;
  else if (type === 'shield12') price = 20;
  else if (type === 'shield24') price = 40;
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
  if (state.season.status !== 'active') return fail('The season is frozen.');
  const shieldActive = s.shieldExpiresAt && s.shieldExpiresAt > now;
  const siegeMine = s.siegeBy === player.id && s.siegeUntil > now;
  const siegeOther = s.siegeBy && s.siegeBy !== player.id && s.siegeUntil > now;
  if (type === 'claim') {
    if (s.ownerId) return fail('This district already has an owner.');
    if (player.firstPickUsed && ownedIds(state, player.id).length > 0 && !bordersMine(state, player.id, district)) return fail('Must border your district.');
    return ok();
  }
  if (type === 'capture' || type === 'revenge') {
    if (!s.ownerId) return fail('This district is empty. Claim it instead.');
    if (s.ownerId === player.id) return fail('You already own this district.');
    if (sameSquad(state, player.id, s.ownerId)) return fail('Squad members cannot attack each other.');
    if (type === 'revenge' && !myRevenge(state, player.id, district.id, now)) return fail('No active revenge right on this district.');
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
  normalize(state, now);
  settlePlayer(state, player, now);
  if (now - (player.lastPaidActionAt || 0) < 400) throw { status: 429, error: 'Too fast. Please wait a moment.' };
  const check = validate(state, player, type, district, now);
  if (!check.enabled) throw { status: 400, error: check.reason };
  const price = check.price;
  if (player.walletMilli < price * 1000) throw { status: 400, error: `Not enough Jela Points. Need ${price}, you have ${Math.floor(player.walletMilli / 1000)}. Earn more from the Daily Quiz, Missions, or district income.` };
  const s = state.districts[districtId];
  const effects = [];
  const defender = s.ownerId ? state.players[s.ownerId] : null;
  if (defender && defender.id !== player.id) settlePlayer(state, defender, now);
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
    if (defender) {
      state.revengeRights.push({ id: uid('rev'), districtId, holderId: defender.id, expiresAt: now + DAY, used: false });
      effects.push({ kind: 'notify', userId: defender.id, message: `${player.name} took ${district.name} from you. Revenge is open for 24 hours (30 points).` });
      effects.push({ kind: 'push', userId: defender.id, title: 'District lost', message: `${district.name} was captured. Revenge window is open for 24 hours.` });
    }
    if (type === 'revenge') {
      const right = myRevenge(state, player.id, districtId, now);
      if (right) right.used = true;
      player.revengeCount += 1;
    }
    s.ownerId = player.id; s.lockLevel = 0; s.shieldType = null; s.shieldExpiresAt = null; s.pendingShield = null;
    s.siegeBy = null; s.siegeUntil = 0; s.heldSince = now;
    if (type !== 'claim') { player.captureCount += 1; missionCounter(state, player, 'captures', now); if (squad) squad.rosterLocked = true; }
    message = type === 'claim' ? `${district.name} claimed.` : type === 'revenge' ? `Revenge complete. ${district.name} is yours again.` : `${district.name} captured.`;
    war(state, type, player, defender, district, price,
      type === 'claim' ? `${player.name} claimed ${district.name}${wasFirst ? ' (first pick)' : ''}.`
        : type === 'revenge' ? `${player.name} took revenge and reclaimed ${district.name}.`
          : `${player.name} captured ${district.name}${defender ? ` from ${defender.name}` : ''}.`, now);
    effects.push({ kind: 'shout', userId: player.id, message: `District Conquest BD: ${player.name} ${type === 'claim' ? 'claimed' : type === 'revenge' ? 'reclaimed' : 'captured'} ${district.name} (${district.division})!` });
    // Treasure district daily bonus
    if (treasureDistrictId(state, now) === districtId && state.treasureClaimedDate !== dhakaDateStr(now)) {
      state.treasureClaimedDate = dhakaDateStr(now);
      credit(state, player, 30, `Treasure district: ${district.name}`, now);
      message += ' Treasure bonus +30!';
      war(state, 'treasure', player, null, district, 30, `${player.name} found the treasure in ${district.name} (+30).`, now);
    }
    checkBorderTrio(state, player, now);
    checkDivisionBonus(state, player, district, now, effects);
  }
  // Supply Drop flash event: first action during window pays +25 once.
  const supply = activeEvent(state, 'supply-drop', now);
  if (supply && !player.supplyClaimed[supply.id]) {
    player.supplyClaimed[supply.id] = true;
    credit(state, player, 25, 'Supply Drop', now);
    message += ' Supply Drop +25!';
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
  const today = dhakaDateStr(now);
  if (player.quiz && player.quiz.date === today) return player.quiz;
  const bank = state.quizBank.filter((q) => q.active !== false);
  if (bank.length < 10) throw { status: 400, error: 'Quiz question bank is not ready yet.' };
  const seed = hashStr(`${state.season.id}|${today}|${player.id}`);
  const shuffled = [...bank].sort((a, b) => hashStr(seed + a.id) - hashStr(seed + b.id));
  player.quiz = {
    date: today, questionIds: shuffled.slice(0, 10).map((q) => q.id), answers: [],
    correct: 0, earned: 0, startedAt: now, questionStartedAt: now, finished: false,
  };
  return player.quiz;
}
function answerQuiz(state, player, optionIndex, now) {
  const quiz = startQuiz(state, player, now);
  if (quiz.finished) throw { status: 400, error: 'Today\'s quiz is already finished.' };
  const qid = quiz.questionIds[quiz.answers.length];
  const question = state.quizBank.find((q) => q.id === qid);
  if (!question) throw { status: 400, error: 'Quiz question missing.' };
  const timedOut = now - quiz.questionStartedAt > 35000;
  const correct = !timedOut && Number(optionIndex) === question.correctIndex;
  let earned = 0;
  if (correct) {
    earned = is2x(now) ? 20 : 10;
    quiz.correct += 1; quiz.earned += earned; player.quizCorrectTotal += 1;
    credit(state, player, earned, 'Daily quiz', now);
    missionCounter(state, player, 'quizCorrect', now);
  }
  quiz.answers.push({ qid, optionIndex: Number(optionIndex), correct, timedOut, at: now });
  quiz.questionStartedAt = now;
  if (quiz.answers.length >= quiz.questionIds.length) quiz.finished = true;
  markActive(state, player, now);
  missionCounter(state, player, 'actions', now);
  return { ok: true, correct, timedOut, earned, finished: quiz.finished, message: timedOut ? 'Time up for that question.' : correct ? `Correct! +${earned} Jela Points.` : 'Wrong answer.', effects: [] };
}
function claimUnderdog(state, player, choice, now) {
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
function finalizeSeason(state, now) {
  for (const p of Object.values(state.players)) settlePlayer(state, p, Math.min(now, state.season.freezeAt));
  const rows = leaderboard(state);
  const champion = rows[0] || null;
  const mostDistricts = [...rows].sort((a, b) => b.districts - a.districts)[0] || null;
  const quizMaster = [...Object.values(state.players)].sort((a, b) => b.quizCorrectTotal - a.quizCorrectTotal)[0] || null;
  const bestRevenge = [...Object.values(state.players)].sort((a, b) => b.revengeCount - a.revengeCount)[0] || null;
  const squadRows = Object.values(state.squads).map((s) => ({
    squad: s, score: s.memberIds.reduce((sum, id) => sum + (state.players[id] ? scoreOf(state, state.players[id]) : 0), 0),
  })).sort((a, b) => b.score - a.score);
  const entry = {
    seasonName: state.season.name, at: now,
    championId: champion ? champion.player.id : null, championName: champion ? champion.player.name : null,
    score: champion ? champion.score : 0,
    mostDistrictsName: mostDistricts ? mostDistricts.player.name : null,
    bestSquadName: squadRows[0] ? squadRows[0].squad.name : null,
    quizMasterName: quizMaster && quizMaster.quizCorrectTotal > 0 ? quizMaster.name : null,
    bestRevengeName: bestRevenge && bestRevenge.revengeCount > 0 ? bestRevenge.name : null,
    prizeNote: 'RP prizes are given manually by Admin.',
  };
  state.hallOfFame.unshift(entry);
  const effects = [];
  if (champion) {
    champion.player.championFrame = true;
    effects.push({ kind: 'champion-badge', userId: champion.player.id });
    effects.push({ kind: 'notify', userId: champion.player.id, message: `You are the District Conquest BD champion of ${state.season.name}! RP prize will be given manually by Admin.` });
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
  fresh.hallOfFame = state.hallOfFame;
  fresh.quizBank = state.quizBank;
  fresh.championFrames = championFrames;
  Object.assign(state, fresh);
  war(state, 'season', null, null, null, 0, `${state.season.name} has started. Empty districts claim for 30 points, occupied capture is 60.`, now);
  return { effects };
}
// Auto-rollover when the freeze time passes; safe to call on every load.
function ensureSeason(state, now) {
  ensureStateShape(state, now);
  normalize(state, now);
  if (state.season.status === 'active' && now >= state.season.freezeAt) {
    return resetSeason(state, now, false);
  }
  return { effects: [] };
}
// ── Public view ─────────────────────────────────────────────────────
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
      championFrame: !!r.player.championFrame,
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
  const quizToday = me.quiz && me.quiz.date === dhakaDateStr(now) ? me.quiz : null;
  const currentQuestion = quizToday && !quizToday.finished
    ? state.quizBank.find((q) => q.id === quizToday.questionIds[quizToday.answers.length]) : null;
  const rateMilliPerMin = ownedIds(state, meId).reduce((sum, id) => sum + RATE_MILLI_PER_MIN[BY_ID[id].tier], 0) * (is2x(now) ? 2 : 1);
  const incomePerHour = rateMilliPerMin * 60 / 1000;
  // Income accrues in milli-points (Tier 3 = +0.05/min, so the integer
  // balance only ticks +1 every 20 min). Expose the exact fractional
  // balance + next-point ETA so players can SEE income adding.
  const milliToNextPoint = 1000 - (Math.abs(me.walletMilli) % 1000);
  const nextPointAt = rateMilliPerMin > 0
    ? now + Math.ceil((milliToNextPoint / rateMilliPerMin) * 60000)
    : null;
  return {
    serverNow: now,
    season: {
      ...state.season, is2x: is2x(now),
      phase: now >= state.season.freezeAt - DAY ? 'Final Push' : is2x(now) ? '2X Event' : 'Active',
      finalPush: now >= state.season.freezeAt - DAY,
      underdogOpen: now >= state.season.startsAt + 48 * 3600000,
    },
    me: {
      id: me.id, name: me.name, username: me.username, avatar: me.avatar,
      walletMilli: me.walletMilli, walletPoints: Math.floor(me.walletMilli / 1000),
      walletPointsExact: Math.round(me.walletMilli) / 1000,
      incomePerMinute: rateMilliPerMin / 1000,
      incomePerHour: Math.round(incomePerHour * 10) / 10,
      incomeEarnedPoints: Math.round(me.incomeMilli) / 1000,
      nextPointAt,
      score: myRow ? myRow.score : 0, rank: myRow ? myRow.rank : null,
      districts: ownedIds(state, meId), firstPickUsed: me.firstPickUsed, streak: me.streak,
      underdog: { eligible: now >= state.season.startsAt + 48 * 3600000 && !me.underdogChoice && (!myRow || myRow.rank > 10), choice: me.underdogChoice, discountPending: me.underdogDiscountPending },
      squadId: me.squadId, canManage, championFrame: !!me.championFrame,
    },
    districts: DISTRICTS.map((d) => {
      const s = state.districts[d.id];
      const owner = s.ownerId ? state.players[s.ownerId] : null;
      const revenge = myRevenge(state, meId, d.id, now);
      return {
        id: d.id, name: d.name, division: d.division, tier: d.tier, neighbors: d.neighbors, centroid: d.centroid,
        ownerId: s.ownerId, ownerName: owner ? owner.name : null, ownerAvatar: owner ? owner.avatar : null,
        lockLevel: s.lockLevel,
        shield: s.shieldExpiresAt && s.shieldExpiresAt > now && ['12h', '24h'].includes(s.shieldType) ? { type: s.shieldType, expiresAt: s.shieldExpiresAt } : null,
        pendingShield: s.pendingShield || null,
        shieldCooldownUntil: s.shieldCooldownUntil || 0,
        siege: s.siegeUntil > now ? { byId: s.siegeBy, byName: state.players[s.siegeBy] ? state.players[s.siegeBy].name : '', until: s.siegeUntil } : null,
        heldSince: s.heldSince, treasure: d.id === treasureId,
        myRevengeExpiresAt: revenge ? revenge.expiresAt : null,
        actions: actionsFor(state, me, d, now),
      };
    }),
    players, squads, mySquad, divisions,
    warLog: [...state.warLog].slice(-120).reverse(),
    events: state.events.filter((e) => e.endsAt > now).map((e) => ({ ...e, active: e.startsAt <= now && now < e.endsAt })),
    treasure: { districtId: treasureId, districtName: BY_ID[treasureId].name, bonus: 30, claimed: state.treasureClaimedDate === dhakaDateStr(now) },
    quiz: {
      date: dhakaDateStr(now), attempted: !!quizToday, finished: !!(quizToday && quizToday.finished),
      correct: quizToday ? quizToday.correct : 0, total: 10, earned: quizToday ? quizToday.earned : 0,
      currentIndex: quizToday ? quizToday.answers.length : 0,
      question: currentQuestion ? { id: currentQuestion.id, text: currentQuestion.text, options: currentQuestion.options, category: currentQuestion.category } : null,
      deadlineAt: quizToday && !quizToday.finished ? quizToday.questionStartedAt + 30000 : null,
    },
    missions: missionsFor(me, now),
    hallOfFame: state.hallOfFame.slice(0, 10),
    prizeNote: 'Season RP prizes are given manually by Admin after the freeze. Jela Points never convert to RP/AP/coins.',
    ledger: state.ledger.filter((l) => l.userId === meId).slice(-30).reverse(),
  };
}
module.exports = {
  DISTRICTS, BY_ID, createState, ensureStateShape, ensurePlayer, ensureSeason, normalize, settlePlayer,
  performAction, claimMission, startQuiz, answerQuiz, claimUnderdog,
  createSquad, inviteSquad, respondSquad, leaveSquad, removeFromSquad, squadChat, squadAlliance,
  finalizeSeason, resetSeason, buildPublicState, leaderboard, scoreOf, ownedIds,
  dhakaDateStr, dhakaMidnight, is2x, seasonWindow, incomeMilli, treasureDistrictId, war, credit,
};
