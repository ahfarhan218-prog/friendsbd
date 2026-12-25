// Tournament Announcement API (2026-12-25).
// Staff create a tournament (full/short name, season, teams with
// captain/vice/player lists), then add matches synced to it — teams,
// captains and squads always come from the tournament record, never
// from client-supplied names. Adding a match auto-creates its forum
// topic in the FBD Tournament category with captain mentions.
// No match reward: reward is given after the tournament ends.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { requireAdminOrMod, logAdminAction, notifyUser } = require('../middleware/admin');
const { Tournament, TournamentMatch } = require('../models/TournamentAnnouncement');
const { ForumThread } = require('../models/Forum');
const User = require('../models/User');
const {
  matchStatus, canManageMatch, validateTeams, squadOf, validateMatchInput,
  topicTitleFor, createMatchTopic, refreshMatchTopic, syncTournamentMatches,
  serializeMatch, serializeTournament,
} = require('../utils/tournamentAnnouncement');
const { isStaffUser } = require('../utils/manualQuiz');
const { postSystemShout } = require('../utils/systemShout');
const { sendChatgirlInboxMessage } = require('../utils/chatgirlMessage');
const { firePush } = require('../utils/pushSender');

const trunc = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

async function viewerOf(req) {
  if (!req.user || !req.user.id) return null;
  return User.findOne({ id: req.user.id }).lean();
}

function parseTime(v) {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return Math.round(n);
  const parsed = Date.parse(String(v || ''));
  return Number.isFinite(parsed) ? parsed : null;
}

// Resolve every person in the payload against real user records —
// names/avatars are server truth, banned/bot accounts cannot play.
async function resolveTeams(rawTeams) {
  const ids = new Set();
  for (const team of rawTeams || []) {
    for (const p of [team?.captain, team?.viceCaptain, ...(team?.players || [])]) {
      if (p?.userId) ids.add(String(p.userId));
    }
  }
  const users = await User.find({ id: { $in: Array.from(ids) } })
    .select('id name username avatar isBanned').lean();
  const byId = new Map(users.map(u => [u.id, u]));
  const person = (p) => {
    if (!p?.userId) return null;
    const u = byId.get(String(p.userId));
    if (!u || u.isBanned || u.id === 'bot_chatgirl') return { invalid: String(p.userId) };
    return { userId: u.id, name: u.name || u.username || 'Member', username: u.username || '', avatar: u.avatar || '' };
  };
  const teams = [];
  for (const team of rawTeams || []) {
    const captain = person(team?.captain);
    const viceCaptain = person(team?.viceCaptain);
    const players = (team?.players || []).map(person).filter(Boolean);
    const invalid = [captain, viceCaptain, ...players].find(p => p?.invalid);
    if (invalid) return { error: 'A selected player was not found or cannot play. Pick players from search again.' };
    const resolved = {
      id: trunc(String(team?.id || ''), 80) || `team_${crypto.randomBytes(4).toString('hex')}`,
      name: trunc(String(team?.name || '').trim(), 60),
      captain, viceCaptain, players: [],
    };
    resolved.players = squadOf({ ...resolved, players });
    teams.push(resolved);
  }
  return { teams };
}

function validateTournamentNames(body) {
  const fullName = trunc(String(body.fullName || '').trim(), 120);
  const shortName = trunc(String(body.shortName || '').trim(), 30);
  const season = Math.round(Number(body.season) || 0);
  if (!fullName) return { error: 'Tournament full name is required.' };
  if (!shortName) return { error: 'Tournament short name is required.' };
  if (season < 1 || season > 999) return { error: 'Season must be a number (1, 2, 3…).' };
  return { fullName, shortName, season };
}

