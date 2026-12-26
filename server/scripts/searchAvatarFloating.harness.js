// Search avatar gender-default consistency + mobile floating dock.
const fs = require('fs');
const read = f => fs.readFileSync(f, 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const search = read('server/routes/search.js');
ok('search select gender', /select\('[^']*\bgender\b/.test(search));
ok('search select avatarThumb', search.includes('avatarThumb'));
ok('search no email select', !/select\('[^']*\bemail\b/.test(search));

const gs = read('components/GlobalSearch.tsx');
ok('global search shared Avatar', gs.includes("import Avatar from './Avatar'") && gs.includes('<Avatar'));
ok('global search gender passed', gs.includes('gender={u.gender}'));
ok('global search thumb fallback', gs.includes('fallbackSrc={safeText(u.avatarThumb)}'));
ok('global search no raw avatar img', !gs.includes('avatarSrc(safeText(u.avatar)'));

const tourney = read('pages/TournamentAnnouncement.tsx');
ok('tournament picker gender mapped', tourney.includes('gender: u.gender'));
ok('tournament picker Avatar', (tourney.match(/<Avatar /g) || []).length >= 2);
ok('tournament no generic person fallback', !tourney.includes('>👤</span>'));

const conf = read('pages/Conference.tsx');
ok('conference add-member Avatar gender', conf.includes('gender={u.gender}') && conf.includes('<Avatar'));

const mod = read('pages/modtools/userTools.tsx');
ok('modtools Avatar gender', (mod.match(/<Avatar /g) || []).length >= 3 && mod.includes('gender={u.gender}'));
ok('modtools no initials fallback', !mod.includes("|| '?')[0]"));

const layout = read('components/Layout.tsx');
ok('mobile dock row', layout.includes('.coin-alerts { flex-direction: row;'));
ok('mobile dock above nav', layout.includes('bottom: calc(78px + env(safe-area-inset-bottom, 0px))'));
ok('mobile dock compact 40px', layout.includes('width: 40px !important; height: 40px !important'));
ok('mobile home alerts hidden', layout.includes('.coin-alerts-home { display: none; }'));
ok('content padding when dock visible', layout.includes('.layout-content-coin-alerts { padding-bottom: max(132px'));
ok('dock visibility computed', layout.includes('coinAlertsVisible'));
ok('desktop column kept', layout.includes('.coin-alerts { position: fixed; bottom: 96px; right: 1rem; z-index: 40; pointer-events: none; display: flex; flex-direction: column;'));

console.log(`searchAvatarFloating ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
