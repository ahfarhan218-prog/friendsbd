// Special Day auto-wish harness (2026-12-16). No DB needed: in-memory
// fake models are injected via utils/specialDays.__setModels (same
// pattern as pushScheduler). Run (JWT_SECRET only satisfies the auth
// middleware import; no real secret is used):
//   JWT_SECRET=harness-only node server/scripts/specialDays.harness.js
// Covers: catalog integrity, Asia/Dhaka date matching (00:00/23:59/next
// day), approx ranges, mourning vs wish text, channel toggles, atomic
// claim dedupe (sequential + concurrent + stale + failure-retry),
// deterministic-id idempotency, recipient filtering, admin-only writes
// and PATCH validation, banner hide/no-gap logic.
'use strict';
const assert = require('assert');
const path = require('path');

const sd = require(path.join(__dirname, '..', 'utils', 'specialDays'));

// ── In-memory fake model ───────────────────────────────────────────────
function getPath(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, p, v) {
  const parts = p.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = v;
}
function unsetPath(obj, p) {
  const parts = p.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { if (!o) return; o = o[parts[i]]; }
  if (o) delete o[parts[parts.length - 1]];
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') { if (!cond.some((f) => matches(doc, f))) return false; continue; }
    const val = getPath(doc, k);
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('$exists' in cond && (val !== undefined) !== cond.$exists) return false;
      if ('$lt' in cond && !(val < cond.$lt)) return false;
      if ('$ne' in cond && val === cond.$ne) return false;
    } else if (val !== cond) return false;
  }
  return true;
}
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function thenable(value) {
  return {
    lean: () => Promise.resolve(clone(value)),
    select: () => Promise.resolve(clone(value)),
    then: (res, rej) => Promise.resolve(clone(value)).then(res, rej),
    catch: (rej) => Promise.resolve(clone(value)).catch(rej),
  };
}
function makeModel(seedDocs) {
  const docs = (seedDocs || []).map(clone);
  const model = {
    _docs: docs,
    _failUpdateOne: 0,
    findOne(filter) { return thenable(docs.find((d) => matches(d, filter)) || null); },
    find(filter) {
      const found = docs.filter((d) => matches(d, filter));
      return { lean: () => ({ select: () => Promise.resolve(clone(found)), then: (r, j) => Promise.resolve(clone(found)).then(r, j) }) };
    },
    // Mutation happens synchronously (before any await) so concurrent
    // claim calls in Promise.all behave like Mongo's atomic update.
    findOneAndUpdate(filter, update, opts = {}) {
      let doc = docs.find((d) => matches(d, filter));
      let inserted = false;
      if (!doc) {
        if (!opts.upsert) return thenable(null);
        doc = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && (v === null || typeof v !== 'object')) setPath(doc, k, v);
        }
        docs.push(doc);
        inserted = true;
      }
      if (inserted && update.$setOnInsert) {
        for (const [k, v] of Object.entries(update.$setOnInsert)) setPath(doc, k, clone(v));
      }
      if (update.$set) for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, clone(v));
      if (update.$unset) for (const k of Object.keys(update.$unset)) unsetPath(doc, k);
      return thenable(doc);
    },
    updateOne(filter, update, opts = {}) {
      if (model._failUpdateOne > 0) { model._failUpdateOne -= 1; return Promise.reject(new Error('fake updateOne failure')); }
      let doc = docs.find((d) => matches(d, filter));
      if (!doc) {
        if (!opts.upsert) return Promise.resolve({ upsertedCount: 0, modifiedCount: 0 });
        doc = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (!k.startsWith('$') && (v === null || typeof v !== 'object')) setPath(doc, k, v);
        }
        if (update.$setOnInsert) for (const [k, v] of Object.entries(update.$setOnInsert)) setPath(doc, k, clone(v));
        if (update.$set) for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, clone(v));
        docs.push(doc);
        return Promise.resolve({ upsertedCount: 1, modifiedCount: 0 });
      }
      let modified = 0;
      if (update.$set) { for (const [k, v] of Object.entries(update.$set)) setPath(doc, k, clone(v)); modified = 1; }
      if (update.$unset) { for (const k of Object.keys(update.$unset)) unsetPath(doc, k); modified = 1; }
      return Promise.resolve({ upsertedCount: 0, modifiedCount: modified });
    },
  };
  return model;
}

