// Rules page harness (2026-12-24): seeded catalog from the owner's
// Excel files, admin-only writes, public read, Approved by Admin line.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-secret';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ok -', name); }
  else { fail++; console.log('  FAIL -', name); }
}

// ── Seed catalog ──────────────────────────────────────────────────────
const catalog = require('../data/rulesSeed.json');
check('catalog has 68 rules/guide entries', catalog.length === 68);
check('tabs: 5 site / 27 quiz / 1 winner / 35 newbie',
  catalog.filter(r => r.tab === 'site').length === 5
  && catalog.filter(r => r.tab === 'quiz').length === 27
  && catalog.filter(r => r.tab === 'winner').length === 1
  && catalog.filter(r => r.tab === 'newbie').length === 35);
check('newbie guide out of site, feature cards + FAQ internal links',
  !catalog.some(r => r.tab === 'site' && r.slug === 'newbie-guide')
  && catalog.filter(r => r.tab === 'newbie' && r.category !== 'FAQ').length === 30
  && catalog.filter(r => r.tab === 'newbie' && r.category === 'FAQ').length === 5
  && catalog.filter(r => r.tab === 'newbie').every(r => /^\/[a-z0-9/_?=&%#.-]*$/i.test(r.link || '')));
check('seedKeys + slugs unique',
  new Set(catalog.map(r => r.seedKey)).size === catalog.length
  && new Set(catalog.map(r => r.slug)).size === catalog.length);
check('every rule EN+BN title and body',
  catalog.every(r => r.titleEn && r.titleBn && r.bodyEn.length > 40 && r.bodyBn.length > 40));
const allText = catalog.map(r => r.bodyEn + r.bodyBn).join('\n');
check('no SocialBD branding left', !/SocialBD|সোশ্যালবিডি|সোসিয়ালবিডি/.test(allText));
check('no old topic links / BBCode / broken cells',
  !/\[topic|\[clr|\[b\]|#NAME|imagecode/.test(allText));
check('winner rewards RP only (no Plusses amounts)',
  !/\+\s*\d+\s*Plusses/.test(allText) && !/\d+\s*প্লাসেস/.test(allText)
  && catalog.find(r => r.slug === 'winner-rewards').bodyEn.includes('RP only'));
check('super owner seeded inactive (dated draft)',
  catalog.find(r => r.slug === 'super-owner').active === false);
check('orders unique per tab', ['site', 'quiz', 'winner', 'newbie'].every(tab => {
  const orders = catalog.filter(r => r.tab === tab).map(r => r.order);
  return new Set(orders).size === orders.length;
}));
const quizText = catalog.filter(r => r.tab !== 'site')
  .map(r => r.bodyEn + r.bodyBn).join('\n');
check('quiz example names are Hasu/ShahRiaR/Robin/Farhan',
  ['Hasu', 'ShahRiaR', 'Robin', 'Farhan'].every(n => quizText.includes(n)));
check('no old example names left in quiz/winner rules',
  !/\b(Sabbir|Esha|Fardin|[Jj]uned|Rishad|Advisory|Rhythmic|David)\b/.test(quizText)
  && !/Team (FTR|BS)\b|#ROBiN#|#KinG#|#King#/.test(quizText));
check('beat-the-bet teams + players renamed',
  catalog.find(r => r.slug === 'beat-the-bet').bodyBn.includes('Team Hasu')
  && catalog.find(r => r.slug === 'beat-the-bet').bodyBn.includes('Team Farhan')
  && catalog.find(r => r.slug === 'beat-the-bet').bodyBn
    .includes('Players: Hasu, ShahRiaR, Robin'));
check('winner tie-break examples renamed EN+BN',
  ['Hasu:', 'ShahRiaR:', 'Robin:', 'Farhan:'].every(n =>
    catalog.find(r => r.slug === 'winner-rewards').bodyEn.includes(n)
    && catalog.find(r => r.slug === 'winner-rewards').bodyBn.includes(n)));
const { replaceQuizExampleNames, RULES_SEED_VERSION } = require('../utils/rulesSeed');
check('name migration is token-only (admin text preserved)',
  replaceQuizExampleNames('winner-rewards',
    'Sabbir vs Esha, Fardin vs juned — admin note stays')
    === 'Hasu vs ShahRiaR, Robin vs Farhan — admin note stays'
  && replaceQuizExampleNames('beat-the-bet', 'Team FTR vs Team BS')
    === 'Team Hasu vs Team Farhan'
  && replaceQuizExampleNames('shout-rules', 'Sabbir') === 'Sabbir');
check('seed version 3 for newbie tab migration', RULES_SEED_VERSION === 3);

// ── Validation unit checks ────────────────────────────────────────────
const { validateRule, slugify } = require('../routes/rules');
check('slugify', slugify('Break and Make!') === 'break-and-make');
check('valid rule passes', !!validateRule(
  { tab: 'quiz', titleEn: 'Test', bodyEn: 'Body' }, null).doc);
check('newbie internal link passes, external rejected',
  validateRule({ tab: 'newbie', titleEn: 'Apps', bodyEn: 'Body', link: '/apps' }, null).doc.link === '/apps'
  && !!validateRule({ tab: 'newbie', titleEn: 'Apps', bodyEn: 'Body', link: 'https://example.com' }, null).error);
check('bad tab rejected', !!validateRule(
  { tab: 'nope', titleEn: 'Test', bodyEn: 'Body' }, null).error);
check('missing title/body rejected',
  !!validateRule({ tab: 'site', bodyEn: 'x' }, null).error
  && !!validateRule({ tab: 'site', titleEn: 'x' }, null).error);
check('bangla-only rule passes', !!validateRule(
  { tab: 'site', titleBn: 'নিয়ম', bodyBn: 'বডি' }, null).doc);
check('edit keeps existing fields', (() => {
  const existing = { tab: 'quiz', slug: 'x', category: 'C', icon: '📜', titleEn: 'T', titleBn: '', bodyEn: 'B', bodyBn: '', order: 5, active: true };
  const { doc } = validateRule({ active: false }, existing);
  return doc && doc.titleEn === 'T' && doc.active === false && doc.order === 5;
})());

// ── Server wiring ─────────────────────────────────────────────────────
const route = fs.readFileSync(path.join(root, 'server/routes/rules.js'), 'utf8');
check('public GET active only', route.includes("router.get('/',") && route.includes('active: true'));
check('admin writes requireAdmin (role + Staff PIN)',
  (route.match(/requireAdmin/g) || []).length >= 5
  && route.includes("require('../middleware/admin')"));
check('create/edit/delete/reorder audit-logged',
  ['Create Rule', 'Edit Rule', 'Delete Rule', 'Reorder Rules']
    .every(a => route.includes(`action: '${a}'`)));
check('slug clash 409', route.includes('status(409)'));
const seed = fs.readFileSync(path.join(root, 'server/utils/rulesSeed.js'), 'utf8');
check('seed once via marker + setOnInsert',
  seed.includes('rulesSeedVersion') && seed.includes('$setOnInsert'));
check('v2/v3 migrations only, no full reseed',
  seed.includes('migrateQuizExampleNames()')
  && seed.includes('migrateNewbieGuide()')
  && seed.includes("seedKey: 'newbie-guide'")
  && seed.includes("r.tab === 'newbie'")
  && seed.includes('version >= 1'));
const index = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
check('route mounted + startup seed',
  index.includes("app.use('/api/rules'") && index.includes('seedRules()'));
const siteConfig = fs.readFileSync(path.join(root, 'server/routes/siteConfig.js'), 'utf8');
check('seed marker stripped from public config', siteConfig.includes('rulesSeedVersion, ...rest'));

// ── Client wiring ─────────────────────────────────────────────────────
const page = fs.readFileSync(path.join(root, 'pages/Rules.tsx'), 'utf8');
check('page fetches public rules', page.includes('`${API_BASE}/rules`'));
check('tabs site/quiz/winner/newbie + EN/BN toggle',
  page.includes("'newbie'") && page.includes('Newbie Guide')
  && page.includes('বাংলা') && page.includes('pickLang'));
check('newbie first steps/cards/FAQ/support/approved',
  page.includes('First 5 Steps') && page.includes('All Features')
  && page.includes("r.category !== 'FAQ'") && page.includes('to="/support"')
  && page.includes('✅ Approved by Admin'));
check('newbie mobile one column, PC multi-column',
  page.includes('grid grid-cols-1 gap-3 lg:grid-cols-5')
  && page.includes('grid grid-cols-1 gap-3 lg:grid-cols-3')
  && page.includes('grid grid-cols-1 items-start gap-3 lg:grid-cols-2')
  && !page.includes('sm:grid-cols-2'));
check('search + category + accordion',
  page.includes('Search rules') && page.includes('categories') && page.includes('aria-expanded'));
check('Approved by Admin under content', page.includes('✅ Approved by Admin'));
check('body rendered as text, no HTML injection',
  page.includes('whitespace-pre-wrap') && !page.includes('dangerouslySetInnerHTML'));
const admin = fs.readFileSync(path.join(root, 'components/RulesAdmin.tsx'), 'utf8');
check('manager add/edit/delete/active/order/preview',
  admin.includes('Add Rule') && admin.includes('Save Changes')
  && admin.includes('Delete') && admin.includes('Visible on Rules page')
  && admin.includes('/rules/admin/reorder') && admin.includes('Preview')
  && admin.includes('✅ Approved by Admin'));
const panel = fs.readFileSync(path.join(root, 'pages/AdminPanel.tsx'), 'utf8');
check('admin panel Rules tab admin-only render',
  panel.includes("id: 'rules'") && panel.includes("activeTab === 'rules' && isAdmin"));
const perms = fs.readFileSync(path.join(root, 'services/permissions.ts'), 'utf8');
check('rules tab power admin-only', perms.includes('rules: [],'));
const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
check('/rules route', app.includes('path="/rules"'));
const constants = fs.readFileSync(path.join(root, 'constants.tsx'), 'utf8');
const apps = fs.readFileSync(path.join(root, 'pages/Apps.tsx'), 'utf8');
check('Apps tile + valid route', constants.includes("id: 'rules', name: 'Rules'") && apps.includes("'rules',"));
const settings = fs.readFileSync(path.join(root, 'pages/Settings.tsx'), 'utf8');
check('Settings link', settings.includes("navigate('/rules')"));
const layout = fs.readFileSync(path.join(root, 'components/Layout.tsx'), 'utf8');
check('sidebar/footer link + label',
  layout.includes("navigate('/rules')") && layout.includes("pathname === '/rules'"));

console.log(`\nrulesPage: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
