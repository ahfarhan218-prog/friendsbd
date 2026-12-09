// Moderator Tools registry (P1, 2026-12-09) — the single source of truth
// for the 26 picked tools (ideas #1–26; round 3 #27–38 NOT in scope).
//
// `implemented` marks the tools that actually exist (P1: 6, P2: +13 = 19,
// P3: +7 = 26 — every picked tool is now implemented). The list endpoint
// returns ONLY tools that are BOTH permitted for the caller AND
// implemented — a tool that is picked but not built yet never appears,
// so its name, count or existence can never leak to a moderator who
// must not know about it. When P2/P3 build a tool they flip its flag
// here (and wire its href); nothing else has to change.
//
// `requiresPr` used to mark tools whose implementation lived in another
// PR (linked-accounts + signup-alert depended on PR #105, fake-ID
// detection). PR #105 merged to main as 8294a70d on 2026-12-10 and this
// branch rebased onto that main, so both flags were flipped in P3 and
// the marker is gone — no `requiresPr` entry remains.
//
// Visibility rule (enforced server-side in routes/modTools.js):
//   • admin     → every implemented tool (implicit, needs no entries)
//   • moderator → only the implemented tools whose key is in the user's
//                 `modToolPermissions` array
//   • member    → none (403 before this is even consulted)
// The client renders exactly what the endpoint returns and holds no copy
// of this registry — a tool the caller may not see has no name, label,
// description or href anywhere in the client bundle.
const MOD_TOOL_REGISTRY = [
  // ── Moderation ──────────────────────────────────────────────────────
  { key: 'mod-queue', label: 'Mod Queue', description: 'Reports, appeals and disputes — pending items first.', icon: '📥', category: 'Moderation', implemented: true, href: '/mod-tools/mod-queue' },
  { key: 'shout-moderation', label: 'Shout Moderation', description: 'Delete or hide shouts and shout-ban users.', icon: '📢', category: 'Moderation', implemented: true, href: '/mod-tools/shout-moderation' },
  { key: 'word-filter', label: 'Word Filter', description: 'Add or remove blocked words and review the strike list.', icon: '🚫', category: 'Moderation', implemented: true, href: '/mod-tools/word-filter' },
  { key: 'banned-list', label: 'Banned List', description: 'Banned, shout-banned and inbox-banned users in one place.', icon: '🔒', category: 'Moderation', implemented: true, href: '/mod-tools/banned-list' },
  { key: 'ban-appeal-review', label: 'Ban Appeal Review', description: 'Review ban appeals and approve or reject them.', icon: '⚖️', category: 'Moderation', implemented: true, href: '/mod-tools/ban-appeal-review' },
  { key: 'activity-log', label: 'Activity Log', description: 'See what admins and moderators did, and when.', icon: '📋', category: 'Moderation', implemented: true, href: '/mod-tools/activity-log' },
  { key: 'report-dashboard', label: 'Report Dashboard', description: 'How many reports are pending and how many are resolved.', icon: '📊', category: 'Moderation', implemented: true, href: '/mod-tools/report-dashboard' },
  { key: 'warning-system', label: 'Warning System', description: 'Warn a user before issuing a strike.', icon: '⚠️', category: 'Moderation', implemented: true, href: '/mod-tools/warning-system' },
  { key: 'content-search', label: 'Content Search', description: 'Find shouts and posts by user, keyword or date.', icon: '🔍', category: 'Moderation', implemented: true, href: '/mod-tools/content-search' },
  // ── Users ───────────────────────────────────────────────────────────
  { key: 'user-manage', label: 'User Manage', description: 'Find a user to ban, unban, strike or manage.', icon: '👥', category: 'Users', implemented: true, href: '/members' },
  // P3: PR #105 merged (8294a70d) and this branch rebased onto that main,
  // so the fake-ID code is in lineage — flipped from implemented:false.
  // The tool itself lives on the profile: staff open a member, and the
  // Linked Accounts section shows the matcher results, so the card
  // points at /members (find the member first), as planned in P2.
  { key: 'linked-accounts', label: 'Linked Accounts', description: 'Check a profile for linked fake IDs.', icon: '🔗', category: 'Users', implemented: true, href: '/members' },
  // P3: same flip. The signup alert is a 'Fake-ID Signup Alert' AdminLog
  // row (no endpoint of its own in PR #105) — the tool is the filtered
  // alert list at /mod-tools/signup-alert (P3), NOT the whole activity
  // log P2 recorded as the planned href.
  { key: 'signup-alert', label: 'Signup Alert', description: 'Alerts when many accounts are created from one IP.', icon: '🚨', category: 'Users', implemented: true, href: '/mod-tools/signup-alert' },
  { key: 'online-members', label: 'Online Members', description: 'See who is online right now — and who is a ghost.', icon: '🟢', category: 'Users', implemented: true, href: '/mod-tools/online-members' },
  { key: 'member-join-approval', label: 'Member Join Approval', description: 'Approve or reject new member requests.', icon: '✅', category: 'Users', implemented: true, href: '/mod-tools/member-join-approval' },
  { key: 'verified-review', label: 'Verified Review', description: 'Review Get Verified applications.', icon: '✔️', category: 'Users', implemented: true, href: '/mod-tools/verified-review' },
  { key: 'ip-device-lookup', label: 'IP / Device Lookup', description: 'See how many accounts share one IP or device.', icon: '🌐', category: 'Users', implemented: true, href: '/mod-tools/ip-device-lookup' },
  { key: 'bulk-action', label: 'Bulk Action', description: 'Ban or mute many users at once.', icon: '📦', category: 'Users', implemented: true, href: '/mod-tools/bulk-action' },
  // ── Content & Quizzes ───────────────────────────────────────────────
  { key: 'live-quiz-manage', label: 'Live Quiz Manage', description: 'Host live quizzes and approve RP rewards.', icon: '❓', category: 'Content & Quizzes', implemented: true, href: '/mod-tools/live-quiz-manage' },
  { key: 'smiley-review', label: 'Smiley Review', description: 'Approve or reject new smileys.', icon: '😊', category: 'Content & Quizzes', implemented: true, href: '/mod-tools/smiley-review' },
  { key: 'quiz-question-review', label: 'Quiz Question Review', description: 'Approve or reject written quiz questions.', icon: '📝', category: 'Content & Quizzes', implemented: true, href: '/mod-tools/quiz-question-review' },
  { key: 'challenge-dispute-review', label: 'Challenge Dispute Review', description: 'Settle disputes on challenges.', icon: '🏆', category: 'Content & Quizzes', implemented: true, href: '/mod-tools/challenge-dispute-review' },
  { key: 'duel-dispute-settlement', label: 'Duel Dispute Settlement', description: 'Settle disputes on duels.', icon: '⚔️', category: 'Content & Quizzes', implemented: true, href: '/mod-tools/duel-dispute-settlement' },
  // ── Money & Rewards ─────────────────────────────────────────────────
  { key: 'deposit-approve', label: 'Deposit Approve', description: 'Verify wallet deposits (bKash / Nagad / Rocket) and approve them.', icon: '💰', category: 'Money & Rewards', implemented: true, href: '/mod-tools/deposit-approve' },
  { key: 'rp-reward-approval', label: 'RP Reward Approval', description: 'Approve RP rewards from the approval queue.', icon: '🎖️', category: 'Money & Rewards', implemented: true, href: '/mod-tools/rp-reward-approval' },
  // ── Site ────────────────────────────────────────────────────────────
  { key: 'announcement', label: 'Announcement', description: 'Post site announcements, including scheduled ones.', icon: '📣', category: 'Site', implemented: true, href: '/mod-tools/announcement' },
  { key: 'mod-activity-stats', label: 'Mod Activity Stats', description: 'See how much work each moderator did.', icon: '📈', category: 'Site', implemented: true, href: '/mod-tools/mod-activity-stats' },
];

