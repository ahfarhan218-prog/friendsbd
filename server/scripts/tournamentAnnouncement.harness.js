// Tournament Announcement harness (2026-12-25): one-player-one-team,
// match sync validation, status, topic body, no-reward, wiring.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const repo = path.join(__dirname, '..', '..');
const util = require('../utils/tournamentAnnouncement');
let pass = 0;
const ok = (cond, name) => { assert(cond, name); pass++; console.log('ok -', name); };

const person = (id, name) => ({ userId: id, name, username: name.toLowerCase(), avatar: '' });
const teamA = { id: 'a', name: 'Alpha', captain: person('u1', 'Hasu'), viceCaptain: person('u2', 'Robin'),
  players: [person('u1', 'Hasu'), person('u2', 'Robin'), person('u3', 'Farhan'), person('u4', 'Nabil'), person('u5', 'Sakib'), person('u6', 'Tamim')] };
const teamB = { id: 'b', name: 'Beta', captain: person('u7', 'ShahRiaR'), viceCaptain: null,
  players: [person('u7', 'ShahRiaR'), person('u8', 'Arif'), person('u9', 'Rasel'), person('u10', 'Milon')] };

ok(util.validateTeams([teamA, teamB]) === null, 'valid teams pass');
ok(/only one team/.test(util.validateTeams([teamA, { ...teamB, players: [...teamB.players, person('u3', 'Farhan')] }]) || ''),
  'one player two teams blocked');
ok(/only one team/.test(util.validateTeams([teamA, { ...teamB, captain: person('u1', 'Hasu') }]) || ''),
  'captain in two teams blocked');
ok(/captain and vice/.test(util.validateTeams([{ ...teamA, viceCaptain: person('u1', 'Hasu') }, teamB]) || ''),
  'captain=vice blocked');
ok(/at least 2 teams/.test(util.validateTeams([teamA]) || ''), 'one team blocked');
ok(/added twice/.test(util.validateTeams([teamA, { ...teamB, name: 'alpha' }]) || ''), 'duplicate team name blocked');
ok(util.squadOf(teamA).length === 6, 'squad includes captain+vice once');

ok(util.validateMatchInput({ team1: teamA, team2: teamB, playerNumber: 4 }) === null, '4/4 with squads 6+4 passes');
ok(/at least 6/.test(util.validateMatchInput({ team1: teamA, team2: teamB, playerNumber: 6 }) || ''),
  '6/6 blocked when squad is 4');
ok(/same team/.test(util.validateMatchInput({ team1: teamA, team2: teamA, playerNumber: 4 }) || ''), 'same team both sides blocked');
ok(/4\/4, 5\/5 or 6\/6/.test(util.validateMatchInput({ team1: teamA, team2: teamB, playerNumber: 7 }) || ''),
  'player number outside dropdown blocked');

const now = 1000000;
ok(util.matchStatus({ startAt: now + 1 }, now) === 'upcoming', 'status upcoming');
ok(util.matchStatus({ startAt: now - 1 }, now) === 'running', 'status running until manual close');
ok(util.matchStatus({ startAt: now - 1, closedAt: now }, now) === 'closed', 'status closed');
ok(util.matchStatus({ startAt: now + 1, cancelledAt: now }, now) === 'cancelled', 'status cancelled');

const match = {
  tournamentFullName: 'FBD Cricket League', tournamentShortName: 'FCL', season: 1, matchNo: 3,
  team1: teamA, team2: teamB, playerNumber: 4, startAt: Date.UTC(2026, 11, 25, 16, 0),
  topicId: '99', hostId: 'staff1',
};
ok(util.topicTitleFor(match) === '🏆 FCL · Season 1 · Match 3 — Alpha vs Beta', 'topic title');
const body = util.topicBodyFor(match);
ok(body.includes('[user]Hasu[/user]') && body.includes('[user]ShahRiaR[/user]'), 'captain mentions in topic');
ok(body.includes('[rules]') && body.includes('[refresh]'), 'rules + refresh in topic');
ok(body.includes('Players: 4/4'), 'player number in topic');
ok(!/reward|RP|Plusses/i.test(body), 'no reward in topic body');

const admin = { id: 'x', role: 'admin' };
const host = { id: 'staff1', role: 'moderator' };
const otherMod = { id: 'staff2', role: 'moderator' };
const member = { id: 'staff1', role: 'user' };
ok(util.canManageMatch(admin, match) && util.canManageMatch(host, match), 'admin + staff host manage');
ok(!util.canManageMatch(otherMod, match) && !util.canManageMatch(member, match), 'other staff/member cannot manage');

const closed = { ...match, id: 'm1', closedAt: now, winnerTeamId: 'a', winnerTeamName: 'Alpha' };
const serClosed = util.serializeMatch(closed, admin, now);
ok(serClosed.winnerTeamName === 'Alpha' && serClosed.canSelectWinner === true, 'winner shows after close');
const serRunning = util.serializeMatch({ ...match, id: 'm1', winnerTeamId: 'a', winnerTeamName: 'Alpha' }, admin, match.startAt + 1);
ok(serRunning.winnerTeamName === undefined && serRunning.canClose === true, 'winner hidden + canClose while running');
ok(!('rewardStatus' in serClosed) && !('rpAmount' in serClosed), 'no reward fields serialized');

// Source checks: wiring + no-reward + push windows.
const read = f => fs.readFileSync(path.join(repo, f), 'utf8');
const routes = read('server/routes/tournamentAnnouncements.js');
ok(routes.includes("requireAdminOrMod"), 'staff PIN gate on writes');
ok(!/rpAmount|plussesAmount|rewardStatus|approveApproval/.test(routes), 'no reward code in routes');
ok(routes.includes('createMatchTopic'), 'auto topic create');
ok(routes.includes('sendChatgirlInboxMessage') && routes.includes('notifyUser'), 'captain inbox + notification');
const utilSrc = read('server/utils/tournamentAnnouncement.js');
ok(utilSrc.includes('startAt - 10 * MIN') && utilSrc.includes('startAt - 5 * MIN'), 'captain 10m + member 5m push');
ok(utilSrc.includes("id: 'fbd-tournament'"), 'FBD Tournament category');
ok(read('server/routes/forum.js').includes("'fbd-tournament'"), 'category in forum defaults (auto-add)');
ok(read('server/index.js').includes('/api/tournament-announcements'), 'route registered');
ok(read('server/index.js').includes('startTournamentWatcher'), 'watcher started');
ok(read('App.tsx').includes('/tournament-announcement'), 'page route');
ok(read('constants.tsx').includes("'tournament-announcement'"), 'apps tile');
ok(read('pages/Apps.tsx').includes("'tournament-announcement'"), 'apps valid route');
const home = read('pages/Home.tsx');
ok(home.includes('🏆 Tournament') && home.includes('animate-marquee') && home.includes('/tournament-announcement?tab='), 'home strip marquee + click');
const page = read('pages/TournamentAnnouncement.tsx');
for (const s of ['Add Tournament', 'Add Match', 'Player Number', '4/4', '5/5', '6/6',
  'Running', 'Upcoming', 'Closed', 'All', 'Select Winner Team', 'StaffPinGate',
  'Already in a team', 'match e reward nai']) {
  ok(page.includes(s), `page has: ${s}`);
}
ok(read('pages/TopicThreadDetails.tsx').includes('tournament-announcement?tab=closed&winners='), 'topic 3-dot winner link');

console.log(`\n${pass} pass`);
