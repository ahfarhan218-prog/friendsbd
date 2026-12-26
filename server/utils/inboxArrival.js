// New-message arrival payload (2026-12-26): one modern toast contract
// for member DMs, Chatgirl system messages and Support replies.
// The socket payload is intentionally small (bandwidth-safe): identity,
// a short plain-text preview and routing metadata only. Encrypted DM
// text and private attachment bytes never ride in the toast payload.
const { attachmentPreview } = require('./inboxAttachment');
const { effectiveTick } = require('./verifiedTick');
const { presenceState, socketOnlineIds } = require('./presence');

function stripBBCode(text) {
  return String(text || '')
    .replace(/\[\s*(?:refresh|refreshqz)\s*\]([^[]*?)\[\s*\/(?:refresh|refreshqz)\s*\]/gi, '$1')
    .replace(/\[\s*(?:refresh|refreshqz)\s*\/?\s*\]/gi, '🔄 Refresh')
    .replace(/\[\s*helpown\s*\]/gi, '🎧 Support')
    .replace(/\[\s*\/?\s*[a-z]+(=[^\]]+)?\s*\/?\s*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function arrivalPreview({ text, displayText, isEncrypted, attachment, attachmentName, attachmentType } = {}) {
  const clean = stripBBCode(displayText || text || '');
  if (attachment || attachmentName || attachmentType) {
    const att = attachment || { originalName: attachmentName, mimeType: attachmentType };
    return attachmentPreview(att, isEncrypted ? '' : clean).slice(0, 160);
  }
  if (isEncrypted) return '🔒 Encrypted message';
  return (clean || 'New message').slice(0, 160);
}

function buildInboxArrival({
  messageId,
  sender,
  senderId,
  senderName,
  senderAvatar,
  convId,
  timestamp,
  text,
  displayText,
  isEncrypted,
  attachment,
  attachmentName,
  attachmentType,
  systemKind,
  actionLink,
  ticketId,
} = {}) {
  const id = String(senderId || sender?.id || '');
  const system = systemKind || (id === 'bot_chatgirl' ? 'chatgirl' : null);
  return {
    messageId: messageId ? String(messageId) : undefined,
    senderId: id,
    senderName: String(senderName || sender?.name || sender?.username || (system === 'support' ? 'Support' : system ? 'Chatgirl' : 'FriendsBD')),
    senderAvatar: String(senderAvatar || sender?.avatar || ''),
    senderTick: sender ? effectiveTick(sender) : null,
    senderPresence: system ? 'online' : presenceState(sender || { id }, socketOnlineIds()),
    convId: String(convId || ''),
    timestamp: Number(timestamp) || Date.now(),
    preview: arrivalPreview({ text, displayText, isEncrypted, attachment, attachmentName, attachmentType }),
    attachmentLabel: attachment || attachmentName || attachmentType
      ? arrivalPreview({ attachment, attachmentName, attachmentType })
      : undefined,
    isSystem: !!system,
    systemKind: system || undefined,
    actionLink: actionLink || undefined,
    ticketId: ticketId || undefined,
  };
}

function emitInboxArrival(userId, payload) {
  try {
    if (global.__socketEmitter && userId && payload?.convId) {
      global.__socketEmitter.emitToUser(userId, 'inbox:message', payload);
      return true;
    }
  } catch (_) { /* toast is best-effort; badge/inbox poll still lands */ }
  return false;
}

module.exports = { stripBBCode, arrivalPreview, buildInboxArrival, emitInboxArrival };