const MOD_TOOL_KEYS = MOD_TOOL_REGISTRY.map((t) => t.key);

// Public descriptor for one tool — the only shape the client ever sees.
// No internal flags, no counts, no hint that other tools exist.
function publicTool(tool) {
  return {
    key: tool.key,
    label: tool.label,
    description: tool.description,
    icon: tool.icon,
    category: tool.category,
    href: tool.href,
  };
}

// Trial moderators whose trial has expired count as plain users — the same
// rule as hasPermission() in middleware/admin.js, so an expired trial can
// never keep seeing tools through a stale permission list.
function isActiveModerator(user) {
  if (!user || user.role !== 'moderator') return false;
  if (user.trialModeratorUntil && Number(user.trialModeratorUntil) <= Date.now()) return false;
  return true;
}

// The tools this user may see: implemented AND permitted. Admins hold every
// tool implicitly; moderators hold only the keys in modToolPermissions;
// everyone else sees nothing. The DB record is read fresh by the caller on
// every request, so an admin ticking/unticking a permission takes effect
// on the next list fetch — no re-login needed.
function visibleModToolsFor(user) {
  if (!user) return [];
  const implemented = MOD_TOOL_REGISTRY.filter((t) => t.implemented);
  if (user.role === 'admin') return implemented.map(publicTool);
  if (!isActiveModerator(user)) return [];
  const allowed = new Set(Array.isArray(user.modToolPermissions) ? user.modToolPermissions : []);
  return implemented.filter((t) => allowed.has(t.key)).map(publicTool);
}

module.exports = { MOD_TOOL_REGISTRY, MOD_TOOL_KEYS, visibleModToolsFor, isActiveModerator };
