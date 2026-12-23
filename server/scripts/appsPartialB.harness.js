// Static harness: Apps partial fixes, Group B (Blog / Events / Groups
// chat / Saved / Scheduled). Run: node server/scripts/appsPartialB.harness.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const blog = read('server/routes/blog.js');
const blogList = read('pages/Blog.tsx');
const blogEditor = read('pages/BlogEditor.tsx');
const blogViewer = read('pages/BlogViewer.tsx');
const events = read('server/routes/events.js');
const calendar = read('pages/Calendar.tsx');
const seed = read('server/starterSeed.js');
const push = read('server/utils/pushScheduler.js');
const groups = read('server/routes/groups.js');
const groupMsgModel = read('server/models/GroupMessage.js');
const groupsUi = read('pages/Groups.tsx');
const saved = read('server/routes/saved.js');
const savedUi = read('pages/SavedPosts.tsx');
const siteFeatures = read('services/siteFeatures.ts');
const scheduledUi = read('pages/ScheduledShouts.tsx');
const adminSections = read('components/siteFeatures/AdminFeatureSections.tsx');
const contentTools = read('pages/modtools/contentTools.tsx');
const scheduledItem = read('server/models/ScheduledItem.js');
const dueRunner = read('server/utils/dueRunner.js');

// 1 ─ Blog: member POST, owner/admin PATCH+DELETE, PIN admin-on-other,
//     draft owner/admin only, BBCode viewer, owner edit/delete UI.
ok('blog POST member (no admin gate)', blog.includes("router.post('/', authenticateToken, async") && !blog.includes('requireAdmin'));
ok('blog author from token only', blog.includes('authorId: req.user.id') && !blog.includes('req.body.authorId'));
ok('blog PATCH+DELETE+review owner-or-admin', (blog.match(/requireOwnerOrAdmin\(req, res, existing, user\)/g) || []).length === 3);
ok('blog PIN only admin-on-other', blog.includes('if (post.authorId === user.id) return true;') && blog.includes('checkStaffPinUnlock(req, user)'));
ok('blog non-owner non-admin 403', blog.includes("Only the author or an admin can change this post."));
ok('blog draft create + status validate', blog.includes("['published', 'draft'].includes(status)"));
ok('blog list own unpublished / admin all', blog.includes("{ status: { $in: NON_PUBLIC_STATUSES }, authorId: user.id }") && blog.includes('if (isAdmin(user)) filter = {}'));
ok('blog unpublished 404 to others', blog.includes('canSeePost(post, user)') && blog.includes("NON_PUBLIC_STATUSES = ['draft', 'pending', 'rejected']"));
ok('blog viewer BBCode', blogViewer.includes('BBCodeParser') && blogViewer.includes('rawText={post.content'));
ok('blog viewer owner edit+delete UI', blogViewer.includes('canManage') && blogViewer.includes('handleDelete') && blogViewer.includes("method: 'DELETE'"));
ok('blog editor draft/publish + auth load', blogEditor.includes("handleSave('draft')") && blogEditor.includes("handleSave('published')") && blogEditor.includes('getAuthHeaders()'));
ok('blog list draft badge + auth', blogList.includes("post.status === 'draft'") && blogList.includes('getAuthHeaders()'));

// 2 ─ Events honest: no prize input/display/seed/accept, enter/ticket
//     410 no charge, register past guard, past label.
ok('events prize not accepted', !events.includes('prize, date') && events.includes('deliberately not read'));
ok('events legacy prize/fee stripped', events.includes('const { prize, prizePool, entryFeeGolden, ticketPriceGolden, tickets, ...rest }'));
ok('events enter+ticket 410', events.includes("router.post('/:id/enter', authenticateToken, paidEntryDisabled)") &&
   events.includes("router.post('/:id/ticket', authenticateToken, paidEntryDisabled)") &&
   events.includes('res.status(410)') && events.includes('EVENT_PAID_ENTRY_DISABLED'));
