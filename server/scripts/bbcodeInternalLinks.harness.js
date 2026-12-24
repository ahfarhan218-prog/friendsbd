// BBCode internal links + [rules]/[rule=slug] + external spam block.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const policy = require('../utils/linkPolicy');
const { externalLinkBlock } = require('../middleware/externalLinkBlock');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

// Allowed internal
ok('relative rules', policy.normalizeInternalLink('/rules') === '/rules');
ok('relative tab', policy.normalizeInternalLink('/rules?tab=quiz') === '/rules?tab=quiz');
ok('hash rules', policy.normalizeInternalLink('#/rules?tab=winner') === '/rules?tab=winner');
ok('own domain', policy.normalizeInternalLink('https://friendsbd-hasu.vercel.app/#/rules?tab=quiz') === '/rules?tab=quiz');
ok('own domain path', policy.normalizeInternalLink('https://friendsbd-hasu.vercel.app/rules') === '/rules');
ok('rules tag no external', !policy.findExternalLink('[rules]FriendsBD Rules[/rules]'));
ok('rules quiz no external', !policy.findExternalLink('[rules=quiz]Quiz Rules[/rules]'));
ok('rule slug no external', !policy.findExternalLink('[rule=break-and-make]Rules[/rule]'));
ok('internal url tag ok', !policy.findExternalLink('[url=/rules]Rules[/url]'));
ok('img exempt', !policy.findExternalLink('[img]https://picsum.photos/200[/img]'));
ok('youtube exempt', !policy.findExternalLink('[youtube=abcdefghijk]v[/youtube]'));

// Blocked external
ok('external url tag', !!policy.findExternalLink('[url=https://google.com]Click[/url]'));
ok('external markdown', !!policy.findExternalLink('[click](https://spam.xyz)'));
ok('bare https', !!policy.findExternalLink('visit https://spam.com now'));
ok('bare www', !!policy.findExternalLink('visit www.spam.com now'));
ok('bare domain', !!policy.findExternalLink('visit spam-site.com now'));
ok('protocol relative', !!policy.findExternalLink('//spam.com/x'));
ok('hxxp trick', !!policy.findExternalLink('hxxps://spam.com'));
ok('javascript scheme', !!policy.findExternalLink('[url=javascript:alert(1)]x[/url]'));
ok('lookalike host', !policy.normalizeInternalLink('https://friendsbd-hasu.vercel.app.evil.com/rules'));
ok('redact bare', policy.redactExternalLinks('go www.spam.com ok').includes('[external link removed]'));
ok('redact keeps img', policy.redactExternalLinks('[img]https://x.com/a.jpg[/img]').includes('x.com/a.jpg'));

// Rule slug aliases (specific quiz rules)
ok('bnm alias', policy.resolveRuleSlug('bnm') === 'break-and-make');
ok('mir alias', policy.resolveRuleSlug('mir') === 'might-is-right');
ok('dt alias', policy.resolveRuleSlug('dt') === 'double-trouble');
ok('btb alias', policy.resolveRuleSlug('btb') === 'beat-the-bet');
ok('md alias', policy.resolveRuleSlug('md') === 'mogoj-dholai');
ok('rwg alias', policy.resolveRuleSlug('rwg') === 'restricted-words');
ok('winner alias', policy.resolveRuleSlug('winner') === 'winner-rewards');
ok('break slug', policy.resolveRuleSlug('break-and-make') === 'break-and-make');
ok('double slug', policy.resolveRuleSlug('double-trouble') === 'double-trouble');
ok('beat slug', policy.resolveRuleSlug('beat-the-bet') === 'beat-the-bet');
ok('restricted slug', policy.resolveRuleSlug('restricted-words') === 'restricted-words');
const seed = JSON.parse(read('server/data/rulesSeed.json'));
const slugs = new Set((Array.isArray(seed) ? seed : seed.rules).map((r) => r.slug));
for (const s of ['break-and-make','might-is-right','double-trouble','beat-the-bet','restricted-words','mogoj-dholai']) {
  ok(`seed slug ${s}`, slugs.has(s));
}

// Middleware
const run = (method, pathName, body) => {
  let status = 200, payload = null, nexted = false;
  externalLinkBlock({ method, path: pathName, body }, {
    status(c) { status = c; return this; }, json(j) { payload = j; return this; },
  }, () => { nexted = true; });
  return { status, payload, nexted };
};
ok('middleware blocks shout spam', run('POST', '/api/shouts', { content: 'www.spam.com' }).status === 400);
ok('middleware blocks forum spam', run('POST', '/api/forum/threads', { title: 'x', content: '[url=https://spam.com]y[/url]' }).status === 400);
ok('middleware blocks inbox spam', run('POST', '/api/messages/conv/1/messages', { text: 'spam.com' }).status === 400);
ok('middleware allows rules tag', run('POST', '/api/forum/posts', { content: '[rule=mir]MiR Rules[/rule]' }).nexted);
ok('middleware allows internal', run('POST', '/api/shouts', { content: '[url=/rules]Rules[/url]' }).nexted);
ok('middleware skips avatar field', run('POST', '/api/shouts', { content: 'hi there', avatar: 'https://x.com/a.jpg' }).nexted);
ok('middleware ignores GET', run('GET', '/api/shouts', { content: 'www.spam.com' }).nexted);

// Wiring
const parser = read('components/BBCodeParser.tsx');
ok('parser rules tag', parser.includes('[rules') && parser.includes('resolveRuleSlug'));
ok('parser no external anchor', !parser.includes('target="_blank"'));
const guide = read('pages/BBCodeGuide.tsx');
const guideApi = read('server/routes/bbGuide.js');
for (const code of ['[rule=bnm]', '[rule=mir]', '[rule=dt]', '[rule=btb]', '[rule=md]', '[rule=rwg]', '[rule=winner]', '[rules=quiz]']) {
  ok(`guide api ${code}`, guideApi.includes(code));
  ok(`guide bundle hides ${code}`, !guide.includes(code));
}
ok('guide no google example', !guide.includes('google.com') && !guideApi.includes('google.com'));
ok('guide external warning', guide.includes('External website links are blocked'));
// Staff/admin only visibility (2026-12-24)
ok('guide api staff gated', guideApi.includes('authenticateToken') && guideApi.includes('requireStaffRoleOnly'));
ok('staff role fresh db 403', read('server/middleware/admin.js').includes("requireStaffRoleOnly") && read('server/middleware/admin.js').includes("user.role !== 'admin' && user.role !== 'moderator'"));
ok('guide route role gated', read('App.tsx').includes('path="/bb-guide"') && read('App.tsx').includes("allowedRoles={['admin', 'moderator']}><BBCodeGuide"));
ok('apps tile hidden non-staff', read('pages/Apps.tsx').includes("app.id !== 'bb-guide'"));
ok('editor guide link staff only', read('pages/BBCodeEditor.tsx').includes("r === 'admin' || r === 'moderator'"));
ok('guide fetches staff api', guide.includes('/bb-guide') && guide.includes('Staff only'));
ok('server mounts bb-guide', read('server/index.js').includes("'/api/bb-guide'"));
ok('rules page still public route', !read('server/routes/rules.js').includes("router.get('/', authenticateToken"));
ok('rules slug deep link', read('pages/Rules.tsx').includes("params.get('rule')"));
ok('server mounts block', read('server/index.js').includes('externalLinkBlock'));
ok('socket blocks spam', read('server/socketHandler.js').includes('findExternalLink'));
ok('markdown internal only', !read('utils/markdownParser.ts').includes("target='_blank'"));

console.log(`bbcodeInternalLinks ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
