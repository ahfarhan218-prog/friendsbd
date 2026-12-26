import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Conversation } from '../types';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { ensureKeyPair, getStoredPublicKeyJwk, encryptMessage, decryptMessage } from '../utils/e2eEncryption';
import { getConvId } from '../utils/convId';
import Avatar from '../components/Avatar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { isUserOnline, lastSeenLabel, presenceState } from '../services/presence';
import { SmileyText } from '../components/SmileyText';
import { SmileyPicker, SmileySuggest } from '../components/SmileyPicker';
import { extractSmileyCodes, recordUsage } from '../services/smileyService';
import { duelsApi, sfErr, sessionUser } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';
import { BBCodeParser } from '../components/BBCodeParser';
import { getSocket, subscribeToConv, sendTyping } from '../services/socketService';
import { useMessageScroll } from '../utils/messageScroll';
import VerifiedTick from '../components/VerifiedTick';
import { deriveAuthorStatus } from '../utils/authorStatus';
import { NEW_MESSAGE_ARRIVAL_EVENT, setActiveInboxConvId } from '../utils/newMessageArrival';
import { useLoadTimeout } from '../utils/loadTimeout';

// BBCode in chat bubbles: only messages that actually contain a BBCode
// tag go through BBCodeParser (it subscribes to the user list for
// mentions, heavy per-bubble); plain messages keep the light SmileyText.
// BBCodeParser renders React nodes (no dangerouslySetInnerHTML) with
// link/image/color allow-lists, so raw HTML in a message stays inert text.
const BBCODE_RE = /\[(b|i|u|big|small|center|quote|url|img|clr|color|size|rules|rule|user|mention|topic|fbdmember|fbdmeber|refresh|refreshqz|helpown)(=[^\]]+)?\]/i;
const stripBBCode = (t: string) => (t || '').replace(/\[\s*(?:refresh|refreshqz)\s*\]([^[]*?)\[\s*\/(?:refresh|refreshqz)\s*\]/gi, '$1').replace(/\[\s*(?:refresh|refreshqz)\s*\/?\s*\]/gi, '🔄 Refresh').replace(/\[\s*\/?\s*[a-z]+(=[^\]]+)?\s*\/?\s*\]/gi, '');


// ── Inbox privacy (2026-12-22) ─────────────────────────────────────────
// The chat list cache used ONE global localStorage key for every
// account on the device, and server sync kept every local draft — so
// logging in as another member on the same browser showed the previous
// member's chat list and message previews. The cache is now per-user,
// the legacy global key is purged unread (its owner is unknown), and a
// cached row is only shown when it provably belongs to the signed-in
// user (pm id encodes them, or a group row stamped with their ownerId).
// v3: v2 caches can still hold one empty-name row (self-only/legacy
// participant shape) that painted an eternal "Loading name" skeleton
// — never paint those again.
const convCacheKey = (uid: string) => `friends_bd_conversations:v3:${uid}`;
const msgDisplayKey = (uid: string, msgId: string) => `msg_display_${uid}_${msgId}`;
function convBelongsToUser(c: any, uid: string): boolean {
  if (!c || !uid) return false;
  if (c.isGroup) return c.ownerId === uid;
  const otherId = c.participants?.[0]?.id;
  return !!otherId && otherId !== uid && c.id === getConvId(uid, otherId);
}
function saveConvCache(uid: string | undefined, convs: Conversation[]) {
  if (!uid) return;
  try {
    // Slim rows only: full participant profiles (data-URL avatars,
    // long previews) blew the localStorage quota, the write failed
    // silently, and the next visit had no cache to paint — Recent
    // sat on its skeleton while the server list loaded (75s+ live).
    const slim = convs.filter(c => convBelongsToUser(c, uid)).slice(0, 50).map(c => ({
      id: c.id, ownerId: uid, isGroup: !!c.isGroup, groupName: c.groupName, icon: c.icon,
      lastMessage: String(c.lastMessage || '').slice(0, 200),
      timestamp: c.timestamp, lastTimestamp: (c as any).lastTimestamp,
      lastSenderId: (c as any).lastSenderId, unreadCount: c.unreadCount || 0,
      participants: (c.participants || []).map((p: any) => ({
        id: p.id, name: p.name, username: p.username, role: p.role, user_role: p.user_role,
        isBot: p.isBot, isDeleted: p.isDeleted, verifiedTick: p.verifiedTick,
        lastInteractionAt: p.lastInteractionAt, lastActiveTime: p.lastActiveTime,
        avatar: typeof p.avatar === 'string' && p.avatar.length <= 300 ? p.avatar : '',
      })),
    }));
    localStorage.setItem(convCacheKey(uid), JSON.stringify(slim));
  } catch {}
}

interface Message {
  id: string;
  sender: string;
  senderId?: string;
  text: string;
  displayText?: string;
  time: string;
  isMe: boolean;
  isRead?: boolean;
  isEncrypted?: boolean;
  // Server-written system-action metadata (Staff PIN notify): only
  // ever set by the server on Chatgirl messages — clients cannot send
  // these fields (server allow-list), and the button below renders
  // only for Chatgirl-sent 'staff-pin' messages with an inbox link.
  systemAction?: string;
  actionLabel?: string;
  actionLink?: string;
  timestamp?: number;
  attachmentId?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentSize?: number;
  attachmentLocalUrl?: string;
}

// ── Messenger-style panes (UI only — all data/logic lives in InboxInner) ──

const QUICK_EMOJIS = ['😀', '😂', '❤️', '👍', '🙏', '🔥', '🎉', '😢', '😮', '👋', '💯', '🏏'];



