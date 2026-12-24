// BBCode Guide (2026-12-24): normal BBCode tags are visible to every
// logged-in member; the Rules tags (incl. short quiz-rule codes) are
// staff/admin ONLY and are stripped server-side for members — they
// never reach a member's browser. Examples use ShahRiaR / Hasu only.
const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const User = require('../models/User');

const T = (name, tag, desc, example) => ({ name, tag, desc, example });

const CATEGORIES = [
  { id: 'text', label: '✍️ Text', tags: [
    T('Bold', '[b]Text[/b]', 'Bold text', '[b]ShahRiaR[/b]'),
    T('Italic', '[i]Text[/i]', 'Italic text', '[i]Hasu[/i]'),
    T('Underline', '[u]Text[/u]', 'Underline text', '[u]ShahRiaR[/u]'),
    T('Strikethrough', '[s]Text[/s]', 'Crossed-out text', '[s]Hasu[/s]'),
    T('Text Size', '[size=20]Text[/size]', 'Font size 8–48', '[size=20]ShahRiaR[/size]'),
    T('Text Color', '[clr=red]Text[/clr]', 'Color name or hex', '[clr=#2563eb]Hasu[/clr]'),
    T('Highlight', '[highlight]Text[/highlight]', 'Marker highlight', '[highlight]ShahRiaR[/highlight]'),
    T('Center', '[center]Text[/center]', 'Center align', '[center][b]Hasu[/b][/center]'),
    T('Left Align', '[left]Text[/left]', 'Left align', '[left]ShahRiaR[/left]'),
    T('Right Align', '[right]Text[/right]', 'Right align', '[right]Hasu[/right]'),
    T('Rainbow Text', '[rainbow]Text[/rainbow]', 'Animated rainbow', '[rainbow]ShahRiaR[/rainbow]'),
    T('Glow Text', '[glow]Text[/glow]', 'Glowing text', '[glow=#2563eb]Hasu[/glow]'),
    T('Shadow Text', '[shadow]Text[/shadow]', 'Text with shadow', '[shadow]ShahRiaR[/shadow]'),
    T('Marquee', '[marquee]Text[/marquee]', 'Scrolling text', '[marquee]Welcome to FriendsBD — ShahRiaR & Hasu[/marquee]'),
    T('Blink', '[blink]Text[/blink]', 'Soft blinking text', '[blink]Hasu[/blink]'),
    T('Emoji', '[emoji]fire[/emoji]', 'smile laugh love fire star crown…', '[emoji]fire[/emoji] [emoji]crown[/emoji]'),
  ]},
  { id: 'list', label: '📋 List & Table', tags: [
    T('List', '[list][*]One[*]Two[/list]', '[list=1] for numbered', '[list][*]ShahRiaR[*]Hasu[/list]'),
    T('Table', '[table]A|B[/table]', 'One row per line, | between cells', '[table]Name|Role\nShahRiaR|Admin\nHasu|Assistant[/table]'),
    T('Divider', '[hr]', 'Horizontal line — [hr/] also works', 'ShahRiaR[hr]Hasu'),
    T('Quote', '[quote=ShahRiaR]Text[/quote]', 'Quote block', '[quote=ShahRiaR]Hasu, welcome![/quote]'),
    T('Code', '[code]Text[/code]', 'Code block, no formatting inside', '[code][b]ShahRiaR[/b][/code]'),
    T('Spoiler', '[spoiler]Text[/spoiler]', 'Tap to reveal', '[spoiler]Hasu is here[/spoiler]'),
  ]},
  { id: 'media', label: '🎬 Media', tags: [
    T('Image', '[img]Image URL[/img]', 'Embed an image', '[img]/uploads/example.jpg[/img]'),
    T('YouTube', '[youtube]Video ID[/youtube]', 'Embed a YouTube video', '[youtube=dQw4w9WgXcQ]ShahRiaR[/youtube]'),
    T('Audio', '[audio]Audio URL[/audio]', 'Audio player', '[audio]/uploads/example.mp3[/audio]'),
    T('Video', '[video]Video URL[/video]', 'Video player', '[video]/uploads/example.mp4[/video]'),
  ]},
  { id: 'friendsbd', label: '👥 FriendsBD', tags: [
    T('Mention', '[mention]ShahRiaR[/mention]', 'Mention a member', '[mention]ShahRiaR[/mention] [mention]Hasu[/mention]'),
    T('Profile Link', '[user]User Name[/user]', 'Name → profile link', '[user]ShahRiaR[/user] · [user]Hasu[/user]'),
    T('Viewer Name', '[fbdmember]', 'Viewer sees own name with profile link', 'Hello [fbdmember]!'),
    T('Topic Link', '[topic=123]Topic[/topic]', 'Link a forum topic', '[topic=1]ShahRiaR Topic[/topic]'),
  ]},
];

// Staff/admin only — stripped for members before the response is sent.
const RULES_CATEGORY = { id: 'rules', label: '📜 Rules & Links (Staff)', tags: [
  T('Internal Link', '[url=/apps]Text[/url]', 'FriendsBD internal links only — staff only', '[url=/apps]ShahRiaR · Apps Center[/url]'),
  T('Rules Link', '[rules]Text[/rules]', 'FriendsBD Rules page — no URL needed', '[rules]📜 FriendsBD Rules[/rules]'),
  T('Quiz Rules Link', '[rules=quiz]Text[/rules]', 'Quiz Rules tab', '[rules=quiz]Quiz Rules[/rules]'),
  T('Winner & Rewards', '[rules=winner]Text[/rules]', 'Winner tab', '[rules=winner]Winner & Rewards[/rules]'),
  T('One Rule', '[rule=bnm]Text[/rule]', 'One specific rule, short code', '[rule=bnm]Break and Make Rules[/rule]'),
  T('Quiz Refresh', '[refresh]', 'Quiz topic refresh button — tap korle topic/replies refresh hobe', '[refresh]'),
]};

const QUIZ_RULES = [
  ['BNM — Break and Make', '[rule=bnm]Break and Make Rules[/rule]'],
  ['MiR — Might is Right', '[rule=mir]MiR Rules[/rule]'],
  ['DT — Double Trouble', '[rule=dt]Double Trouble Rules[/rule]'],
  ['BTB — Beat the Bet', '[rule=btb]Beat the Bet Rules[/rule]'],
  ['MD — Mogoj Dholai', '[rule=md]Mogoj Dholai Rules[/rule]'],
  ['RWG — Restricted Words', '[rule=rwg]Restricted Words Guide[/rule]'],
  ['All Quiz Rules', '[rules=quiz]All Quiz Rules[/rules]'],
  ['Winner & Rewards', '[rule=winner]Winner & Rewards[/rule]'],
];

router.get('/', authenticateToken, async (req, res) => {
  try {
    // Fresh DB role — never trust the JWT claim for staff content.
    const dbUser = await User.findOne({ id: req.user.id }).select('role').lean();
    const isStaff = !!dbUser && (dbUser.role === 'admin' || dbUser.role === 'moderator');
    const categories = isStaff ? [...CATEGORIES, RULES_CATEGORY] : CATEGORIES;
    res.json({
      isStaff,
      categories,
      // Back-compat flat list for any older client.
      tags: categories.flatMap((c) => c.tags),
      quizRules: isStaff ? QUIZ_RULES : [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
