// Static harness: real Support tickets (2026-12-23).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const route = read('server/routes/support.js');
const model = read('server/models/SupportTicket.js');
const adminMw = read('server/middleware/admin.js');
const perms = read('services/permissions.ts');
const index = read('server/index.js');
const supportPage = read('pages/Support.tsx');
const adminPanel = read('pages/AdminPanel.tsx');
const settings = read('pages/Settings.tsx');

ok('categories', ['Account','Reward','Payment','Game','Report','Other'].every(c => route.includes(`'${c}'`) && supportPage.includes(`'${c}'`)));
ok('statuses open/answered/closed', model.includes("'open', 'answered', 'closed'"));
ok('max 5 tickets/day Dhaka', route.includes('MAX_TICKETS_PER_DAY = 5') && route.includes('dhakaDayStart'));
ok('reply cooldown rate limit', route.includes('REPLY_COOLDOWN_MS'));
ok('owner privacy 404', route.includes('ticket.userId !== req.user.id'));
ok('staff permission+PIN gate', (route.match(/requirePermission\('support\.review'\)/g) || []).length >= 5);
ok('permission key server+client', adminMw.includes("key: 'support.review'") && perms.includes("key: 'support.review'"));
ok('tab power mapping', perms.includes("support: ['support.review']"));
ok('route mounted', index.includes("app.use('/api/support'"));
ok('staff reply notification', route.includes('notifyUser(ticket.userId'));
ok('staff reply inbox popup', route.includes('sendChatgirlInboxMessage'));
ok('audit log reply+update', route.includes("'Support Reply'") && route.includes("'Support Ticket Update'"));
ok('assign validates support permission', route.includes("hasPermission(assignee, 'support.review')"));
ok('attachment only own uploads', route.includes('cleanAttachment') && route.includes('parsed.host === host'));
ok('faq accordion', supportPage.includes('FAQ') && supportPage.includes('openFaq'));
ok('new ticket form + screenshot upload', supportPage.includes('/support/tickets') && supportPage.includes('/upload'));
ok('my tickets thread + reply + close', supportPage.includes('My Tickets') && supportPage.includes('/reply') && supportPage.includes('/close'));
ok('ai help retained', supportPage.includes('/ai/chat') && supportPage.includes('AI Help'));
ok('admin support tab + badge', adminPanel.includes("id: 'support'") && adminPanel.includes('supportUnread'));
ok('admin filters', adminPanel.includes('supportCat') && adminPanel.includes('supportStatus'));
ok('admin reply/status/assign UI', adminPanel.includes('replySupportTicket') && adminPanel.includes('Assign moderator'));
ok('settings real ticket, fake toast gone', settings.includes('/support/tickets') && !settings.includes("showToast('Message sent to support')"));
ok('delete requests separate tab kept', adminPanel.includes("id: 'deleterequests'") && adminPanel.includes('Account Delete Requests'));

console.log(`supportTickets harness: ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