function freshFakes() {
  const fakes = {
    SiteConfig: makeModel([{ id: 'site' }]),
    User: makeModel([
      { id: 'admin_user', name: 'System Admin', username: 'admin', avatar: 'a.png', role: 'admin' },
      { id: 'u1', name: 'One', username: 'one', role: 'user' },
      { id: 'u2', name: 'Two', username: 'two', role: 'user', prefs: { massAnnouncements: false } },
      { id: 'u3', name: 'Banned', username: 'banned', role: 'user', isBanned: true },
      { id: 'bot_chatgirl', name: 'Chatgirl', username: 'chatgirl', role: 'user', isBot: true },
      { id: 'u4', name: 'Pending', username: 'pending', role: 'user', approvalStatus: 'pending-approval' },
      { id: 'u5', name: 'Five', username: 'five', role: 'user' },
    ]),
    Shout: makeModel([]),
    Notification: makeModel([]),
  };
  sd.__setModels(fakes);
  return fakes;
}

// Dhaka wall-clock -> epoch ms (Dhaka is UTC+6, no DST).
const dhaka = (dateStr, hhmm = '12:00') => Date.parse(`${dateStr}T${hhmm}:00+06:00`);

let passed = 0;
function ok(cond, label) { assert(cond, label); passed += 1; console.log(`  ✓ ${label}`); }

