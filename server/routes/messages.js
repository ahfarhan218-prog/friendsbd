const express = require('express');
const router = express.Router();
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { firePush } = require('../utils/pushSender');
const { isPremiumActive } = require('../utils/membership');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const InboxAttachment = require('../models/InboxAttachment');
const { MAX_ATTACHMENT_SIZE, validateAttachment, attachmentPreview } = require('../utils/inboxAttachment');
const { buildInboxArrival, emitInboxArrival } = require('../utils/inboxArrival');
const { effectiveTick } = require('../utils/verifiedTick');
const { effectiveUnreadByConv } = require('../utils/effectiveUnread');

const privateUploadDir = process.env.VERCEL === '1'
  ? path.join('/tmp', 'private-inbox-uploads')
  : path.join(__dirname, '..', 'private-uploads', 'inbox');
try { fs.mkdirSync(privateUploadDir, { recursive: true }); } catch (e) { console.warn('Private inbox upload dir unavailable:', e.message); }
const attachmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ATTACHMENT_SIZE } });

async function blockedBetween(convId, userId) {
  const Block = require('../models/Block');
  const conv = await Conversation.findOne({ id: convId }).lean();
  const participants = conv ? (conv.participantIds || []) : (await derivePmParticipants(convId)) || [];
  const otherId = participants.find(p => p !== userId);
  if (!otherId) return false;
  return !!(await Block.findOne({ $or: [
    { userId, targetUserId: otherId, kind: 'block' },
    { userId: otherId, targetUserId: userId, kind: 'block' },
  ] }).lean());
}

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// C-4: a missing Conversation document DENIES access — never allow.
// (The old code returned true for a missing doc ("legacy behaviour"), so
// anyone who could guess a deterministic pm_ id could read DMs whose
// Conversation row was never saved.)

// DM conversation ids are deterministic: pm_<sortedUserA>_<sortedUserB>
// (see utils/convId.ts). User ids themselves contain underscores, so the
// two participants cannot be recovered by a naive split — try every split
// point and accept the one where BOTH halves are real user ids.
async function derivePmParticipants(convId) {
  if (typeof convId !== 'string' || !convId.startsWith('pm_')) return null;
  const parts = convId.slice(3).split('_');
  for (let i = 1; i < parts.length; i++) {
    const a = parts.slice(0, i).join('_');
    const b = parts.slice(i).join('_');
    if (a === b) continue;
    const found = await User.find({ id: { $in: [a, b] } }).lean().select('id');
    if (found.length === 2) return [a, b];
  }
  return null;
}

// True when `userId` may see/write this conversation. When no Conversation
// document exists, the ONLY way in is a pm_ id whose two encoded
// participants are real users and include the caller — in that case the
// document is created server-side from the id itself (never from client
// input), so the first message of a brand-new DM still works. Every other
// missing document denies access.
async function isParticipant(convId, userId) {
  const conv = await Conversation.findOne({ id: convId }).lean();
  if (conv) return (conv.participantIds || []).includes(userId);
  const participants = await derivePmParticipants(convId);
  if (!participants || !participants.includes(userId)) return false;
  await Conversation.findOneAndUpdate(
    { id: convId },
    { $setOnInsert: { id: convId, participantIds: participants, isGroup: false } },
    { upsert: true, new: true }
  ).catch(() => {});
  return true;
}

// ── MESSAGES ──────────────────────────────────────

