// BBCode Guide (2026-12-24): staff/admin ONLY. The guide content —
// including the short quiz-rule codes — lives server-side so normal
// users never receive it in the frontend bundle. Member/guest direct
// API calls get 401/403. The [rule]/[rules] tags themselves still
// render for everyone (components/BBCodeParser.tsx) and the Rules
// page stays public; only this reference guide is staff-only.
const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { requireStaffRoleOnly } = require('../middleware/admin');

const TAGS = [
  { tag: '[b]Text[/b]', desc: 'Bold text', example: '[b]Bold Text[/b]' },
  { tag: '[i]Text[/i]', desc: 'Italic text', example: '[i]Italic Text[/i]' },
  { tag: '[u]Text[/u]', desc: 'Underline text', example: '[u]Underlined[/u]' },
  { tag: '[center]Text[/center]', desc: 'Center align', example: '[center]Centered Content[/center]' },
  { tag: '[quote]Text[/quote]', desc: 'Quote block', example: '[quote]Quoted Message[/quote]' },
  { tag: '[rules]Text[/rules]', desc: 'FriendsBD Rules page — no URL needed', example: '[rules]📜 FriendsBD Rules[/rules]' },
  { tag: '[rules=quiz]Text[/rules]', desc: 'Quiz Rules tab (site / quiz / winner)', example: '[rules=quiz]Quiz Rules[/rules]' },
  { tag: '[rules=winner]Text[/rules]', desc: 'Winner & Rewards tab', example: '[rules=winner]Winner & Rewards[/rules]' },
  { tag: '[rule=slug]Text[/rule]', desc: 'One specific rule by slug', example: '[rule=shout-rules]Shout Rules[/rule]' },
  { tag: '[url=/path]Text[/url]', desc: 'FriendsBD internal link only', example: '[url=/rules]📜 FriendsBD Rules[/url]' },
  { tag: '[img]URL[/img]', desc: 'Embed an image', example: '[img]https://picsum.photos/seed/bb/200/100[/img]' },
  { tag: '[color=hex]Text[/color]', desc: 'Change text color', example: '[color=#2563eb]Purple Text[/color]' },
  { tag: '[size=px]Text[/size]', desc: 'Change font size', example: '[size=18px]Large Text[/size]' },
];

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

router.get('/', authenticateToken, requireStaffRoleOnly, (req, res) => {
  res.json({ tags: TAGS, quizRules: QUIZ_RULES });
});

module.exports = router;
