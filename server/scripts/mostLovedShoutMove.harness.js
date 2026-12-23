// Most Loved Shout move harness (2026-12-23): Home absence, History
// presence exactly once, data/action wiring, loading/empty/error states.
// Run: node server/scripts/mostLovedShoutMove.harness.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const home = read('pages/Home.tsx');
const history = read('pages/ShoutHistory.tsx');
const card = read('components/TopReactedShoutCard.tsx');
const layout = read('components/Layout.tsx');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed += 1; console.log('ok -', m); };
const count = (s, sub) => s.split(sub).length - 1;

ok(!home.includes('TopReactedShoutCard'), 'Home has no Most Loved component/import');
ok(!home.includes('Most loved shout'), 'Home has no Most Loved heading/placeholder');
ok(count(history, '<TopReactedShoutCard') === 1, 'History renders Most Loved exactly once');
ok(history.includes("import TopReactedShoutCard from '../components/TopReactedShoutCard'"), 'History imports shared component');
ok(layout.includes("label: 'History', path: '/shouts'"), 'History nav route is /shouts');
const headerEnd = history.indexOf('</header>');
const lovedAt = history.indexOf('<TopReactedShoutCard');
const composerAt = history.indexOf('{/* ── Composer');
ok(headerEnd > -1 && lovedAt > headerEnd && lovedAt < composerAt, 'Most Loved sits after History header, before composer');
for (const prop of ['currentUser={activeUser}','onReact={handleReact}','onReply={handleReply}','onDelete={handleDelete}','onPin={handlePin}','onToggleLock={handleToggleLock}','onEdit={handleEdit}','onSwipeReply={setReplyingTo}','onBoost={handleBoost}','mutedIds={mutedShouts}','onToggleMute={handleToggleMute}','onReplyReact={handleReplyReact}']) {
  ok(history.includes(prop), 'History wiring ' + prop);
}
ok(card.includes("shoutNotifApi.topReacted('week')"), 'same top-reacted week data source');
ok(count(card, "topReacted('week')") === 1, 'single data call site');
ok(card.includes('Loading most loved shout'), 'loading state');
ok(card.includes('No loved shout yet this week'), 'empty state');
ok(card.includes('Could not load the most loved shout') && card.includes('Retry'), 'error state with retry');
ok(card.includes('<ShoutCard'), 'renders through existing ShoutCard actions');
console.log(`\n${passed}/${passed} passed`);
