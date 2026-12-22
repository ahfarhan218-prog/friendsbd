// Staff PIN notify (2026-12-22) — Chatgirl inbox message + notification
// whenever a Staff PIN is set (first set by admin, incl. admin
// bootstrap), reset (by admin) or changed (self change).
//
// Rules enforced here, in one place, for every caller:
//   • The PIN itself NEVER appears in the message, the notification or
//     the chat-list preview — only the fixed template text below. This
//     module never even receives the PIN, so it cannot leak it.
//   • Only the affected staff member is notified: the notification's
//     userId and the DM conversation's participants are exactly
//     [Chatgirl, affected user]. Nobody else sees it (the inbox list
//     endpoint only ever returns the caller's own chats — PR #161).
//   • Server-side only: this runs from the staff-pin route handlers
//     after a real set/reset/change succeeded. Clients cannot forge
//     one — the message-send endpoint's field allow-list (routes/
//     messages.js pick()) does not include systemAction/actionLabel/
//     actionLink, and the inbox UI only renders the button on
//     messages sent by Chatgirl (bot_chatgirl).
//   • The inbox message carries structured action metadata
//     (systemAction 'staff-pin', actionLabel 'Ask Admin', actionLink
//     '/inbox?userId=admin_user') so the staff member can open a direct
//     inbox thread with Admin and ask for the PIN. The notification
//     click opens the Chatgirl thread where that button lives.
//   • Best-effort: a notify failure must never fail the PIN operation
//     itself (the PIN is already saved by the time this runs), so all
//     errors are caught and logged, never thrown.
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Notification = require('../models/Notification');

const CHATGIRL_ID = 'bot_chatgirl';
const CHATGIRL_NAME = 'Chatgirl';
const CHATGIRL_AVATAR = 'https://picsum.photos/seed/chatgirl/200';
const ADMIN_ID = 'admin_user';
const ASK_ADMIN_LABEL = 'Ask Admin';
const ASK_ADMIN_LINK = `/inbox?userId=${ADMIN_ID}`;

// Approved English templates (2026-12-22). No PIN, no placeholders.
const PIN_NOTIFY_TEMPLATES = {
  set: 'Your Staff PIN has been set by Admin. Use it to open Admin/Moderator Tools. Do not share it with anyone.',
  reset: 'Your Staff PIN has been reset by Admin. Your old PIN will no longer work.',
  change: 'Your Staff PIN was changed successfully. If you did not do this, contact Admin immediately.',
};

// Notify ONE staff member about their own PIN event.
// kind: 'set' | 'reset' | 'change'. Returns { convId, messageId,
// notificationId } on success, null when skipped/failed.
async function notifyStaffPinEvent(userId, kind) {
  try {
    const text = PIN_NOTIFY_TEMPLATES[kind];
    if (!userId || !text || userId === CHATGIRL_ID) return null;
    const now = Date.now();
    const rand = Math.random().toString(36).slice(2, 8);
    const convId = `pm_${[CHATGIRL_ID, userId].sort().join('_')}`;
    const messageId = `M_pin_${kind}_${now}_${rand}`;
    const notificationId = `sys_pin_${kind}_${now}_${rand}`;

    // Chat-list entry for the affected user (same pattern as a real DM
    // send in routes/messages.js): preview + timestamp + unread +1 for
    // the staff member only. Chatgirl is a bot — no unread for her.
    await Conversation.findOneAndUpdate(
      { id: convId },
      {
        $setOnInsert: { id: convId, participantIds: [CHATGIRL_ID, userId], isGroup: false },
        $set: { lastMessage: text.slice(0, 200), lastTimestamp: now, lastSenderId: CHATGIRL_ID },
        $inc: { [`unread_${userId}`]: 1 },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // The Chatgirl inbox message, with the Ask Admin action metadata.
    await Message.findOneAndUpdate(
      { convId, id: messageId },
      {
        $set: {
          id: messageId,
          convId,
          senderId: CHATGIRL_ID,
          senderName: CHATGIRL_NAME,
          senderAvatar: CHATGIRL_AVATAR,
          text,
          timestamp: now,
          isRead: false,
          systemAction: 'staff-pin',
          pinEvent: kind,
          actionLabel: ASK_ADMIN_LABEL,
          actionLink: ASK_ADMIN_LINK,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // The notification, for the affected user only. Clicking it opens
    // the Chatgirl inbox thread (where the Ask Admin button is).
    await Notification.findOneAndUpdate(
      { id: notificationId },
      {
        $set: {
          id: notificationId,
          userId,
          senderId: CHATGIRL_ID,
          senderName: CHATGIRL_NAME,
          senderAvatar: CHATGIRL_AVATAR,
          type: 'SYSTEM',
          message: text,
          timestamp: now,
          isRead: false,
          link: `/inbox?userId=${CHATGIRL_ID}`,
          convId,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Instant circular popup parity with a normal DM (routes/
    // messages.js): sender identity only, NO message text in payload.
    try {
      if (global.__socketEmitter) {
        global.__socketEmitter.emitToUser(userId, 'inbox:message', {
          senderId: CHATGIRL_ID,
          senderName: CHATGIRL_NAME,
          senderAvatar: CHATGIRL_AVATAR,
          convId,
          timestamp: now,
        });
      }
    } catch (_) { /* popup is best-effort; badge poll still lands */ }

    return { convId, messageId, notificationId };
  } catch (err) {
    console.warn('Staff PIN notify failed (non-fatal):', err.message);
    return null;
  }
}

module.exports = {
  CHATGIRL_ID,
  ADMIN_ID,
  ASK_ADMIN_LABEL,
  ASK_ADMIN_LINK,
  PIN_NOTIFY_TEMPLATES,
  notifyStaffPinEvent,
};
