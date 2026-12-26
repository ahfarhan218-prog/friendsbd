// Support ticket fix + link-up harness (2026-12-26).
// Proves the real Mongoose _id bug, the upsert save pattern, optional
// attachment validation, friendly errors, prefill/deep-link wiring and
// the Support link inventory across surfaces.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-secret';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

async function main() {
  // ── Real model: {_id:false} + save() throws the exact live error ──
  const SupportTicket = require('../models/SupportTicket');
  const doc = new SupportTicket({
    id: 'sup_harness', userId: 'u1', category: 'Other', subject: 'abc',
    messages: [], createdAt: 1, updatedAt: 1, lastReplyAt: 1,
  });
  ok('model has no _id', doc._id === undefined);
  let saveErr = '';
  try { await doc.save(); } catch (e) { saveErr = e.message; }
  ok('create/save throws exact _id error', saveErr.includes('document must have an _id before saving'));

  const route = read('server/routes/support.js');
  ok('route uses findOneAndUpdate upsert $setOnInsert',
    route.includes('SupportTicket.findOneAndUpdate(') && route.includes('$setOnInsert: ticket')
    && route.includes('upsert: true'));
  ok('route never calls SupportTicket.create', !/await SupportTicket\.create\(/.test(route));
  ok('no raw err.message to member', !route.includes('error: err.message'));
  ok('friendly send error', route.includes("'Could not send ticket. Please try again.'"));
  ok('real error logged server-side', route.includes("console.error('[support]', err)"));
  ok('daily limit + privacy + PIN kept',
    route.includes('MAX_TICKETS_PER_DAY = 5') && route.includes('ticket.userId !== req.user.id')
    && (route.match(/requirePermission\('support\.review'\)/g) || []).length >= 5);
  ok('staff reply deep-link notification', route.includes('/support?tab=mine&ticket=${ticket.id}'));
  ok('chatgirl reply helpown', route.includes('[helpown]'));

  // ── Attachment validation (unit) ──
  const { cleanAttachment, ATTACHMENT_ERROR } = require('../routes/support')._test;
  ok('attachment optional empty', cleanAttachment(undefined, 'api.example.com').url === ''
    && cleanAttachment('', 'api.example.com').url === '');
  ok('relative uploads ok', cleanAttachment('/uploads/shot-1.png', 'api.example.com').url === '/uploads/shot-1.png');
  ok('own-host absolute uploads ok',
    cleanAttachment('https://api.example.com/uploads/shot-1.png', 'api.example.com').url.includes('/uploads/'));
  ok('external uploads-in-middle rejected',
    cleanAttachment('https://evil.example.com/uploads/shot.png', 'api.example.com').error === true);
  ok('external arbitrary rejected', cleanAttachment('https://evil.example.com/x.png', 'api.example.com').error === true);
  ok('traversal rejected', cleanAttachment('/uploads/../secret', 'api.example.com').error === true);
  ok('friendly attachment message', ATTACHMENT_ERROR === 'Please upload the screenshot again.'
    && route.includes('ATTACHMENT_ERROR'));

  // ── Support page: prefill, deep-link, optional screenshot, guest ──
  const support = read('pages/Support.tsx');
  ok('prefill category/subject/message', support.includes("searchParams.get('category')")
    && support.includes("searchParams.get('subject')") && support.includes("searchParams.get('message')"));
  ok('tab deep-link', support.includes("searchParams.get('tab')"));
  ok('ticket deep-link opens', support.includes("searchParams.get('ticket')") && support.includes('deepTicketId'));
  ok('screenshot optional label x2', (support.match(/Add screenshot \(optional\)/g) || []).length >= 2);
  ok('screenshot remove', support.includes('Remove'));
  ok('upload fail keeps form, send without shot', support.includes('you can still send without a screenshot'));
  ok('success opens My Tickets ticket', support.includes("setTab('mine')") && support.includes('setActive(d.ticket)'));
  ok('reply screenshot sent', support.includes('attachmentUrl: replyShotUrl || undefined'));
  ok('guest faq only, no guest ticket', support.includes('guest') && support.includes('Support tickets need a logged-in account'));

  // ── Link builder + component ──
  const builder = read('utils/supportLink.ts');
  ok('supportUrl builder', builder.includes('export function supportUrl') && builder.includes("q.set('tab'"));
  const link = read('components/SupportLink.tsx');
  ok('SupportLink component', link.includes('supportUrl(opts)'));

  // ── Link inventory ──
  const inv = {
    'sidebar Support': read('components/Layout.tsx').includes("navigate('/support')"),
    'profile help+reward': read('pages/Profile.tsx').includes('Reward missing? Contact Support'),
    'wallet deposit': read('pages/Wallet.tsx').includes('Deposit problem? Contact Support'),
    'wallet transactions': read('pages/Wallet.tsx').includes('Need help? Open Support'),
    'converter error': read('pages/Converter.tsx').includes('Conversion problem? Contact Support'),
    'shop payment': read('pages/Shop.tsx').includes('Payment Support'),
    'subscribe payment': read('pages/Subscribe.tsx').includes('Subscribe payment problem'),
    'marketplace order': read('pages/Marketplace.tsx').includes('Order Support'),
    'game closed card support': read('components/GameClosedCard.tsx').includes('🎧 Support')
      && read('components/GameClosedCard.tsx').includes("tone !== 'live'"),
    'settings full+mine': read('pages/Settings.tsx').includes('Open Full Support')
      && read('pages/Settings.tsx').includes('My Tickets'),
    'settings view ticket toast': read('pages/Settings.tsx').includes("'View Ticket'"),
    'danger zone support': read('pages/Settings.tsx').includes('Contact Support before deleting'),
    'notfound support': read('App.tsx').includes('🎧 Contact Support'),
    'account-help public route': read('App.tsx').includes('path="/account-help"'),
    'error boundary support': read('components/ErrorBoundary.tsx').includes('🎧 Contact Support')
      && read('components/ErrorBoundary.tsx').includes('Page error: '),
    'admin reply screenshot': read('pages/AdminPanel.tsx').includes('uploadSupportShot')
      && read('pages/AdminPanel.tsx').includes('attachmentUrl: supportShotUrl || undefined'),
    'welcome helpown': read('server/utils/welcomeMessage.js').includes('🎧 Need help? [helpown]'),
    'inbox detector helpown': read('pages/Inbox.tsx').includes('helpown'),
    'login account help': read('pages/Auth.tsx').includes('/account-help'),
    'login ban appeal form': read('pages/Auth.tsx').includes('File Ban Appeal')
      && read('pages/Auth.tsx').includes('/appeals'),
    'login deactivated guidance': read('pages/Auth.tsx').includes('ACCOUNT_DEACTIVATED'),
    'server banned appeal token': read('server/routes/auth.js').includes('ACCOUNT_BANNED')
      && read('server/routes/auth.js').includes('appealToken'),
  };
  for (const [name, cond] of Object.entries(inv)) ok(`link: ${name}`, cond);

  // No floating button / extra mobile tab: Layout mobile nav unchanged count guard
  const layout = read('components/Layout.tsx');
  ok('no floating support button', !layout.includes('fixed bottom') || !layout.includes('🎧 Support</button>\n          </div>'));

  console.log(`supportTicketLinks harness: ${pass}/${pass + fail} pass`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
