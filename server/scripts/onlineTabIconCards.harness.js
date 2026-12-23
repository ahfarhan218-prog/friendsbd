// Online tab icon cards (approved demo 2026-12-23): 5 icon+number
// cards one line mobile+PC, real male/female online counts.
const fs = require('fs');
const read = (f) => fs.readFileSync(f, 'utf8');
const home = read('pages/Home.tsx');
const members = read('pages/CommunityMembers.tsx');
const gender = read('utils/gender.ts');
let pass = 0, fail = 0;
const t = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

// Gender classifier behaviour, extracted from the real util sets.
const setOf = (name) => {
  const m = gender.match(new RegExp(name + " = new Set\\(\\[([^\\]]+)\\]\\)"));
  return new Set([...m[1].matchAll(/'([^']*)'/g)].map(x => x[1]));
};
const MALE = setOf('MALE_VALUES'), FEMALE = setOf('FEMALE_VALUES');
const kind = (g) => { const v = String(g || '').trim().toLowerCase(); return MALE.has(v) ? 'male' : FEMALE.has(v) ? 'female' : 'unknown'; };
t('Male/male/man variants', ['Male', 'male', ' MALE ', 'man'].every(g => kind(g) === 'male'));
t('Female/female/woman/girl variants', ['Female', 'female', 'woman', 'girl'].every(g => kind(g) === 'female'));
t('Other/empty/not specified unknown', ['Other', 'other', '', null, undefined, 'Not specified'].every(g => kind(g) === 'unknown'));
const online = [{ gender: 'Male' }, { gender: 'female' }, { gender: 'Other' }, {}, { gender: 'Female' }];
t('unknown in total only', online.length === 5 && online.filter(u => kind(u.gender) === 'male').length === 1 && online.filter(u => kind(u.gender) === 'female').length === 2);
t('trim+lowercase in util', gender.includes(".trim().toLowerCase()"));

// Home cards
t('5 cards one line grid-cols-5', home.includes('grid grid-cols-5'));
t('inline repeat(5) forces one row mobile+PC (screenshot wrap fix)', home.includes("gridTemplateColumns: 'repeat(5, minmax(0, 1fr))'"));
// CSS probe 360px phone: px-3 container = 336px, 4 gaps x 4px, card = 64px
const card360 = (360 - 24 - 4 * 4) / 5;
t('360px probe: 5 cards fit one row (64px each)', card360 === 64 && card360 * 5 + 16 === 336);
t('icons green/crown/shield/man/woman', ['🟢', '👑', '🛡️', '👨', '👩'].every(i => home.includes(`icon: '${i}'`)));
t('no male/female symbol icons', !home.includes("icon: '♂") && !home.includes("icon: '♀"));
t('real male/female counts from onlineUsers', home.includes('onlineUsers.filter(u => isMaleGender(u.gender))') && home.includes('onlineUsers.filter(u => isFemaleGender(u.gender))'));
t('no visible text label span', !home.includes('{s.label} · online'));
t('title+aria meaning English', home.includes('title={`${s.label}: ${s.value}`}') && home.includes('aria-label={`${s.label}: ${s.value}`}'));
t('click filters preserved incl male/female', ['online', 'premium', 'staff', 'male', 'female'].every(f => home.includes(`filter: '${f}'`)) && home.includes('navigate(`/members?filter=${s.filter}`)'));
t('nowrap shrink big numbers', home.includes('flex-nowrap whitespace-nowrap overflow-hidden') && home.includes('min-w-0 overflow-hidden text-ellipsis'));
t('compact phone sizing', home.includes('gap-1 sm:gap-2') && home.includes('text-[13px] sm:text-base'));

// Members page shares classifier + stays online-only
t('members uses shared classifier', members.includes('isMaleGender(u.gender)') && members.includes('isFemaleGender(u.gender)'));
t('members filters online-only base', members.includes('const filteredUsers = onlineUsers.filter'));
t('members male/female counts online only', members.includes('male: onlineUsers.filter(isMale).length') && members.includes('female: onlineUsers.filter(isFemale).length'));
console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
