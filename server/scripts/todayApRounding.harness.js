// Today AP float display + hourly bar removal + MMC strip clipping harness.
const fs = require('fs'); const path = require('path');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
// formatAp semantics (mirrors utils/formatNumber.ts)
const formatAp = (n) => (typeof n !== 'number' || !Number.isFinite(n) ? '0.00' : n.toFixed(2));
ok('screenshot float -> 105.90', formatAp(105.89999999999999) === '105.90');
ok('integer -> 2dp', formatAp(10) === '10.00');
ok('one decimal -> 2dp', formatAp(3.3) === '3.30');
ok('zero -> 0.00', formatAp(0) === '0.00');
const fmt = read('utils/formatNumber.ts');
ok('formatAp exactly 2dp in source', fmt.includes('return num.toFixed(2);'));
const card = read('components/HomeProfileCard.tsx');
ok('home today AP formatted', card.includes('const todayAp = formatAp('));
ok('hourly text kept', card.includes('Hourly reward: {hourlyProgressMin}/60m'));
ok('hourly progress bar removed', !card.includes("width: `${(hourlyProgressMin / 60) * 100}%`"));
for (const f of ['pages/Profile.tsx','pages/UserProfile.tsx','pages/Wallet.tsx','pages/APLeaderboard.tsx','pages/Highlights.tsx','components/ProfileFeatureCategories.tsx']) {
  ok(`${f} uses formatAp`, read(f).includes('formatAp'));
}
const strip = read('components/MmcHomeStrip.tsx');
ok('mmc phone media query', strip.includes('@media (max-width: 480px)') && strip.includes('.mmc-home-strip'));
ok('mmc numbers never shrink/clip', strip.includes("whiteSpace: 'nowrap', flexShrink: 0"));
ok('mmc slim bar kept', strip.includes('barPercent'));
console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
