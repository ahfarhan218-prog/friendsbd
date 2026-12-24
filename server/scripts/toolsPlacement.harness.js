// Elite/Moderator Tools placement Option A harness (2026-12-23).
// No DB / no browser: asserts the Home banner+card are gone, the PC
// sidebar "My Tools" section and the mobile header crown/shield icons
// exist with the right gating wiring, and exercises the real shared
// isPremiumActive rule (transpiled from services/membership.ts).
// Run: node server/scripts/toolsPlacement.harness.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const home = read('pages/Home.tsx');
const layout = read('components/Layout.tsx');
const app = read('App.tsx');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed += 1; console.log('ok -', msg); };
const count = (s, sub) => s.split(sub).length - 1;

// ── Home: banner + card removed, nothing else routed away ──────────
ok(!home.includes('Elite Member Tools banner'), 'Home has no Elite banner');
ok(!home.includes('Open Elite Tools'), 'Home has no Elite banner button');
ok(!home.includes("navigate('/elite-tools')"), 'Home does not route to Elite Tools');
ok(!home.includes("navigate('/mod-tools')"), 'Home does not route to Moderator Tools');
ok(!/>Moderator Tools</.test(home), 'Home has no Moderator Tools card label');

// ── Gating wiring in Layout ─────────────────────────────────────────
ok(layout.includes('const showEliteTools = isPremiumActive(user);'),
  'Elite entry gated by shared isPremiumActive(user)');
ok(layout.includes("const showModTools = user.role === 'admin' || (user.role === 'moderator' && modToolsPermitted);"),
  'Moderator entry: admin, or moderator with permitted tools');
ok(layout.includes("if (user.role !== 'moderator')"),
  'permission fetch runs for moderators only (admin/member skip)');
ok(layout.includes('fetchModTools()') && layout.includes('setModToolsPermitted(tools.length > 0)'),
  'moderator entry needs >=1 server-permitted tool');
ok(/\.catch\(\(\) => \{ if \(!cancelled\) setModToolsPermitted\(false\); \}\)/.test(layout),
  'fetch failure hides the entry (fail-closed)');
ok(layout.includes('const showMyTools = showEliteTools || showModTools;'),
  'section/icons hidden when neither entry is permitted');

// ── PC sidebar "My Tools" + mobile header icons ─────────────────────
ok(layout.includes('>My Tools</span>'), 'sidebar has "My Tools" section label');
ok(count(layout, "navigate('/elite-tools')") === 2,
  'Elite Tools routed exactly twice (sidebar + mobile header)');
ok(count(layout, "navigate('/mod-tools')") === 2,
  'Moderator Tools routed exactly twice (sidebar + mobile header, no duplicate)');
ok(layout.includes('md:hidden'), 'header icons are mobile-only (PC uses sidebar)');
ok(count(layout, 'w-10 h-10 shrink-0') === 2, 'both header icons are 40px touch targets');
ok(count(layout, 'aria-label="Elite Tools"') === 2, 'Elite entries have English aria-labels');
ok(count(layout, 'aria-label="Moderator Tools"') === 2, 'Moderator entries have English aria-labels');
ok(layout.includes('👑') && layout.includes('🛡️'), 'crown + shield icons present');
ok(layout.includes('flex-1 min-w-0'), 'search shrinks so header row cannot overflow');
ok(layout.includes("navigate('/admin')"), 'Admin Tools sidebar entry kept');

// ── Routes / Staff PIN unchanged ────────────────────────────────────
ok(app.includes('path="/mod-tools"') && app.includes('protectStaff(<ModTools />)'),
  '/mod-tools still staff + Staff PIN gated');
ok(app.includes('path="/elite-tools"'), '/elite-tools route unchanged');

// ── Real isPremiumActive behaviour ──────────────────────────────────
const ts = require(path.join(root, 'node_modules', 'typescript'));
const src = read('services/membership.ts');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', js)(mod, mod.exports);
const { isPremiumActive } = mod.exports;
const now = Date.now();
ok(isPremiumActive({ isPremium: true, premiumExpiry: now + 86400000 }) === true, 'Elite active -> entry shows');
ok(isPremiumActive({ isPremium: true }) === true, 'Elite no-expiry (legacy) -> entry shows');
ok(isPremiumActive({ isPremium: true, premiumExpiry: now - 1000 }) === false, 'Elite expired -> entry hidden');
ok(isPremiumActive({ isPremium: false }) === false, 'free member -> entry hidden');
ok(isPremiumActive(null) === false, 'no user -> entry hidden');

