// Home duplicate notification bell (2026-12-26 user: Home page duita
// bell, nav bar er ta rekhe baki ta remove). One primary nav entry:
// mobile bottom ALERTS + PC sidebar Alerts, badge preserved. Home
// header keeps Admin gear (when permitted) + Inbox icon badge only.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n); } };

const home = read('pages/Home.tsx');
const layout = read('components/Layout.tsx');

ok('home header bell removed', !home.includes("navigate('/notifications')") && !home.includes('aria-label="Notifications"'));
ok('home inbox icon + badge preserved', home.includes("navigate('/inbox')") && home.includes('InboxUnreadBadge count={unreadMsgs}'));
ok('home admin gear preserved', home.includes("navigate('/admin')") && home.includes('aria-label="Admin panel"'));
ok('nav alerts entry exists', layout.includes("id: 'notifications', label: 'Alerts', path: '/notifications', emoji: '🔔'"));
ok('pc sidebar alerts badge', layout.includes("item.id === 'notifications' && unreadNotifs > 0") && layout.includes('nav-badge'));
ok('mobile bottom alerts badge', layout.includes('mobile-badge') && layout.includes("item.id === 'notifications' && unreadNotifs > 0"));
ok('collapsed sidebar alerts dot', layout.includes('nav-badge-dot'));
ok('settings entry preserved', layout.includes("navigate('/settings')"));

console.log(`homeDuplicateBell: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