ok('events no charging code left', !events.includes('deductBalance'));
ok('events register past guard', events.includes('isPast(event)') && events.includes('Registration is closed'));
ok('calendar no prize input/display', !calendar.includes('prize') && !calendar.includes('Prize'));
ok('calendar past label + closed', calendar.includes('🕘 Past') && calendar.includes('Registration closed'));
ok('calendar free register label', calendar.includes('Register (free)'));
ok('seed no prize', !seed.includes("prize: '50,000 Coins'"));
ok('push no prize text', !push.includes('ev.prize'));
ok('tournament page untouched by B (still exists)', fs.existsSync(path.join(root, 'pages/Tournament.tsx')));

// 3 ─ Groups real member chat.
ok('group message model', groupMsgModel.includes("mongoose.model('GroupMessage'") && groupMsgModel.includes('groupId'));
ok('groups list auth public+own', groups.includes("router.get('/', authenticateToken") &&
   groups.includes('{ isPublic: true }') && groups.includes("{ 'members.userId': userId }"));
ok('groups strip members nonmember', groups.includes('if (!member) delete base.members;') && groups.includes('memberCount'));
ok('group chat member-only GET/POST', groups.includes("router.get('/:id/messages', authenticateToken") &&
   groups.includes("router.post('/:id/messages', authenticateToken") &&
   groups.includes('Only group members can open this chat.'));
ok('group message delete sender/owner/admin+PIN', groups.includes("router.delete('/:id/messages/:messageId'") &&
   groups.includes('isSender') && groups.includes('isGroupOwner') && groups.includes('checkStaffPinUnlock(req, caller)'));
ok('groups UI private toggle', groupsUi.includes('Private group') && groupsUi.includes('isPublic: form.isPublic'));
ok('groups UI open/composer/poll/errors', groupsUi.includes('Open chat') && groupsUi.includes('handleSend') &&
   groupsUi.includes('setInterval') && groupsUi.includes('5000') && groupsUi.includes('chatError'));
ok('groups UI memberCount fallback', groupsUi.includes('memberCount'));

// 4 ─ Saved tabs All/Shout only, honest text, server shout-only new.
ok('saved server shout only', saved.includes("kind !== 'shout'") && saved.includes('Only shouts can be saved'));
ok('saved UI tabs all/shout only', savedUi.includes("(['all', 'shout'] as const)") && !savedUi.includes("'forum', 'photo'] as const"));
ok('saved UI honest text', savedUi.includes('Shouts you saved with the bookmark button') &&
   savedUi.includes('Tap the bookmark on any shout to save it here.'));
ok('savedApi kind narrowed', siteFeatures.includes("save: (kind: 'shout', targetId: string)"));

// 5 ─ Scheduled status field fix + announcements same, view shout, overdue.
ok('scheduled types use status', siteFeatures.includes("status?: 'pending' | 'published' | 'cancelled'") &&
   !siteFeatures.includes('published?: boolean'));
ok('scheduled shouts status filter', scheduledUi.includes("i.status === 'published'") && !/i\.published(?!At)/.test(scheduledUi));
ok('scheduled shouts overdue label', scheduledUi.includes('Overdue — publishing shortly'));
ok('scheduled shouts view shout link', scheduledUi.includes('/shouts?id=${item.shoutId}'));
ok('announcements status fix', adminSections.includes("item.status === 'published'") && !/item\.published(?!At)/.test(adminSections));
ok('announcements overdue + view shout', adminSections.includes('Overdue — publishing shortly') &&
   adminSections.includes('/shouts?id=${item.shoutId}'));
ok('modtools overdue + view shout', contentTools.includes('overdue — publishing shortly') &&
   contentTools.includes('/shouts?id=${it.shoutId}'));
ok('scheduled item shoutId stored', scheduledItem.includes('shoutId: String') &&
   dueRunner.includes("ScheduledItem.findOneAndUpdate({ id: item.id }, { $set: { shoutId: shout.id } })"));

console.log(`appsPartialB harness: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