// ── Home gear icon: admin + permitted moderator (2026-12-23) ─────
// Revised rule: Admin and Moderator see the gear, but a moderator
// with NO Admin Panel access permission must not see it. The broad
// isAdmin (admin|moderator|premium) is only the maintenance bypass.
const adminPanel = read('pages/AdminPanel.tsx');
ok(home.includes("import { canSeeAdminPanelGear } from '../services/permissions';"),
  'Home imports shared canSeeAdminPanelGear');
ok(home.includes('const showAdminGear = canSeeAdminPanelGear(activeUser);'),
  'gear gate uses shared helper on session user');
ok(home.includes("{showAdminGear && (\n                <button onClick={() => navigate('/admin')} aria-label=\"Admin panel\""),
  'Home gear button gated by showAdminGear');
ok(!home.includes("{isAdmin && (\n                <button onClick={() => navigate('/admin')}"),
  'Home gear no longer uses broad isAdmin (moderator/Elite)');
ok(count(home, "navigate('/admin')") === 1, 'exactly one Home gear -> /admin entry');
// No list drift: AdminPanel tab powers come from the same shared map.
ok(adminPanel.includes('ADMIN_PANEL_TAB_POWER') && adminPanel.includes('const TAB_POWER = ADMIN_PANEL_TAB_POWER;'),
  'AdminPanel TAB_POWER is the shared map (no drift)');
// Real helper behaviour (transpiled from services/permissions.ts).
const permSrc = read('services/permissions.ts');
const permJs = ts.transpileModule(permSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const permMod = { exports: {} };
new Function('module', 'exports', permJs)(permMod, permMod.exports);
const { canSeeAdminPanelGear, ADMIN_PANEL_POWER_KEYS } = permMod.exports;
const expectedKeys = ['analytics.view', 'game.manage', 'wordfilter.manage', 'appeal.review',
  'report.review', 'shout.delete', 'deposit.approve', 'reward.approve', 'balance.adjust',
  'announcement.post', 'forum.thread.delete', 'forum.post.delete', 'siteconfig.manage',
  'support.review'];
ok(JSON.stringify([...ADMIN_PANEL_POWER_KEYS].sort()) === JSON.stringify([...expectedKeys].sort()),
  'panel power keys = the 14 TAB_POWER keys (Rules tab is admin-only, adds none)');
ok(canSeeAdminPanelGear({ role: 'admin' }) === true, 'admin -> gear shows');
ok(canSeeAdminPanelGear({ role: 'admin', permissions: [] }) === true, 'admin no ticks -> gear shows');
for (const key of expectedKeys) {
  ok(canSeeAdminPanelGear({ role: 'moderator', permissions: [key] }) === true,
    `moderator with ${key} -> gear shows`);
}
ok(canSeeAdminPanelGear({ role: 'moderator', permissions: [] }) === false,
  'moderator zero permissions -> gear hidden');
ok(canSeeAdminPanelGear({ role: 'moderator' }) === false,
  'moderator permissions not loaded -> gear hidden (fail-closed)');
ok(canSeeAdminPanelGear({ role: 'moderator', permissions: ['shout.pin', 'user.ban', 'marketplace.remove'] }) === false,
  'moderator with only non-panel powers -> gear hidden');
ok(canSeeAdminPanelGear({ role: 'moderator', isPremium: true, permissions: [] }) === false,
  'Elite moderator zero permissions -> gear hidden');
ok(canSeeAdminPanelGear({ role: 'moderator', isPremium: true, permissions: ['game.manage'] }) === true,
  'Elite moderator with panel power -> gear shows');
ok(canSeeAdminPanelGear({ role: 'member', isPremium: true, permissions: ['game.manage'] }) === false,
  'Elite member -> gear hidden');
ok(canSeeAdminPanelGear({ role: 'member', permissions: ['game.manage'] }) === false,
  'member with stray permission -> gear hidden');
ok(canSeeAdminPanelGear(null) === false, 'guest/no user -> gear hidden');
// Sidebar Settings gear is a different icon (own settings) — untouched,
// still shown to everyone; Admin Tools sidebar stays admin-only.
ok(layout.includes("navigate('/settings')") && layout.includes('>Settings</span>'),
  'sidebar Settings gear unchanged (not the Home admin gear)');
ok(layout.includes("{user.role === 'admin' && ("),
  'Admin Tools sidebar entry stays admin-only');

console.log(`\ntoolsPlacement harness: ${passed}/${passed} passed`);