// GET /api/tournament-announcements — tournaments + match counts.
router.get('/', optionalAuth, async (req, res) => {
  try {
    await syncTournamentMatches();
    const viewer = await viewerOf(req);
    const tournaments = await Tournament.find({}).sort({ createdAt: -1 }).lean();
    const matches = await TournamentMatch.find({ cancelledAt: { $exists: false } }).lean();
    const counts = { running: 0, upcoming: 0, closed: 0, all: matches.length };
    for (const m of matches) counts[matchStatus(m)] = (counts[matchStatus(m)] || 0) + 1;
    res.json({
      success: true, counts,
      tournaments: tournaments.map(t => serializeTournament(t, viewer)),
      viewer: viewer ? { id: viewer.id, role: viewer.role, isStaff: isStaffUser(viewer), isAdmin: viewer.role === 'admin' } : null,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/tournament-announcements/matches?tab=&q=&tournamentId=
router.get('/matches', optionalAuth, async (req, res) => {
  try {
    await syncTournamentMatches();
    const viewer = await viewerOf(req);
    const tab = ['running', 'upcoming', 'closed', 'all'].includes(req.query.tab) ? req.query.tab : 'running';
    const q = String(req.query.q || '').trim().toLowerCase();
    const all = await TournamentMatch.find({ cancelledAt: { $exists: false } })
      .sort({ startAt: -1, matchNo: -1 }).lean();
    const counts = { running: 0, upcoming: 0, closed: 0, all: all.length };
    for (const m of all) counts[matchStatus(m)] = (counts[matchStatus(m)] || 0) + 1;
    let list = tab === 'all' ? all : all.filter(m => matchStatus(m) === tab);
    if (req.query.tournamentId) list = list.filter(m => m.tournamentId === String(req.query.tournamentId));
    if (q) {
      list = list.filter(m => [m.tournamentFullName, m.tournamentShortName, m.team1?.name, m.team2?.name,
        `match ${m.matchNo}`, m.topicId].join(' ').toLowerCase().includes(q));
    }
    res.json({ success: true, tab, counts, matches: list.map(m => serializeMatch(m, viewer)) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/tournament-announcements/matches/by-topic/:topicId
router.get('/matches/by-topic/:topicId', optionalAuth, async (req, res) => {
  try {
    await syncTournamentMatches();
    const viewer = await viewerOf(req);
    const match = await TournamentMatch.findOne({
      topicId: String(req.params.topicId), cancelledAt: { $exists: false },
    }).lean();
    res.json({ success: true, match: match ? serializeMatch(match, viewer) : null });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/tournament-announcements/tournaments — staff (PIN) create.
router.post('/tournaments', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const names = validateTournamentNames(req.body || {});
    if (names.error) return res.status(400).json({ error: names.error });
    const resolved = await resolveTeams(req.body.teams);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const teamError = validateTeams(resolved.teams);
    if (teamError) return res.status(400).json({ error: teamError });
    const duplicate = await Tournament.findOne({
      season: names.season,
      fullName: new RegExp(`^${names.fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    }).lean();
    if (duplicate) return res.status(409).json({ error: `${names.fullName} Season ${names.season} already exists.` });
    const now = Date.now();
    const doc = {
      id: `trn_${now}_${crypto.randomBytes(4).toString('hex')}`,
      ...names, teams: resolved.teams,
      createdById: req.adminUser.id,
      createdByName: req.adminUser.name || req.adminUser.username || '',
      createdAt: now, updatedAt: now,
    };
    const saved = await Tournament.findOneAndUpdate(
      { id: doc.id }, { $set: doc }, { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: doc.createdByName,
      action: 'Tournament Created', targetId: saved.id, targetType: 'tournament',
      details: `${names.fullName} (${names.shortName}) Season ${names.season} — ${resolved.teams.length} teams`,
    });
    res.json({ success: true, tournament: serializeTournament(saved, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/tournament-announcements/tournaments/:id — staff edit.
// A team that already has matches cannot be removed.
router.patch('/tournaments/:id', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const tournament = await Tournament.findOne({ id: req.params.id }).lean();
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (!serializeTournament(tournament, req.adminUser).canManage) {
      return res.status(403).json({ error: 'Only an admin or the staff who created it can edit this tournament.' });
    }
    const names = validateTournamentNames({ ...tournament, ...req.body });
    if (names.error) return res.status(400).json({ error: names.error });
    let teams = tournament.teams;
    if (req.body.teams !== undefined) {
      const resolved = await resolveTeams(req.body.teams);
      if (resolved.error) return res.status(400).json({ error: resolved.error });
      const teamError = validateTeams(resolved.teams);
      if (teamError) return res.status(400).json({ error: teamError });
      const keptIds = new Set(resolved.teams.map(t => t.id));
      const removed = (tournament.teams || []).filter(t => !keptIds.has(t.id));
      for (const team of removed) {
        const used = await TournamentMatch.findOne({
          tournamentId: tournament.id, cancelledAt: { $exists: false },
          $or: [{ 'team1.id': team.id }, { 'team2.id': team.id }],
        }).lean();
        if (used) return res.status(409).json({ error: `Team "${team.name}" already has matches and cannot be removed.` });
      }
      teams = resolved.teams;
    }
    const updated = await Tournament.findOneAndUpdate(
      { id: tournament.id },
      { $set: { ...names, teams, updatedAt: Date.now() } },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Tournament Edited', targetId: tournament.id, targetType: 'tournament',
      details: `${names.fullName} (${names.shortName}) Season ${names.season}`,
    });
    res.json({ success: true, tournament: serializeTournament(updated, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/tournament-announcements/tournaments/:id — only with
// no matches; scheduled matches must be cancelled first.
router.delete('/tournaments/:id', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const tournament = await Tournament.findOne({ id: req.params.id }).lean();
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (!serializeTournament(tournament, req.adminUser).canManage) {
      return res.status(403).json({ error: 'Only an admin or the staff who created it can delete this tournament.' });
    }
    const matchCount = await TournamentMatch.countDocuments({
      tournamentId: tournament.id, cancelledAt: { $exists: false },
    });
    if (matchCount > 0) {
      return res.status(409).json({ error: `This tournament has ${matchCount} match(es). Cancel them first.` });
    }
    await Tournament.findOneAndDelete({ id: tournament.id });
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Tournament Deleted', targetId: tournament.id, targetType: 'tournament',
      details: `${tournament.fullName} Season ${tournament.season}`,
    });
    res.json({ success: true, deleted: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

async function buildMatchFields(tournament, body, excludeMatchId) {
  const team1 = (tournament.teams || []).find(t => t.id === String(body.team1Id || ''));
  const team2 = (tournament.teams || []).find(t => t.id === String(body.team2Id || ''));
  const playerNumber = Number(body.playerNumber);
  const matchError = validateMatchInput({ team1, team2, playerNumber });
  if (matchError) return { error: matchError };
  const startAt = parseTime(body.startAt);
  if (!startAt) return { error: 'Match time is required.' };
  let matchNo = Math.round(Number(body.matchNo) || 0);
  const siblings = await TournamentMatch.find({
    tournamentId: tournament.id, cancelledAt: { $exists: false },
    ...(excludeMatchId ? { id: { $ne: excludeMatchId } } : {}),
  }).select('matchNo').lean();
  if (!matchNo) matchNo = siblings.reduce((max, m) => Math.max(max, m.matchNo || 0), 0) + 1;
  if (matchNo < 1 || matchNo > 9999) return { error: 'Match No must be a positive number.' };
  if (siblings.some(m => m.matchNo === matchNo)) {
    return { error: `Match ${matchNo} already exists in this tournament.` };
  }
  return { team1, team2, playerNumber, startAt, matchNo };
}

// POST /api/tournament-announcements/matches — staff (PIN) add match;
// the forum topic is created automatically in FBD Tournament.
router.post('/matches', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const tournament = await Tournament.findOne({ id: String(req.body.tournamentId || '') }).lean();
    if (!tournament) return res.status(404).json({ error: 'Tournament not found. Create the tournament first.' });
    const fields = await buildMatchFields(tournament, req.body || {}, null);
    if (fields.error) return res.status(400).json({ error: fields.error });
    if (fields.startAt <= Date.now()) return res.status(400).json({ error: 'Match time must be in the future.' });
    const now = Date.now();
    const match = {
      id: `tm_${now}_${crypto.randomBytes(4).toString('hex')}`,
      tournamentId: tournament.id,
      tournamentFullName: tournament.fullName,
      tournamentShortName: tournament.shortName,
      season: tournament.season,
      ...fields,
      hostId: req.adminUser.id,
      hostName: req.adminUser.name || req.adminUser.username || '',
      createdAt: now, updatedAt: now,
    };
    match.topicTitle = topicTitleFor(match);
    match.topicId = await createMatchTopic(match, req.adminUser);
    const saved = await TournamentMatch.findOneAndUpdate(
      { id: match.id }, { $set: match }, { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: match.hostName,
      action: 'Tournament Match Added', targetId: saved.id, targetType: 'tournament-match',
      details: `${match.topicTitle} · ${fields.playerNumber}/${fields.playerNumber} · topic ${saved.topicId}`,
    });
    // Captains are mentioned in the topic; also inbox + notification.
    for (const captain of [saved.team1.captain, saved.team2.captain]) {
      if (!captain?.userId || captain.userId === req.adminUser.id) continue;
      const text = `🏆 You are captain in ${saved.topicTitle}. Match topic is ready — check your squad and match time.`;
      await notifyUser(captain.userId, text, `/forum/thread/${saved.topicId}`).catch(() => null);
      await sendChatgirlInboxMessage(captain.userId, text, `tournament-match-captain-${saved.id}`).catch(() => null);
      firePush(captain.userId, 'live-quiz', {
        title: '🏆 Tournament match scheduled', body: saved.topicTitle,
        url: `/forum/thread/${saved.topicId}`, tag: `friendsbd:tournament-match:${saved.id}:scheduled`,
      });
    }
    await syncTournamentMatches();
    res.json({ success: true, match: serializeMatch(saved, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/tournament-announcements/matches/:id — edit an upcoming
// match (topic title/body refresh) or cancel it (announcement hides,
// topic stays).
router.patch('/matches/:id', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncTournamentMatches();
    const match = await TournamentMatch.findOne({ id: req.params.id }).lean();
    if (!match || match.cancelledAt) return res.status(404).json({ error: 'Match not found.' });
    if (!canManageMatch(req.adminUser, match)) {
      return res.status(403).json({ error: 'Only an admin or the staff host can change this match.' });
    }
    const now = Date.now();
    if (req.body.cancel === true) {
      if (matchStatus(match) === 'closed') return res.status(409).json({ error: 'A closed match cannot be cancelled.' });
      const cancelled = await TournamentMatch.findOneAndUpdate(
        { id: match.id, cancelledAt: { $exists: false } },
        { $set: { cancelledAt: now, cancelledById: req.adminUser.id, updatedAt: now } },
        { new: true }
      ).lean();
      await logAdminAction({
        byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
        action: 'Tournament Match Cancelled', targetId: match.id, targetType: 'tournament-match',
        details: match.topicTitle,
      });
      return res.json({ success: true, cancelled: true, match: serializeMatch(cancelled, req.adminUser) });
    }
    if (matchStatus(match) !== 'upcoming') {
      return res.status(409).json({ error: 'Only an upcoming match can be edited.' });
    }
    const tournament = await Tournament.findOne({ id: match.tournamentId }).lean();
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    const fields = await buildMatchFields(tournament, {
      team1Id: req.body.team1Id ?? match.team1.id,
      team2Id: req.body.team2Id ?? match.team2.id,
      playerNumber: req.body.playerNumber ?? match.playerNumber,
      startAt: req.body.startAt ?? match.startAt,
      matchNo: req.body.matchNo ?? match.matchNo,
    }, match.id);
    if (fields.error) return res.status(400).json({ error: fields.error });
    if (fields.startAt <= now) return res.status(400).json({ error: 'Match time must be in the future.' });
    const updated = await TournamentMatch.findOneAndUpdate(
      { id: match.id, cancelledAt: { $exists: false } },
      { $set: {
        ...fields,
        tournamentFullName: tournament.fullName,
        tournamentShortName: tournament.shortName,
        season: tournament.season,
        topicTitle: topicTitleFor({ ...match, ...fields, tournamentShortName: tournament.shortName, season: tournament.season }),
        // A moved match earns fresh pushes.
        ...(fields.startAt !== match.startAt
          ? { captainPushSentAt: null, memberPushSentAt: null, startedPushSentAt: null } : {}),
        updatedAt: now,
      } },
      { new: true }
    ).lean();
    await refreshMatchTopic(updated);
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Tournament Match Edited', targetId: match.id, targetType: 'tournament-match',
      details: updated.topicTitle,
    });
    res.json({ success: true, match: serializeMatch(updated, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/tournament-announcements/matches/:id/close — host/staff
// closes a running match; the forum topic locks with it.
router.post('/matches/:id/close', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncTournamentMatches();
    const match = await TournamentMatch.findOne({ id: req.params.id }).lean();
    if (!match || match.cancelledAt) return res.status(404).json({ error: 'Match not found.' });
    if (!canManageMatch(req.adminUser, match)) {
      return res.status(403).json({ error: 'Only an admin or the staff host can close this match.' });
    }
    if (matchStatus(match) !== 'running') {
      return res.status(409).json({ error: 'Only a running match can be closed.' });
    }
    const now = Date.now();
    const closed = await TournamentMatch.findOneAndUpdate(
      { id: match.id, cancelledAt: { $exists: false }, $or: [{ closedAt: { $exists: false } }, { closedAt: null }] },
      { $set: {
        closedAt: now, closedById: req.adminUser.id,
        closedByName: req.adminUser.name || req.adminUser.username || '',
        updatedAt: now,
      } },
      { new: true }
    ).lean();
    if (!closed) return res.status(409).json({ error: 'This match is already closed.' });
    await ForumThread.findOneAndUpdate({ id: match.topicId }, { $set: { isLocked: true, lockedBy: 'system', lockedAt: Date.now() } }).catch(() => null);
    await logAdminAction({
      byId: req.adminUser.id, byName: closed.closedByName,
      action: 'Tournament Match Closed', targetId: match.id, targetType: 'tournament-match',
      details: `${match.topicTitle} — topic locked`,
    });
    res.json({ success: true, match: serializeMatch(closed, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/tournament-announcements/matches/:id/winner — winner TEAM
// only, after close. No reward is paid here (tournament-end reward is
// separate). Chatgirl shouts the result.
router.post('/matches/:id/winner', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const match = await TournamentMatch.findOne({ id: req.params.id }).lean();
    if (!match || match.cancelledAt) return res.status(404).json({ error: 'Match not found.' });
    if (!canManageMatch(req.adminUser, match)) {
      return res.status(403).json({ error: 'Only an admin or the staff host can select the winner team.' });
    }
    if (matchStatus(match) !== 'closed') {
      return res.status(409).json({ error: 'Winner selection opens after the match closes.' });
    }
    if (match.winnerTeamId && req.adminUser.role !== 'admin') {
      return res.status(409).json({ error: 'Winner team is already selected. Only an admin can change it.' });
    }
    const winner = [match.team1, match.team2].find(t => t.id === String(req.body.teamId || ''));
    if (!winner) return res.status(400).json({ error: 'Select the winner team (Team 1 or Team 2).' });
    const now = Date.now();
    const updated = await TournamentMatch.findOneAndUpdate(
      { id: match.id },
      { $set: {
        winnerTeamId: winner.id, winnerTeamName: winner.name,
        winnerSetById: req.adminUser.id, winnerSetAt: now, updatedAt: now,
      } },
      { new: true }
    ).lean();
    await postSystemShout({
      content: `🏆 ${match.tournamentShortName} Season ${match.season} · Match ${match.matchNo}: ${winner.name} won against ${winner.id === match.team1.id ? match.team2.name : match.team1.name}!`,
      source: 'winner', subjectId: match.id,
      dedupeKey: `tournament-match-winner:${match.id}:${winner.id}`,
    }).catch(() => null);
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Tournament Match Winner Selected', targetId: match.id, targetType: 'tournament-match',
      details: `${match.topicTitle} — winner ${winner.name}`,
    });
    res.json({ success: true, match: serializeMatch(updated, req.adminUser) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
