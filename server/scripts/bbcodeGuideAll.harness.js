// BBCode guide redesign + all tags harness (2026-12-24).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) pass++; else { fail++; console.log('FAIL', name); } };

const parser = read('components/BBCodeParser.tsx');
const guide = read('pages/BBCodeGuide.tsx');
const api = read('server/routes/bbGuide.js');

// Every requested tag has a parser handler.
for (const tag of ['b', 'i', 'u', 's', 'size', 'clr', 'color', 'highlight', 'center', 'left',
  'right', 'list', 'table', 'hr', 'quote', 'code', 'spoiler', 'img', 'youtube', 'audio',
  'video', 'mention', 'topic', 'rules', 'rule', 'rainbow', 'glow', 'shadow', 'marquee',
  'blink', 'emoji']) {
  ok(`parser [${tag}]`, parser.includes(`[${tag}`) || parser.includes(`\\[${tag}`));
}
// [clr] is the color tag shown in the guide; [color] stays as alias.
ok('guide shows clr', api.includes('[clr=red]Text[/clr]'));
ok('guide no color tag shown', !api.includes('[color='));
// [user]User Name[/user], not [user=username].
ok('parser user by name', parser.includes('userNameMatch') && parser.includes('/profile/${encodeURIComponent(target)}'));
ok('guide user by name', api.includes('[user]User Name[/user]') && !api.includes('[user='));
// [fbdmember] + user's spelling [fbdmeber]: viewer own name + profile
// link only — never an all-members list (2026-12-24 user rule).
ok('parser fbdmember', parser.includes("'[fbdmember]'") && parser.includes("'[fbdmeber]'") && parser.includes('FbdMemberViewer'));
ok('fbdmember viewer only', parser.includes('user={currentUser}') && !parser.includes('FbdMemberList') && !parser.includes('Show all'));
ok('guide fbdmember viewer', api.includes('Viewer sees own name with profile link'));
ok('strip preview fbdmember', read('utils/textUtils.tsx').includes("'Member'"));
// Internal Link guide entry is staff/admin only, server-stripped.
ok('internal link staff only', api.indexOf("T('Internal Link'") > api.indexOf('RULES_CATEGORY')
  && api.split('RULES_CATEGORY')[0].indexOf('[url=') === -1);
// Examples: ShahRiaR / Hasu only — no Robin / Farhan in guide or API.
ok('examples ShahRiaR Hasu', api.includes('ShahRiaR') && api.includes('Hasu'));
ok('no Robin Farhan examples', !/Robin|Farhan/.test(api) && !/Robin|Farhan/.test(guide));
// Visibility: members see normal tags; Rules staff/admin only, server-stripped.
ok('api member categories', api.includes("id: 'text'") && api.includes("id: 'friendsbd'"));
ok('api rules staff stripped', api.includes('RULES_CATEGORY') && api.includes('isStaff ? [...CATEGORIES, RULES_CATEGORY] : CATEGORIES')
  && api.includes('quizRules: isStaff ? QUIZ_RULES : []'));
ok('api fresh db role', api.includes("User.findOne({ id: req.user.id })") && api.includes("dbUser.role === 'moderator'"));
ok('route member visible', !read('App.tsx').includes("allowedRoles={['admin', 'moderator']}><BBCodeGuide"));
ok('apps tile member visible', !read('pages/Apps.tsx').includes("app.id !== 'bb-guide'"));
ok('guide search tabs copy preview', guide.includes('Tag khujo') && guide.includes('setTab') && guide.includes('Copy') && guide.includes('Preview'));
// Header matches the approved demo inner hero verbatim: 140deg navy
// gradient, watermark brackets, green/amber pills, eyebrow,
// mono-bracket title, subtitle, in-hero search; tabs below header.
ok('guide demo header', guide.includes('linear-gradient(140deg,#0f2560 0%,#1e3a8a 46%,#2563eb 100%)')
  && guide.includes('👥 All Members') && guide.includes('🔒 Rules: Staff Only')
  && guide.includes('FriendsBD · BBCode Guide')
  && guide.includes('text-[#93c5fd]">[</span>BBCode')
  && guide.includes('Tag khujo… jemon: rule, color, bold')
  && guide.includes('fontSize: 150') && guide.includes('fontSize: 64')
  && guide.indexOf('setTab(c.id)') > guide.indexOf('</header>')
  && !guide.includes('sticky top-0'));