const formatBytes = (bytes?: number) => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
const dateLabel = (ts?: number) => {
  if (!ts) return '';
  const d = new Date(ts); const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
const statusLabel = (u: any) => deriveAuthorStatus(u?.role, u?.user_role, u?.username)?.label || '';
// Real display name or '' while unresolved — never generic "Member".
// Chatgirl naming is consistent everywhere in Inbox.
const displayName = (u: any) => u?.id === 'bot_chatgirl' ? 'Chatgirl' : (u?.name || '');
const NameOrSkeleton: React.FC<{ name: string; className?: string }> = ({ name, className = '' }) =>
  name ? <span className={`truncate ${className}`}>{name}</span>
    : <span aria-label="Loading name" className="inline-block h-3.5 w-24 animate-pulse rounded bg-blue-100 align-middle" />;

const AttachmentView: React.FC<{ chatId: string; msg: Message }> = ({ chatId, msg }) => {
  const [url, setUrl] = useState(msg.attachmentLocalUrl || '');
  const [failed, setFailed] = useState(false);
  const isImage = !!msg.attachmentType?.startsWith('image/');
  useEffect(() => {
    if (msg.attachmentLocalUrl) { setUrl(msg.attachmentLocalUrl); return; }
    if (!isImage || !msg.attachmentId) return;
    let objectUrl = ''; let alive = true;
    fetch(`${API_BASE}/messages/conv/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msg.id)}/attachment`, { headers: getAuthHeaders() })
      .then(async (res) => { if (!res.ok) throw new Error('attachment'); return res.blob(); })
      .then((blob) => { if (!alive) return; objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); })
      .catch(() => alive && setFailed(true));
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [chatId, msg.id, msg.attachmentId, msg.attachmentLocalUrl, isImage]);
  const download = async () => {
    try {
      const res = await fetch(`${API_BASE}/messages/conv/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msg.id)}/attachment`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('attachment');
      const blob = await res.blob(); const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = objectUrl; a.download = msg.attachmentName || 'attachment'; a.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch { setFailed(true); }
  };
  if (isImage) return (
    <button type="button" onClick={download} className="block mb-1.5 text-left" aria-label={`Download ${msg.attachmentName || 'photo'}`}>
      {url ? <img src={url} alt={msg.attachmentName || 'Photo attachment'} loading="lazy" className="max-w-[240px] max-h-[260px] w-auto rounded-xl object-cover" />
        : <span className={`block w-[220px] h-[150px] rounded-xl flex items-center justify-center text-xs font-black ${msg.isMe ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700'}`}>{failed ? 'Photo unavailable' : 'Loading photo…'}</span>}
    </button>
  );
  return (
    <button type="button" onClick={download} className={`mb-1.5 flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left ${msg.isMe ? 'bg-white/20 text-white' : 'bg-blue-50 text-slate-900'}`}>
      <span className="text-2xl">📎</span>
      <span className="min-w-0"><span className="block max-w-[210px] truncate text-[13px] font-black">{msg.attachmentName || 'File'}</span>
      <span className={`block text-[11px] font-bold ${msg.isMe ? 'text-blue-100' : 'text-slate-500'}`}>{failed ? 'Download failed — tap to retry' : `${formatBytes(msg.attachmentSize)} · Download`}</span></span>
    </button>
  );
};

interface ChatPaneProps {
  chat: Conversation;
  messages: Message[];
  newMessageText: string;
  setNewMessageText: (v: string) => void;
  isSending: boolean;
  onSend: (file?: File | null) => Promise<boolean> | boolean;
  onSendText: (text: string) => void;
  onBack?: () => void;
  showEmoji: boolean;
  setShowEmoji: (v: boolean) => void;
  typingName?: string | null;
  loading?: boolean;
}

const ChatPane: React.FC<ChatPaneProps> = ({
  chat, messages, newMessageText, setNewMessageText, isSending, onSend, onSendText,
  onBack, showEmoji, setShowEmoji, typingName, loading,
}) => {
  const navigate = useNavigate();
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const [showBBCode, setShowBBCode] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [showOverflow, setShowOverflow] = useState(false);
  const growComposer = useCallback(() => {
    const el = inputRef.current; if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    el.style.overflowY = el.scrollHeight > 120 ? 'auto' : 'hidden';
  }, []);
  useLayoutEffect(growComposer, [newMessageText, growComposer]);
  useEffect(() => () => { if (attachmentPreview) URL.revokeObjectURL(attachmentPreview); }, [attachmentPreview]);
  const pickAttachment = (file?: File) => {
    setAttachmentError('');
    if (!file) return;
    const allowed = ['image/jpeg','image/png','image/webp','image/gif','application/pdf','text/plain','application/zip','video/mp4','video/webm'];
    if (!allowed.includes(file.type) && !/\.(jpe?g|png|webp|gif|pdf|txt|zip|mp4|webm)$/i.test(file.name)) { setAttachmentError('Only image, PDF, TXT, ZIP, MP4 or WebM files are allowed.'); return; }
    if (file.size > 5 * 1024 * 1024) { setAttachmentError('File too large. Maximum size is 5MB.'); return; }
    setAttachmentFile(file);
    setAttachmentPreview(file.type.startsWith('image/') ? URL.createObjectURL(file) : '');
  };
  const clearAttachment = () => { setAttachmentFile(null); setAttachmentPreview(''); setAttachmentError(''); if (fileRef.current) fileRef.current.value = ''; };
  const submitMessage = async () => {
    if ((!newMessageText.trim() && !attachmentFile) || isSending) return;
    const ok = await onSend(attachmentFile);
    if (ok) clearAttachment(); else setAttachmentError('Could not send. Please try again.');
  };
  const { containerRef: messageListRef, onScroll: onMessageListScroll, newBelowCount, scrollToBottom } = useMessageScroll(chat.id, messages);
  const [freshIncomingId, setFreshIncomingId] = useState<string | null>(null);
  const prevMsgIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const prev = prevMsgIdsRef.current;
    const fresh = messages.filter((m) => !prev.has(String(m.id)) && !m.isMe);
    if (prev.size && fresh.length) {
      setFreshIncomingId(String(fresh[fresh.length - 1].id));
      const t = setTimeout(() => setFreshIncomingId(null), 600);
      prevMsgIdsRef.current = new Set(messages.map((m) => String(m.id)));
      return () => clearTimeout(t);
    }
    prevMsgIdsRef.current = new Set(messages.map((m) => String(m.id)));
  }, [messages]);
  const insertBBCode = (tag: string, placeholder = '') => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? newMessageText.length;
    const end = el?.selectionEnd ?? newMessageText.length;
    const selected = newMessageText.substring(start, end) || placeholder;
    const name = tag.split('=')[0];
    const inserted = `[${tag}]${selected}[/${name}]`;
    setNewMessageText(newMessageText.substring(0, start) + inserted + newMessageText.substring(end));
    setTimeout(() => { el?.focus(); const pos = start + inserted.length; el?.setSelectionRange(pos, pos); }, 0);
  };
  const BBCODE_TOOLS: Array<[string, string, string?]> = [
    ['B', 'b'], ['I', 'i'], ['U', 'u'], ['🎨', 'color=#2563eb'], ['🔗', 'url', 'https://'],
    ['🖼️', 'img', 'https://'], ['❝', 'quote'], ['H', 'big'],
  ];
  const partner = !chat.isGroup ? chat.participants[0] : undefined;
  const online = partner?.id === 'bot_chatgirl' ? true : partner ? isUserOnline(partner) : false; const partnerPresence = partner?.id === 'bot_chatgirl' ? 'online' : partner ? presenceState(partner) : 'offline';
  const seen = partner ? lastSeenLabel(partner) : null;
  const chatName = chat.isGroup ? (chat.groupName || 'Group Chat') : displayName(partner);
  const chatAvatar = chat.isGroup ? undefined : partner?.avatar;
  // ── 47 site features: game duel challenge from a 1:1 chat ──
  const [duelGame, setDuelGame] = useState<'ludo' | 'cricket' | 'colorball'>('ludo');
  const [duelBusy, setDuelBusy] = useState(false);
  const [duelSent, setDuelSent] = useState(false);
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite arena: double prizes (+40 RP + 20 golden). Both duelists
  // must be active Elite — the server 403s otherwise.
  const viewerElite = isPremiumActive(sessionUser());
  const [eliteDuel, setEliteDuel] = useState(false);

  const challengeDuel = async () => {
    if (!partner?.id || duelBusy) return;
    setDuelBusy(true);
    try {
      await duelsApi.challenge(String(partner.id), duelGame, eliteDuel);
      setDuelSent(true);
      triggerToast({ id: 'duel-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: `${eliteDuel ? '👑 Elite ' : ''}⚔️ ${duelGame} duel challenge sent to ${chatName}!`, timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'duel-fail-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setDuelBusy(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#f0f7ff]">
      {/* Chat header */}
      <header className="shrink-0 flex items-center gap-2 px-2 sm:px-3 h-[68px] bg-white border-b border-[#cfe0f5]">
        {onBack && (
          <button
            onClick={onBack}
            aria-label="Back to chats"
            className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center active:scale-95 transition-all"
          >
            <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
        )}
        <div className="relative shrink-0">
          {chat.isGroup ? (
            <div className="w-11 h-11 rounded-full bg-blue-100 border border-blue-200 flex items-center justify-center text-xl">
              {chat.icon || '👥'}
            </div>
          ) : (
            <Avatar src={chatAvatar} name={chatName} className="w-11 h-11 rounded-full object-cover border border-blue-200" />
          )}
          {!chat.isGroup && partnerPresence !== 'offline' && (
            <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 border-2 border-white rounded-full ${partnerPresence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500'}`} />
          )}
        </div>
        <button type="button" disabled={chat.isGroup || !partner?.id} onClick={() => partner?.id && navigate(`/profile/${partner.id}`)} className="flex-1 min-w-0 text-left">
          <span className="flex items-center gap-1.5 min-w-0"><span className="font-bold text-[15px] text-slate-900 truncate"><NameOrSkeleton name={chatName} /></span><VerifiedTick tick={(partner as any)?.verifiedTick} size={15} /></span>
          <span className="block text-xs font-semibold text-slate-500 truncate">
            {chat.isGroup
              ? `${chat.participants.length} members`
              : `${statusLabel(partner)}${statusLabel(partner) ? ' · ' : ''}${online ? 'Online now' : partnerPresence === 'idle' ? 'Idle' : seen ? `Active ${seen}` : 'Offline'}`}
          </span>
        </button>
        <div className="relative shrink-0">
          <button onClick={() => setShowOverflow(v => !v)} aria-label="Chat options" aria-expanded={showOverflow}
            className="w-11 h-11 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center text-xl font-black">⋮</button>
          {showOverflow && (<>
            <button aria-label="Close chat options" onClick={() => setShowOverflow(false)} className="fixed inset-0 z-20 cursor-default" />
            <div className="absolute right-0 top-12 z-30 w-64 rounded-2xl bg-white border border-[#cfe0f5] shadow-xl p-3 space-y-2">
              {!chat.isGroup && partner && <button onClick={() => { setShowOverflow(false); navigate(`/profile/${partner.id}`); }} className="w-full h-11 rounded-xl bg-blue-50 text-blue-800 text-sm font-black">👤 View Profile</button>}
              <button onClick={() => { setShowOverflow(false); navigate('/support?tab=new&category=Other&subject=Inbox%20help'); }} className="w-full h-11 rounded-xl bg-blue-50 text-blue-800 text-sm font-black">🎧 Support</button>
              {!chat.isGroup && partner && (
                <div className="border-t border-[#e3eefb] pt-2 space-y-2">
                  <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">Duel challenge</p>
                  <div className="flex gap-1.5">
                    <select value={duelGame} onChange={e => setDuelGame(e.target.value as any)} disabled={duelSent} className="flex-1 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-700 text-sm font-black px-2 outline-none disabled:opacity-50" aria-label="Duel game">
                      <option value="ludo">🎲 Ludo</option><option value="cricket">🏏 Cricket</option><option value="colorball">🎨 Color Ball</option>
                    </select>
                    {viewerElite && <button onClick={() => setEliteDuel(v => !v)} disabled={duelSent} aria-label="Elite duel arena" title="Elite arena" className={`h-11 px-3 rounded-xl text-sm font-black disabled:opacity-50 ${eliteDuel ? 'bg-amber-400 text-amber-950' : 'bg-amber-50 text-amber-700'}`}>👑</button>}
                  </div>
                  <button onClick={challengeDuel} disabled={duelBusy || duelSent} className="w-full h-11 rounded-xl bg-blue-600 text-white text-sm font-black disabled:opacity-50">{duelSent ? '⚔️ Challenge Sent' : '⚔️ Challenge to a Duel'}</button>
                </div>
              )}
            </div>
          </>)}
        </div>
      </header>

      {/* Message list */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={messageListRef} onScroll={onMessageListScroll} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-4 space-y-2 no-scrollbar">
        {messages.length === 0 && loading ? (
          <div className="space-y-3 py-2" aria-label="Loading messages">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`flex ${i % 2 ? 'justify-end' : 'justify-start'}`}>
                <div className={`h-11 animate-pulse rounded-[1.25rem] ${i % 2 ? 'w-44 bg-blue-200/70 rounded-br-md' : 'w-56 bg-white border border-[#cfe0f5] rounded-bl-md'}`} />
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <span className="text-5xl mb-3">👋</span>
            <p className="font-bold text-slate-900 text-sm">Say hello{chatName ? ` to ${chatName}` : ''}!</p>
            <p className="text-xs text-slate-500 font-medium mt-1">Messages are end-to-end encrypted.</p>
          </div>
        ) : (
          messages.map((msg, index) => (
            <React.Fragment key={`${msg.id}-${index}`}>
            {(index === 0 || dateLabel(msg.timestamp) !== dateLabel(messages[index - 1].timestamp)) && dateLabel(msg.timestamp) && (
              <div className="flex justify-center py-1"><span className="bg-white border border-[#cfe0f5] text-slate-500 text-[11px] font-black rounded-full px-3 py-1 shadow-sm">{dateLabel(msg.timestamp)}</span></div>
            )}
            <div data-message-id={msg.id} className={`flex ${msg.isMe ? 'justify-end' : 'justify-start'}`}>
              <div className={`${freshIncomingId === String(msg.id) ? 'animate-[fbd-incoming_0.45s_ease-out]' : ''} max-w-[75%] px-3.5 py-2.5 rounded-[1.25rem] text-sm shadow-sm leading-relaxed break-words ${
                msg.isMe
                  ? 'bg-blue-600 text-white rounded-br-md'
                  : 'bg-white text-slate-900 rounded-bl-md border border-[#cfe0f5]'
              }`}>
                {!msg.isMe && (
                  <p className="font-bold text-xs text-blue-600 mb-0.5">{msg.sender}</p>
                )}
                {msg.attachmentId || msg.attachmentLocalUrl ? <AttachmentView chatId={chat.id} msg={msg} /> : null}
                {!!(msg.displayText || msg.text)?.trim() && (BBCODE_RE.test(msg.displayText || msg.text) ? (
                  <div className="font-medium text-[14px] leading-snug break-words"><BBCodeParser rawText={msg.displayText || msg.text} inverse={msg.isMe} /></div>
                ) : (
                  <p className="font-medium text-[14px] leading-snug break-words whitespace-pre-wrap"><SmileyText text={msg.displayText || msg.text} /></p>
                ))}
                {/* Staff PIN notify: Ask Admin button. Rendered ONLY on
                    a Chatgirl-sent system message whose action link is
                    an in-app inbox deep link — never on member-sent
                    messages, whatever fields they carry. */}
                {!msg.isMe && msg.senderId === 'bot_chatgirl' && msg.systemAction === 'staff-pin'
                  && typeof msg.actionLink === 'string'
                  && /^\/inbox\?userId=[A-Za-z0-9_-]+$/.test(msg.actionLink) && (
                  <button
                    onClick={() => navigate(`${msg.actionLink}&ts=${Date.now()}`)}
                    className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#2563eb] hover:bg-[#1e3a8a] text-white text-xs font-black uppercase tracking-wider transition-all active:scale-95"
                  >
                    {msg.actionLabel || 'Ask Admin'}
                  </button>
                )}
                <div className={`flex items-center gap-2 mt-1 ${msg.isMe ? 'justify-end text-blue-100' : 'justify-start text-slate-400'}`}>
                  <span className="text-[10px] font-bold">{msg.time}</span>
                  {msg.isMe && (
                    <span className="text-[10px] font-bold">{msg.isRead ? '✓✓ Seen' : '✓ Sent'}</span>
                  )}
                </div>
              </div>
            </div>
            </React.Fragment>
          ))
        )}
{typingName && (
          <div className="flex justify-start">
            <div className="bg-white border border-[#cfe0f5] rounded-[1.25rem] rounded-bl-md px-3.5 py-2.5 shadow-sm flex items-center gap-2">
              <span className="flex gap-1">
                <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce" />
                <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce [animation-delay:120ms]" />
                <span className="w-1.5 h-1.5 bg-blue-500 rounded-full animate-bounce [animation-delay:240ms]" />
              </span>
              <span className="text-xs font-bold text-slate-500">{typingName} is typing…</span>
            </div>
          </div>
        )}
      </div>
      {newBelowCount > 0 && (
        <button type="button" onClick={scrollToBottom}
          className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[#2563eb] px-4 py-2 text-xs font-black text-white shadow-[0_10px_25px_rgba(37,99,235,0.35)] active:scale-95 transition-transform">
          New message{newBelowCount > 1 ? ` (${newBelowCount})` : ''} ↓
        </button>
      )}
      <style>{`@keyframes fbd-incoming { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }`}</style>
      </div>

      {/* Composer */}
      <div className="sticky bottom-0 z-20 shrink-0 bg-white border-t border-[#d9e6f7] px-2.5 sm:px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        {attachmentFile && (
          <div className="mb-2 flex items-center gap-3 rounded-2xl border border-[#cfe0f5] bg-[#f0f7ff] p-2">
            {attachmentPreview ? <img src={attachmentPreview} alt="Attachment preview" className="w-14 h-14 rounded-xl object-cover" /> : <span className="w-14 h-14 rounded-xl bg-white flex items-center justify-center text-2xl">📎</span>}
            <div className="flex-1 min-w-0"><p className="truncate text-sm font-black text-slate-900">{attachmentFile.name}</p><p className="text-xs font-bold text-slate-500">{formatBytes(attachmentFile.size)} · Ready to send</p></div>
            <button type="button" onClick={clearAttachment} aria-label="Remove attachment" className="w-11 h-11 rounded-full bg-white text-rose-600 font-black">✕</button>
          </div>
        )}
        {attachmentError && <p className="mb-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-black text-rose-700">{attachmentError}</p>}
        {showEmoji && (
          <div className="flex flex-wrap items-center gap-1 px-1 pb-2">
            {QUICK_EMOJIS.map((e) => <button key={e} onClick={() => { setNewMessageText(newMessageText + e); setShowEmoji(false); inputRef.current?.focus(); }} aria-label={`Emoji ${e}`} className="w-11 h-11 rounded-xl hover:bg-blue-50 text-2xl flex items-center justify-center active:scale-90 transition-all">{e}</button>)}
            <button onClick={() => { setShowEmoji(false); setShowSmileyPicker(true); }} className="h-11 px-3 rounded-xl bg-blue-50 text-blue-700 text-xs font-black">🙂 Smileys</button>
          </div>
        )}
        {showSmileyPicker && <div className="px-1 pb-2"><SmileyPicker onInsert={(code) => setNewMessageText(newMessageText + `:${code}: `)} onSendSticker={(code) => onSendText(`:${code}:`)} onClose={() => setShowSmileyPicker(false)} /></div>}
        {showBBCode && (
          <div className="flex flex-wrap gap-1 px-1 pb-2">
            {BBCODE_TOOLS.map(([label, tag, ph]) => <button key={tag} onClick={() => insertBBCode(tag, ph)} aria-label={`BBCode ${tag}`} className="min-w-11 h-11 px-2 rounded-xl bg-[#f0f7ff] border border-[#cfe0f5] hover:bg-blue-100 text-blue-700 text-sm font-black flex items-center justify-center active:scale-90 transition-all">{label}</button>)}
            <span className="text-[11px] font-bold text-slate-400 self-center px-1">BBCode supported</span>
          </div>
        )}
        <div className="flex items-end gap-1.5 sm:gap-2">
          <button onClick={() => setShowEmoji(!showEmoji)} aria-label="Emoji" className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition-all text-xl ${showEmoji ? 'bg-blue-100' : 'hover:bg-blue-50'}`}>😊</button>
          <input ref={fileRef} type="file" className="hidden" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,application/zip,video/mp4,video/webm,.jpg,.jpeg,.png,.webp,.gif,.pdf,.txt,.zip,.mp4,.webm" onChange={(e) => pickAttachment(e.target.files?.[0])} />
          <button onClick={() => fileRef.current?.click()} aria-label="Attach a file" title="Attach photo or file (max 5MB)" className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition-all ${attachmentFile ? 'bg-blue-600 text-white' : 'hover:bg-blue-50 text-slate-500'}`}>
            <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.586-6.586a4 4 0 10-5.656-5.656l-6.586 6.586a6 6 0 108.486 8.486L20.5 13" /></svg>
          </button>
          <button onClick={() => setShowBBCode(v => !v)} aria-label="BBCode formatting" title="BBCode formatting" className={`w-11 h-11 shrink-0 rounded-xl border flex items-center justify-center active:scale-95 transition-all text-xs font-black text-[#1e3a8a] ${showBBCode ? 'bg-blue-100 border-blue-300' : 'bg-[#f7fbff] border-[#d9e6f7] hover:bg-blue-50'}`}>[B]</button>
          <div className="flex-1 min-w-0 bg-[#f7fbff] border-[1.5px] border-[#d9e6f7] rounded-[21px] px-4 py-2.5 flex items-center focus-within:border-blue-400 focus-within:bg-white transition-all">
            <textarea ref={inputRef} rows={1} wrap="soft" value={newMessageText} onChange={(e) => { setNewMessageText(e.target.value); requestAnimationFrame(growComposer); }} onInput={growComposer}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || (e.nativeEvent as any).isComposing) return;
                e.preventDefault();
                if (e.shiftKey) {
                  // Insert the newline into the DOM value itself and
                  // fire a real input event, so React state syncs
                  // from the textarea — building the next value from
                  // the (possibly stale) prop lost the newline live
                  // and the two lines concatenated.
                  const el = e.currentTarget;
                  const start = el.selectionStart ?? el.value.length;
                  const end = el.selectionEnd ?? el.value.length;
                  el.setRangeText('\n', start, end, 'end');
                  el.dispatchEvent(new Event('input', { bubbles: true }));
                  requestAnimationFrame(growComposer);
                } else void submitMessage();
              }}
              placeholder="Message..." aria-label={chatName ? `Message ${chatName}` : 'Message'}
              className="w-full min-w-0 min-h-[24px] max-h-[120px] resize-none overflow-x-hidden whitespace-pre-wrap break-words bg-transparent outline-none text-sm font-medium leading-relaxed text-slate-900 placeholder:text-slate-400" />
          </div>
          <button onClick={() => void submitMessage()} disabled={(!newMessageText.trim() && !attachmentFile) || isSending} aria-label="Send message"
            className="w-11 h-11 shrink-0 rounded-full bg-[#2563eb] hover:bg-[#1d4ed8] text-white flex items-center justify-center shadow active:scale-90 disabled:opacity-50 transition-all">
            {isSending ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>}
          </button>
        </div>
        <SmileySuggest beforeCaret={newMessageText} onPick={(code) => setNewMessageText(newMessageText + `:${code}: `)} />
      </div>
    </div>
  );
};


