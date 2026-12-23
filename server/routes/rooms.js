// Group chat rooms (site-features build, 2026-12-06). REST-first:
// any logged-in user can create a room (creator = host); messages are
// read by polling GET /:id (cap 50). Socket emit is optional.
//
// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite-only rooms (Room.eliteOnly): only ACTIVE Elite members may
// join, read or post — every read/write path checks the caller's live
// Elite status (server/utils/membership.isPremiumActive) and answers
// 403 otherwise. An Elite-only room can only be CREATED by an active
// Elite member. The list endpoint hides Elite-only rooms from
// non-Elite callers entirely (they cannot even learn the room exists).
//
// The Elite Lounge itself is a fixed room (id 'elite_lounge', host
// 'system') served by GET /elite-lounge, which finds-or-creates it on
// first Elite visit. It is additionally gated by the 'elite-lounge'
// feature flag (server/routes/featureFlags.js): the Lounge opens only
// while the flag is visible to the caller (Elite-only early access by
// default) — the flag is the proof the early-access mechanism works.
const express = require('express');
const router = express.Router();
const { Room, RoomMessage } = require('../models/Room');
const User = require('../models/User');
const FeatureFlag = require('../models/FeatureFlag');
const { authenticateToken } = require('../middleware/auth');
const { isPremiumActive } = require('../utils/membership');
const { flagVisibleTo, DEFAULT_FLAGS } = require('./featureFlags');

const ELITE_LOUNGE_ID = 'elite_lounge';

// Decorate a room for the client (Apps partial fix A5): memberCount
// from memberIds, hostName resolved from the host's user doc ('system'
// host = Elite Lounge). Pure given hostName, so it is unit-testable.
function decorateRoom(room, hostName) {
  if (!room) return room;
  const memberIds = Array.isArray(room.memberIds) ? room.memberIds : [];
  return {
    ...room,
    memberIds,
    members: memberIds,
    memberCount: memberIds.length,
    hostName: hostName || room.hostName || (room.hostId === 'system' ? 'FriendsBD' : 'Unknown'),
  };
}
async function decorateRooms(rooms) {
  const hostIds = [...new Set((rooms || []).map(r => r.hostId).filter(id => id && id !== 'system'))];
  const hosts = hostIds.length
    ? await User.find({ id: { $in: hostIds } }).select('id name username').lean()
    : [];
  const byId = new Map(hosts.map(u => [u.id, u.name || u.username || 'Unknown']));
  return (rooms || []).map(r => decorateRoom(r, byId.get(r.hostId)));
}
async function decorateOne(room) {
  if (!room) return room;
  const [decorated] = await decorateRooms([room]);
  return decorated;
}

// Live Elite status of a user id (DB doc, never the JWT claim).
async function callerIsElite(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return isPremiumActive(u);
}

// 403 unless the caller is active Elite. Returns true when the caller
// may proceed; sends the 403 itself otherwise.
async function requireElite(req, res) {
  if (await callerIsElite(req.user.id)) return true;
  res.status(403).json({ error: 'This room is for active Elite members.' });
  return false;
}

// The Elite Lounge flag: visible to the caller when the flag doc says
// so (enabledForElite for Elite, enabledForAll for everyone). A missing
// flag doc means "use the shipped default" (Elite-only early access).
async function loungeFlagVisible(userId) {
  const flag = await FeatureFlag.findOne({ key: 'elite-lounge' }).lean();
  const def = DEFAULT_FLAGS.find((d) => d.key === 'elite-lounge');
  const u = await User.findOne({ id: userId }).lean();
  return flagVisibleTo(flag || def, u);
}

async function getOrCreateLounge() {
  return Room.findOneAndUpdate(
    { id: ELITE_LOUNGE_ID },
    {
      $setOnInsert: {
        id: ELITE_LOUNGE_ID,
        name: 'Elite Lounge',
        topic: 'A private room only for Elite members',
        description: 'The Elite Lounge — a private chat room for active Elite members. What is said in the Lounge stays in the Lounge.',
        hostId: 'system',
        memberIds: [],
        eliteOnly: true,
        createdAt: Date.now(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
}

// GET /api/rooms/elite-lounge — the Elite Lounge room (find-or-create).
// Active Elite only, and only while the 'elite-lounge' early-access
// flag is visible to the caller. NOTE: defined BEFORE GET /:id so
// 'elite-lounge' is not read as a room id.
router.get('/elite-lounge', authenticateToken, async (req, res) => {
  try {
    if (!(await requireElite(req, res))) return;
    if (!(await loungeFlagVisible(req.user.id))) {
      return res.status(403).json({ error: 'The Elite Lounge is not open yet — it is rolling out to Elite members first.' });
    }
    const room = await getOrCreateLounge();
    const messages = await RoomMessage.find({ roomId: room.id }).sort({ timestamp: -1 }).limit(50).lean();
    messages.reverse();
    res.json({ ...(await decorateOne(room)), messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, topic, description, eliteOnly } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    // An Elite-only room can only be created by an active Elite member.
    const wantsElite = eliteOnly === true;
    if (wantsElite && !(await callerIsElite(req.user.id))) {
      return res.status(403).json({ error: 'Only active Elite members can create an Elite-only room.' });
    }
    const id = `room_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const room = await Room.findOneAndUpdate(
      { id },
      { $set: { id, name: name.trim().slice(0, 100), topic: typeof topic === 'string' ? topic.trim().slice(0, 200) : '', description: typeof description === 'string' ? description.trim().slice(0, 1000) : '', hostId: req.user.id, memberIds: [req.user.id], eliteOnly: wantsElite, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, room: await decorateOne(room) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', authenticateToken, async (req, res) => {
  try {
    // Elite-only rooms are hidden from non-Elite callers entirely.
    const isElite = await callerIsElite(req.user.id);
    const filter = isElite ? {} : { eliteOnly: { $ne: true } };
    const rooms = await Room.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json(await decorateRooms(rooms));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.eliteOnly && !(await requireElite(req, res))) return;
    const messages = await RoomMessage.find({ roomId: room.id }).sort({ timestamp: -1 }).limit(50).lean();
    messages.reverse();
    res.json({ ...(await decorateOne(room)), messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/join', authenticateToken, async (req, res) => {
  try {
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.eliteOnly && !(await requireElite(req, res))) return;
    if ((room.memberIds || []).includes(req.user.id)) {
      return res.json({ success: true, room: await decorateOne(room), alreadyMember: true });
    }
    const updated = await Room.findOneAndUpdate(
      { id: room.id },
      { $addToSet: { memberIds: req.user.id } },
      { new: true }
    ).lean();
    res.json({ success: true, room: await decorateOne(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/messages', authenticateToken, async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    if (text.length > 2000) return res.status(400).json({ error: 'Message must be at most 2000 characters.' });
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.eliteOnly && !(await requireElite(req, res))) return;
    if (!(room.memberIds || []).includes(req.user.id)) {
      return res.status(403).json({ error: 'Join the room before messaging.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const id = `rm_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const message = await RoomMessage.findOneAndUpdate(
      { id },
      { $set: { id, roomId: room.id, senderId: req.user.id, senderName: sender?.name || sender?.username || 'Unknown', text: text.trim(), timestamp: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, message });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    if (room.hostId !== req.user.id && me?.role !== 'admin') {
      return res.status(403).json({ error: 'Only the host or an admin can delete a room.' });
    }
    await Room.findOneAndDelete({ id: room.id });
    await RoomMessage.deleteMany({ roomId: room.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.ELITE_LOUNGE_ID = ELITE_LOUNGE_ID;
module.exports.decorateRoom = decorateRoom;