(async () => {
  console.log('Catalog');
  ok(sd.SPECIAL_DAYS.length === 26, 'exactly 26 days');
  ok(new Set(sd.SPECIAL_DAYS.map((d) => d.id)).size === 26, 'unique ids');
  ok(sd.SPECIAL_DAYS.every((d) => d.title && d.bn && d.message && d.kicker && d.category), 'every day has kicker/title/bn/message/category');
  const victory = sd.DAY_BY_ID.get('victory-day');
  ok(victory.month === 12 && victory.day === 16 && !victory.mourning, 'Victory Day = 16 Dec, celebratory');
  const indep = sd.DAY_BY_ID.get('independence-day');
  ok(indep.month === 3 && indep.day === 26, 'Independence Day = 26 Mar (not 16 Dec)');
  const mourning = sd.SPECIAL_DAYS.filter((d) => d.mourning).map((d) => d.id).sort();
  ok(JSON.stringify(mourning) === JSON.stringify(['ashura', 'genocide-day', 'historic-7-march', 'july-uprising-day', 'martyred-intellectuals-day', 'national-mourning-day', 'shaheed-dibosh']), `mourning set = ${mourning.join(',')}`);
  ok(sd.SPECIAL_DAYS.filter((d) => d.approx).every((d) => sd.isValidDateString(d.start) && sd.isValidDateString(d.end) && d.end >= d.start), 'approx days have valid start/end');
  ok(sd.SPECIAL_DAYS.filter((d) => !d.approx).every((d) => d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= 31), 'fixed days have valid month/day');
  for (const id of ['shaheed-dibosh', 'independence-day', 'pohela-boishakh', 'may-day', 'ramadan-start', 'eid-ul-fitr', 'eid-ul-adha', 'durga-puja', 'national-mourning-day', 'christmas', 'new-year']) {
    ok(sd.DAY_BY_ID.has(id), `has ${id}`);
  }

  console.log('Dhaka date matching');
  ok(sd.dhakaDate(dhaka('2026-12-16', '00:00')) === '2026-12-16', 'Dhaka 00:00 on 16 Dec');
  ok(sd.dhakaDate(dhaka('2026-12-16', '23:59')) === '2026-12-16', 'Dhaka 23:59 still 16 Dec');
  ok(sd.dhakaDate(dhaka('2026-12-17', '00:00')) === '2026-12-17', 'Dhaka next-day 00:00 rolls over');
  ok(sd.dhakaDate(Date.parse('2026-12-15T18:30:00Z')) === '2026-12-16', 'UTC evening = next Dhaka day (TZ, not server local)');
  const atStart = sd.activeDays(dhaka('2026-12-16', '00:00'));
  ok(atStart.length === 1 && atStart[0].id === 'victory-day', 'banner active at 00:00 on Victory Day (deploy-that-day seed logic)');
  ok(sd.activeDays(dhaka('2026-12-16', '23:59')).length === 1, 'banner still active at 23:59');
  ok(sd.activeDays(dhaka('2026-12-17', '00:00')).length === 0, 'auto-hide next day — no active day, layout collapses');
  ok(sd.activeDays(dhaka('2027-12-16', '10:00'))[0].id === 'victory-day', 'fixed day recurs next year');
  ok(sd.activeDays(dhaka('2026-12-25', '10:00'))[0].id === 'christmas', 'Christmas 25 Dec 2026');

  console.log('Approx ranges + next occurrence');
  const eid = sd.effectiveDay(sd.DAY_BY_ID.get('eid-ul-fitr'));
  ok(!!sd.occurrenceFor(eid, '2027-03-20') && !!sd.occurrenceFor(eid, '2027-03-22'), 'Eid range covers start..end');
  ok(sd.occurrenceFor(eid, '2027-03-20').start === sd.occurrenceFor(eid, '2027-03-22').start, 'same occurrence key across range (one wish, banner all range)');
  ok(!sd.occurrenceFor(eid, '2027-03-23'), 'Eid range ends');
  ok(sd.nextOccurrence(eid, '2027-03-23') === null, 'passed approx date => needs admin update (fail-safe, no guessed wish)');
  const durga = sd.effectiveDay(sd.DAY_BY_ID.get('durga-puja'));
  ok(sd.occurrenceFor(durga, '2027-10-09') && !sd.occurrenceFor(durga, '2027-10-10'), 'Durga Puja multi-day range');
  const adjusted = sd.effectiveDay(sd.DAY_BY_ID.get('eid-ul-fitr'), { start: '2027-03-10', end: '2027-03-12' });
  ok(!!sd.occurrenceFor(adjusted, '2027-03-10') && !sd.occurrenceFor(adjusted, '2027-03-20'), 'admin lunar date adjust moves occurrence');

  console.log('Overrides: enabled / message / channels');
  ok(sd.activeDays(dhaka('2026-12-16'), { 'victory-day': { enabled: false } }).length === 0, 'per-day off => no banner/send');
  const custom = sd.activeDays(dhaka('2026-12-16'), { 'victory-day': { message: 'Custom wish', channels: { banner: false } } })[0];
  ok(custom.message === 'Custom wish' && custom.channels.banner === false && custom.channels.notification === true, 'message edit + channel toggle merge with defaults');

  console.log('Mourning vs wish');
  const mourningDay = sd.activeDays(dhaka('2027-08-15'))[0];
  ok(mourningDay.id === 'national-mourning-day' && mourningDay.mourning, '15 Aug is mourning');
  ok(/respect/i.test(sd.wishText(mourningDay)) && !/happy/i.test(sd.wishText(mourningDay)), 'mourning text is respect, not celebratory');
  ok(/Happy Victory Day/.test(sd.wishText(sd.activeDays(dhaka('2026-12-16'))[0])), 'Victory Day text is a wish');

  console.log('Runner dedupe + recipients');
  let fakes = freshFakes();
  const now = dhaka('2026-12-16', '09:00');
  let r = await sd.runDueSpecialDays(now);
  ok(r.sent.length === 2, 'first run sends notification + shout');
  // Eligible: admin_user, u1, u5 (u2 opted out, u3 banned, bot, u4 pending)
  ok(fakes.Notification._docs.length === 3, `notification to all eligible members only (${fakes.Notification._docs.length}/3)`);
  ok(fakes.Notification._docs.every((n) => n.senderName === 'FriendsBD' && n.type === 'SYSTEM' && /Victory/.test(n.message)), 'notification sender FriendsBD with wish text');
  ok(fakes.Shout._docs.length === 1 && fakes.Shout._docs[0].user === 'FriendsBD' && fakes.Shout._docs[0].isOfficial === true && fakes.Shout._docs[0].userId === 'admin_user', 'one official shout, displayed FriendsBD, authored by admin_user');
  r = await sd.runDueSpecialDays(now + 60000);
  ok(r.sent.length === 0 && fakes.Shout._docs.length === 1 && fakes.Notification._docs.length === 3, 'second run (interval) sends nothing again');
  const concurrent = await Promise.all([sd.runDueSpecialDays(now), sd.runDueSpecialDays(now), sd.runDueSpecialDays(now)]);
  ok(concurrent.every((c) => c.sent.length === 0) && fakes.Shout._docs.length === 1, 'concurrent runs cannot double-send');

  // Deterministic-id idempotency even if claims were lost: mark one read,
  // wipe claims, re-run — no duplicates, read state preserved.
  fakes.Notification._docs[0].isRead = true;
  fakes.SiteConfig._docs[0].specialDayClaims = {};
  r = await sd.runDueSpecialDays(now + 120000);
  ok(fakes.Notification._docs.length === 3 && fakes.Shout._docs.length === 1, 'claim loss + retry: deterministic ids prevent duplicates');
  ok(fakes.Notification._docs[0].isRead === true, 'retry never flips a read notification back to unread');

  console.log('Concurrent first claim (fresh DB)');
  fakes = freshFakes();
  const race = await Promise.all([sd.runDueSpecialDays(now), sd.runDueSpecialDays(now), sd.runDueSpecialDays(now)]);
  ok(race.reduce((a, c) => a + c.sent.length, 0) === 2 && fakes.Shout._docs.length === 1 && fakes.Notification._docs.length === 3, 'three racing first runs send exactly once');

  console.log('Channel toggles in runner');
  fakes = freshFakes();
  fakes.SiteConfig._docs[0].specialDayOverrides = { 'victory-day': { channels: { shout: false, banner: false } } };
  r = await sd.runDueSpecialDays(now);
  ok(fakes.Notification._docs.length === 3 && fakes.Shout._docs.length === 0, 'shout off => notification only');
  const bannerDays = sd.activeDays(now, fakes.SiteConfig._docs[0].specialDayOverrides).filter((a) => a.channels.banner);
  ok(bannerDays.length === 0, 'banner off => no banner payload (layout collapses)');
  fakes.SiteConfig._docs[0].specialDayOverrides = { 'victory-day': { channels: { shout: true } } };
  r = await sd.runDueSpecialDays(now + 60000);
  ok(fakes.Shout._docs.length === 1 && fakes.Notification._docs.length === 3, 'turning shout on mid-day sends shout, does not resend notification');

  console.log('Disabled day + non-special day');
  fakes = freshFakes();
  fakes.SiteConfig._docs[0].specialDayOverrides = { 'victory-day': { enabled: false } };
  r = await sd.runDueSpecialDays(now);
  ok(r.sent.length === 0 && fakes.Shout._docs.length === 0, 'disabled day sends nothing');
  fakes.SiteConfig._docs[0].specialDayOverrides = {};
  r = await sd.runDueSpecialDays(now + 60000);
  ok(r.sent.length === 2, 'enabling mid-day sends that day');
  fakes = freshFakes();
  r = await sd.runDueSpecialDays(dhaka('2026-12-17'));
  ok(r.active.length === 0 && r.sent.length === 0, 'non-special day is a no-op');

  console.log('Multi-day occurrence sends once');
  fakes = freshFakes();
  await sd.runDueSpecialDays(dhaka('2027-03-21', '10:00')); // Eid day 2 (deploy mid-range)
  ok(fakes.Shout._docs.length === 1 && fakes.Notification._docs.length === 3, 'deploying mid-Eid still sends that day');
  await sd.runDueSpecialDays(dhaka('2027-03-22', '10:00'));
  ok(fakes.Shout._docs.length === 1 && fakes.Notification._docs.length === 3, 'next Eid day: banner only, no second wish');

  console.log('Claim stale + failure retry');
  fakes = freshFakes();
  const key = sd.claimKey('victory-day', '2026-12-16', 'shout');
  ok(await sd.claimChannel(key, now) === true, 'first claim wins');
  ok(await sd.claimChannel(key, now + 1000) === false, 'fresh claim blocks others');
  ok(await sd.claimChannel(key, now + sd.CLAIM_STALE_MS + 1000) === true, 'stale claim (dead process) can be reclaimed');
  await sd.finishClaim(key, {}, now);
  ok(await sd.claimChannel(key, now + sd.CLAIM_STALE_MS * 10) === false, 'done claim never reclaimed');

  fakes = freshFakes();
  fakes.Notification._failUpdateOne = 1;
  r = await sd.runDueSpecialDays(now);
  ok(r.errors.length >= 1, 'send failure is reported, not hidden');
  r = await sd.runDueSpecialDays(now + 60000);
  ok(fakes.Notification._docs.length === 3 && fakes.Shout._docs.length === 1, 'failed channel retries next run and completes (no duplicates)');

  console.log('Banner hide / no-gap (client logic)');
  const fs = require('fs');
  const bannerSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'components', 'SpecialDayBanner.tsx'), 'utf8');
  const svcSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'specialDays.ts'), 'utf8');
  ok(/if \(visible\.length === 0\) return null/.test(bannerSrc), 'banner renders null when nothing visible (no empty gap)');
  ok(/d\.date === todayDhaka/.test(svcSrc), 'stale payload from yesterday never shows');
  ok(/60000/.test(bannerSrc) && /visibilitychange/.test(bannerSrc), 're-checks every minute + on focus (midnight auto-hide)');
  ok(!/dangerouslySetInnerHTML/.test(bannerSrc), 'no dangerouslySetInnerHTML with admin text');
  const payload = sd.bannerPayload(sd.activeDays(now)[0]);
  ok(payload.date === '2026-12-16' && payload.id === 'victory-day' && !('channels' in payload), 'banner payload is public-fields only');

  console.log('Admin-only writes + PATCH validation');
  const router = require(path.join(__dirname, '..', 'routes', 'specialDays'));
  const layers = router.stack.filter((l) => l.route);
  const routeInfo = layers.map((l) => ({
    path: l.route.path,
    methods: Object.keys(l.route.methods),
    handlers: l.route.stack.map((s) => s.handle.name),
  }));
  const todayRoute = routeInfo.find((x) => x.path === '/today');
  ok(todayRoute && todayRoute.methods.includes('get') && todayRoute.handlers.length === 1, 'GET /today is public (banner)');
  for (const [p, m] of [['/', 'get'], ['/:id', 'patch'], ['/run', 'post']]) {
    const info = routeInfo.find((x) => x.path === p && x.methods.includes(m));
    ok(info && info.handlers.includes('authenticateToken') && info.handlers.includes('requireAdmin'), `${m.toUpperCase()} ${p} requires auth + admin`);
  }

  // requireAdmin functional check (DB role, not JWT claim).
  const User = require(path.join(__dirname, '..', 'models', 'User'));
  const AdminLog = require(path.join(__dirname, '..', 'models', 'AdminLog'));
  const SiteConfig = require(path.join(__dirname, '..', 'models', 'SiteConfig'));
  const roles = { a1: 'admin', m1: 'moderator', u1: 'user' };
  User.findOne = (filter) => thenable(roles[filter.id] ? { id: filter.id, role: roles[filter.id], name: filter.id } : null);
  AdminLog.create = async () => ({});
  const { requireAdmin } = require(path.join(__dirname, '..', 'middleware', 'admin'));
  const callAdmin = (id) => new Promise((resolve) => {
    const req = { user: { id, role: 'admin' } }; // JWT claims admin for everyone
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { resolve(this.statusCode); } };
    requireAdmin(req, res, () => resolve(200));
  });
  ok(await callAdmin('a1') === 200, 'DB admin passes');
  ok(await callAdmin('m1') === 403, 'moderator blocked even with admin JWT claim');
  ok(await callAdmin('u1') === 403, 'member blocked');

  // PATCH handler validation against the fake SiteConfig store.
  fakes = freshFakes();
  SiteConfig.findOne = fakes.SiteConfig.findOne;
  SiteConfig.findOneAndUpdate = fakes.SiteConfig.findOneAndUpdate;
  const patchLayer = layers.find((l) => l.route.path === '/:id' && l.route.methods.patch);
  const patchHandler = patchLayer.route.stack[patchLayer.route.stack.length - 1].handle;
  const callPatch = (id, body) => new Promise((resolve) => {
    const req = { params: { id }, body, user: { id: 'a1' }, adminUser: { id: 'a1', name: 'Admin' } };
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; resolve(this); } };
    patchHandler(req, res);
  });
  ok((await callPatch('nope', { enabled: false })).statusCode === 404, 'unknown day 404');
  ok((await callPatch('victory-day', { start: '2026-12-17' })).statusCode === 400, 'fixed day date adjust rejected');
  ok((await callPatch('eid-ul-fitr', { start: 'not-a-date' })).statusCode === 400, 'invalid lunar date rejected');
  ok((await callPatch('eid-ul-fitr', { start: '2027-03-12', end: '2027-03-10' })).statusCode === 400, 'end before start rejected');
  ok((await callPatch('eid-ul-fitr', { channels: { shout: 'yes' } })).statusCode === 400, 'non-boolean channel rejected');
  ok((await callPatch('eid-ul-fitr', { message: '   ' })).statusCode === 400, 'empty message rejected');
  const good = await callPatch('eid-ul-fitr', { start: '2027-03-10', end: '2027-03-12', message: 'Eid Mubarak everyone!' });
  ok(good.statusCode === 200 && good.body.day.start === '2027-03-10' && good.body.day.message === 'Eid Mubarak everyone!', 'valid lunar adjust + message edit saved');
  ok(fakes.SiteConfig._docs[0].specialDayOverrides['eid-ul-fitr'].start === '2027-03-10', 'override persisted on SiteConfig');
  const reset = await callPatch('eid-ul-fitr', { reset: true });
  ok(reset.statusCode === 200 && !fakes.SiteConfig._docs[0].specialDayOverrides['eid-ul-fitr'], 'reset clears override');

  console.log(`\nAll ${passed} checks passed.`);
})().catch((err) => { console.error('\nHARNESS FAILED:', err); process.exit(1); });
