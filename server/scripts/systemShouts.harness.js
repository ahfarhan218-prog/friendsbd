// System shouts: District/winner posted by Chatgirl, excluded from counts.
const fs = require('fs'); const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
let pass = 0, fail = 0;
const t = (n, c) => { if (c) { pass++; } else { fail++; console.log('FAIL', n); } };

const util = read('server/utils/systemShout.js');
t('chatgirl author', util.includes("userId: CHATGIRL_ID") && util.includes("isSystem: true"));
t('dedupe insert-only', util.includes('$setOnInsert') && util.includes('sysshout_'));
t('legacy predicate', util.includes("startsWith('dcshout_')"));
t('migration idempotent', util.includes('migrateLegacySystemShouts') && util.includes("isSystem: { $ne: true }"));
t('startup migration', read('server/index.js').includes('migrateLegacySystemShouts'));

const dc = read('server/utils/districtConquest.js');
t('capture from previous owner', dc.includes('captured ${district.name}${defender ? ` from ${defender.name}`'));
t('revenge from previous owner', dc.includes('recaptured ${district.name}${defender ? ` from ${defender.name}`'));
t('empty claim text+price', dc.includes('claimed ${district.name}! ${price} pts paid'));
t('shield shout', dc.includes('protected ${district.name} with a ${shieldType} shield'));
t('division shout', dc.includes('completed ${district.division} Division!'));
t('champion winner shout', dc.includes('District Conquest Champion:'));
const route = read('server/routes/districtConquest.js');
t('district route system author', route.includes('postSystemShout') && !route.includes('dcshout_'));

const approve = read('server/utils/approveReward.js');
t('quiz winner shout', approve.includes('🏆 Winner: ${username} won ${rp.ordinal(position)} place in ${quizTitle}!'));
t('forum winner shout', (approve.match(/postCelebrationShout\(/g) || []).length >= 3);
t('winner dedupe per approval', approve.includes('winner:${approvalId}'));
t('mmc winner shout', read('server/utils/magicMysteryCastle.js').includes('won the Magic Mystery Castle reward'));
t('lotto winner shout', read('server/routes/lotto.js').includes('won the Lotto prize'));

const hl = read('utils/highlightsToday.ts');
t('top shouter excludes system', hl.includes('memberShouts(Array.isArray(todayShouts)'));
t('top member excludes system', hl.includes('memberShouts(todayShouts || [])'));
t('home excludes system', read('pages/Home.tsx').includes('memberShouts(filterTodayDhaka(shouts'));
t('highlights count member only', read('pages/Highlights.tsx').includes('shoutsTodayTotal') && read('server/utils/todayShouters.js').includes('isSystem: { $ne: true }'));
t('stats top-shouters excludes', read('server/routes/stats.js').includes("$match: { isSystem: { $ne: true }"));
t('profile shoutCount excludes', read('server/routes/users.js').includes('isSystem: { $ne: true }'));
t('model fields', read('server/models/Shout.js').includes('systemSource'));
t('no AP path in util', !/ap|points/i.test(util.replace(/no AP\/XP[^\n]*/g, '').replace(/AP \/ activity/g, '')));

console.log(`systemShouts ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
