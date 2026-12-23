// Static + unit harness: Apps partial fixes, Group D (Cricket2 local
// host / Duels server game / Elite bigger inbox+storage / Reminders
// server watcher / BB Dashboard). Run: node server/scripts/appsPartialD.harness.js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-not-a-real-secret';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const cricket = read('pages/Cricket2.tsx');
const duelsUi = read('pages/Duels.tsx');
const duelsRoute = read('server/routes/duels.js');
const duelModel = read('server/models/Duel.js');
const siteFeatures = read('services/siteFeatures.ts');
const messages = read('server/routes/messages.js');
const upload = read('server/routes/upload.js');
const eliteTools = read('pages/EliteTools.tsx');
const remindersUi = read('pages/Reminders.tsx');
const remindersRoute = read('server/routes/reminders.js');
const reminderWatcher = read('server/utils/reminderWatcher.js');
const layout = read('components/Layout.tsx');
const serverIndex = read('server/index.js');
const bbDash = read('pages/BBCodeDashboard.tsx');
const bbEditor = read('pages/BBCodeEditor.tsx');
const blogRoute = read('server/routes/blog.js');
const blogModel = read('server/models/BlogPost.js');

// 1 ─ Cricket2 honest local host.
ok('cricket per-user key', cricket.includes('cricket2_state_${id') && !cricket.includes("localStorage.getItem('cricket2_state')"));
ok('cricket blank defaults', cricket.includes('const BLANK_SETUP') && cricket.includes("homeTeam: ''") && cricket.includes("matchNo: ''"));
ok('cricket no sample/FortiBD', !/FortiBD|SRCC|'SCS'|'QRK'|Faruk|Nahian|Rhetoric/.test(cricket));
ok('cricket device-only label', cricket.includes('Device-only host tool') && cricket.includes('not saved on the server'));
ok('cricket New Match reset', cricket.includes('newMatch') && cricket.includes('New Match') && cricket.includes('setSetup(BLANK_SETUP)'));
ok('cricket persist batter/bowler edits', cricket.includes('updateGame({ batterName:') && cricket.includes('updateGame({ bowlerName:'));
ok('cricket persist backup', cricket.includes('backupPlayer') && cricket.includes('onBackupChange') && cricket.includes('backupValue={setup.backupPlayer}'));
ok('cricket persist bbcode edits', cricket.includes('updateGame({ bbcode:'));
ok('cricket End Innings target/swap', cricket.includes('endInnings') && cricket.includes('target: gameState.runs + 1') &&
  cricket.includes('setup.team2Batters[0]') && cricket.includes('setup.team2Bowlers[0]'));
ok('cricket wickets guard', cricket.includes('MAX_WICKETS = 6') && cricket.includes('Math.min(MAX_WICKETS') &&
  cricket.includes('scoringLocked'));

// 2 ─ Duels real server game.
ok('duel model match + cancelled/expired', duelModel.includes('pendingMoves') &&
  duelModel.includes("'cancelled', 'expired'") && duelModel.includes('expiresAt'));
ok('duel move endpoint 1-6', duelsRoute.includes("router.post('/:id/move'") &&
  duelsRoute.includes('MOVE_MIN = 1') && duelsRoute.includes('MOVE_MAX = 6') && duelsRoute.includes('WINS_NEEDED = 3'));
ok('duel moves stripped via serialize', duelsRoute.includes('serializeDuel') &&
  duelsRoute.includes('const { match, ...rest } = duel;') &&
  !duelsRoute.includes('res.json(duels)') && !/duel: updated \}/.test(duelsRoute));
ok('duel server winner + existing caps', duelsRoute.includes('awardDuelWinner') &&
  duelsRoute.includes('const DUEL_WIN_RP = 20') && duelsRoute.includes('const ELITE_DUEL_WIN_RP = 40'));
ok('duel names populate', duelsRoute.includes('challengerName: nameMap[duel.challengerId]') &&
  duelsRoute.includes('opponentName: nameMap[duel.opponentId]'));
ok('duel challenger cancel', duelsRoute.includes("router.post('/:id/cancel'") &&
  duelsRoute.includes('Only the challenger can cancel'));
ok('duel expiry 48h lazy', duelsRoute.includes('PENDING_TTL_MS = 48') && duelsRoute.includes('expireIfStale'));
ok('duel self-report legacy only', duelsRoute.includes('results cannot be self-reported') &&
  duelsRoute.includes('duel.match && duel.match.enabled'));
ok('duel tie replayed', duelsRoute.includes("'match.round': roundWinnerId ? round + 1 : round"));
ok('duel UI move picker + cancel + legacy label', duelsUi.includes('duelsApi.move(d.id, n)') &&
  duelsUi.includes('duelsApi.cancel(d.id)') && duelsUi.includes('Legacy duel') &&
  duelsUi.includes('myMoveSubmitted'));
ok('duelsApi move/cancel', siteFeatures.includes('/move`') && siteFeatures.includes('/cancel`'));

