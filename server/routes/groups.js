const express = require('express');
const router = express.Router();
const Group = require('../models/Group');
const GroupMessage = require('../models/GroupMessage');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Groups + real member chat (Apps partial fixes, Group B).
// Security (C-2): group writes are authenticated; the owner is the token
// holder and joining/posting is always as the token holder.
//   • GET / needs auth and returns public groups + the caller's own
//     (member/owner) groups. A private group the caller is not in is
//     never listed, and the members list is stripped for non-members
//     (they only get memberCount + isMember).
//   • Chat is member-only: GET/POST /:id/messages 403 for non-members
//     (admins included — a private group's chat stays private).
//   • A message can be deleted by its sender, by the group owner, or by
//     an admin; an admin deleting someone else's message (when not the
//     group owner) must pass the Staff PIN gate.

function isMember(group, userId) {
  return !!group && (group.ownerId === userId ||
    (group.members || []).some(m => m.userId === userId));
}

function publicGroup(group, userId) {
  const member = isMember(group, userId);
  const base = typeof group.toObject === 'function' ? group.toObject() : { ...group };
  base.memberCount = (base.members || []).length;
  base.isMember = member;
  if (!member) delete base.members;
  return base;
}

router.get('/', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const groups = await Group.find({
      $or: [
        { isPublic: true },
        { ownerId: userId },
        { 'members.userId': userId },
      ],
    }).sort({ createdAt: -1 }).lean();
    res.json(groups.map(g => publicGroup(g, userId)));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, description, avatar, isPublic } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name is required.' });
    const ownerId = req.user.id;
    const owner = await User.findOne({ id: ownerId }).lean();
    if (!owner) return res.status(404).json({ error: 'User not found.' });
    const ownerName = owner.name || owner.username || '';
    // findOneAndUpdate upsert — Group.create()/save() on a NEW document
    // does not work with this model's {_id: false} schema.
    const groupDoc = {
      id: `grp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      name: name.trim().slice(0, 100),
      description: typeof description === 'string' ? description.slice(0, 1000) : '',
      avatar: typeof avatar === 'string' ? avatar.slice(0, 500) : '',
      ownerId, ownerName,
      members: [{ userId: ownerId, name: ownerName, role: 'owner', joinedAt: Date.now() }],
      isPublic: isPublic !== false, createdAt: Date.now()
    };
    const group = await Group.findOneAndUpdate(
      { id: groupDoc.id },
      { $set: groupDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, group: publicGroup(group, ownerId) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/:id/join', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findOne({ id: userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const group = await Group.findOne({ id: req.params.id });
    if (!group) return res.status(404).json({ error: 'Group not found.' });
    if (!group.isPublic) return res.status(403).json({ error: 'Group is private.' });
    if (isMember(group, userId)) return res.status(409).json({ error: 'Already a member.' });
    group.members.push({ userId, name: user.name || user.username || '', role: 'member', joinedAt: Date.now() });
    await group.save();
    res.json({ success: true, group: publicGroup(group, userId) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── Member chat ───────────────────────────────────────────────────────

async function loadMemberGroup(req, res) {
  const group = await Group.findOne({ id: req.params.id }).lean();
  if (!group) {
    res.status(404).json({ error: 'Group not found.' });
    return null;
  }
  if (!isMember(group, req.user.id)) {
    res.status(403).json({ error: 'Only group members can open this chat.' });
    return null;
  }
  return group;
}

// GET /api/groups/:id/messages — latest 100, oldest first (member-only).
router.get('/:id/messages', authenticateToken, async (req, res) => {
  try {
    const group = await loadMemberGroup(req, res);
    if (!group) return;
    const messages = await GroupMessage.find({ groupId: group.id })
      .sort({ createdAt: -1 }).limit(100).lean();
    res.json(messages.reverse());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/groups/:id/messages {text} — member-only.
router.post('/:id/messages', authenticateToken, async (req, res) => {
  try {
    const group = await loadMemberGroup(req, res);
    if (!group) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ error: 'Message text is required.' });
    if (text.length > 2000) return res.status(400).json({ error: 'Message is too long (max 2000 characters).' });
    const sender = await User.findOne({ id: req.user.id }).lean();
    if (!sender) return res.status(404).json({ error: 'User not found.' });
    const now = Date.now();
    const doc = {
      id: `gm_${now}_${Math.random().toString(36).substr(2, 6)}`,
      groupId: group.id,
      senderId: req.user.id,
      senderName: sender.name || sender.username || '',
      senderAvatar: sender.avatar || '',
      text,
      createdAt: now,
    };
    const message = await GroupMessage.findOneAndUpdate(
      { id: doc.id },
      { $set: doc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.status(201).json({ success: true, message });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// DELETE /api/groups/:id/messages/:messageId — sender, group owner, or
// admin (Staff PIN when an admin deletes another member's message and
// is not the group owner).
router.delete('/:id/messages/:messageId', authenticateToken, async (req, res) => {
  try {
    const group = await Group.findOne({ id: req.params.id }).lean();
    if (!group) return res.status(404).json({ error: 'Group not found.' });
    const message = await GroupMessage.findOne({ id: req.params.messageId, groupId: group.id }).lean();
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    const userId = req.user.id;
    const isSender = message.senderId === userId;
    const isGroupOwner = group.ownerId === userId;
    if (!isSender && !isGroupOwner) {
      const caller = await User.findOne({ id: userId }).lean();
      if (!caller || caller.role !== 'admin') {
        return res.status(403).json({ error: 'Only the sender, the group owner, or an admin can delete this message.' });
      }
      // Admin acting on someone else's message: Staff PIN required.
      const pinCheck = checkStaffPinUnlock(req, caller);
      if (!pinCheck.ok) {
        return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
      }
    }
    await GroupMessage.findOneAndDelete({ id: message.id });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
