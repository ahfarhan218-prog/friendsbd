// Manual Forum Quiz harness (2026-12-24): status derivation, Winner
// Selection visibility, final-info gating, tab order, push timing,
// reward Pending -> Given -> Done wiring. Pure unit + source checks,
// no DB / network.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const { quizStatus, canSelectWinners, canManageQuiz, serializeQuiz } = require('../utils/manualQuiz');
const now = 1_800_000_000_000;
const base = {
  id: 'mq_1', serial: 7, topicId: 'T-1', topicTitle: 'Friday Quiz',
  hostId: 'host1', hostName: 'Host', hostRole: 'moderator',
  addedById: 'mod1', quizType: 'live',
  startAt: now + 3600000, endAt: now + 7200000,
  rulesLink: '/rules?tab=quiz', rewardStatus: 'none', winners: [],
};
check('upcoming before start', quizStatus(base, now) === 'upcoming');
check('running between start and end', quizStatus(base, now + 3600000) === 'running');
check('closed at end time', quizStatus(base, now + 7200000) === 'closed');
check('closed stamp wins over clock', quizStatus({ ...base, closedAt: now }, now) === 'closed');
check('cancelled stamp wins', quizStatus({ ...base, cancelledAt: now }, now + 3600000) === 'cancelled');

const admin = { id: 'admin1', role: 'admin' };
const staffHost = { id: 'host1', role: 'moderator' };
const otherMod = { id: 'mod2', role: 'moderator' };
const normalHost = { id: 'host1', role: 'user' };
const member = { id: 'u9', role: 'user' };
check('admin selects winners on any quiz', canSelectWinners(admin, base) === true);
check('staff host selects winners on own topic', canSelectWinners(staffHost, base) === true);
check('other moderator cannot select winners', canSelectWinners(otherMod, base) === false);
check('normal-user host cannot select winners', canSelectWinners(normalHost, base) === false);
check('member cannot select winners', canSelectWinners(member, base) === false);
check('adder moderator can manage, member cannot',
  canManageQuiz({ id: 'mod1', role: 'moderator' }, base) === true && canManageQuiz(member, base) === false);

const upcoming = serializeQuiz(base, admin, null, now);
check('upcoming card hides final info',
  upcoming.endAt === undefined && upcoming.participants === undefined);
check('quiz code serial padded', upcoming.quizCode === 'Q-007');
const closed = serializeQuiz({ ...base, closedAt: now + 7200000 }, staffHost, 36, now + 7200000);
check('closed card shows final info',
  closed.endAt === base.endAt && closed.participants === 36 && closed.rewardPool === undefined);
check('winner button flag only closed + permitted',
  closed.canSelectWinners === true
  && serializeQuiz(base, staffHost, null, now).canSelectWinners === false
  && serializeQuiz({ ...base, closedAt: now }, member, 3, now).canSelectWinners === false);

const page = read('pages/ManualQuiz.tsx');
const tabOrder = ['running', 'upcoming', 'closed', 'all'].map(t => page.indexOf(`id: '${t}'`));
check('tabs Running Upcoming Closed All in order',
  tabOrder.every((v, i) => v >= 0 && (i === 0 || v > tabOrder[i - 1])));
check('site palette only navy/blue header',
  page.includes('from-[#1e3a8a] to-[#2563eb]') && page.includes('bg-[#f0f7ff]'));
check('list rows topic/host/type/start, no push rows on card',
  ['Topic ID', 'Host', 'Quiz Type', 'Start Time'].every(s => page.includes(s))
  && !page.includes('label="Host Push"') && !page.includes('label="Member Push"'));
check('host name clickable to profile',
  page.includes('encodeURIComponent(quiz.hostUsername || quiz.hostId)'));
check('final info labels present', ['End Time', 'Time Left', 'Participants'].every(s => page.includes(s)));
check('type Live / Non-Live only', page.includes("value=\"live\"") && page.includes("value=\"non-live\""));
check('auto title + host readonly', page.includes('Topic Title (auto)') && page.includes('Host (auto'));
check('add modal above bottom nav + sticky footer', (page.match(/z-\[120\]/g)||[]).length===2 && (page.match(/sticky bottom-0/g)||[]).length===2 && page.includes('100dvh'));
check('staff PIN gate wraps add + winner forms', (page.match(/<StaffPinGate>/g) || []).length >= 2);
check('no stale reward-pool setter crashes Add Quiz click', !page.includes('setRewardPool'));
check('header Add Quiz opens form', page.includes('onClick={openAdd}') && page.includes('setShowForm(true)'));
check('submit clickable + auto topic check, not silently disabled',
  page.includes('disabled={formBusy}') && page.includes('const found = await doLookup(topicId)')
  && !page.includes('disabled={formBusy || (!editing && !lookup?.topic)}'));
check('add buttons styled gradient + icon circle',
  page.includes('from-white via-[#dbeafe] to-white') && page.includes('via-[#2563eb] to-[#0ea5e9]'));

const route = read('server/routes/manualQuizzes.js');
const util = read('server/utils/manualQuiz.js');
check('add quiz staff PIN gated', route.includes("router.post('/', authenticateToken, requireAdminOrMod"));
check('duplicate topic blocked', route.includes('already has a quiz'));
check('serial counter atomic', route.includes('ManualQuizCounter.findOneAndUpdate'));
check('reward request pending, approve given, publish done',
  route.includes("rewardStatus: 'pending'") && route.includes("rewardStatus: 'given'") && route.includes("rewardStatus: 'done'"));
check('no reward pool field/display/cap', !page.includes('Reward Pool') && !route.includes('rewardPool') && !util.includes('rewardPool'));
check('participants only winners', route.includes('Every winner must be a participant'));
check('chatgirl result shout deduped', route.includes('manual-quiz-result:'));
check('push host T-10 member T-5 started',
  util.includes('startAt - 10 * MIN') && util.includes('startAt - 5 * MIN') && util.includes('Quiz is Running'));
check('auto close locks topic', util.includes('isLocked: true'));
check('push claims atomic flags', util.includes('claimFlag'));
const app = read('App.tsx');
check('manual route added, old quiz still hidden',
  app.includes('path="/manual-quiz"') && app.includes('QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps"'));
const topic = read('pages/TopicThreadDetails.tsx');
check('topic winner button server-flag gated in 3-dot menu, no quiz banner',
  topic.includes('manualQuiz?.canSelectWinners') && topic.includes('onWinnerSelection=')
  && !topic.includes('manualQuiz.quizCode') && !topic.includes('Host: {manualQuiz.hostName}')
  && read('components/TopicOptionsPane.tsx').includes('label="Winner Selection"'));
check('apps tile present', read('constants.tsx').includes("id: 'manual-quiz'") && read('pages/Apps.tsx').includes("'manual-quiz'"));

console.log(`\nmanualQuiz: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
