// Static harness for the 2026-12-24 PC layout width unification.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; } else { fail++; console.error('FAIL', name); } };

for (const p of ['pages/Home.tsx','pages/Settings.tsx','pages/Rules.tsx','pages/ShoutHistory.tsx','pages/Profile.tsx','pages/BBCodeGuide.tsx','components/Layout.tsx']) {
  check(`${p} uses 1232px PC width`, read(p).includes('max-w-[1232px]'));
}
check('Rules accordion two columns on PC', read('pages/Rules.tsx').includes('grid items-start gap-3 lg:grid-cols-2'));
check('Profile lower two columns on PC', read('pages/Profile.tsx').includes('mt-5 grid items-start gap-5 lg:grid-cols-2'));
check('Profile activity spans lower width', read('pages/Profile.tsx').includes('min-w-0 lg:col-span-2"><ProfileActivity'));
check('Cover has gradient fallback', read('components/ProfileCoverSlideshow.tsx').includes('from-[#172f6e]'));
check('Cover image error fallback', read('components/ProfileCoverSlideshow.tsx').includes('DEFAULT_COVERS[0]'));
check('Cover buttons dark enough', read('components/ProfileCoverSlideshow.tsx').includes('bg-slate-950/55'));
check('Sidebar name wraps instead of truncating', read('components/Layout.tsx').includes('overflow-wrap: anywhere'));
check('Nested routes keep nav active', read('components/Layout.tsx').includes("location.pathname.startsWith(`${path}/`)"));
check('BB pills below header, not sticky', !read('pages/BBCodeGuide.tsx').includes('sticky top-0 z-20'));
check('BB count skeleton, no zero flash', read('pages/BBCodeGuide.tsx').includes('aria-label="Loading tag count"'));
check('Activity titles wrap on PC', read('components/ProfileActivity.tsx').includes('lg:whitespace-normal'));
console.log(`pcLayoutWidths: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