ok('guide staff section gated', guide.includes('isStaff && quizRules.length > 0'));
// Safety: external links blocked, media exempt, size capped, color validated.
const { findExternalLink } = require('../utils/linkPolicy');
ok('external link blocked', !!findExternalLink('[url=https://google.com]x[/url]'));
ok('audio media exempt', !findExternalLink('[audio]https://example.com/a.mp3[/audio]'));
ok('video media exempt', !findExternalLink('[video]https://example.com/v.mp4[/video]'));
ok('youtube plain exempt', !findExternalLink('[youtube]https://youtu.be/dQw4w9WgXcQ[/youtube]'));
ok('size capped', parser.includes('Math.min(48'));
ok('color validated', parser.includes('isSafeColor'));
ok('code no recursive', parser.includes('whitespace-pre-wrap">{m[1]}</pre>'));

// [refresh] quiz refresh button ([refreshqz] alias kept): parser button, topic soft-refresh
// listener, staff guide entry, preview strip.
ok('parser refreshqz', parser.includes('RefreshQzButton') && parser.includes('fbd:refresh-quiz') && parser.includes("'Refresh'") && !parser.includes('🔄 Refresh'));
ok('topic refresh listener', read('pages/TopicThreadDetails.tsx').includes("addEventListener('fbd:refresh-quiz'"));
ok('guide refreshqz staff', api.indexOf('[refresh]') > api.indexOf('RULES_CATEGORY'));
ok('strip preview refreshqz', read('utils/textUtils.tsx').includes('🔄 Refresh'));
// Variants (2026-12-24 screenshot): [hr/] and [refresh] rendered raw in a
// forum quiz topic. Tokenize with the parser's real TAG_REGEX.
{
  const line = parser.split('\n').find((l) => l.includes('const TAG_REGEX'));
  const tagRe = eval(line.slice(line.indexOf('= /') + 2).trim().replace(/;$/, ''));
  const tokens = (text) => {
    const out = []; let rest = text;
    while (rest) {
      const m = rest.match(tagRe);
      if (!m) { out.push(rest); break; }
      if (m.index > 0) out.push(rest.slice(0, m.index));
      out.push(m[0]); rest = rest.slice(m.index + m[0].length);
    }
    return out;
  };
  for (const v of ['[hr]', '[hr/]', '[hr /]', '[/hr]', '[HR/]', '[hr][/hr]',
    '[refresh]', '[refresh/]', '[refresh /]', '[refreshqz]', '[refreshqz/]',
    '[ refresh ]', '[refresh]Tap[/refresh]']) {
    ok(`token variant ${v}`, tokens(v).length === 1 && tokens(v)[0] === v);
  }
  // Screenshot topic: [hr/] nested in [b], [refresh] standalone after list.
  const topic = '[b][center]Rules[/center][hr/][/b]\n[clr=black][b]1. Gap[/b][/clr]\n\n[refresh]';
  const toks = tokens(topic);
  ok('screenshot refresh token', toks.includes('[refresh]'));
  ok('screenshot bold token', toks[0] === '[b][center]Rules[/center][hr/][/b]');
  ok('nested hr variant token', tokens('[center]Rules[/center][hr/]').includes('[hr/]'));
  ok('parser hr variant handler', parser.includes('Divider variants'));
  ok('strip hr refresh variants', read('utils/textUtils.tsx').includes('hr\\s*\\]\\s*\\[\\s*\\/hr')
    && read('pages/Inbox.tsx').includes('🔄 Refresh')
    && read('utils/markdownParser.ts').includes('Divider + quiz refresh variants'));
}

console.log(`bbcodeGuideAll ${pass}/${pass + fail} pass`);
process.exit(fail ? 1 : 0);
