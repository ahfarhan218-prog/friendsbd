// Tournament Announcement (2026-12-25): match schedule board synced
// to staff-created tournaments. Status is derived from server time +
// explicit close/cancel stamps. Push claims are atomic flag flips so
// the 60s watcher and lazy route sync can never double-send (same
// pattern as Manual Quiz). No match reward anywhere in this system.
const { TournamentMatch } = require('../models/TournamentAnnouncement');
const { ForumCategory, ForumThread, ForumPost } = require('../models/Forum');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { firePush, firePushToAll } = require('./pushSender');
const { isStaffUser } = require('./manualQuiz');

const MIN = 60 * 1000;
const TOURNAMENT_CATEGORY = {
  id: 'fbd-tournament', name: 'FBD Tournament',
  description: 'FriendsBD tournament match topics & schedules',
  slug: 'fbd-tournament', icon: '🏆', color: 'blue', subCategories: [], order: 10,
};

function matchStatus(match, now = Date.now()) {
  if (!match) return 'closed';
  if (match.cancelledAt) return 'cancelled';
  if (match.closedAt) return 'closed';
  if (now >= Number(match.startAt || 0)) return 'running';
  return 'upcoming';
}

function canManageMatch(user, match) {
  if (!user || !match) return false;
  if (user.role === 'admin') return true;
  return isStaffUser(user) && match.hostId === user.id;
}

// ── Pure validation (harness-tested) ────────────────────────────────
// One player, one team in the same tournament (user rule 2026-12-25):
// captain and vice captain count as team members for this rule.
function validateTeams(teams) {
  if (!Array.isArray(teams) || teams.length < 2) return 'Add at least 2 teams.';
  if (teams.length > 32) return 'A tournament can have at most 32 teams.';
  const teamNames = new Set();
  const playerTeam = new Map();
  for (const team of teams) {
    const name = String(team?.name || '').trim();
    if (!name) return 'Every team needs a name.';
    if (name.length > 60) return `Team name "${name}" is too long (max 60).`;
    const key = name.toLowerCase();
    if (teamNames.has(key)) return `Team "${name}" is added twice.`;
    teamNames.add(key);
    if (!team.captain?.userId) return `Team "${name}" needs a captain.`;
    if (team.viceCaptain?.userId && team.viceCaptain.userId === team.captain.userId) {
      return `Team "${name}": captain and vice captain cannot be the same player.`;
    }
    const squad = squadOf(team);
    if (squad.length > 30) return `Team "${name}" can have at most 30 players.`;
    for (const person of squad) {
      const other = playerTeam.get(person.userId);
      if (other && other !== name) {
        return `${person.name || 'A player'} is in both "${other}" and "${name}". One player can play for only one team in the same tournament.`;
      }
      playerTeam.set(person.userId, name);
    }
  }
  return null;
}

function squadOf(team) {
  const byId = new Map();
  for (const p of [team?.captain, team?.viceCaptain, ...(team?.players || [])]) {
    if (p && p.userId && !byId.has(p.userId)) byId.set(p.userId, p);
  }
  return Array.from(byId.values());
}

function validateMatchInput({ team1, team2, playerNumber }) {
  if (!team1 || !team2) return 'Select both teams.';
  if (team1.id === team2.id) return 'Team 1 and Team 2 cannot be the same team.';
  if (![4, 5, 6].includes(Number(playerNumber))) return 'Player number must be 4/4, 5/5 or 6/6.';
  for (const team of [team1, team2]) {
    if (squadOf(team).length < Number(playerNumber)) {
      return `Team "${team.name}" has ${squadOf(team).length} players — ${playerNumber}/${playerNumber} needs at least ${playerNumber}. Add players in the tournament first.`;
    }
  }
  return null;
}

