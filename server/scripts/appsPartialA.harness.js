// Apps partial fixes Group A harness (2026-12-23): Marketplace atomic
// delivery, Staff Panel T-STAFF gate, Quiz lifeline written-only time,
// Conference users auth header, Rooms unwrap/decorate.
// Unit checks on exported pure helpers + static assertions on wiring.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-not-a-real-secret';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };
const idx = (s, sub) => s.indexOf(sub);

// ── 1 Marketplace ────────────────────────────────────────────────────
const mkt = require('../routes/marketplace');
ok('inventory type badge/collectible kept', mkt.inventoryTypeFor('badge') === 'badge' && mkt.inventoryTypeFor('collectible') === 'collectible');
ok('inventory type service->item receipt', mkt.inventoryTypeFor('service') === 'item' && mkt.inventoryTypeFor('item') === 'item' && mkt.inventoryTypeFor(undefined) === 'item');
ok('receipt id deterministic per listing', mkt.inventoryReceiptId('mkt_1') === 'inv_mkt_mkt_1');
const mktSrc = read('server/routes/marketplace.js');
const buy = mktSrc.slice(idx(mktSrc, "/:id/buy"));
ok('seller checked before claim/debit', idx(buy, 'sellerBefore') > -1 && idx(buy, 'sellerBefore') < idx(buy, 'Atomically claim') && idx(buy, 'Atomically claim') < idx(buy, 'Conditional atomic debit'));
ok('seller re-checked after claim before debit', idx(buy, 'Re-check seller') > idx(buy, 'Atomically claim') && idx(buy, 'Re-check seller') < idx(buy, 'Conditional atomic debit'));
ok('own-item + currency rejected pre-debit', idx(buy, 'Cannot buy your own item') < idx(buy, 'Conditional atomic debit') && idx(buy, 'Invalid listing currency') < idx(buy, 'Conditional atomic debit'));
ok('inventory delivery after debit, before seller credit', idx(buy, 'Deliver the Inventory receipt') > idx(buy, 'Conditional atomic debit') && idx(buy, 'Deliver the Inventory receipt') < idx(buy, 'Credit the seller'));
ok('receipt upsert setOnInsert (no stacking)', buy.includes('$setOnInsert') && buy.includes('inventoryReceiptId(claimed.id)'));
ok('compensation refund+relist+receipt removal+clawback', buy.includes('compensate') && buy.includes('findOneAndDelete({ id: inventoryReceiptId(claimed.id)') && buy.includes('incFor(claimed.price)') && buy.includes('relist(claimed.id, buyerId)') && buy.includes('seller clawback'));
ok('relist only own claim', mktSrc.includes("{ id: itemId, status: 'sold', buyerId }"));
ok('wallet history both sides deterministic', buy.includes('mkt_${claimed.id}_buyer') && buy.includes('mkt_${claimed.id}_seller') && buy.includes("type: 'purchase'"));
ok('buy response carries inventory receipt+link', buy.includes('inventoryItem: receipt') && buy.includes("inventoryUrl: '/inventory'"));
const mktPage = read('pages/Marketplace.tsx');
ok('frontend toast + inventory link + error toast', mktPage.includes('added to your Inventory') && mktPage.includes('to="/inventory"') && mktPage.includes("toastMsg(data?.error"));

// ── 2 Staff Panel ────────────────────────────────────────────────────
const forum = require('../routes/forum');
ok('staff roles exact admin/moderator', forum.isStaffRole('admin') && forum.isStaffRole('moderator') && !forum.isStaffRole('senior_moderator') && !forum.isStaffRole('member') && !forum.isStaffRole(undefined));
ok('staff thread id', forum.STAFF_THREAD_ID === 'T-STAFF');
const forumSrc = read('server/routes/forum.js');
ok('DB role only (isStaffDb reads User.role)', forumSrc.includes('async function isStaffDb') && forumSrc.includes('isStaffRole(u.role)'));
ok('threads list excludes T-STAFF', forumSrc.includes("id: { $ne: STAFF_THREAD_ID }"));
ok('bulk posts exclude T-STAFF', forumSrc.includes("threadId: { $ne: STAFF_THREAD_ID }"));
ok('read/post/delete/react gated', (forumSrc.match(/requireStaffForThread/g) || []).length >= 10);
ok('post create gate before side effects', idx(forumSrc, 'requireStaffForThread(req, res, threadId)') < idx(forumSrc, 'Shared word-filter enforcement (same function as shouts): block ->\n    // 400 {error:\'blocked-word\', word}; flag -> status'));
const app = read('App.tsx');
ok('route allowedRoles admin/moderator', app.includes("path=\"/staff\"") && app.includes("allowedRoles={['admin', 'moderator']}><StaffForum />"));
const apps = read('pages/Apps.tsx');
ok('apps tile hidden non-staff', apps.includes("app.id !== 'staff'") && apps.includes('isStaffUser'));
const forumHome = read('pages/ForumHome.tsx');
ok('forum staff card hidden non-staff', forumHome.includes('{isStaff && (') && forumHome.includes("navigate('/staff')"));

