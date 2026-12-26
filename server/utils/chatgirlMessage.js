// Chatgirl inbox-only message with deterministic idempotency.
//
// Used when a system event should land in the member's Chatgirl DM
// thread with the inbox popup, but WITHOUT a notification entry,
// alerts badge or push (user rule 2026-12-23: "Pop-up Jabe but
// notification Jabe na"). The caller supplies a stable dedupeKey for
// the event; retries upsert the same message id, so the inbox
// message, its unread increment and its popup can never duplicate.
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');

const CHATGIRL_ID = 'bot_chatgirl';
const CHATGIRL_NAME = 'Chatgirl';
const { CHATGIRL_AVATAR } = require('./chatgirlAvatar');
const { buildInboxArrival, emitInboxArrival } = require('./inboxArrival');

async function sendChatgirlInboxMessage(userId, text, dedupeKey, now = Date.now(), arrivalOptions = {}) {
  if (!userId || userId === CHATGIRL_ID || !text || !dedupeKey) return null;
  const convId = `pm_${[CHATGIRL_ID, userId].sort().join('_')}`;
  const messageId = `M_${dedupeKey}`;

  // Message first: upsertedCount tells us whether this attempt is the
  // one that created it, which gates the unread increment below.
  const msgResult = await Message.updateOne(
    { convId, id: messageId },
    {
      $setOnInsert: {
        id: messageId, convId, senderId: CHATGIRL_ID, senderName: CHATGIRL_NAME,
        senderAvatar: CHATGIRL_AVATAR, text, timestamp: now, isRead: false,
      },
    },
    { upsert: true },
  );
  const created = (msgResult.upsertedCount || 0) > 0;

  const convUpdate = {
    $setOnInsert: { id: convId, participantIds: [CHATGIRL_ID, userId], isGroup: false },
    $set: { lastMessage: text.slice(0, 200), lastTimestamp: now, lastSenderId: CHATGIRL_ID },
  };
  if (created) convUpdate.$inc = { [`unread_${userId}`]: 1 };
  await Conversation.updateOne({ id: convId }, convUpdate, { upsert: true });

  // Modern arrival toast parity with a normal DM. This is the toast
  // ONLY — no Notification row is created (so no alerts entry and no
  // MESSAGE badge, both of which count Notification docs) and no
  // browser push is fired. Only the attempt that created the message
  // pops up; a retry of an already-sent message stays silent.
  if (created) {
    emitInboxArrival(userId, buildInboxArrival({
      messageId,
      senderId: CHATGIRL_ID,
      senderName: arrivalOptions.senderName || CHATGIRL_NAME,
      senderAvatar: CHATGIRL_AVATAR,
      convId,
      timestamp: now,
      text,
      systemKind: arrivalOptions.systemKind || 'chatgirl',
      actionLink: arrivalOptions.actionLink,
      ticketId: arrivalOptions.ticketId,
    }));
  }

  return { convId, messageId, created };
}

module.exports = { CHATGIRL_ID, CHATGIRL_NAME, CHATGIRL_AVATAR, sendChatgirlInboxMessage };
