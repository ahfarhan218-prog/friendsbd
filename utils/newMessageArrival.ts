export interface NewMessageArrival {
  messageId?: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  senderTick?: 'blue' | 'gold' | null;
  senderPresence?: 'online' | 'idle' | 'offline';
  convId: string;
  timestamp: number;
  preview: string;
  attachmentLabel?: string;
  isSystem?: boolean;
  systemKind?: 'chatgirl' | 'support';
  actionLink?: string;
  ticketId?: string;
}

export interface ArrivalGroup extends NewMessageArrival {
  key: string;
  count: number;
  updatedAt: number;
}

export const NEW_MESSAGE_ARRIVAL_EVENT = 'friendsbd:new-message-arrival';

let activeInboxConvId: string | null = null;
export function setActiveInboxConvId(convId: string | null) {
  activeInboxConvId = convId || null;
}
export function getActiveInboxConvId() {
  return activeInboxConvId;
}

export function stripArrivalBBCode(text: unknown): string {
  return String(text || '')
    .replace(/\[\s*(?:refresh|refreshqz)\s*\]([^[]*?)\[\s*\/(?:refresh|refreshqz)\s*\]/gi, '$1')
    .replace(/\[\s*(?:refresh|refreshqz)\s*\/?\s*\]/gi, '🔄 Refresh')
    .replace(/\[\s*helpown\s*\]/gi, '🎧 Support')
    .replace(/\[\s*\/?\s*[a-z]+(=[^\]]+)?\s*\/?\s*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArrival(raw: any, currentUserId: string): NewMessageArrival | null {
  if (!raw || typeof raw !== 'object') return null;
  const senderId = String(raw.senderId || '');
  const convId = String(raw.convId || '');
  if (!senderId || !convId || senderId === currentUserId) return null;
  const systemKind = raw.systemKind === 'support' ? 'support'
    : raw.systemKind === 'chatgirl' || senderId === 'bot_chatgirl' ? 'chatgirl'
    : undefined;
  const preview = stripArrivalBBCode(raw.preview || raw.text || raw.message || '') || 'New message';
  return {
    messageId: raw.messageId ? String(raw.messageId) : undefined,
    senderId,
    senderName: String(raw.senderName || (systemKind === 'support' ? 'Support' : systemKind ? 'Chatgirl' : 'New message')),
    senderAvatar: String(raw.senderAvatar || ''),
    senderTick: raw.senderTick === 'blue' || raw.senderTick === 'gold' ? raw.senderTick : null,
    senderPresence: systemKind ? 'online'
      : raw.senderPresence === 'idle' || raw.senderPresence === 'offline' ? raw.senderPresence : 'online',
    convId,
    timestamp: Number(raw.timestamp) || Date.now(),
    preview: preview.slice(0, 160),
    attachmentLabel: raw.attachmentLabel ? stripArrivalBBCode(raw.attachmentLabel).slice(0, 80) : undefined,
    isSystem: !!systemKind || !!raw.isSystem,
    systemKind,
    actionLink: typeof raw.actionLink === 'string' && raw.actionLink.startsWith('/') ? raw.actionLink : undefined,
    ticketId: raw.ticketId ? String(raw.ticketId) : undefined,
  };
}

export function arrivalDedupeKey(a: NewMessageArrival): string {
  return a.messageId ? `msg:${a.messageId}` : `conv:${a.convId}:${a.timestamp}:${a.preview}`;
}

export function groupArrival(groups: ArrivalGroup[], arrival: NewMessageArrival, maxGroups = 3): ArrivalGroup[] {
  const key = arrival.systemKind === 'support' && arrival.ticketId
    ? `support:${arrival.ticketId}`
    : `conv:${arrival.convId}`;
  const existing = groups.find((g) => g.key === key);
  const next: ArrivalGroup = existing
    ? { ...existing, ...arrival, key, count: existing.count + 1, updatedAt: Date.now() }
    : { ...arrival, key, count: 1, updatedAt: Date.now() };
  return [next, ...groups.filter((g) => g.key !== key)].slice(0, maxGroups);
}

export function shouldShowArrivalToast(arrival: NewMessageArrival, pathname: string, activeConvId: string | null): boolean {
  // Same open thread: the bubble/typing/pill in Inbox is the feedback;
  // a second toast would only cover the composer.
  if (pathname === '/inbox' && activeConvId && activeConvId === arrival.convId && !arrival.actionLink) return false;
  return true;
}

export function arrivalTimeLabel(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp);
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  return new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