// GET messages for a conversation — private DM content, so the caller must
// be authenticated and a participant (missing Conversation doc → deny,
// except for a pm_ id that names the caller — see isParticipant).
router.get('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const messages = await Message.find({ convId: req.params.convId })
      .sort({ timestamp: 1 }).limit(200).lean();
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST private attachment upload for one conversation. Bytes are stored
// outside public /uploads; only conversation participants can download.
router.post('/conv/:convId/attachments', authenticateToken, async (req, res) => {
  if (!(await isParticipant(req.params.convId, req.user.id))) return res.status(403).json({ error: 'Access denied.' });
  if (await blockedBetween(req.params.convId, req.user.id)) return res.status(403).json({ error: 'Messaging is not available with this user.' });
  attachmentUpload.single('file')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return res.status(uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: uploadErr.code === 'LIMIT_FILE_SIZE' ? 'File too large. Maximum size is 5MB.' : 'Could not upload that file.' });
      const checked = validateAttachment(req.file);
      if (checked.error) return res.status(415).json({ error: checked.error });
      const dayStart = Date.now() - 24 * 60 * 60 * 1000;
      const todayCount = await InboxAttachment.countDocuments({ ownerId: req.user.id, createdAt: { $gte: dayStart } });
      const caller = await User.findOne({ id: req.user.id }).lean();
      const limit = isPremiumActive(caller) ? 50 : 20;
      if (todayCount >= limit) return res.status(429).json({ error: `Daily attachment limit reached (${limit}/day).` });
      // Opportunistic orphan cleanup: uploaded but never sent >24h.
      const orphans = await InboxAttachment.find({ ownerId: req.user.id, messageId: { $exists: false }, createdAt: { $lt: dayStart } }).lean().catch(() => []);
      for (const orphan of orphans) {
        try { fs.unlinkSync(path.join(privateUploadDir, path.basename(orphan.filename))); } catch (_) {}
        await InboxAttachment.deleteOne({ id: orphan.id }).catch(() => {});
      }
      const id = crypto.randomUUID();
      const filename = `${id}${checked.ext}`;
      fs.writeFileSync(path.join(privateUploadDir, filename), req.file.buffer);
      const attachment = { id, convId: req.params.convId, ownerId: req.user.id, filename, originalName: checked.originalName, mimeType: checked.mimeType, size: checked.size, createdAt: Date.now() };
      await InboxAttachment.findOneAndUpdate({ id }, { $setOnInsert: attachment }, { upsert: true, new: true });
      res.json({ attachment: { id, name: checked.originalName, type: checked.mimeType, size: checked.size } });
    } catch (err) { res.status(500).json({ error: 'Could not upload that file. Please try again.' }); }
  });
});

