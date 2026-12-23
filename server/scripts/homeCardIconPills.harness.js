// Home Profile Card icon pills (approved demo 2026-12-23): star XP,
// bolt Today AP, clock Today Online — no Badge pill, no visible text
// labels, 3 pills one line. Source assertions only.
const fs = require('fs');
const read = (f) => fs.readFileSync(f, 'utf8');
const card = read('components/HomeProfileCard.tsx');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
t('no xpBadgeName import/use', !card.includes('xpBadgeName'));
t('no Badge pill label', !/>Badge</.test(card));
t('no visible XP text label', !/>XP</.test(card));
t('no TODAY/Today AP visible label', !/>Today( AP| Online)?</.test(card));
t('no Online text pill', !/>\s*Online\s*</.test(card));
t('star icon pill with XP aria', card.includes('title="XP"') && card.includes('aria-label={`${xp} XP`}'));
t('bolt AP pill 2dp value', card.includes('⚡') && card.includes('title="Today AP"') && card.includes('{todayAp}'));
t('clock online pill', card.includes('🕐') && card.includes('title="Today online time"') && card.includes('{onlineLabel}'));
t('exactly 3 pill values', (card.match(/hpc-pill-value/g) || []).length === 3);
t('pills nowrap one line', card.includes("flexWrap: 'nowrap'"));
t('phone pills full width row', card.includes('.hpc-pills { width: 100%; }'));
t('tiny phone shrink padding/font', card.includes('max-width: 380px') && card.includes('padding: 5px 8px !important'));
t('MMC strip unchanged', card.includes('<MmcHomeStrip />'));
t('real data guards kept', card.includes('user.todayApDate === today') && card.includes('user.lastOnlineDate === today'));
const profile = read('pages/Profile.tsx');
t('profile page badge untouched', /badge/i.test(profile));
console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
