// Group chat rooms (site-features build, 2026-12-06). REST-first:
// any logged-in user can create a room (creator = host); messages are
// read by polling GET /:id (cap 50). Socket emit is optional.
const express = require('express');
const router = express.Router();
const { Room, RoomMessage } = require('../models/Room');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, topic, description } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required.' });
    }
    const id = `room_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const room = await Room.findOneAndUpdate(
      { id },
      { $set: { id, name: name.trim().slice(0, 100), topic: typeof topic === 'string' ? topic.trim().slice(0, 200) : '', description: typeof description === 'string' ? description.trim().slice(0, 1000) : '', hostId: req.user.id, memberIds: [req.user.id], createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, room });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', authenticateToken, async (req, res) => {
  try {
    const rooms = await Room.find({}).sort({ createdAt: -1 }).limit(100).lean();
    res.json(rooms);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    const messages = await RoomMessage.find({ roomId: room.id }).sort({ timestamp: -1 }).limit(50).lean();
    messages.reverse();
    res.json({ ...room, messages });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/join', authenticateToken, async (req, res) => {
  try {
    const room = await Room.findOne({ id: req.params.id }).lean();
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if ((room.memberIds || []).includes(req.user.id)) {
      return res.json({ success: true, room, alreadyMember: true });
    }
    const updated = await Room.findOneAndUpdate(
      { id: room.id },
      { $addToSet: { memberIds: req.user.id } },
      { new: true }
    ).lean();
    res.json({ success: true, room: updated });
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
