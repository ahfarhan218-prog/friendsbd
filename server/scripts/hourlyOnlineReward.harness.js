// Hourly online reward harness: bucket math from per-day online time.
const fs = require('fs'); const path = require('path');
const h = require('../utils/hourlyOnlineReward');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`); };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

ok('59m no bucket', h.eligibleBuckets(59 * 60) === 0);
ok('60m one bucket', h.eligibleBuckets(3600) === 1);
ok('119m still one', h.eligibleBuckets(119 * 60) === 1);
ok('120m second catch-up', h.eligibleBuckets(7200) === 2);
ok('cap 12/day', h.eligibleBuckets(20 * 3600) === 12);
ok('progress 45/60', h.rewardProgress(45 * 60, 0).progressMinutes === 45);
ok('progress after 1 grant', h.rewardProgress(90 * 60, 1).progressMinutes === 30);
ok('capped progress', h.rewardProgress(13 * 3600, 12).capped === true);
ok('credit elapsed 60s', h.creditSeconds(100000, 160000) === 60);
ok('idle gap capped 180s', h.creditSeconds(0 + 100000, 100000 + 3600 * 1000) === 180);
ok('first heartbeat no credit', h.creditSeconds(undefined, Date.now()) === 0);
ok('clock skew no credit', h.creditSeconds(200000, 100000) === 0);
ok('standard rate', JSON.stringify(h.RATES.standard) === JSON.stringify({ ap: 10, plusses: 10, xp: 5 }));
ok('elite rate', JSON.stringify(h.RATES.elite) === JSON.stringify({ ap: 15, plusses: 15, xp: 5 }));
const today = h.dhakaDay();
ok('day reset state', h.stateOf({ lastOnlineDate: '2000-01-01', todayOnlineTime: 7200, onlineHourGrantDay: '2000-01-01', onlineHourGrantsToday: 5 }).todaySeconds === 0);
ok('migration catch-up eligible', h.eligibleBuckets(h.stateOf({ lastOnlineDate: today, todayOnlineTime: 3 * 3600, onlineHourGrantDay: today, onlineHourGrantsToday: 1 }).todaySeconds) - 1 === 2);

const util = read('server/utils/hourlyOnlineReward.js');
ok('atomic bucket CAS filter', util.includes('onlineHourGrantsToday: st.grantsToday'));
ok('heartbeat CAS stamp', util.includes('lastOnlineHeartbeatAt: user.lastOnlineHeartbeatAt'));
ok('notification with balance', util.includes('Balance: ${updated.ap} AP'));
const users = read('server/routes/users.js');
ok('client seconds ignored', users.includes('client-sent') && users.includes('recordOnlineHeartbeat(req.params.userId)'));
const app = read('App.tsx');
ok('no localStorage hourly timer', !app.includes('ap_session_seconds') && !app.includes("adjustUserAP(user.id, 'ONLINE_TIME_PER_HOUR')"));
ok('no document.hidden stop', !app.includes('if (document.hidden) return;'));
const card = read('components/HomeProfileCard.tsx');
ok('home progress x/60m', card.includes('Hourly reward: {hourlyProgressMin}/60m'));

console.log(`\n${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