// Unit: serializeDuel really strips pending moves and populates names.
(async () => {
  try {
    const { serializeDuel } = require('../routes/duels');
    const fake = {
      id: 'd1', challengerId: 'a', opponentId: 'b', game: 'ludo', status: 'accepted',
      createdAt: Date.now(),
      match: {
        enabled: true, round: 2, challengerWins: 1, opponentWins: 0,
        pendingMoves: { challenger: 6, opponent: null },
        rounds: [{ round: 1, challengerMove: 5, opponentMove: 3, winnerId: 'a', at: 1 }],
      },
    };
    const out = await serializeDuel(fake, 'b', { a: 'Alice', b: 'Bob' });
    const json = JSON.stringify(out);
    ok('serialize strips pending move value', !json.includes('"challenger":6') && !('match' in out));
    ok('serialize submitted flags viewer-relative', out.gameState.opponentMoveSubmitted === true && out.gameState.myMoveSubmitted === false);
    ok('serialize names + revealed rounds', out.challengerName === 'Alice' && out.opponentName === 'Bob' &&
      out.gameState.rounds[0].challengerMove === 5);
  } catch (e) {
    ok('serialize unit ran (' + e.message + ')', false);
  }

  // 3 ─ Elite bigger inbox/storage.
  ok('inbox conversation 50->200 elite DB', messages.includes('isPremiumActive(caller) ? 200 : 50') &&
    messages.includes('User.findOne({ id: req.user.id })'));
  ok('upload 20->50 elite DB', upload.includes('UPLOADS_PER_DAY = 20') &&
    upload.includes('UPLOADS_PER_DAY_ELITE = 50') && upload.includes('isPremiumActive(caller)'));
  ok('elite card existing + counts derived', eliteTools.includes("id: 'bigger-inbox'") &&
    eliteTools.includes("kind: 'existing'") && eliteTools.includes('const NEW_TOOLS: ToolDef[] = [];') &&
    eliteTools.includes('All (${ALL_TOOLS.length})') && eliteTools.includes('String(EXISTING_TOOLS.length)') &&
    !eliteTools.includes("'Coming soon (1)'") && !eliteTools.includes("value: '30'"));
  ok('elite card real limits text', eliteTools.includes('200 conversations') && eliteTools.includes('50 files a day'));

  // 4 ─ Reminders server watcher.
  ok('reminder watcher atomic claim', reminderWatcher.includes('isNotified: { $ne: true }') &&
    reminderWatcher.includes('findOneAndUpdate'));
  ok('reminder watcher notify+socket', reminderWatcher.includes("emitToUser(rem.userId, 'notification:new'") &&
    reminderWatcher.includes("'reminder:due'") && reminderWatcher.includes('reminder_${rem._id}'));
  ok('reminder watcher stale 24h', reminderWatcher.includes('STALE_AFTER_MS = 24') &&
    reminderWatcher.includes('const stale ='));
  ok('reminder watcher started long-lived', serverIndex.includes('startReminderWatcher(30000)'));
  ok('layout local checker removed', !layout.includes('friends_bd_reminders') && !layout.includes('checkReminders'));
  ok('reminder delete id fix', remindersUi.includes('r.id !== id') && !remindersUi.includes('r._id !== id'));
  ok('reminder footer honest', remindersUi.includes('saved on the server') && !remindersUi.includes('Ephemeral storage only'));
  ok('reminder past validation client+server', remindersUi.includes('Reminder time must be in the future.') &&
    remindersRoute.includes('Reminder time must be in the future.') && remindersRoute.includes('due <= Date.now()'));

  // 5 ─ BB Dashboard. (Blog member post stays Group B: no admin gate.)
  ok('blog like toggle likedBy', blogModel.includes('likedBy: [String]') &&
    blogRoute.includes("router.post('/:id/like'") && blogRoute.includes('$addToSet: { likedBy: req.user.id }') &&
    blogRoute.includes('$pull: { likedBy: req.user.id }'));
  ok('blog likedBy stripped + likedByMe', blogRoute.includes('const { likedBy, ...rest } = post;') &&
    blogRoute.includes('likedByMe'));
  ok('blog member post not re-restricted', blogRoute.includes("router.post('/', authenticateToken, async") &&
    !blogRoute.includes('requireAdmin'));
  ok('bb like toggle UI', bbDash.includes('/like`') && bbDash.includes('likedByMe') && bbDash.includes('toggleLike'));
  ok('bb share copy', bbDash.includes('navigator.clipboard.writeText(url)') && bbDash.includes('/blog/view/${post.id}') &&
    bbDash.includes('Link copied'));
  ok('bb views nonbutton no comment', bbDash.includes('👁️') && !bbDash.includes('💬') &&
    /<span className="flex items-center gap-1\.5 text-slate-500" title="Views">/.test(bbDash));
  ok('bb filters real categories', bbDash.includes('BB_CATEGORIES') && bbDash.includes("id: 'shout'") &&
    bbDash.includes('extraTags') && !bbDash.includes("filter.toLowerCase()"));
  ok('bb editor category selector', bbEditor.includes('BB_CATEGORIES.filter') && bbEditor.includes('tags: [category]'));
  ok('bb editor res.ok error', bbEditor.includes('if (!res.ok || !data.post') && bbEditor.includes('setPublishError'));
  ok('bb fetch retry', bbDash.includes('loadError') && bbDash.includes('onClick={load}') && bbDash.includes('Retry'));

  console.log(`appsPartialD harness: ${pass}/${pass + fail} pass`);
  process.exit(fail ? 1 : 0);
})();