function fmtDhaka(ts) {
  return new Date(ts).toLocaleString('en-GB', {
    timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function topicTitleFor(match) {
  return `🏆 ${match.tournamentShortName} · Season ${match.season} · Match ${match.matchNo} — ${match.team1.name} vs ${match.team2.name}`;
}

function personLine(person) {
  return person ? `[user]${person.name}[/user]` : '—';
}

function topicBodyFor(match) {
  const teamBlock = (team) => [
    `[b]${team.name}[/b]`,
    `👑 Captain: ${personLine(team.captain)}`,
    team.viceCaptain ? `⭐ Vice Captain: ${personLine(team.viceCaptain)}` : null,
    `👥 Squad (${squadOf(team).length}): ${squadOf(team).map(p => personLine(p)).join(', ')}`,
  ].filter(Boolean).join('\n');
  return [
    `[b]🏆 ${match.tournamentFullName} (${match.tournamentShortName}) — Season ${match.season}[/b]`,
    `[b]Match ${match.matchNo}: ${match.team1.name} vs ${match.team2.name}[/b]`,
    '',
    `🕐 Match Time: ${fmtDhaka(match.startAt)}`,
    `👥 Players: ${match.playerNumber}/${match.playerNumber}`,
    '',
    teamBlock(match.team1),
    '',
    teamBlock(match.team2),
    '',
    '[rules]📜 Rules[/rules]',
    '[refresh]',
  ].join('\n');
}

async function ensureTournamentCategory() {
  await ForumCategory.findOneAndUpdate(
    { id: TOURNAMENT_CATEGORY.id },
    { $setOnInsert: TOURNAMENT_CATEGORY },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).catch(() => null);
  return TOURNAMENT_CATEGORY.id;
}

// Auto-create the match topic in the FBD Tournament forum. Author is
// the staff host; no AP/XP is awarded for an auto-created topic.
async function createMatchTopic(match, host) {
  const categoryId = await ensureTournamentCategory();
  const lastThread = await ForumThread.findOne().sort({ id: -1 })
    .collation({ locale: 'en_US', numericOrdering: true }).lean();
  let nextId = 1;
  if (lastThread && lastThread.id && !isNaN(parseInt(lastThread.id))) {
    nextId = parseInt(lastThread.id) + 1;
  }
  const now = Date.now();
  const thread = {
    id: nextId.toString(), categoryId,
    authorId: host.id, authorName: host.name || host.username || 'Staff',
    authorAvatar: host.avatar || '',
    title: topicTitleFor(match), tags: ['tournament'],
    isPinned: false, isLocked: false, views: 0, replyCount: 0,
    lastActivity: now, createdAt: now, status: 'live',
    apAwarded: 0, xpAwarded: 0,
  };
  await ForumThread.findOneAndUpdate({ id: thread.id }, { $set: thread }, { upsert: true, new: true });
  await ForumPost.findOneAndUpdate(
    { id: `P${now}_${match.id}` },
    { $set: {
      id: `P${now}_${match.id}`, threadId: thread.id,
      authorId: host.id, authorName: thread.authorName, authorAvatar: thread.authorAvatar,
      content: topicBodyFor(match), timestamp: now,
      reactions: {}, userReactions: {}, likedBy: [], status: 'live',
      apAwarded: 0, xpAwarded: 0,
    } },
    { upsert: true, new: true }
  );
  return thread.id;
}

async function refreshMatchTopic(match) {
  await ForumThread.findOneAndUpdate(
    { id: match.topicId },
    { $set: { title: topicTitleFor(match), lastActivity: Date.now() } }
  ).catch(() => null);
  const first = await ForumPost.find({ threadId: match.topicId }).sort({ timestamp: 1 }).limit(1).lean();
  if (first[0]) {
    await ForumPost.findOneAndUpdate(
      { id: first[0].id },
      { $set: { content: topicBodyFor(match), editedAt: Date.now() } }
    ).catch(() => null);
  }
}

async function notifyAllMembers(match, message) {
  try {
    const users = await User.find({ isBanned: { $ne: true } }).select('id').lean();
    const now = Date.now();
    const ops = users
      .filter(u => u.id && u.id !== 'bot_chatgirl')
      .map(u => ({
        updateOne: {
          filter: { userId: u.id, id: `tournament-match:${match.id}:member5` },
          update: { $setOnInsert: {
            id: `tournament-match:${match.id}:member5`, userId: u.id,
            senderId: 'system', senderName: 'FriendsBD', senderAvatar: '',
            type: 'GAME_ALERT', message, timestamp: now, isRead: false,
            link: `/forum/thread/${match.topicId}`,
          } },
          upsert: true,
        },
      }));
    if (ops.length) await Notification.bulkWrite(ops, { ordered: false });
  } catch (err) {
    console.warn('[tournament] member notification failed:', err.message);
  }
}

async function claimFlag(matchId, field, now) {
  return TournamentMatch.findOneAndUpdate(
    { id: matchId, cancelledAt: { $exists: false }, closedAt: { $exists: false },
      $or: [{ [field]: { $exists: false } }, { [field]: null }] },
    { $set: { [field]: now, updatedAt: now } },
    { new: true }
  ).lean();
}

// One sync pass: captain push at T-10, member push+notification at
// T-5, Running push at start. Matches close manually (host/staff),
// never by timer. Called by the 60s watcher and lazily from routes.
async function syncTournamentMatches(now = Date.now()) {
  let changed = 0;
  try {
    const matches = await TournamentMatch.find({
      cancelledAt: { $exists: false },
      closedAt: { $exists: false },
      $or: [
        { captainPushSentAt: { $exists: false } },
        { memberPushSentAt: { $exists: false } },
        { startedPushSentAt: { $exists: false } },
      ],
    }).lean();
    for (const match of matches) {
      const startAt = Number(match.startAt || 0);
      const label = `${match.tournamentShortName} Match ${match.matchNo}: ${match.team1?.name} vs ${match.team2?.name}`;
      const url = `/forum/thread/${match.topicId}`;

      if (!match.captainPushSentAt && now >= startAt - 10 * MIN && now < startAt) {
        if (await claimFlag(match.id, 'captainPushSentAt', now)) {
          changed += 1;
          for (const captain of [match.team1?.captain, match.team2?.captain]) {
            if (captain?.userId) {
              firePush(captain.userId, 'live-quiz', {
                title: '🏆 Your match starts in 10 minutes',
                body: `${label} — get your team ready, captain!`,
                url, tag: `friendsbd:tournament-match:${match.id}:captain`,
              });
            }
          }
        }
      }
      if (!match.memberPushSentAt && now >= startAt - 5 * MIN && now < startAt) {
        if (await claimFlag(match.id, 'memberPushSentAt', now)) {
          changed += 1;
          firePushToAll('live-quiz', {
            title: '🏆 Match starts in 5 minutes',
            body: `${label} — join the match topic now!`,
            url, tag: `friendsbd:tournament-match:${match.id}:member`,
          });
          await notifyAllMembers(match, `🏆 Match starts in 5 minutes: ${label}`);
        }
      }
      if (!match.startedPushSentAt && now >= startAt) {
        if (await claimFlag(match.id, 'startedPushSentAt', now)) {
          changed += 1;
          firePushToAll('live-quiz', {
            title: '🟢 Match is Running',
            body: `${label} has started!`,
            url, tag: `friendsbd:tournament-match:${match.id}:started`,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[tournament] sync failed:', err.message);
  }
  return changed;
}

function startTournamentWatcher(intervalMs = 60000) {
  syncTournamentMatches().catch(() => {});
  return setInterval(() => syncTournamentMatches().catch(() => {}), intervalMs);
}

// Public card shape. Winner shows only after the match closes.
function serializeMatch(match, viewer, now = Date.now()) {
  const status = matchStatus(match, now);
  const closed = status === 'closed';
  return {
    id: match.id,
    tournamentId: match.tournamentId,
    tournamentFullName: match.tournamentFullName,
    tournamentShortName: match.tournamentShortName,
    season: match.season,
    matchNo: match.matchNo,
    team1: match.team1, team2: match.team2,
    playerNumber: match.playerNumber,
    startAt: match.startAt,
    status,
    topicId: match.topicId,
    topicTitle: match.topicTitle,
    topicLink: `/forum/thread/${match.topicId}`,
    hostId: match.hostId, hostName: match.hostName,
    canManage: canManageMatch(viewer, match),
    canClose: status === 'running' && canManageMatch(viewer, match),
    canSelectWinner: closed && canManageMatch(viewer, match),
    isAdmin: !!viewer && viewer.role === 'admin',
    createdAt: match.createdAt,
    ...(closed ? {
      closedAt: match.closedAt,
      winnerTeamId: match.winnerTeamId || null,
      winnerTeamName: match.winnerTeamName || null,
    } : {}),
  };
}

function serializeTournament(tournament, viewer) {
  return {
    id: tournament.id,
    fullName: tournament.fullName,
    shortName: tournament.shortName,
    season: tournament.season,
    teams: tournament.teams || [],
    createdById: tournament.createdById,
    createdByName: tournament.createdByName,
    canManage: !!viewer && (viewer.role === 'admin'
      || (isStaffUser(viewer) && tournament.createdById === viewer.id)),
    createdAt: tournament.createdAt,
  };
}

module.exports = {
  TOURNAMENT_CATEGORY, matchStatus, canManageMatch, validateTeams,
  squadOf, validateMatchInput, topicTitleFor, topicBodyFor,
  createMatchTopic, refreshMatchTopic, syncTournamentMatches,
  startTournamentWatcher, serializeMatch, serializeTournament,
};
