// Profile PC gap harness (2026-12-24): lower sections must live inside
// the right column so PC has no empty area under it while the tall
// left column finishes. Mobile order must stay identical.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const profile = fs.readFileSync(path.join(root, 'pages/Profile.tsx'), 'utf8');
const ach = fs.readFileSync(path.join(root, 'components/ProfileAchievements.tsx'), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const idx = (s) => profile.indexOf(s);

ok('left column present', idx('{/* Left Column */}') > -1);
ok('right column after left', idx('{/* Right Column */}') > idx('{/* Left Column */}'));
ok('categories inside right column', idx('<ProfileFeatureCategories') > idx('{/* Right Column */}'));
ok('lower grid after categories (inside right column)',
  idx('Lower profile sections live INSIDE the right column') > idx('<ProfileFeatureCategories'));
ok('no full-width lower grid below flex row', !profile.includes('PC lower profile: full 1232px width'));
ok('activity in lower grid', idx('<ProfileActivity') > idx('Lower profile sections live INSIDE'));
ok('gifts/verified/elite/reward in lower grid',
  ['Received Gifts', 'Verified tick (2026-12-13)', '💎 Elite Tools', '<PublicRewardHistoryTab']
    .every((s) => idx(s) > idx('Lower profile sections live INSIDE')));
ok('mobile order: About before overview before categories before activity',
  idx('About Me') < idx('Activity Overview') &&
  idx('Activity Overview') < idx('<ProfileFeatureCategories') &&
  idx('<ProfileFeatureCategories') < idx('<ProfileActivity'));
ok('achievement label does not break mid-word',
  ach.includes('[overflow-wrap:normal]') && !ach.includes('block break-words leading-tight'));
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