// Bandwidth-safe image attachment: shrink large photos client-side to
// max 1600px WebP before upload; small images/files pass through.
async function prepareAttachment(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 500 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1 && file.size < 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '.webp'), { type: 'image/webp' });
  } catch { return file; }
}

const InboxInner: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const getSessionUser = (): User | null => {
    try { return JSON.parse(localStorage.getItem('user_session') || 'null'); }
    catch { return null; }
  };
  const [currentUser, setCurrentUser] = useState<User | null>(getSessionUser);

  // PM Conversation States
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [convsLoading, setConvsLoading] = useState(true);
  const [convsError, setConvsError] = useState(false);
  const [convsRetryKey, setConvsRetryKey] = useState(0);
  // Skeleton is capped: after 10s with no list the page must offer
  // Retry instead of pulsing forever (75s+ live, 2026-12-26).
  const convsTimedOut = useLoadTimeout(convsLoading, 10_000, convsRetryKey);
  const [activeChat, setActiveChat] = useState<Conversation | null>(null);
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const threadCacheRef = useRef<Map<string, Message[]>>(new Map());
  const [newMessageText, setNewMessageText] = useState('');
  const [typingName, setTypingName] = useState<string | null>(null);
  const [pmFilter, setPmFilter] = useState<'all' | 'unread' | 'friends'>('all');
  const lastTypingEmitRef = useRef(0);
  const [isComposing, setIsComposing] = useState(false);
  const [composeSearch, setComposeSearch] = useState('');
  // Messenger redesign: list search filter + emoji picker toggle (UI only).
  const [listSearch, setListSearch] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [myPublicKey, setMyPublicKey] = useState<JsonWebKey | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [highlightConvId, setHighlightConvId] = useState<string | null>(null);
  const arrivalSeenRef = useRef<Set<string>>(new Set());

  // Tell the global arrival toast which thread is open so it never
  // duplicates feedback for the thread already on screen.
  useEffect(() => {
    setActiveInboxConvId(activeChat?.id || null);
    return () => setActiveInboxConvId(null);
  }, [activeChat?.id]);

  // New-message arrival: highlight the conversation row and bump its
  // unread count once per message; the 5s conversation poll then
  // reconciles with the server count (no double-count after sync).
  useEffect(() => {
    const onArrival = (e: any) => {
      const a = e.detail;
      if (!a?.convId || a.senderId === currentUser?.id) return;
      const key = a.messageId ? `msg:${a.messageId}` : `${a.convId}:${a.timestamp}:${a.preview}`;
      if (arrivalSeenRef.current.has(key)) return;
      arrivalSeenRef.current.add(key);
      setHighlightConvId(a.convId);
      setTimeout(() => setHighlightConvId((cur) => (cur === a.convId ? null : cur)), 4000);
      if (activeChat?.id !== a.convId) {
        setConversations((prev) => prev.map((c) => c.id === a.convId
          ? { ...c, unreadCount: (c.unreadCount || 0) + 1, lastMessage: a.preview || c.lastMessage, timestamp: 'Just now', lastTimestamp: a.timestamp || Date.now(), lastSenderId: a.senderId } as Conversation
          : c));
      }
    };
    window.addEventListener(NEW_MESSAGE_ARRIVAL_EVENT, onArrival);
    return () => window.removeEventListener(NEW_MESSAGE_ARRIVAL_EVENT, onArrival);
  }, [currentUser?.id, activeChat?.id]);

  // Load User, Conversations, Letters, and E2E keys
  useEffect(() => {
    // 1. User session
    const savedUser = localStorage.getItem('user_session');
    let user: User | null = null;
    if (savedUser) {
      try {
        user = JSON.parse(savedUser);
        setCurrentUser(user);
      } catch (e) { console.error(e); }
    }

    // 2. E2E key pair
    ensureKeyPair().then(pubKey => {
      setMyPublicKey(pubKey);
      if (user?.id) {
        mongoService.updateUser(user.id, { e2ePublicKey: pubKey } as any);
      }
    }).catch(e => console.warn('E2E key setup failed:', e));

    // 2. PM Conversations — per-user cache only; purge the legacy
    // global key and legacy plaintext display copies unread.
    try {
      localStorage.removeItem('friends_bd_conversations');
      if (user?.id) {
        localStorage.removeItem(`friends_bd_conversations:${user.id}`);
        localStorage.removeItem(`friends_bd_conversations:v2:${user.id}`);
      }
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('msg_display_') && user?.id && !k.startsWith(`msg_display_${user.id}_`)) {
          localStorage.removeItem(k);
        }
      }
    } catch {}
    const savedConvs = user?.id ? localStorage.getItem(convCacheKey(user.id)) : null;
    if (savedConvs && user?.id) {
      try {
        const parsed = JSON.parse(savedConvs);
        const own = (Array.isArray(parsed) ? parsed : [])
          .filter((c: any) => convBelongsToUser(c, user.id))
          // v3 rows are only written post-sync with resolved names;
          // an empty/Member name here is terminal, never a skeleton.
          .map((c: any) => ({
            ...c,
            participants: (c.participants || []).map((p: any) => (p.name && p.name !== 'Member' ? p
              : { ...p, name: p.id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user', isDeleted: true })),
          }));
        setConversations(own);
        if (own.length) setConvsLoading(false);
        saveConvCache(user.id, own);
      } catch (e) {
        setConversations([]);
      }
    } else {
      setConversations([]);
    }

    // Letters/Invites removed from Inbox (2026-12-26): purge legacy fake letters; invites live on /requests.
    localStorage.removeItem('friends_bd_letters');
  }, []);

  const [allUsers, setAllUsers] = useState<User[]>([]);
  const allUsersRef = useRef<User[]>([]);
  useEffect(() => {
    const unsub = mongoService.listenUsers((users) => { allUsersRef.current = users; setAllUsers(users); });
    return () => unsub();
  }, []);
  const filteredFriends = allUsers.filter(f => 
    f.name?.toLowerCase().includes(composeSearch.toLowerCase()) || 
    f.username?.toLowerCase().includes(composeSearch.toLowerCase())
  );

  // FIX-16: sync the chat list from the SERVER (GET /messages/conversations/:userId),
  // not just localStorage. The old code only ever read
  // `friends_bd_conversations` from this device, so a message sent to you
  // from another account/device never appeared — "NO CHATS FOUND" even
  // though the messages existed. The server is the source of truth for
  // which chats exist; localStorage only keeps drafts started on this
  // device and not yet saved on the server.
  const formatConvTime = (ts: number) => {
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return 'Just now';
    if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.floor(diff / 60000))}m`;
    if (diff < 24 * 60 * 60 * 1000 && new Date(ts).getDate() === new Date().getDate()) return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (diff < 48 * 60 * 60 * 1000) return 'Yesterday';
    return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  };
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid) return;
    const unsub = mongoService.listenConversations(uid, (serverConvs: any[]) => {
      setConvsLoading(false);
      setConvsError(false);
      setConversations(prev => {
        const localById = new Map(prev.map(c => [c.id, c]));
        const merged: Conversation[] = (serverConvs || []).map((sc: any) => {
          const others = (sc.participantIds || []).filter((id: string) => id !== uid);
          const local = localById.get(sc.id);
          const participants = others.map((id: string) => {
            const u = sc.participantProfiles?.[id] || allUsersRef.current.find(x => x.id === id)
              || local?.participants?.find((x: any) => x.id === id && x.name && x.name !== 'Member');
            if (u) return u;
            // This callback IS the server sync: profiles ride with
            // the list, so an id resolved by neither profiles, the
            // member list, nor the local copy is deleted/legacy.
            // Resolve terminally and immediately — no eternal
            // "Member"/loading skeleton, whatever the shape
            // (null/missing/self/legacy id).
            return { id, name: id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user', username: id, avatar: '', isDeleted: true } as unknown as User;
          });
          // AUDIT-A: participants MUST never be empty — the list and the
          // chat header read participants[0].avatar/.name, and an empty
          // array (server conv with no other participant and no local
          // copy) threw during render and blanked the whole page.
          // Self-only/participant-less rows also land here: the local
          // copy may carry an empty name, so sanitize it terminally.
          const safeParticipants = participants.length > 0
            ? participants
            : (local?.participants?.length
              ? local.participants.map((p: any) => (p.name && p.name !== 'Member' ? p
                : { ...p, name: p.id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user', isDeleted: true }))
              : [{
                id: others[0] || sc.id, name: 'Deleted user', username: others[0] || sc.id, avatar: '', isDeleted: true,
              } as unknown as User]);
          return {
            id: sc.id,
            participants: safeParticipants,
            lastMessage: sc.lastMessage || local?.lastMessage || 'Say hello! 👋',
            timestamp: sc.lastTimestamp ? formatConvTime(sc.lastTimestamp) : (local?.timestamp || 'Just now'),
            // Server effective unread (own-last already zeroed there);
            // fall back to the raw counter only on old backends.
            unreadCount: typeof sc.unreadCount === 'number' ? sc.unreadCount : (sc[`unread_${uid}`] || 0),
            isGroup: !!sc.isGroup,
            groupName: sc.groupName,
            icon: sc.icon,
            lastTimestamp: sc.lastTimestamp,
            lastSenderId: sc.lastSenderId,
          } as Conversation;
        });
        // Keep local-only drafts (a chat just started on this device).
        // A draft whose participant name never resolved (stale cache
        // row the server no longer lists) resolves terminally too —
        // it must not keep an eternal loading skeleton.
        const serverIds = new Set(merged.map(c => c.id));
        for (const c of prev) if (!serverIds.has(c.id) && convBelongsToUser(c, uid)) {
          merged.push({
            ...c,
            participants: (c.participants || []).map((p: any) => {
              if (p.name && p.name !== 'Member') return p;
              const u = allUsersRef.current.find(x => x.id === p.id);
              return u || { ...p, name: p.id === 'bot_chatgirl' ? 'Chatgirl' : 'Deleted user', isDeleted: true };
            }),
          });
        }
        saveConvCache(uid, merged);
        return merged;
      });
    }, () => setConvsError(true));
    return () => unsub();
    // allUsers is read via ref: depending on it restarted this poller
    // on every 15s user-list refresh, cancelling in-flight conversation
    // fetches and leaving pinned-only rows for ~1 minute live.
    // convsRetryKey restarts the poller only on an explicit Retry tap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, convsRetryKey]);

  // Typing indicator: join the conv room and listen for chat:typing
  // (server verifies membership + stamps sender). Emit throttled below.
  useEffect(() => {
    setTypingName(null);
    if (!activeChat || !currentUser) return;
    subscribeToConv(activeChat.id);
    const socket = getSocket();
    if (!socket) return;
    let clearTimer: ReturnType<typeof setTimeout> | undefined;
    const onTyping = (payload: any) => {
      if (!payload || payload.userId === currentUser.id) return;
      setTypingName(payload.userName || displayName(activeChat.participants[0]) || 'Someone');
      clearTimeout(clearTimer);
      clearTimer = setTimeout(() => setTypingName(null), 3000);
    };
    socket.on('chat:typing', onTyping);
    return () => { socket.off('chat:typing', onTyping); clearTimeout(clearTimer); };
  }, [activeChat?.id, currentUser?.id]);

  const handleTextChange = useCallback((v: string) => {
    setNewMessageText(v);
    const now = Date.now();
    if (activeChat && currentUser && v.trim() && now - lastTypingEmitRef.current > 2000) {
      lastTypingEmitRef.current = now;
      sendTyping(activeChat.id, currentUser.id, currentUser.name);
    }
  }, [activeChat, currentUser]);

  // Real-time Firestore messages for active conversation
  useEffect(() => {
    if (!activeChat || !currentUser) {
      setChatMessages([]);
      setMessagesLoading(false);
      return;
    }
    const convId = activeChat.id;
    // Cached thread paints instantly; otherwise skeleton — never the
    // empty "Say hello" state before the first fetch completes.
    const cachedThread = threadCacheRef.current.get(convId);
    setChatMessages(cachedThread || []);
    setMessagesLoading(!cachedThread);
    const myId = currentUser.id;

    const unsub = mongoService.listenMessages(convId, async (rawMsgs) => {
      const decrypted: Message[] = await Promise.all(
        rawMsgs.map(async (m: any) => {
          const isMe = m.senderId === myId;
          let displayText = m.text;
          if (m.isEncrypted && !isMe && m.senderPublicKey) {
            displayText = await decryptMessage(m.text, m.senderPublicKey);
          } else if (m.isEncrypted && isMe) {
            displayText = localStorage.getItem(msgDisplayKey(myId, m.id)) || m.text;
          }
          return {
            id: m.id,
            sender: m.senderName,
            senderId: m.senderId,
            text: m.text,
            displayText,
            time: m.time,
            isMe,
            isRead: m.isRead,
            isEncrypted: m.isEncrypted,
            systemAction: m.systemAction,
            actionLabel: m.actionLabel,
            actionLink: m.actionLink,
            timestamp: m.timestamp,
            attachmentId: m.attachmentId,
            attachmentName: m.attachmentName,
            attachmentType: m.attachmentType,
            attachmentSize: m.attachmentSize,
          };
        })
      );
      threadCacheRef.current.set(convId, decrypted);
      setChatMessages(decrypted);
      setMessagesLoading(false);

      // Mark incoming as read
      rawMsgs.forEach((m: any) => {
        if (!m.isRead && m.senderId !== myId) {
          mongoService.markMessageRead(convId, m.id);
        }
      });

      // Reset unread count (local + server). FIX-16: the server-side
      // unread_<me> counter is only ever incremented on send, so without
      // this reset the chat would show as unread forever after reading.
      setConversations(prev => {
        const updated = prev.map(c => c.id === convId ? { ...c, unreadCount: 0 } : c);
        saveConvCache(currentUser?.id, updated);
        return updated;
      });
      if (activeChat && !activeChat.isGroup) {
        const participantIds = [myId, ...activeChat.participants.map(p => p.id)];
        mongoService.saveConversation(convId, { participantIds, [`unread_${myId}`]: 0 });
      }
    });

    return () => unsub();
  }, [activeChat?.id, currentUser?.id]);

  // Handle PM Send (E2E encrypted, no auto-reply). Parameterised so the
  // smiley picker can send a sticker (:code:) directly.
  const handleSendText = useCallback(async (text: string, attachmentFile?: File | null): Promise<boolean> => {
    if ((!text.trim() && !attachmentFile) || !activeChat || isSending || !currentUser) return false;

    setIsSending(true);

    const msgId = `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' });
    const myPubKey = myPublicKey || getStoredPublicKeyJwk();
    const recipientId = activeChat.isGroup ? null : activeChat.participants[0]?.id;

    let uploadedAttachment: any = null;
    let localAttachmentUrl = '';
    if (attachmentFile) {
      try {
        const prepared = await prepareAttachment(attachmentFile);
        if (prepared.type.startsWith('image/')) localAttachmentUrl = URL.createObjectURL(prepared);
        const fd = new FormData(); fd.append('file', prepared);
        const res = await fetch(`${API_BASE}/messages/conv/${encodeURIComponent(activeChat.id)}/attachments`, { method: 'POST', headers: getAuthHeaders(), body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.attachment?.id) throw new Error(data.error || 'Upload failed');
        uploadedAttachment = data.attachment;
      } catch (err: any) {
        setIsSending(false);
        triggerToast({ id: `attach-err-${Date.now()}`, senderId: 'system', senderName: 'Inbox', senderAvatar: '', type: 'SYSTEM', message: err?.message || 'Could not upload that file.', timestamp: Date.now(), isRead: false } as any);
        return false;
      }
    }
    setNewMessageText('');
    let ciphertext = text;
    let encrypted = false;

    if (recipientId && !activeChat.isGroup) {
      try {
        const recipientUser = await mongoService.getUser(recipientId);
        const recipientPubKey = (recipientUser as any)?.e2ePublicKey;
        if (recipientPubKey && myPubKey) {
          ciphertext = await encryptMessage(text, recipientPubKey);
          encrypted = true;
        }
      } catch (err) {
        console.warn('Encryption failed:', err);
      }
    }

    if (encrypted) localStorage.setItem(msgDisplayKey(currentUser.id, msgId), text);

    // Optimistic update
    setChatMessages(prev => [
      ...prev,
      { id: msgId, sender: currentUser.name, text: ciphertext, displayText: text,
        time: nowTime, timestamp: Date.now(), isMe: true, isRead: false, isEncrypted: encrypted,
        attachmentId: uploadedAttachment?.id, attachmentName: uploadedAttachment?.name,
        attachmentType: uploadedAttachment?.type, attachmentSize: uploadedAttachment?.size,
        attachmentLocalUrl: localAttachmentUrl || undefined }
    ]);

    try {
      const res = await fetch(`${API_BASE}/messages/conv/${encodeURIComponent(activeChat.id)}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          id: msgId, senderId: currentUser.id, senderName: currentUser.name,
          senderAvatar: currentUser.avatar, senderPublicKey: myPubKey,
          text: ciphertext, time: nowTime, timestamp: Date.now(),
          isMe: false, isRead: false, convId: activeChat.id, isEncrypted: encrypted,
          attachmentId: uploadedAttachment?.id,
        }),
      });
      if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || 'Could not send message.'); }
    } catch (err: any) {
      setChatMessages(prev => prev.filter(m => m.id !== msgId));
      setNewMessageText(text);
      setIsSending(false);
      triggerToast({ id: `send-err-${Date.now()}`, senderId: 'system', senderName: 'Inbox', senderAvatar: '', type: 'SYSTEM', message: err?.message || 'Could not send message. Please try again.', timestamp: Date.now(), isRead: false } as any);
      return false;
    }

    // FIX-16: do NOT saveConversation here any more. The server now
    // maintains the Conversation row (lastMessage / lastTimestamp /
    // unread counters) atomically when the message is saved, so a client
    // $set of unread_<recipient>=1 would clobber the real count (two quick
    // messages would still show 1 unread). The notification below is
    // still sent so the recipient gets a MESSAGE alert.
    if (recipientId && recipientId !== currentUser.id) {
      mongoService.sendMessageNotification(recipientId, currentUser.id, currentUser.name,
        avatarSrc(currentUser.avatar, currentUser.gender), text || (uploadedAttachment?.type?.startsWith('image/') ? '📷 Photo' : `📎 ${uploadedAttachment?.name || 'File'}`), activeChat.id);
    }

    setConversations(prev => {
      const updated = prev.map(c => c.id === activeChat.id
        ? { ...c, lastMessage: uploadedAttachment ? `${uploadedAttachment.type?.startsWith('image/') ? '📷 Photo' : `📎 ${uploadedAttachment.name}`}${text.trim() && !encrypted ? ` · ${text}` : ''}` : encrypted ? '🔒 Encrypted message' : text, timestamp: 'Just now', lastTimestamp: Date.now(), lastSenderId: currentUser.id } as Conversation : c);
      saveConvCache(currentUser?.id, updated);
      return updated;
    });

    // Record smiley usage for Trending (fire-and-forget).
    void recordUsage(extractSmileyCodes(text));

    setIsSending(false);
    return true;
  }, [activeChat, currentUser, myPublicKey, isSending]);

  const handleSendMessage = useCallback((file?: File | null) => handleSendText(newMessageText, file), [handleSendText, newMessageText]);

  // Start new chat with user from search
  const handleStartComposeChat = (friend: User) => {
    if (!currentUser) return;
    const convId = getConvId(currentUser.id, friend.id);

    // Check if conversation already exists
    const existing = conversations.find(c => c.id === convId);
    if (existing) {
      setActiveChat(existing);
      setIsComposing(false);
      return;
    }

    // Otherwise, create new with symmetric ID
    const newConv: Conversation = {
      id: convId,
      participants: [friend],
      lastMessage: 'Say hello! 👋',
      timestamp: 'Just now',
      unreadCount: 0,
      isGroup: false
    };

    const updatedConvs = [newConv, ...conversations];
    setConversations(updatedConvs);
    saveConvCache(currentUser?.id, updatedConvs);
    
    setActiveChat(newConv);
    setIsComposing(false);
  };

  // Deep link: /inbox?userId=<id>&conv=<convId> (arrival toast View,
  // profile Message button, old /chat links) opens that exact thread.
  const deepLinkDoneRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = searchParams.get('userId');
    const convParam = searchParams.get('conv');
    // The optional ts nonce (Ask Admin button) makes repeat clicks on
    // the same target re-open the thread instead of no-oping.
    const deepLinkKey = (uid || convParam) ? `${uid || ''}:${convParam || ''}:${searchParams.get('ts') || ''}` : null;
    if ((!uid && !convParam) || !currentUser || deepLinkDoneRef.current === deepLinkKey) return;
    if (convParam) {
      const byConv = conversations.find(c => c.id === convParam);
      if (byConv) { deepLinkDoneRef.current = deepLinkKey; setActiveChat(byConv); return; }
      if (!uid) return;
    }
    if (!uid) return;
    const convId = getConvId(currentUser.id, uid);
    const existing = conversations.find(c => c.id === convId);
    if (existing) { deepLinkDoneRef.current = deepLinkKey; setActiveChat(existing); return; }
    const friend = allUsers.find(u => u.id === uid);
    if (friend) { deepLinkDoneRef.current = deepLinkKey; handleStartComposeChat(friend); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, currentUser?.id, conversations, allUsers]);

  // ── Messenger layout: derived values (UI only, no new data) ──
  const effectiveUnread = (c: Conversation) =>
    (c as any).lastSenderId && currentUser && (c as any).lastSenderId === currentUser.id ? 0 : (c.unreadCount || 0);
  const totalUnread = conversations.reduce((sum, c) => sum + effectiveUnread(c), 0);
  const q = listSearch.trim().toLowerCase();
  const followingIds = new Set<string>((currentUser as any)?.following || []);
  const isChatgirlConv = (c: Conversation) => !c.isGroup && c.participants[0]?.id === 'bot_chatgirl';
  const chatgirlUser = allUsers.find(u => u.id === 'bot_chatgirl') || ({ id: 'bot_chatgirl', name: 'Chatgirl', username: 'chatgirl', avatar: '', isBot: true } as unknown as User);
  const chatgirlConv = conversations.find(isChatgirlConv) || (chatgirlUser ? {
    id: currentUser ? getConvId(currentUser.id, chatgirlUser.id) : 'bot_chatgirl',
    participants: [chatgirlUser], lastMessage: 'System · Always online', timestamp: '', unreadCount: 0, isGroup: false,
  } as Conversation : null);
  const matchesSearch = (c: Conversation) => {
    if (!q) return true;
    const name = c.isGroup ? (c.groupName || 'Group') : displayName(c.participants[0]);
    return name.toLowerCase().includes(q) || stripBBCode(c.lastMessage || '').toLowerCase().includes(q);
  };
  const filteredConversations = conversations.filter((c) => {
    if (isChatgirlConv(c)) return false;
    if (pmFilter === 'unread' && !(effectiveUnread(c) > 0)) return false;
    if (pmFilter === 'friends' && (c.isGroup || !followingIds.has(c.participants[0]?.id))) return false;
    return matchesSearch(c);
  });
  // Pinned Chatgirl follows the same filter rules as every row: in
  // Unread it shows only with a real effective unread (header/tab/
  // badge/filter one source), so an incoming hourly message is
  // findable there and an own-last chat never appears as unread.
  const showChatgirlPinned = !!chatgirlConv
    && (pmFilter === 'all' || (pmFilter === 'unread' && effectiveUnread(chatgirlConv) > 0))
    && (!q || 'chatgirl'.includes(q) || matchesSearch(chatgirlConv));
  const showSupportPinned = pmFilter === 'all' && (!q || 'support'.includes(q) || 'need help open a support ticket'.includes(q));
  const showPinned = showChatgirlPinned || showSupportPinned;
  const showChatMobile = activeChat !== null;
  const renderConvRow = (conv: Conversation, pinned = false) => {
    const unread = effectiveUnread(conv);
    const isUnread = unread > 0;
    const other = !conv.isGroup ? conv.participants[0] : undefined;
    const otherPresence = other?.id === 'bot_chatgirl' ? 'online' : other ? presenceState(other) : 'offline';
    const isActive = activeChat?.id === conv.id;
    const ownLast = (conv as any).lastSenderId && currentUser && (conv as any).lastSenderId === currentUser.id;
    return (
      <button key={conv.id} data-conv-id={conv.id} onClick={() => setActiveChat(conv)} style={{ minWidth: 0 }}
        className={`w-full max-w-full overflow-hidden grid grid-cols-[46px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 min-h-[64px] text-left transition-colors ${highlightConvId === conv.id ? 'bg-[#bfdbfe] ring-2 ring-inset ring-[#2563eb]/40' : isActive ? 'bg-[#d9e8ff]' : isUnread ? 'bg-[#eaf2ff] hover:bg-[#d9e8ff]/70' : 'hover:bg-[#f7fbff]'}`}>
        <div className="relative shrink-0">
          {conv.isGroup ? <div className="w-[46px] h-[46px] rounded-full bg-blue-100 border border-blue-200 flex items-center justify-center text-xl">{conv.icon || '👥'}</div>
            : <Avatar src={other?.avatar} name={displayName(other)} gender={other.gender} className="w-[46px] h-[46px] rounded-full object-cover border border-blue-200" />}
          {!conv.isGroup && otherPresence !== 'offline' && <span className={`absolute bottom-0 right-0 w-[13px] h-[13px] border-2 border-white rounded-full ${otherPresence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500'}`} />}
        </div>
        <div className="min-w-0 overflow-hidden">
          <div className="flex items-center gap-1.5 min-w-0">
            <h4 className={`text-[14.5px] truncate ${isUnread ? 'font-black text-[#1e3a8a]' : 'font-bold text-slate-900'}`}>{conv.isGroup ? (conv.groupName || 'Group Chat') : <NameOrSkeleton name={displayName(other)} />}</h4>
            <VerifiedTick tick={(other as any)?.verifiedTick} size={14} />
            {pinned && <span className="shrink-0 text-[10px]">📌</span>}
          </div>
          <p className="text-[11px] font-bold text-slate-400 truncate">{conv.isGroup ? `${conv.participants.length} members` : other?.id === 'bot_chatgirl' ? 'System · Always online' : statusLabel(other)}</p>
          <p className={`block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-[12.5px] truncate mt-0.5 ${isUnread ? 'font-bold text-[#1e3a8a]' : 'font-medium text-slate-500'}`}>{ownLast ? <span className="text-slate-400">You: </span> : null}{stripBBCode(conv.lastMessage)}</p>
        </div>
        <div className="shrink-0 flex flex-col items-end gap-1.5">
          <span className={`whitespace-nowrap text-[11px] font-bold ${isUnread ? 'text-blue-600' : 'text-slate-400'}`}>{conv.timestamp}</span>
          {isUnread ? <span className="min-w-5 h-5 px-1.5 bg-[#2563eb] text-white text-[11px] font-black rounded-full flex items-center justify-center">{unread}</span>
            : ownLast ? <span className="text-blue-600 text-xs font-black" title="Sent">✓✓</span> : <span className="h-5" />}
        </div>
      </button>
    );
  };

  return (
    <div className="bg-[#f0f7ff] text-slate-900 font-inter flex flex-col md:h-[calc(100dvh-76px)] md:-mb-28 md:overflow-hidden">
      <div className="flex-1 flex min-h-0">
        <aside className="w-full md:w-[360px] max-w-full min-w-0 overflow-hidden shrink-0 flex flex-col bg-white md:border-r md:border-[#d9e6f7] min-h-0">
          <div className="shrink-0 flex items-center gap-2 px-4 pt-4 pb-2.5">
            <button onClick={() => navigate('/home')} aria-label="Back to Home" className="w-11 h-11 shrink-0 rounded-xl bg-[#f7fbff] border border-[#d9e6f7] text-blue-700 flex items-center justify-center hover:bg-blue-50 active:scale-95 transition-all md:hidden">
              <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <h1 className="text-[21px] font-black tracking-tight text-[#1e3a8a]">Inbox</h1>
            {totalUnread > 0 && <span className="bg-[#2563eb] text-white text-[11.5px] font-black rounded-full px-2.5 py-1">{totalUnread} unread</span>}
            <div className="flex-1" />
            <button onClick={() => setIsComposing(true)} aria-label="New message" className="w-11 h-11 shrink-0 rounded-xl bg-[#2563eb] text-white flex items-center justify-center shadow hover:bg-[#1d4ed8] active:scale-95 transition-all">
              <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4L16.5 3.5z" /></svg>
            </button>
          </div>
          <div className="shrink-0 px-4 pb-2.5">
            <div className="flex items-center gap-2 bg-[#f7fbff] border border-[#d9e6f7] rounded-[13px] px-3.5 h-11 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100 transition-all">
              <svg width="20" height="20" className="w-5 h-5 shrink-0 fill-none stroke-current text-slate-400" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
              <input type="text" value={listSearch} onChange={(e) => setListSearch(e.target.value)} placeholder="Search conversations" className="flex-1 min-w-0 bg-transparent outline-none text-sm font-semibold text-slate-900 placeholder:text-slate-400" />
              {listSearch && <button onClick={() => setListSearch('')} aria-label="Clear search" className="w-8 h-8 shrink-0 rounded-full hover:bg-blue-100 text-slate-500 flex items-center justify-center text-sm font-black">✕</button>}
            </div>
          </div>
          <div className="shrink-0 mx-4 mb-2 flex gap-1.5 bg-[#f7fbff] rounded-[13px] p-1" role="tablist" aria-label="Chat filter">
            {(['all', 'unread', 'friends'] as const).map((f) => (
              <button key={f} role="tab" aria-selected={pmFilter === f} onClick={() => setPmFilter(f)}
                className={`flex-1 min-h-[38px] rounded-[10px] text-[13px] font-black transition-all ${pmFilter === f ? 'bg-[#2563eb] text-white shadow' : 'text-blue-700 hover:bg-blue-50'}`}>
                {f === 'all' ? 'All' : f === 'unread' ? `Unread${totalUnread > 0 ? ` (${totalUnread})` : ''}` : 'Friends'}
              </button>
            ))}
          </div>
          <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden no-scrollbar pb-3">
            {showPinned && (
              <>
                <p className="px-4 pt-2 pb-1 text-[10.5px] font-black uppercase tracking-widest text-slate-400">📌 Pinned</p>
                {showChatgirlPinned && chatgirlConv && renderConvRow(chatgirlConv, true)}
                {showSupportPinned && <button onClick={() => navigate('/support')} style={{ minWidth: 0 }} className="w-full max-w-full overflow-hidden grid grid-cols-[46px_minmax(0,1fr)] items-center gap-3 px-4 py-2.5 min-h-[64px] text-left hover:bg-[#f7fbff] transition-colors">
                  <span className="w-[46px] h-[46px] shrink-0 rounded-full bg-[#1e3a8a] text-white flex items-center justify-center text-xl">🎧</span>
                  <span className="min-w-0 overflow-hidden">
                    <span className="flex items-center gap-1.5"><span className="text-[14.5px] font-bold text-slate-900">Support</span><span className="text-[10px]">📌</span></span>
                    <span className="block text-[11px] font-bold text-slate-400">Support · Help desk</span>
                    <span className="block text-[12.5px] font-medium text-slate-500 truncate">Need help? Open a support ticket.</span>
                  </span>
                </button>}
              </>
            )}
            {convsError && filteredConversations.length > 0 && (
              <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                <p className="flex-1 min-w-0 text-[12px] font-bold text-amber-800">Couldn't refresh — showing saved chats.</p>
                <button onClick={() => { setConvsError(false); setConvsRetryKey(k => k + 1); }} className="shrink-0 h-9 px-3 rounded-lg bg-amber-500 text-white text-[12px] font-black active:scale-95 transition-transform">Retry</button>
              </div>
            )}
            {(convsError || convsTimedOut) && filteredConversations.length === 0 && pmFilter === 'all' && !q && (
              <div className="mx-4 mt-4 text-center px-6 py-8 rounded-2xl border border-dashed border-[#bcd3f4] bg-[#f7fbff]">
                <span className="text-4xl block mb-3">📡</span>
                <h4 className="font-black text-slate-900 text-sm mb-1">Chats are taking too long to load</h4>
                <p className="text-sm text-slate-500 font-medium mb-4">The server may be waking up. Your chats are safe — try again.</p>
                <button onClick={() => { setConvsError(false); setConvsLoading(true); setConvsRetryKey(k => k + 1); }} className="h-11 px-6 rounded-full bg-[#2563eb] text-white text-xs font-black uppercase tracking-wider hover:bg-[#1d4ed8] active:scale-95 transition-all">Retry</button>
              </div>
            )}
            {convsLoading && !convsTimedOut && !convsError && filteredConversations.length === 0 && pmFilter === 'all' && !q && (
              <div aria-label="Loading conversations">
                <p className="px-4 pt-3 pb-1 text-[10.5px] font-black uppercase tracking-widest text-slate-400">Recent</p>
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-2.5 min-h-[64px]">
                    <div className="w-[46px] h-[46px] shrink-0 rounded-full bg-blue-100 animate-pulse" />
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="h-3.5 w-32 max-w-full rounded bg-blue-100 animate-pulse" />
                      <div className="h-3 w-48 max-w-full rounded bg-slate-100 animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {filteredConversations.length > 0 && <p className="px-4 pt-3 pb-1 text-[10.5px] font-black uppercase tracking-widest text-slate-400">Recent</p>}
            {filteredConversations.map((conv) => renderConvRow(conv))}
            {filteredConversations.length === 0 && !showPinned && (
              <div className="mx-4 mt-4 text-center px-6 py-8 rounded-2xl border border-dashed border-[#bcd3f4] bg-[#f7fbff]">
                <span className="text-4xl block mb-3">💬</span>
                <h4 className="font-black text-slate-900 text-sm mb-1">No conversations found</h4>
                <p className="text-sm text-slate-500 font-medium">{q ? 'Try a different name or clear the search.' : pmFilter === 'unread' ? 'No unread chats.' : pmFilter === 'friends' ? 'No friend chats yet.' : 'Tap the pencil to start a new message.'}</p>
              </div>
            )}
          </div>
        </aside>

        <main className="hidden md:flex flex-1 flex-col min-w-0 bg-[#f0f7ff]">
          {activeChat ? (
            <ChatPane key={activeChat.id} chat={activeChat} messages={chatMessages} newMessageText={newMessageText}
              setNewMessageText={handleTextChange} typingName={typingName} isSending={isSending}
              onSend={handleSendMessage} onSendText={handleSendText} showEmoji={showEmoji} setShowEmoji={setShowEmoji} loading={messagesLoading} />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <span className="text-6xl mb-4">💬</span>
              <h3 className="text-lg font-black text-[#1e3a8a]">Select a conversation</h3>
              <p className="text-sm text-slate-500 font-medium mt-1 max-w-xs">Choose a chat from the list, or start a new message.</p>
              <button onClick={() => setIsComposing(true)} className="mt-5 h-11 px-5 rounded-full bg-[#2563eb] text-white text-xs font-black uppercase tracking-wider hover:bg-[#1d4ed8] active:scale-95 transition-all">➕ New Message</button>
            </div>
          )}
        </main>
      </div>

      {showChatMobile && activeChat && (
        <div className="fixed inset-0 z-[60] h-[100dvh] bg-[#f0f7ff] flex flex-col md:hidden">
          <ChatPane key={activeChat.id} chat={activeChat} messages={chatMessages} newMessageText={newMessageText}
            setNewMessageText={handleTextChange} typingName={typingName} isSending={isSending}
            onSend={handleSendMessage} onSendText={handleSendText} onBack={() => setActiveChat(null)}
            showEmoji={showEmoji} setShowEmoji={setShowEmoji} loading={messagesLoading} />
        </div>
      )}

      {/* ── COMPOSE modal (kept from before, buttons sized to 44px) ── */}
      <AnimatePresence>
        {isComposing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] popup-overlay-flush bg-[#0f2040]/70 backdrop-blur-sm flex flex-col justify-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="bg-[#f0f7ff] w-full h-[70vh] rounded-t-[2rem] shadow-[0_-10px_40px_rgba(37,99,235,0.15)] flex flex-col border-t border-blue-500/30 relative"
            >
              <header className="bg-[#f0f7ff]/80 backdrop-blur-md text-slate-900 px-4 py-3 flex items-center justify-between shrink-0 border-b border-blue-500/20 relative z-10">
                <h3 className="font-black text-sm uppercase tracking-widest text-[#1e3a8a]">New Private Message</h3>
                <button
                  onClick={() => setIsComposing(false)}
                  aria-label="Close"
                  className="w-11 h-11 shrink-0 rounded-full bg-blue-500/10 flex items-center justify-center text-blue-700 hover:bg-blue-500/20 text-sm font-black transition-all border border-blue-500/20"
                >
                  ✕
                </button>
              </header>

              <div className="p-4 bg-transparent border-b border-blue-500/20 shrink-0 relative z-10">
                <input
                  type="text"
                  placeholder="Search user..."
                  value={composeSearch}
                  onChange={(e) => setComposeSearch(e.target.value)}
                  className="w-full bg-white/60 text-slate-900 rounded-full px-4 h-11 text-sm font-bold border border-blue-500/30 outline-none focus:border-blue-400 focus:bg-white transition-all placeholder:text-slate-400"
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2 no-scrollbar bg-transparent relative z-10">
                <p className="text-[11px] font-black uppercase text-blue-600 tracking-widest pl-2 mb-2">My Friends List</p>
                {filteredFriends.length === 0 ? (
                  <div className="text-center py-4 sm:py-8">
                    <p className="text-sm font-bold text-blue-700">No matching friends list</p>
                  </div>
                ) : (
                  filteredFriends.map((friend) => (
                    <button
                      key={friend.id}
                      onClick={() => handleStartComposeChat(friend)}
                      className="w-full bg-white/70 min-h-[64px] p-3.5 rounded-2xl border border-blue-500/20 flex items-center gap-3.5 hover:bg-blue-500/10 hover:border-blue-500/30 text-left transition-all active:scale-[0.98] group"
                    >
                      <Avatar src={friend.avatar} name={friend.name} gender={friend.gender} className="w-11 h-11 rounded-full object-cover border border-blue-500/30 group-hover:border-blue-400 shrink-0 transition-all" />
                      <div className="flex-1 min-w-0">
                        <h4 className="font-extrabold text-sm text-slate-900 truncate">{friend.name}</h4>
                        <p className="text-xs text-slate-600 font-bold truncate">@{friend.username}</p>
                      </div>
                      <span className="shrink-0 text-xs font-black text-blue-700 bg-blue-500/20 px-3 py-2 rounded-full border border-blue-500/30 group-hover:bg-blue-600/30 transition-all">
                        Chat
                      </span>
                    </button>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// AUDIT-A: /inbox had no ErrorBoundary (App.tsx only wraps Profile +
// the cricket pages), so any render error blanked the whole SPA. The
// page now self-wraps: a crash shows the boundary's message + Try again
// card instead of a white page.
const Inbox: React.FC = () => (
  <ErrorBoundary>
    <InboxInner />
  </ErrorBoundary>
);

export default Inbox;


