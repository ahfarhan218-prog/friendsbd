const express = require('express');
const router = express.Router();
const ConferenceRoom = require('../models/ConferenceRoom');
const ConferenceMessage = require('../models/ConferenceMessage');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const rules = require('../utils/conferenceRules');

// Security (C-2): every conference route requires auth and derives the
// acting user from the token. Rooms are visible only to members/invitees
// (or admins); creating, deleting, inviting, removing and messaging all
// check membership/ownership server-side. Message senders are stamped
// from the token holder's DB record, never from the body.
async function isAdmin(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && u.role === 'admin';
}

const isMember = rules.isMember;

// Fetch rooms for the token holder
router.get('/rooms', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findOne({ id: userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const admin = user.role === 'admin';
    let rooms;

    if (admin) {
      rooms = await ConferenceRoom.find().lean();
    } else {
      rooms = await ConferenceRoom.find({
        $or: [
          { creatorId: userId },
          { members: userId }
        ]
      }).lean();
    }

    // Serial User ID display: the admin room list shows the creator's
    // serial (#N), never the internal creatorId string.
    const creatorIds = [...new Set(rooms.map(r => r.creatorId).filter(Boolean))];
    const creators = creatorIds.length
      ? await User.find({ id: { $in: creatorIds } }).select('id userId').lean()
      : [];
    const serialById = new Map(creators.map(u => [u.id, u.userId]));
    // Redesign enrichment: member profiles (avatar stack/online),
    // last message preview/time, unread + pinned counts. One batch
    // query each; avatar capped so data-URL avatars cannot bloat list.
    const roomIds = rooms.map(r => r.id);
    const memberIds = [...new Set(rooms.flatMap(r => r.members || []))];
    const [profiles, msgs] = await Promise.all([
      memberIds.length ? User.find({ id: { $in: memberIds } }).select('id name username avatar lastActiveTime lastInteractionAt isBot').lean() : [],
      roomIds.length ? ConferenceMessage.find({ roomId: { $in: roomIds } }).select('roomId senderId senderName text timestamp seenBy isPinned').sort({ timestamp: -1 }).lean() : [],
    ]);
    const profileById = new Map(profiles.map(u => [u.id, {
      id: u.id, name: u.name || u.username || 'Member', username: u.username || '',
      avatar: u.avatar && u.avatar.length <= 300 ? u.avatar : '',
      lastActiveTime: u.lastActiveTime, lastInteractionAt: u.lastInteractionAt, isBot: !!u.isBot,
    }]));
    const byRoom = new Map();
    for (const m of msgs) {
      const a = byRoom.get(m.roomId) || { last: null, unread: 0, pinned: 0 };
      if (!a.last) a.last = m;
      if (m.senderId !== userId && !(m.seenBy || []).includes(userId)) a.unread++;
      if (m.isPinned) a.pinned++;
      byRoom.set(m.roomId, a);
    }
    res.json(rooms.map(r => {
      const a = byRoom.get(r.id) || { last: null, unread: 0, pinned: 0 };
      return {
        ...r,
        creatorSerialUserId: serialById.get(r.creatorId),
        memberProfiles: (r.members || []).map(id => profileById.get(id) || { id, name: 'Member', avatar: '' }),
        lastMessage: a.last ? String(a.last.text || '').replace(/\[[^\]]*\]/g, '').slice(0, 140) : '',
        lastSenderName: a.last?.senderName || '',
        lastMessageAt: a.last?.timestamp || r.createdAt || 0,
        unreadCount: a.unread,
        pinnedCount: a.pinned,
      };
    }));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create a room (creator = token holder)
router.post('/rooms', authenticateToken, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    const creator = await User.findOne({ id: req.user.id }).lean();
    if (!creator) return res.status(404).json({ error: 'User not found' });
    // findOneAndUpdate upsert — ConferenceRoom.create()/save() on a NEW
    // document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every room create threw a 500 and was lost. Same proven pattern
    // as Activity (PR #48) and the PR #51 upserts. (save() on a FETCHED
    // room in invite/remove/join below is fine — the stored doc already
    // carries a server-assigned _id.)
    const roomDoc = {
      id: Math.random().toString(36).substring(2, 9),
      name: name.slice(0, 200),
      creatorId: req.user.id,
      creatorName: creator.name || creator.username || '',
      members: [req.user.id],
      invites: [],
      createdAt: Date.now()
    };
    const newRoom = await ConferenceRoom.findOneAndUpdate(
      { id: roomDoc.id },
      { $set: roomDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json(newRoom);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a room (creator or admin only)
router.delete('/rooms/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const room = await ConferenceRoom.findOne({ id });
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!rules.canDeleteRoom(room, req.user.id, await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the conference creator or an admin can delete this conference.' });
    }
    await ConferenceRoom.deleteOne({ id });
    await ConferenceMessage.deleteMany({ roomId: id });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Add a member directly (creator only — no invite/join flow)
async function addMemberHandler(req, res) {
  try {
    const { id } = req.params;
    const { userId } = req.body;
    if (!userId || typeof userId !== 'string') {
      return res.status(400).json({ error: 'userId is required.' });
    }
    const room = await ConferenceRoom.findOne({ id });
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!rules.canAddMember(room, req.user.id)) {
      return res.status(403).json({ error: 'Only the conference creator can add members.' });
    }
    const added = await User.findOne({ id: userId }).lean();
    if (!added) return res.status(404).json({ error: 'User not found' });
    if (!room.members.includes(userId)) room.members.push(userId);
    room.invites = (room.invites || []).filter(m => m !== userId);
    await room.save();
    res.json(room);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
router.post('/rooms/:id/members', authenticateToken, addMemberHandler);
// Legacy invite path kept as an alias with the new direct-add semantics.
router.post('/rooms/:id/invite', authenticateToken, addMemberHandler);

// Rename a conference (creator only)
router.patch('/rooms/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    const room = await ConferenceRoom.findOne({ id });
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!rules.canRename(room, req.user.id)) {
      return res.status(403).json({ error: 'Only the conference creator can rename this conference.' });
    }
    room.name = name.trim().slice(0, 200);
    await room.save();
    res.json(room);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Remove a member (creator only, or the member leaving themselves)
router.post('/rooms/:id/remove', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body;
    if (!userId || typeof userId !== 'string') {
      return res.status(400).json({ error: 'userId is required.' });
    }
    const room = await ConferenceRoom.findOne({ id });
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (room.creatorId === userId) {
      return res.status(400).json({ error: 'The creator cannot be removed. Delete the conference instead.' });
    }
    if (!rules.canRemoveMember(room, req.user.id, userId)) {
      return res.status(403).json({ error: 'Only the conference creator can remove members.' });
    }
    room.members = room.members.filter(m => m !== userId);
    room.invites = (room.invites || []).filter(m => m !== userId);
    await room.save();
    res.json(room);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Fetch messages for a room (members only; marks own seenBy)
router.get('/rooms/:id/messages', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const room = await ConferenceRoom.findOne({ id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!isMember(room, userId) && !(await isAdmin(userId))) {
      return res.status(403).json({ error: 'You are not a member of this room.' });
    }

    const messages = await ConferenceMessage.find({ roomId: id }).sort({ timestamp: 1 });

    // Update seenBy for the token holder
    const unseenMessages = messages.filter(m => !m.seenBy.includes(userId));
    if (unseenMessages.length > 0) {
      await ConferenceMessage.updateMany(
        { roomId: id, id: { $in: unseenMessages.map(m => m.id) } },
        { $push: { seenBy: userId } }
      );
      unseenMessages.forEach(m => m.seenBy.push(userId));
    }

    res.json(messages);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Send a message (members only; sender stamped from the token)
router.post('/rooms/:id/messages', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { text } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    const room = await ConferenceRoom.findOne({ id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (!isMember(room, req.user.id) && !(await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'You are not a member of this room.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const msgId = Math.random().toString(36).substring(2, 9);

    // findOneAndUpdate upsert — ConferenceMessage.create()/save() on a
    // NEW document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every conference message threw a 500 and was lost. Same proven
    // pattern as Activity (PR #48) and the PR #51 upserts.
    const msgDoc = {
      id: msgId,
      roomId: id,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || '',
      senderAvatar: sender?.avatar || '',
      text: text.slice(0, 5000),
      timestamp: Date.now(),
      isPinned: false,
      reactions: {},
      seenBy: [req.user.id],
      isEdited: false
    };
    const newMsg = await ConferenceMessage.findOneAndUpdate(
      { id: msgDoc.id },
      { $set: msgDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json(newMsg);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a message (sender, room creator, or admin)
router.delete('/messages/:msgId', authenticateToken, async (req, res) => {
  try {
    const { msgId } = req.params;
    const msg = await ConferenceMessage.findOne({ id: msgId });
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const room = await ConferenceRoom.findOne({ id: msg.roomId }).lean();
    const isCreator = room && room.creatorId === req.user.id;
    if (!rules.canDeleteMessage(room, msg, req.user.id, await isAdmin(req.user.id))) {
      return res.status(403).json({ error: 'Only the sender, room creator, or an admin can delete this message.' });
    }
    await ConferenceMessage.deleteOne({ id: msgId });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update a message (edit text, pin, react)
router.patch('/messages/:msgId', authenticateToken, async (req, res) => {
  try {
    const { msgId } = req.params;
    const { text, isPinned, reaction } = req.body;

    const msg = await ConferenceMessage.findOne({ id: msgId });
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    const room = await ConferenceRoom.findOne({ id: msg.roomId }).lean();
    const isCreator = room && room.creatorId === req.user.id;
    const admin = await isAdmin(req.user.id);
    const isSender = msg.senderId === req.user.id;

    if (text !== undefined) {
      // Sender or admin may edit the text.
      if (!rules.canEditMessage(room, msg, req.user.id, admin)) return res.status(403).json({ error: 'Only the sender or an admin can edit this message.' });
      if (typeof text !== 'string') return res.status(400).json({ error: 'Invalid text.' });
      msg.text = text.slice(0, 5000);
      msg.isEdited = true;
    }
    if (isPinned !== undefined) {
      // Only the room creator or an admin may pin.
      if (!rules.canPinMessage(room, req.user.id, admin)) return res.status(403).json({ error: 'Only the conference creator or an admin can pin messages.' });
      msg.isPinned = isPinned === true;
    }
    if (reaction) {
      if (!rules.canReact(room, req.user.id, admin)) return res.status(403).json({ error: 'You are not a member of this conference.' });
      // Reactions are always attributed to the token holder.
      const reactionUserId = req.user.id;
      if (!msg.reactions) msg.reactions = new Map();
      if (msg.reactions.get(reactionUserId) === reaction) {
        msg.reactions.delete(reactionUserId);
      } else {
        msg.reactions.set(reactionUserId, reaction);
      }
    }

    await msg.save();
    res.json(msg);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
