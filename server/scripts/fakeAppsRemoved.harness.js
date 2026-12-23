// Static harness: fake Apps Center apps removed (2026-12-23) — Farm,
// Ludo, Football, Genie Cave, Cricket (fake live simulation only),
// Popularity, 3D Theme, Win Gift. Inventory (real marketplace receipt),
// Cricket 2 / Cricket Tournament / cricket hosting, Duels arena labels,
// profile themes and the Gift Shop must stay. Old fake URLs fall to the
// existing catch-all NotFound route in App.tsx.
// Run: node server/scripts/fakeAppsRemoved.harness.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const app = read('App.tsx');
const constants = read('constants.tsx');
const apps = read('pages/Apps.tsx');
const types = read('types.ts');

// 1 ─ Fake pages deleted (GameHub served Farm/Ludo/Football only).
ok('GameHub page deleted', !exists('pages/GameHub.tsx'));
ok('GenieCave page deleted', !exists('pages/GenieCave.tsx'));
ok('CricketMatch fake simulation page deleted', !exists('pages/CricketMatch.tsx'));

// 2 ─ Tiles gone from Apps Center data.
for (const [id, name] of [
  ['genie-cave', 'Genie Cave'], ['farm', 'Farm'], ['ludo', 'Ludo'],
  ['football', 'Football'], ['popularity', 'Popularity'],
  ['3d_theme', '3D Theme'], ['win_gift', 'Win Gift'],
]) {
  ok(`tile ${name} removed`, !constants.includes(`id: '${id}'`) && !constants.includes(`name: '${name}'`));
}
ok('tile Cricket (fake) removed', !constants.includes('AppRoute.CRICKET') &&
  !/name: 'Cricket',/.test(constants));
ok('AppRoute.CRICKET removed', !types.includes("CRICKET = 'cricket'"));

// 3 ─ Routes + imports gone; old URLs hit the catch-all, not a crash.
for (const route of ['/farm', '/ludo', '/football', '/genie-cave', '/cricket']) {
  ok(`route ${route} removed`, !app.includes(`path="${route}"`));
}
ok('fake page imports removed', !app.includes('GameHub') &&
  !app.includes('GenieCave') && !app.includes("from './pages/CricketMatch'"));
ok('catch-all NotFound kept for old URLs', app.includes('path="*"') && app.includes('NotFoundPage'));

// 4 ─ Apps Center valid-route set + badge map cleaned.
for (const id of ['genie-cave', 'farm', 'ludo', 'cricket', 'football', 'win_gift']) {
  ok(`Apps VALID/badge '${id}' removed`, !apps.includes(`'${id}'`));
}

// 5 ─ Genie-only dead currency (Magic Points) fully removed: no model
// field, no admin edit/allow-list, no client type/normalizer entry.
ok('magicPoints gone from User model', !read('server/models/User.js').includes('magicPoints'));
ok('magicPoints gone from admin allow-list', !read('server/routes/users.js').includes('magicPoints'));
ok('magicPoints gone from AdminPanel', !read('pages/AdminPanel.tsx').includes('magicPoints'));
ok('magicPoints gone from types/safeProfile',
  !types.includes('magicPoints') && !read('utils/safeProfile.ts').includes('magicPoints'));

// 6 ─ User-visible copy no longer promotes the deleted standalone games.
ok('welcome/auth/seed copy cleaned',
  !read('server/routes/welcome.js').includes('Play Ludo') &&
  !read('server/routes/auth.js').includes('play Ludo') &&
  !read('server/starterSeed.js').includes('Ludo, Magic'));

// 7 ─ KEEP: Inventory fully wired (tile, valid route, page, API mount,
// marketplace receipt delivery).
ok('inventory tile kept', constants.includes("id: 'inventory'") && constants.includes("name: 'Inventory'"));
ok('inventory valid route kept', apps.includes("'inventory'"));
ok('inventory route+page kept', app.includes('path="/inventory"') && exists('pages/Inventory.tsx'));
ok('inventory API mount kept', read('server/index.js').includes("app.use('/api/inventory'"));
ok('marketplace receipt kept', read('server/routes/marketplace.js').includes("inventoryUrl: '/inventory'"));

// 8 ─ KEEP: real cricket (Cricket 2 score tool, Tournament, PvP,
// hosting/system-testing + forum match helpers).
ok('cricket-2 tile+route+page kept', constants.includes("id: 'cricket-2'") &&
  app.includes('path="/cricket-2"') && exists('pages/Cricket2.tsx'));
ok('cricket tournament tile+route kept', constants.includes("name: 'Cricket Tournament'") &&
  app.includes('path="/tournament"'));
ok('cricket multiplayer+hosting kept', app.includes('path="/cricket-multiplayer"') &&
  app.includes('path="/cricket-system-testing"') && exists('pages/CricketSystemTesting.tsx'));
ok('forum cricket helpers kept', read('services/forumService.ts').includes('createCricketMatchThread'));

// 9 ─ KEEP: shared/real features that merely share a word — Duels arena
// labels (ludo/cricket), Elite profile themes, Gift Shop.
ok('duels arena labels kept', read('server/models/Duel.js').includes("enum: ['ludo', 'cricket', 'colorball']") &&
  read('pages/Duels.tsx').includes("ludo: '🎲 Ludo'"));
ok('profile theme system kept', read('server/routes/users.js').includes("'/me/profile-theme'"));
ok('gift shop kept', constants.includes("id: 'gifts'") && app.includes('path="/gifts"'));

console.log(`fakeAppsRemoved harness: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
