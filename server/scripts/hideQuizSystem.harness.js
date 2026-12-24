const fs = require('fs');
let n = 0, f = 0;
const ok = (c, m) => { n++; if (!c) { f++; console.log('FAIL', m); } };
const read = (p) => fs.readFileSync(p, 'utf8');

const flag = read('utils/quizVisibility.ts');
ok(flag.includes('QUIZ_SYSTEM_HIDDEN = true'), 'flag on');
ok(flag.includes('District Conquest daily quiz'), 'district quiz untouched note');

const app = read('App.tsx');
ok(app.includes('path="/quiz"') && app.includes('QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps"'), 'quiz route redirects');
ok(app.includes('path="/quiz/new"') && app.includes('QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps"'), 'quiz/new redirects');
ok(app.includes('path="/rp/host"') && app.includes('QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps"'), 'rp host redirects');
ok(app.includes("import Quiz from './pages/Quiz'"), 'quiz page code preserved');
ok(app.includes('protect(<Quiz />)'), 'quiz route preserved behind flag');

ok(read('constants.tsx').includes('QUIZ_SYSTEM_HIDDEN ? [] : [{ id: AppRoute.QUIZ'), 'apps tile hidden');
ok(read('pages/Apps.tsx').includes('if (!QUIZ_SYSTEM_HIDDEN)'), 'apps quiz count fetch skipped');
ok(read('pages/Home.tsx').includes('{!QUIZ_SYSTEM_HIDDEN && <HomeQuizCard'), 'home card hidden');
ok(read('components/Layout.tsx').includes('if (QUIZ_SYSTEM_HIDDEN) return;'), 'quiz toast hidden');
ok(read('pages/EliteTools.tsx').includes("t.id === 'elite-quiz'"), 'elite quiz tool hidden');
ok(read('pages/Rewards.tsx').includes("route: '/winners'"), 'rewards quiz link replaced');
ok(read('pages/Winners.tsx').includes("QUIZ_SYSTEM_HIDDEN ? 'forum' : 'quiz'"), 'winners quiz tab hidden, forum default');
ok(read('pages/DailyMissions.tsx').includes("m.id === 'w_quiz'"), 'quiz mission hidden');
ok(read('pages/Challenges.tsx').includes('{!QUIZ_SYSTEM_HIDDEN && (<div'), 'quiz challenge hidden');
ok(read('pages/Notifications.tsx').includes("startsWith('/quiz')"), 'quiz notifications hidden');
ok(read('pages/ModTools.tsx').includes("'live-quiz-manage'"), 'mod quiz tools hidden');
ok(read('pages/ModToolRunner.tsx').includes("'quiz-question-review'"), 'mod quiz runner blocked');

// Preserve: server API + pages untouched
ok(fs.existsSync('server/routes/quizzes.js'), 'quiz API preserved');
ok(fs.existsSync('pages/ModernQuizDashboard.tsx'), 'quiz dashboard preserved');
ok(fs.existsSync('pages/DistrictConquest.tsx'), 'district page preserved');
const district = read('pages/DistrictConquest.tsx');
ok(!district.includes('quizVisibility'), 'district quiz untouched by flag');

console.log(`hideQuizSystem ${n - f}/${n}`);
process.exit(f ? 1 : 0);