// GET private attachment bytes — participant-only, never public static.
router.get('/conv/:convId/messages/:msgId/attachment', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) return res.status(403).json({ error: 'Access denied.' });
    const message = await Message.findOne({ convId: req.params.convId, id: req.params.msgId }).lean();
    if (!message?.attachmentId) return res.status(404).json({ error: 'Attachment not found.' });
    const attachment = await InboxAttachment.findOne({ id: message.attachmentId, convId: req.params.convId }).lean();
    if (!attachment) return res.status(404).json({ error: 'Attachment not found.' });
    const filePath = path.join(privateUploadDir, path.basename(attachment.filename));
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Attachment not found.' });
    const inline = attachment.mimeType?.startsWith('image/') || attachment.mimeType === 'application/pdf';
    res.setHeader('Content-Type', attachment.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', attachment.size || fs.statSync(filePath).size);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox");
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(attachment.originalName || 'attachment')}`);
    fs.createReadStream(filePath).pipe(res);
  } catch (err) { res.status(500).json({ error: 'Could not load that attachment.' }); }
});

// POST send message to a conversation — sender identity comes from the token.
router.post('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const conv = await Conversation.findOne({ id: req.params.convId }).lean();
    const participants = conv ? (conv.participantIds || []) : (await derivePmParticipants(req.params.convId)) || [];
    const otherId = participants.find(p => p !== req.user.id);
    if (await blockedBetween(req.params.convId, req.user.id)) {
      return res.status(403).json({ error: 'Messaging is not available with this user.' });
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const msg = {
      ...pick(req.body, ['id', 'text', 'time', 'timestamp', 'senderPublicKey', 'isEncrypted', 'displayText']),
      convId: req.params.convId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || req.body.senderName || 'Unknown',
      senderAvatar: sender?.avatar || req.body.senderAvatar || '',
      isRead: false,
    };
    if (!msg.id) msg.id = 'M' + Date.now();
    if (!msg.timestamp) msg.timestamp = Date.now();
    let attachment = null;
    if (req.body?.attachmentId) {
      attachment = await InboxAttachment.findOne({ id: String(req.body.attachmentId), convId: req.params.convId, ownerId: req.user.id }).lean();
      if (!attachment || (attachment.messageId && attachment.messageId !== msg.id)) {
        return res.status(400).json({ error: 'Please upload the attachment again.' });
      }
      msg.attachmentId = attachment.id;
      msg.attachmentName = attachment.originalName;
      msg.attachmentType = attachment.mimeType;
      msg.attachmentSize = attachment.size;
    }
    if (!String(msg.text || '').trim() && !attachment) return res.status(400).json({ error: 'Write a message or add a file.' });
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: msg.id },
      { $set: msg },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (attachment) await InboxAttachment.updateOne({ id: attachment.id }, { $set: { messageId: msg.id } }).catch(() => {});
    // FIX-16: a sent message must create/update the chat-list entry for
    // BOTH sides. Previously only the Message row was saved (and the
    // Conversation row was only ever created bare, with no lastMessage /
    // lastTimestamp), so the recipient's PMS list never showed the chat —
    // "NO CHATS FOUND" even after a message was sent. The sender's client
    // used to paper over this with localStorage, which the recipient never
    // sees. Update the shared Conversation doc here instead: last message
    // preview (never the ciphertext of an encrypted message), timestamp,
    // and +1 unread for every other participant.
    try {
      const conv = await Conversation.findOne({ id: req.params.convId }).lean();
      const participants = conv ? (conv.participantIds || []) : (await derivePmParticipants(req.params.convId)) || [];
      if (participants.length > 0) {
        const preview = msg.isEncrypted
          ? (attachment ? attachmentPreview(attachment, '') : '🔒 Encrypted message')
          : attachment ? attachmentPreview(attachment, msg.displayText || msg.text)
          : String(msg.displayText || msg.text || '').slice(0, 200);
        const inc = {};
        for (const p of participants) {
          if (p !== req.user.id) inc[`unread_${p}`] = 1;
        }
        const convUpdate = {
          $set: { lastMessage: preview, lastTimestamp: msg.timestamp, lastSenderId: req.user.id, [`unread_${req.user.id}`]: 0 },
        };
        // An empty $inc object is rejected by MongoDB, so only add it when
        // there is another participant to count unread for.
        if (Object.keys(inc).length > 0) convUpdate.$inc = inc;
        await Conversation.findOneAndUpdate(
          { id: req.params.convId },
          convUpdate,
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      }
    } catch (convErr) {
      console.warn('Conversation update after send failed (non-fatal):', convErr.message);
    }
    // Browser push to the OTHER participant only (never the sender's own
    // message). Fire-and-forget; the recipient's pref gates it.
    if (otherId) {
      // Modern arrival toast: small socket payload with identity,
      // tick/presence and a short plain preview. Encrypted text and
      // attachment bytes never ride in the payload.
      emitInboxArrival(otherId, buildInboxArrival({
        messageId: msg.id,
        sender,
        senderId: req.user.id,
        senderName: msg.senderName,
        senderAvatar: msg.senderAvatar,
        convId: req.params.convId,
        timestamp: msg.timestamp,
        text: msg.text,
        displayText: msg.displayText,
        isEncrypted: msg.isEncrypted,
        attachment,
      }));
      const preview = attachment
        ? attachmentPreview(attachment, msg.isEncrypted ? '' : (msg.displayText || msg.text))
        : msg.isEncrypted
        ? '🔒 You received an encrypted message. Tap to read it in your inbox.'
        : String(msg.displayText || msg.text || '').slice(0, 200);
      firePush(otherId, 'inbox-message', {
        title: `💬 New message from ${msg.senderName}`,
        body: preview,
        url: `/inbox?conv=${encodeURIComponent(req.params.convId)}`,
        replyUrl: `/inbox?conv=${encodeURIComponent(req.params.convId)}`,
        tag: `friendsbd:dm:${req.params.convId}`,
        actions: [{ action: 'open', title: 'Open' }, { action: 'reply', title: 'Reply' }],
      });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH mark message as read
router.patch('/conv/:convId/messages/:msgId/read', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: req.params.msgId, senderId: { $ne: req.user.id } },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CONVERSATIONS ─────────────────────────────────

// GET conversations for a user — ONLY the user themselves (2026-12-22:
// admin exception removed; nobody, admin included, may list another
// member's inbox).
router.get('/conversations/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    // Bigger Inbox (Elite, Group D): the conversation list shows the
    // latest 50 for everyone, 200 for active Elite — decided from the
    // caller's live DB record, never a client/JWT claim.
    // Projections everywhere: full User docs (data-URL avatars, wallet,
    // history) made this endpoint slow enough on a cold backend that
    // the client's GET deadline aborted every attempt and Recent sat
    // on its skeleton for 75s+ (2026-12-26).
    const caller = await User.findOne({ id: req.user.id })
      .select('isPremium premiumExpiry premiumUntil').lean();
    const limit = isPremiumActive(caller) ? 200 : 50;
    const uidSafe = /^[A-Za-z0-9_-]+$/.test(req.params.userId);
    const convs = await Conversation.find({ participantIds: req.params.userId })
      .sort({ lastTimestamp: -1 }).limit(limit)
      .select(uidSafe
        ? `id participantIds lastMessage lastTimestamp lastSenderId isGroup groupName icon unread_${req.params.userId}`
        : undefined)
      .lean();
    // Participant profiles ride with the list so real names/avatars
    // render immediately — the client used to resolve ids against the
    // 15s lite user poll and showed generic "Member" rows until it
    // landed (and forever for anyone missing from that list).
    // Normalize participant shapes: legacy rows may carry null/empty/
    // duplicate ids, a missing participantIds array, or ONLY the
    // caller (self-only) — the client then had no "other" to resolve
    // and rendered an eternal "Loading name" skeleton (live recheck
    // 2026-12-26 after PR #270: 1 row left, preview "You: hi").
    const uid0 = req.params.userId;
    const normIds = c => [...new Set((Array.isArray(c.participantIds) ? c.participantIds : [])
      .filter(id => typeof id === 'string' && id.trim()))];
    for (const c of convs) c.participantIds = normIds(c);
    // Self-only / participant-less 1:1 rows: derive the other party
    // from the latest message not sent by the caller; if there is
    // none, a Deleted-user placeholder participant is returned so
    // every conversation has a resolvable other profile.
    const selfOnly = convs.filter(c => !c.isGroup && !c.participantIds.some(id => id !== uid0));
    if (selfOnly.length) {
      const msgs = await Message.find({ convId: { $in: selfOnly.map(c => c.id) }, senderId: { $ne: uid0 } })
        .sort({ timestamp: -1 }).limit(200).select('convId senderId').lean();
      const derived = {};
      for (const m of msgs) if (!derived[m.convId] && m.senderId) derived[m.convId] = m.senderId;
      for (const c of selfOnly) {
        const other = derived[c.id] || `deleted_${c.id}`;
        c.participantIds = [uid0, other];
      }
    }
    const otherIds = [...new Set(convs.flatMap(c => c.participantIds.filter(id => id !== uid0)))];
    const profiles = {};
    // Effective unread only needs the conv rows — run it in parallel
    // with the profile join instead of after it.
    const unreadPromise = effectiveUnreadByConv(convs, uid0, Message);
    if (otherIds.length) {
      const users = await User.find({ id: { $in: otherIds } })
        .select('id name username avatar role user_role isPremium premiumExpiry premiumUntil isBot lastInteractionAt lastActiveTime verifiedBought verifiedBlueApplied')
        .lean();
      for (const u of users) {
        profiles[u.id] = {
          id: u.id,
          name: u.id === 'bot_chatgirl' ? 'Chatgirl' : u.name,
          username: u.username, avatar: u.avatar, role: u.role, user_role: u.user_role,
          isPremium: u.isPremium, premiumExpiry: u.premiumExpiry, premiumUntil: u.premiumUntil,
          isBot: u.isBot, lastInteractionAt: u.lastInteractionAt, lastActiveTime: u.lastActiveTime,
          verifiedTick: effectiveTick(u),
        };
      }
      // Deleted/test/legacy participants have no User record. Resolve
      // them from the stored sender name/avatar on their latest
      // message, else "Deleted user" — never leave the client with a
      // missing profile (it rendered "Member"/loading skeleton forever).
      const missingIds = otherIds.filter(id => !profiles[id]);
      if (missingIds.length) {
        const stored = {};
        const msgs = await Message.find({ senderId: { $in: missingIds } })
          .sort({ timestamp: -1 }).limit(200).select('senderId senderName senderAvatar').lean();
        for (const m of msgs) {
          if (!stored[m.senderId] && m.senderName && m.senderName !== 'Unknown') {
            stored[m.senderId] = { name: m.senderName, avatar: m.senderAvatar || '' };
          }
        }
        for (const id of missingIds) {
          profiles[id] = {
            id,
            name: id === 'bot_chatgirl' ? 'Chatgirl' : (stored[id]?.name || 'Deleted user'),
            username: id, avatar: stored[id]?.avatar || '', isDeleted: !stored[id],
          };
        }
      }
    }
    // Effective unread is computed once, here: if I sent the last
    // message the counter is stale (legacy rows predate the send-time
    // clear, and some system conversations never stored lastSenderId —
    // derive it from the latest message). Header/tab/badge/filter and
    // the unread-count endpoint all read this same value.
    const uid = req.params.userId;
    const { byConv } = await unreadPromise;
    // Slim rows only — spreading the whole Conversation doc shipped
    // every participant's unread counter and legacy fields per row.
    res.json(convs.map(c => {
      const { lastSenderId, unreadCount } = byConv[c.id];
      return {
        id: c.id,
        participantIds: c.participantIds,
        lastMessage: c.lastMessage,
        lastTimestamp: c.lastTimestamp,
        isGroup: !!c.isGroup,
        groupName: c.groupName,
        icon: c.icon,
        lastSenderId,
        unreadCount,
        [`unread_${uid}`]: unreadCount,
        participantProfiles: Object.fromEntries(
          (c.participantIds || []).filter(id => id !== uid && profiles[id]).map(id => [id, profiles[id]])
        ),
      };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET unread message count — only the user themselves.
router.get('/conversations/:userId/unread-count', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const uidSafe = /^[A-Za-z0-9_-]+$/.test(req.params.userId);
    const convs = await Conversation.find({ participantIds: req.params.userId })
      .select(uidSafe ? `id lastSenderId unread_${req.params.userId}` : undefined).lean();
    // Same effective-unread rule as the conversation list: my own last
    // message means the stored counter is stale and counts as 0.
    const { total: count } = await effectiveUnreadByConv(convs, req.params.userId, Message);
    res.json({ count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST save/update conversation metadata.
//
// C-4: this endpoint NEVER upserts by a client-supplied id with
// caller-chosen participants. Rules:
//  - The caller must be among the participants.
//  - New conversation: every participant must be a real user, and a pm_
//    id must encode exactly the two participants (pm_<sortedA>_<sortedB>)
//    — an attacker can no longer post pm_<victimA>_<victimB> with
//    themselves added and take over two strangers' DM.
//  - Existing conversation: the caller must ALREADY be a participant, and
//    the participant list can never change through this endpoint — only
//    metadata (last message / timestamps / group name / icon) and unread
//    counters for existing participants are updated.
router.post('/conversations', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const convId = body.id;
    if (typeof convId !== 'string' || !convId.trim()) {
      return res.status(400).json({ error: 'Conversation id is required' });
    }
    const requested = Array.isArray(body.participantIds)
      ? [...new Set(body.participantIds.filter(p => typeof p === 'string' && p))]
      : [];
    if (!requested.includes(req.user.id)) {
      return res.status(403).json({ error: 'You must be a participant of this conversation.' });
    }

    const existing = await Conversation.findOne({ id: convId }).lean();
    if (existing) {
      const stored = existing.participantIds || [];
      if (!stored.includes(req.user.id)) {
        return res.status(403).json({ error: 'You must be a participant of this conversation.' });
      }
      if (
        requested.length > 0 &&
        JSON.stringify([...requested].sort()) !== JSON.stringify([...stored].sort())
      ) {
        return res.status(403).json({ error: 'Conversation participants cannot be changed here.' });
      }
      // Privacy/integrity (2026-12-22): clients may only reset their OWN
      // unread counter here. lastMessage/lastTimestamp/lastSenderId are
      // written by the server when a real message is sent — a client
      // $set could inject a fake preview into every participant's list,
      // and unread_<other> could fake badges on someone else's inbox.
      const conv = {};
      if (body[`unread_${req.user.id}`] === 0) conv[`unread_${req.user.id}`] = 0;
      if (Object.keys(conv).length === 0) return res.json({ success: true });
      await Conversation.findOneAndUpdate({ id: convId }, { $set: conv }, { new: true });
      return res.json({ success: true });
    }

    // ── New conversation: validate every participant server-side ──
    if (requested.length === 0 || requested.length > 50) {
      return res.status(400).json({ error: 'A conversation needs 1–50 participants.' });
    }
    const foundUsers = await User.find({ id: { $in: requested } }).lean().select('id');
    if (foundUsers.length !== requested.length) {
      return res.status(400).json({ error: 'Unknown participant.' });
    }
    if (convId.startsWith('pm_')) {
      if (requested.length !== 2) {
        return res.status(400).json({ error: 'A direct conversation has exactly two participants.' });
      }
      const expected = `pm_${[...requested].sort().join('_')}`;
      if (convId !== expected) {
        return res.status(400).json({ error: 'Conversation id does not match its participants.' });
      }
    }
    // No client-supplied preview/timestamp/unread on creation either:
    // the row starts blank and the first real message fills it in.
    const conv = {
      ...pick(body, ['isGroup', 'groupName', 'icon']),
      id: convId,
      participantIds: requested,
    };
    await Conversation.findOneAndUpdate(
      { id: convId },
      { $setOnInsert: conv },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST send message notification — verified against a real message.
// The caller and recipient must BOTH be participants of convId, and the
// preview is derived from the caller's latest stored message in that
// conversation (never client-supplied text), so nobody can inject a
// fake "sent you a message" alert into another member's inbox.
router.post('/message-notification', authenticateToken, async (req, res) => {
  try {
    const { recipientId, convId } = req.body || {};
    if (!recipientId || !convId || recipientId === req.user.id) {
      return res.status(400).json({ error: 'recipientId and convId are required' });
    }
    if (!(await isParticipant(convId, req.user.id)) || !(await isParticipant(convId, recipientId))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const latest = await Message.findOne({ convId, senderId: req.user.id })
      .sort({ timestamp: -1 }).lean();
    if (!latest) return res.status(400).json({ error: 'No message to notify about.' });
    const sender = await User.findOne({ id: req.user.id }).lean();
    const preview = latest.attachmentId
      ? attachmentPreview({ mimeType: latest.attachmentType, originalName: latest.attachmentName }, latest.isEncrypted ? '' : latest.text).slice(0, 50)
      : latest.isEncrypted
      ? '🔒 Encrypted message'
      : String(latest.displayText || latest.text || '').slice(0, 50);
    const notif = {
      id: `msg_notif_${latest.id}`,
      userId: recipientId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || 'Someone',
      senderAvatar: sender?.avatar || '',
      type: 'MESSAGE',
      message: `sent you a message: "${preview}${preview.length >= 50 ? '...' : ''}"`,
      timestamp: latest.timestamp || Date.now(),
      isRead: false,
      link: `/inbox?userId=${req.user.id}`,
      convId,
    };
    await Notification.findOneAndUpdate(
      { userId: recipientId, id: notif.id },
      { $setOnInsert: notif },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
