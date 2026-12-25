// Topic Closed option harness (2026-12-25): static wiring checks.
const fs = require('fs');
const read = (p) => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };

const forum = read('server/routes/forum.js');
const pane = read('components/TopicOptionsPane.tsx');
const details = read('pages/TopicThreadDetails.tsx');
const list = read('pages/TopicListView.tsx');

check('owner patch fields include isLocked', forum.includes("THREAD_OWNER_PATCH_FIELDS = [...THREAD_CREATE_FIELDS, 'isLocked']"));
check('pin/views stay mod-only', forum.includes("f !== 'isLocked'") && forum.includes("'isPinned'"));
check('isLocked boolean validated', forum.includes("typeof req.body.isLocked !== 'boolean'"));
check('closed topic reply blocked server-side', forum.includes("error: 'topic-closed'"));
check('staff exception on closed reply', forum.includes('MODERATOR_ROLES.includes(postAuthor.role)'));
check('missing thread 404 on post', forum.includes("if (!targetThread) return res.status(404)"));
check('General Close/Reopen for author+staff', pane.includes("(isAuthor || isStaff)") && pane.includes("'Close Topic'") && pane.includes("'Reopen Topic'"));
check('Manage toggle Close Topic', pane.includes('label="Close Topic"'));
check('Info status Closed', pane.includes("thread.isLocked ? 'Closed' : 'Open'"));
check('no Lock Topic label left in pane', !pane.includes('Lock Topic') && !pane.includes('Unlock'));
check('banner Topic Closed', details.includes('Topic Closed'));
check('reply box closed text', details.includes('This topic is closed. New replies are disabled.'));
check('list badge Closed', list.includes('>Closed</span>'));
check('creator reopen guard', forum.includes('thread.lockedBy !== req.user.id'));
check('lockedBy stamped server-side', forum.includes('updates.lockedBy ='));
check('auto-close stamps system', read('server/routes/manualQuizzes.js').includes("lockedBy: 'system'"));
check('UI hides staff-closed reopen from author', pane.includes('thread.lockedBy === currentUser?.id'));
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