// ── 3 Quiz lifeline ──────────────────────────────────────────────────
const quizzes = require('../routes/quizzes');
const quiz = { questions: [
  { kind: 'mcq', q: 'm', options: ['a', 'b', 'c', 'd'], correct: 1 },
  { kind: 'written', q: 'w', options: [], correct: -1 },
] };
const v = quizzes.validateLifelineQuestion;
ok('time on written ok +30', v(quiz, 'time', 1).ok && v(quiz, 'time', 1).data.extraSeconds === 30 && v(quiz, 'time', 1).data.questionIndex === 1);
ok('time on MCQ rejected (no charge path)', !v(quiz, 'time', 0).ok);
ok('fifty on MCQ removes 2 wrong', v(quiz, 'fifty', 0).ok && v(quiz, 'fifty', 0).data.removedOptions.length === 2 && !v(quiz, 'fifty', 0).data.removedOptions.includes(1));
ok('fifty on written rejected', !v(quiz, 'fifty', 1).ok);
ok('questionIndex required + range', !v(quiz, 'time', undefined).ok && !v(quiz, 'time', 5).ok && !v(quiz, 'fifty', -1).ok);
const quizSrc = read('server/routes/quizzes.js');
ok('validate before used-check/charge', idx(quizSrc, 'validateLifelineQuestion(quiz, type, questionIndex)') < idx(quizSrc, 'QuizLifeline.findOne({ userId: req.user.id, quizId: quiz.id, type })') && idx(quizSrc, 'validateLifelineQuestion(quiz, type, questionIndex)') < idx(quizSrc, 'points: { $gte: lifelineCost }'));
ok('extraSeconds recorded', quizSrc.includes('extraSeconds: data.extraSeconds || 0') && read('server/models/QuizLifeline.js').includes('extraSeconds'));
const sf = read('services/siteFeatures.ts');
ok('client passes questionIndex', sf.includes('lifeline: (id: string, type:') && sf.includes('{ type, questionIndex }'));
const dash = read('pages/ModernQuizDashboard.tsx');
ok('per-type used state', dash.includes('useState<{ fifty?: boolean; time?: boolean }>') && dash.includes('lifelineUsed[type]') && dash.includes('lifelineUsed.fifty') && dash.includes('lifelineUsed.time'));
ok('extraSeconds extends deadline+progress', dash.includes('playingExtraSeconds * 1000') && dash.includes('(playingQ?.timeLimit || 30) + playingExtraSeconds') && dash.includes('extraMs'));
ok('written row time-only, MCQ row fifty-only', dash.includes('Written lifeline row') && dash.includes('MCQ lifeline row') && (dash.match(/useLifeline\('time'\)/g) || []).length === 1 && (dash.match(/useLifeline\('fifty'\)/g) || []).length === 1);
ok('fifty removedOptions parsed', dash.includes('res?.data?.removedOptions'));

// ── 4 Conference ─────────────────────────────────────────────────────
const conf = read('pages/Conference.tsx');
ok('conference users auth header', conf.includes('fetch(`${API_BASE}/users`, { headers: getAuthHeaders() })'));

// ── 5 Rooms ──────────────────────────────────────────────────────────
const rooms = require('../routes/rooms');
const decorated = rooms.decorateRoom({ id: 'r1', hostId: 'u1', memberIds: ['u1', 'u2'] }, 'Host Name');
ok('decorate memberCount+hostName', decorated.memberCount === 2 && decorated.hostName === 'Host Name' && decorated.members.length === 2);
ok('decorate system host + empty members', rooms.decorateRoom({ id: 'elite_lounge', hostId: 'system', memberIds: [] }).hostName === 'FriendsBD' && rooms.decorateRoom({ id: 'r2', hostId: 'gone' }).memberCount === 0);
const roomsSrc = read('server/routes/rooms.js');
ok('server decorates list/get/create/join/lounge', (roomsSrc.match(/decorateOne|decorateRooms\(rooms\)/g) || []).length >= 5);
ok('client unwraps room/message + maps sender', sf.includes('raw?.room || raw') && sf.includes('data?.message || data') && sf.includes('m?.senderId') && sf.includes('m?.senderName'));
ok('client mapRoom memberCount/hostName fallback', sf.includes('room.memberCount') && sf.includes('room.hostName'));

console.log(`appsPartialA harness: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
