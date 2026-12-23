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

console.log(`\ntoolsPlacement harness: ${passed}/${passed} passed`);
