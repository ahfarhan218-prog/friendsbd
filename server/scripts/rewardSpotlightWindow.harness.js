// Winner Spotlight + Recent Rewards 30-minute window harness
// (user rule 2026-12-23). No DB / no browser: exercises the real
// utils/rewardSpotlightWindow.ts rule (transpiled) and asserts the
// Home wiring gates both cards on it while Hall of Fame stays.
// Run: node server/scripts/rewardSpotlightWindow.harness.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const home = read('pages/Home.tsx');

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed += 1; console.log('ok -', msg); };

// ── Real window rule ────────────────────────────────────────────────
const ts = require(path.join(root, 'node_modules', 'typescript'));
const src = read('utils/rewardSpotlightWindow.ts');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', js)(mod, mod.exports);
const { REWARD_SPOTLIGHT_WINDOW_MS, latestRewardEventMs, isRewardSpotlightVisible } = mod.exports;

const MIN = 60 * 1000;
const NOW = 1766467200000; // fixed instant, no wall clock in the harness
ok(REWARD_SPOTLIGHT_WINDOW_MS === 30 * MIN, 'window is exactly 30 minutes');
ok(isRewardSpotlightVisible([{ created_at: NOW - 1 * MIN }], NOW) === true,
  'reward 1 minute ago -> cards show');
ok(isRewardSpotlightVisible([{ created_at: NOW - 29 * MIN }], NOW) === true,
  'reward 29 minutes ago -> still showing');
ok(isRewardSpotlightVisible([{ created_at: NOW - 30 * MIN }], NOW) === false,
  'reward exactly 30 minutes ago -> hidden again');
ok(isRewardSpotlightVisible([{ created_at: NOW - 31 * MIN }], NOW) === false,
  'reward 31 minutes ago -> hidden');
ok(isRewardSpotlightVisible([{ created_at: NOW - 24 * 60 * MIN }], NOW) === false,
  'yesterday reward -> hidden (not a permanent Home card)');
ok(isRewardSpotlightVisible(
  [{ created_at: NOW - 90 * MIN }, { created_at: NOW - 5 * MIN }], NOW) === true,
  'newest reward decides: old + fresh -> showing');
ok(isRewardSpotlightVisible(
  [{ created_at: NOW - 5 * MIN }, { created_at: NOW - 90 * MIN }], NOW) === true,
  'feed order does not matter, max timestamp wins');
ok(latestRewardEventMs([{ created_at: NOW - 90 * MIN }, { created_at: NOW - 5 * MIN }]) === NOW - 5 * MIN,
  'latestRewardEventMs returns the newest event');
ok(isRewardSpotlightVisible([{ created_at: new Date(NOW - 2 * MIN).toISOString() }], NOW) === true,
  'ISO string timestamp parses');
ok(isRewardSpotlightVisible([{ created_at: String(NOW - 2 * MIN) }], NOW) === true,
  'numeric string timestamp parses');
ok(isRewardSpotlightVisible([], NOW) === false, 'empty feed -> hidden');
ok(isRewardSpotlightVisible(null, NOW) === false, 'null feed -> hidden');
ok(isRewardSpotlightVisible(undefined, NOW) === false, 'undefined feed -> hidden');
ok(isRewardSpotlightVisible([{}], NOW) === false, 'missing timestamp -> hidden (fail-closed)');
ok(isRewardSpotlightVisible([{ created_at: 'not-a-date' }], NOW) === false,
  'unparseable timestamp -> hidden (fail-closed)');
ok(isRewardSpotlightVisible([{ created_at: 0 }], NOW) === false, 'zero timestamp -> hidden');
ok(isRewardSpotlightVisible([{ created_at: NOW + 1 * MIN }], NOW) === true,
  'slight server clock skew (future event) -> showing, hides at event+30min');

// ── Home wiring ─────────────────────────────────────────────────────
ok(home.includes("import { isRewardSpotlightVisible } from '../utils/rewardSpotlightWindow';"),
  'Home imports the shared window rule');
ok(home.includes('const rewardCardsVisible = isRewardSpotlightVisible(rpFeed, currentTime.getTime());'),
  'visibility computed from feed + ticking clock (auto-hide at window end)');
ok(home.includes('{rewardCardsVisible && monthlyChampion && ('),
  'Winner Spotlight gated on the 30-minute window');
ok(home.includes('{rewardCardsVisible && rpFeed.length > 0 && ('),
  'Recent Rewards gated on the 30-minute window');
ok(home.includes('(hallOfFame.length > 0 || (rewardCardsVisible && (monthlyChampion || rpFeed.length > 0)))'),
  'wrapper renders for Hall of Fame alone, reward cards only in-window');
ok(home.includes('{hallOfFame.length > 0 && ('),
  'Hall of Fame itself is NOT window-gated (unchanged)');
ok(!home.includes('{monthlyChampion && ('),
  'no ungated Winner Spotlight render left');
ok(home.includes('setInterval(loadRewardCards, 60000)'),
  'feed + champion re-polled every 60s so a new reward shows without refresh');
ok(home.includes('Winner Spotlight — Champion of the Month') && home.includes('🎉 Recent Rewards'),
  'both cards still exist for the in-window state (not deleted)');

console.log(`\n${passed}/${passed} passed`);
