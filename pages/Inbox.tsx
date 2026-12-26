import { stripBBCode } from '../utils/textUtils';
import React, { useState, useEffect, useRef, useCallback } from 'react';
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
import { xpBadgeName } from '../utils/xpBadge';
import { BBCodeParser } from '../components/BBCodeParser';
import { getSocket, subscribeToConv, sendTyping } from '../services/socketService';
import { useMessageScroll } from '../utils/messageScroll';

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
const convCacheKey = (uid: string) => `friends_bd_conversations:${uid}`;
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
    localStorage.setItem(convCacheKey(uid), JSON.stringify(
      convs.filter(c => convBelongsToUser(c, uid)).map(c => ({ ...c, ownerId: uid } as any))
    ));
  } catch {}
}

interface InboxLetter {
  id: string;
  sender: string;
  senderAvatar: string;
  senderRole: string;
  title: string;
  content: string;
  timestamp: string;
  isRead: boolean;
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
}

// ── Messenger-style panes (UI only — all data/logic lives in InboxInner) ──

const QUICK_EMOJIS = ['😀', '😂', '❤️', '👍', '🙏', '🔥', '🎉', '😢', '😮', '👋', '💯', '🏏'];

const toastComingSoon = (what: string) => triggerToast({
  id: `soon-${Date.now()}`,
  senderId: 'system',
  senderName: 'FriendsBD',
  senderAvatar: 'https://picsum.photos/seed/systemnotify/100',
  type: 'SYSTEM',
  message: `${what} is coming soon!`,
  timestamp: Date.now(),
  isRead: false,
});

interface ChatPaneProps {
  chat: Conversation;
  messages: Message[];
  newMessageText: string;
  setNewMessageText: (v: string) => void;
  isSending: boolean;
  onSend: () => void;
  onSendText: (text: string) => void;
  onBack?: () => void;
  showEmoji: boolean;
  setShowEmoji: (v: boolean) => void;
  typingName?: string | null;
}

const ChatPane: React.FC<ChatPaneProps> = ({
  chat, messages, newMessageText, setNewMessageText, isSending, onSend, onSendText,
  onBack, showEmoji, setShowEmoji, typingName,
}) => {
  const navigate = useNavigate();
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const [showBBCode, setShowBBCode] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { containerRef: messageListRef, onScroll: onMessageListScroll } = useMessageScroll(chat.id, messages);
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
  const online = partner ? isUserOnline(partner) : false; const partnerPresence = partner ? presenceState(partner) : 'offline';
  const seen = partner ? lastSeenLabel(partner) : null;
  const chatName = chat.isGroup ? (chat.groupName || 'Group Chat') : (partner?.name || 'Member');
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
        <div className="flex-1 min-w-0">
          <h2 className="font-bold text-[15px] text-slate-900 truncate">{chatName}</h2>
          <p className="text-xs font-semibold text-slate-500 truncate">
            {chat.isGroup
              ? `${chat.participants.length} members`
              : online ? 'Online now' : partnerPresence === 'idle' ? '🟡 Idle' : seen ? `Active ${seen}` : 'Secure PM'}
          </p>
        </div>
        <button
          onClick={() => toastComingSoon('Voice calls')}
          aria-label="Voice call"
          className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center active:scale-95 transition-all"
        >
          <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
          </svg>
        </button>
        <button
          onClick={() => toastComingSoon('Video calls')}
          aria-label="Video call"
          className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center active:scale-95 transition-all"
        >
          <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
        </button>
        {/* Duel challenge (47 site features) — 1:1 chats only */}
        {!chat.isGroup && partner && (
          <div className="flex items-center gap-1 shrink-0">
            <select value={duelGame} onChange={e => setDuelGame(e.target.value as any)} disabled={duelSent}
              className="h-11 rounded-full bg-blue-50 border border-blue-100 text-blue-700 text-xs font-black px-2 outline-none disabled:opacity-50" aria-label="Duel game">
              <option value="ludo">🎲</option>
              <option value="cricket">🏏</option>
              <option value="colorball">🎨</option>
            </select>
            {viewerElite && (
              <button onClick={() => setEliteDuel(v => !v)} disabled={duelSent} aria-label="Elite duel arena"
                className={`h-11 px-2 shrink-0 rounded-full text-xs font-black uppercase tracking-wider transition-all disabled:opacity-50 ${eliteDuel ? 'bg-amber-400 text-amber-950' : 'bg-amber-50 text-amber-700 hover:bg-amber-100'}`}
                title="Elite arena — both duelists must be Elite, winner gets +40 RP + 20 golden">
                👑
              </button>
            )}
            <button onClick={challengeDuel} disabled={duelBusy || duelSent} aria-label="Challenge to a duel"
              className="h-11 px-3 shrink-0 rounded-full bg-blue-600 text-white text-xs font-black uppercase tracking-wider hover:bg-blue-700 transition-all disabled:opacity-50">
              {duelSent ? '⚔️ Sent' : '⚔️ Duel'}
            </button>
          </div>
        )}
      </header>

      {/* Message list */}
      <div ref={messageListRef} onScroll={onMessageListScroll} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-4 space-y-2 no-scrollbar">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <span className="text-5xl mb-3">👋</span>
            <p className="font-bold text-slate-900 text-sm">Say hello to {chatName}!</p>
            <p className="text-xs text-slate-500 font-medium mt-1">Messages are end-to-end encrypted.</p>
          </div>
        ) : (
          messages.map((msg, index) => (
            <div key={`${msg.id}-${index}`} data-message-id={msg.id} className={`flex ${msg.isMe ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[75%] px-3.5 py-2.5 rounded-[1.25rem] text-sm shadow-sm leading-relaxed break-words ${
                msg.isMe
                  ? 'bg-blue-600 text-white rounded-br-md'
                  : 'bg-white text-slate-900 rounded-bl-md border border-[#cfe0f5]'
              }`}>
                {!msg.isMe && (
                  <p className="font-bold text-xs text-blue-600 mb-0.5">{msg.sender}</p>
                )}
                {BBCODE_RE.test(msg.displayText || msg.text) ? (
                  <div className="font-medium text-[14px] leading-snug break-words"><BBCodeParser rawText={msg.displayText || msg.text} inverse={msg.isMe} /></div>
                ) : (
                  <p className="font-medium text-[14px] leading-snug break-words"><SmileyText text={msg.displayText || msg.text} /></p>
                )}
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

      {/* Composer */}
      <div className="shrink-0 bg-white border-t border-[#cfe0f5] px-2 sm:px-3 pt-2 pb-2">
        <p className="text-[11px] text-emerald-600 font-bold px-2 pb-1.5">🔒 End-to-end encrypted</p>
        {showEmoji && (
          <div className="flex flex-wrap gap-1 px-1 pb-2">
            {QUICK_EMOJIS.map((e) => (
              <button
                key={e}
                onClick={() => setNewMessageText(newMessageText + e)}
                aria-label={`Emoji ${e}`}
                className="w-11 h-11 rounded-xl hover:bg-blue-50 text-2xl flex items-center justify-center active:scale-90 transition-all"
              >
                {e}
              </button>
            ))}
          </div>
        )}
        {showSmileyPicker && (
          <div className="px-1 pb-2">
            <SmileyPicker
              onInsert={(code) => setNewMessageText(newMessageText + `:${code}: `)}
              onSendSticker={(code) => onSendText(`:${code}:`)}
              onClose={() => setShowSmileyPicker(false)}
            />
          </div>
        )}
{showBBCode && (
          <div className="flex flex-wrap gap-1 px-1 pb-2">
            {BBCODE_TOOLS.map(([label, tag, ph]) => (
              <button key={tag} onClick={() => insertBBCode(tag, ph)} aria-label={`BBCode ${tag}`}
                className="min-w-11 h-11 px-2 rounded-xl bg-[#f0f7ff] border border-[#cfe0f5] hover:bg-blue-100 text-blue-700 text-sm font-black flex items-center justify-center active:scale-90 transition-all">
                {label}
              </button>
            ))}
            <span className="text-[11px] font-bold text-slate-400 self-center px-1">BBCode supported</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowBBCode(v => !v)}
            aria-label="BBCode formatting"
            title="BBCode formatting"
            className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition-all text-xs font-black text-blue-700 ${showBBCode ? 'bg-blue-100' : 'hover:bg-blue-50'}`}
          >
            [B]
          </button>
          <button
            onClick={() => setShowEmoji(!showEmoji)}
            aria-label="Emoji"
            className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition-all text-xl ${
              showEmoji ? 'bg-blue-100' : 'hover:bg-blue-50'
            }`}
          >
            😊
          </button>
          <button
            onClick={() => setShowSmileyPicker(v => !v)}
            aria-label="Smiley picker"
            title="Smiley picker"
            className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:scale-95 transition-all text-xl ${
              showSmileyPicker ? 'bg-blue-100' : 'hover:bg-blue-50'
            }`}
          >
            🙂
          </button>
          <button
            onClick={() => toastComingSoon('Photo & file sharing')}
            aria-label="Attach a file"
            className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-slate-500 flex items-center justify-center active:scale-95 transition-all"
          >
            <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.586-6.586a4 4 0 10-5.656-5.656l-6.586 6.586a6 6 0 108.486 8.486L20.5 13" />
            </svg>
          </button>
          <div className="flex-1 min-w-0 bg-[#f0f7ff] border border-[#cfe0f5] rounded-full px-4 h-11 flex items-center focus-within:border-blue-400 focus-within:bg-white transition-all">
            <input
              ref={inputRef}
              type="text"
              value={newMessageText}
              onChange={(e) => setNewMessageText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && onSend()}
              placeholder="Write a message..."
              className="w-full min-w-0 bg-transparent outline-none text-sm font-medium text-slate-900 placeholder:text-slate-400"
            />
          </div>
          <button
            onClick={onSend}
            disabled={!newMessageText.trim() || isSending}
            aria-label="Send message"
            className="w-11 h-11 shrink-0 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shadow active:scale-90 disabled:opacity-50 transition-all"
          >
            {isSending ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
              </svg>
            )}
          </button>
        </div>
        <SmileySuggest beforeCaret={newMessageText} onPick={(code) => setNewMessageText(newMessageText + `:${code}: `)} />
      </div>
    </div>
  );
};

interface LetterDetailPaneProps {
  letter: InboxLetter;
  onClose?: () => void;
}

const LetterDetailPane: React.FC<LetterDetailPaneProps> = ({ letter, onClose }) => (
  <div className="flex flex-col flex-1 min-h-0 bg-white">
    <header className="shrink-0 flex items-center gap-2 px-2 sm:px-3 h-[68px] border-b border-[#cfe0f5]">
      {onClose && (
        <button
          onClick={onClose}
          aria-label="Back to letters"
          className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center active:scale-95 transition-all"
        >
          <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      )}
      <Avatar src={letter.senderAvatar} name={letter.sender} className="w-11 h-11 rounded-full object-cover border border-blue-200 shrink-0" />
      <div className="flex-1 min-w-0">
        <h2 className="font-bold text-[15px] text-slate-900 truncate">{letter.sender}</h2>
        <p className="text-xs text-blue-600 font-bold uppercase tracking-wider truncate">{letter.senderRole}</p>
      </div>
      {onClose && (
        <button
          onClick={onClose}
          aria-label="Close letter"
          className="w-11 h-11 shrink-0 rounded-full hover:bg-blue-50 text-blue-700 flex items-center justify-center active:scale-95 transition-all text-sm font-black"
        >
          ✕
        </button>
      )}
    </header>
    <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 space-y-4 no-scrollbar">
      <div>
        <h3 className="text-lg font-black text-[#1e3a8a] leading-snug">{letter.title}</h3>
        <p className="text-xs text-slate-500 font-bold uppercase tracking-wider mt-1">{letter.timestamp}</p>
      </div>
      <div className="text-sm text-slate-700 font-medium whitespace-pre-wrap leading-relaxed bg-[#f0f7ff] p-4 rounded-2xl border border-[#cfe0f5] break-words">
        <BBCodeParser rawText={letter.content} />
      </div>
    </div>
  </div>
);

const InboxInner: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<'pms' | 'letters' | 'requests'>('pms');
  const getSessionUser = (): User | null => {
    try { return JSON.parse(localStorage.getItem('user_session') || 'null'); }
    catch { return null; }
  };
  const [currentUser, setCurrentUser] = useState<User | null>(getSessionUser);

  // PM Conversation States
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeChat, setActiveChat] = useState<Conversation | null>(null);
  const [chatMessages, setChatMessages] = useState<Message[]>([]);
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

  // Official Letter States
  const [letters, setLetters] = useState<InboxLetter[]>([]);
  const [activeLetter, setActiveLetter] = useState<InboxLetter | null>(null);

  // Request States
  const [requests, setRequests] = useState<any[]>([]);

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
        const own = (Array.isArray(parsed) ? parsed : []).filter((c: any) => convBelongsToUser(c, user.id));
        setConversations(own);
        saveConvCache(user.id, own);
      } catch (e) {
        setConversations([]);
      }
    } else {
      setConversations([]);
    }

    // 3. Official letters — WALLET AUDIT F1 (2026-12-10): the old code
    // seeded three fake letters into localStorage (friends_bd_letters)
    // — including a "Hi Mehedi" welcome letter with pointsReward 250
    // and a 5-Golden-Coin letter — and claiming them added points /
    // goldenCoins to user_session with NO server call, re-grantable by
    // clearing site data. There is no server letters endpoint, so no
    // letters are seeded and none can be claimed: the tab is an honest
    // empty state until a real server-backed letters feature exists.
    // Any previously stored fake letters are dropped on this load.
    localStorage.removeItem('friends_bd_letters');
    setLetters([]);
  }, []);

  const [allUsers, setAllUsers] = useState<User[]>([]);
  useEffect(() => {
    const unsub = mongoService.listenUsers(setAllUsers);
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
    if (diff < 60 * 60 * 1000) return 'Just now';
    if (diff < 24 * 60 * 60 * 1000) return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  };
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid) return;
    const unsub = mongoService.listenConversations(uid, (serverConvs: any[]) => {
      setConversations(prev => {
        const localById = new Map(prev.map(c => [c.id, c]));
        const merged: Conversation[] = (serverConvs || []).map((sc: any) => {
          const others = (sc.participantIds || []).filter((id: string) => id !== uid);
          const participants = others.map((id: string) => {
            const u = allUsers.find(x => x.id === id);
            return u || ({ id, name: 'Member', username: id, avatar: `https://picsum.photos/seed/${id}/100` } as unknown as User);
          });
          const local = localById.get(sc.id);
          // AUDIT-A: participants MUST never be empty — the list and the
          // chat header read participants[0].avatar/.name, and an empty
          // array (server conv with no other participant and no local
          // copy) threw during render and blanked the whole page.
          const safeParticipants = participants.length > 0
            ? participants
            : (local?.participants?.length ? local.participants : [{
                id: others[0] || sc.id, name: 'Member', username: others[0] || sc.id,
                avatar: `https://picsum.photos/seed/${others[0] || sc.id}/100`,
              } as unknown as User]);
          return {
            id: sc.id,
            participants: safeParticipants,
            lastMessage: sc.lastMessage || local?.lastMessage || 'Say hello! 👋',
            timestamp: sc.lastTimestamp ? formatConvTime(sc.lastTimestamp) : (local?.timestamp || 'Just now'),
            unreadCount: sc[`unread_${uid}`] || 0,
            isGroup: !!sc.isGroup,
            groupName: sc.groupName,
            icon: sc.icon,
          } as Conversation;
        });
        // Keep local-only drafts (a chat just started on this device).
        const serverIds = new Set(merged.map(c => c.id));
        for (const c of prev) if (!serverIds.has(c.id) && convBelongsToUser(c, uid)) merged.push(c);
        saveConvCache(uid, merged);
        return merged;
      });
    });
    return () => unsub();
    // allUsers resolves participant ids to names/avatars; re-sync when it loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, allUsers]);

  // FIX-16: the Invites tab was never populated at all — `requests` was
  // only ever filtered, never loaded — so it was always empty. Invites
  // are FRIEND_REQ / SYSTEM notifications (a follow sends FRIEND_REQ to
  // the other member, PR #16), so load the unread ones from the server.
  useEffect(() => {
    const uid = currentUser?.id;
    if (!uid) return;
    const unsub = mongoService.listenUserNotifications(uid, (notifs: any[]) => {
      const invites = (notifs || [])
        .filter((n: any) => ['FRIEND_REQ', 'SYSTEM'].includes(n.type) && !n.isRead)
        .map((n: any) => ({
          id: n.id, senderId: n.senderId,
          avatar: n.senderAvatar || `https://picsum.photos/seed/${n.senderId || 'sys'}/100`,
          type: n.type === 'FRIEND_REQ' ? 'Friend Request' : 'Invite',
          name: n.senderName || 'System',
          mutual: n.message || '',
        }));
      setRequests(invites);
    });
    return () => unsub();
  }, [currentUser?.id]);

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
      setTypingName(payload.userName || 'Member');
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
      return;
    }
    const convId = activeChat.id;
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
          };
        })
      );
      setChatMessages(decrypted);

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
  const handleSendText = useCallback(async (text: string) => {
    if (!text.trim() || !activeChat || isSending || !currentUser) return;

    setIsSending(true);
    setNewMessageText('');

    const msgId = `${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const nowTime = new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' });
    const myPubKey = myPublicKey || getStoredPublicKeyJwk();
    const recipientId = activeChat.isGroup ? null : activeChat.participants[0]?.id;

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
        time: nowTime, isMe: true, isRead: false, isEncrypted: encrypted }
    ]);

    await mongoService.sendMessage(activeChat.id, {
      id: msgId, senderId: currentUser.id, senderName: currentUser.name,
      senderAvatar: currentUser.avatar, senderPublicKey: myPubKey,
      text: ciphertext, time: nowTime, timestamp: Date.now(),
      isMe: false, isRead: false, convId: activeChat.id, isEncrypted: encrypted,
    });

    // FIX-16: do NOT saveConversation here any more. The server now
    // maintains the Conversation row (lastMessage / lastTimestamp /
    // unread counters) atomically when the message is saved, so a client
    // $set of unread_<recipient>=1 would clobber the real count (two quick
    // messages would still show 1 unread). The notification below is
    // still sent so the recipient gets a MESSAGE alert.
    if (recipientId && recipientId !== currentUser.id) {
      mongoService.sendMessageNotification(recipientId, currentUser.id, currentUser.name,
        currentUser.avatar || `https://picsum.photos/seed/${currentUser.id}/100`, text, activeChat.id);
    }

    setConversations(prev => {
      const updated = prev.map(c => c.id === activeChat.id
        ? { ...c, lastMessage: encrypted ? '🔒 Encrypted message' : text, timestamp: 'Just now' } : c);
      saveConvCache(currentUser?.id, updated);
      return updated;
    });

    // Record smiley usage for Trending (fire-and-forget).
    void recordUsage(extractSmileyCodes(text));

    setIsSending(false);
  }, [activeChat, currentUser, myPublicKey, isSending]);

  const handleSendMessage = useCallback(() => void handleSendText(newMessageText), [handleSendText, newMessageText]);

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

  // Deep link: /inbox?userId=<id> (circular popup tap, profile Message
  // button, old /chat links) opens that sender's thread directly.
  const deepLinkDoneRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = searchParams.get('userId');
    // The optional ts nonce (Ask Admin button) makes repeat clicks on
    // the same target re-open the thread instead of no-oping.
    const deepLinkKey = uid ? `${uid}:${searchParams.get('ts') || ''}` : null;
    if (!uid || !currentUser || deepLinkDoneRef.current === deepLinkKey) return;
    const convId = getConvId(currentUser.id, uid);
    const existing = conversations.find(c => c.id === convId);
    if (existing) { deepLinkDoneRef.current = deepLinkKey; setActiveChat(existing); return; }
    const friend = allUsers.find(u => u.id === uid);
    if (friend) { deepLinkDoneRef.current = deepLinkKey; handleStartComposeChat(friend); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, currentUser?.id, conversations, allUsers]);

  // Open letter
  const handleOpenLetter = (letter: InboxLetter) => {
    setActiveLetter(letter);

    // Mark as read (in-memory only — letters are not persisted).
    if (!letter.isRead) {
      setLetters(prev => prev.map(l => l.id === letter.id ? { ...l, isRead: true } : l));
    }
  };

  // Manage Request Actions
  // Accept/reject run server-side in one ownership-checked call
  // (POST /notifications/:userId/:notifId/respond — accepting a friend
  // request follows the sender back). The row is removed and success
  // is toasted only after the server confirms; on failure the row
  // stays and the error is shown instead of a false success.
  const handleRequestAction = async (id: string, name: string, approved: boolean) => {
    if (!currentUser?.id) return;
    try {
      const res = await fetch(`${API_BASE}/notifications/${currentUser.id}/${id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ action: approved ? 'accept' : 'reject' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save your answer. Please try again.');
      setRequests(prev => prev.filter(r => r.id !== id));
      triggerToast({
        id: `req-toast-${id}`,
        senderId: 'system',
        senderName: 'Notification Unit',
        senderAvatar: 'https://picsum.photos/seed/systemnotify/100',
        type: 'SYSTEM',
        message: data.message || (approved ? `You accepted ${name}'s request!` : `Declined request from ${name}.`),
        timestamp: Date.now(),
        isRead: false
      });
    } catch (e: any) {
      triggerToast({
        id: `req-toast-err-${id}-${Date.now()}`,
        senderId: 'system',
        senderName: 'Notification Unit',
        senderAvatar: 'https://picsum.photos/seed/systemnotify/100',
        type: 'SYSTEM',
        message: e?.message || 'Could not save your answer. Please try again.',
        timestamp: Date.now(),
        isRead: false
      });
    }
  };

  // ── Messenger layout: derived values (UI only, no new data) ──
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  const unreadLetters = letters.filter((l) => !l.isRead).length;
  const q = listSearch.trim().toLowerCase();
  const followingIds = new Set<string>((currentUser as any)?.following || []);
  const filteredConversations = conversations.filter((c) => {
    if (pmFilter === 'unread' && !(c.unreadCount > 0)) return false;
    if (pmFilter === 'friends' && (c.isGroup || !followingIds.has(c.participants[0]?.id))) return false;
    if (!q) return true;
    const name = c.isGroup ? (c.groupName || 'Group') : (c.participants[0]?.name || 'Member');
    return name.toLowerCase().includes(q) || stripBBCode(c.lastMessage || '').toLowerCase().includes(q);
  });
  const filteredLetters = q
    ? letters.filter((l) => `${l.sender} ${l.title}`.toLowerCase().includes(q))
    : letters;
  const filteredRequests = q
    ? requests.filter((r) => (r.name || '').toLowerCase().includes(q))
    : requests;
  const showChatMobile = activeTab === 'pms' && activeChat !== null;
  const showLetterMobile = activeTab === 'letters' && activeLetter !== null;

  return (
    <div className="bg-[#f0f7ff] text-slate-900 font-inter flex flex-col md:h-screen md:overflow-hidden">
      <div className="flex-1 flex min-h-0">
        {/* ── LEFT: conversation list panel ── */}
        <aside className="w-full md:w-[340px] lg:w-[380px] shrink-0 flex flex-col bg-white md:border-r md:border-[#cfe0f5] min-h-0">
          {/* List header */}
          <div className="shrink-0 flex items-center gap-2 px-3 pt-3 pb-2">
            <button
              onClick={() => navigate('/home')}
              aria-label="Back to Home"
              className="w-11 h-11 shrink-0 rounded-full bg-blue-50 border border-[#cfe0f5] text-blue-700 flex items-center justify-center hover:bg-blue-100 active:scale-95 transition-all"
            >
              <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="text-xl font-black tracking-tight text-[#1e3a8a] truncate">Chats</h1>
              <p className="text-xs text-blue-700 font-bold truncate">
                {xpBadgeName(currentUser?.points)} • {currentUser?.points || 0} pts
              </p>
            </div>
            <span className="shrink-0 bg-amber-500/10 text-amber-700 font-black border border-amber-500/20 text-xs px-2.5 py-2 rounded-full whitespace-nowrap">
              👑 {currentUser?.goldenCoins ?? 0}
            </span>
            <button
              onClick={() => setIsComposing(true)}
              aria-label="New message"
              className="w-11 h-11 shrink-0 rounded-full bg-blue-600 text-white flex items-center justify-center shadow hover:bg-blue-500 active:scale-95 transition-all"
            >
              <svg width="20" height="20" className="w-5 h-5 fill-none stroke-current" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>

          {/* Search */}
          <div className="shrink-0 px-3 pb-2">
            <div className="flex items-center gap-2 bg-[#f0f7ff] border border-[#cfe0f5] rounded-full px-3.5 h-11 focus-within:border-blue-400 focus-within:bg-white transition-all">
              <svg width="20" height="20" className="w-5 h-5 shrink-0 fill-none stroke-current text-slate-400" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Search chats, letters, invites..."
                className="flex-1 min-w-0 bg-transparent outline-none text-sm font-semibold text-slate-900 placeholder:text-slate-400"
              />
              {listSearch && (
                <button
                  onClick={() => setListSearch('')}
                  aria-label="Clear search"
                  className="w-8 h-8 shrink-0 rounded-full hover:bg-blue-100 text-slate-500 flex items-center justify-center text-sm font-black"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Tabs */}
          <div className="shrink-0 px-3 pb-2 flex gap-1.5" role="tablist" aria-label="Inbox tabs">
            <button
              role="tab"
              aria-selected={activeTab === 'pms'}
              onClick={() => { setActiveTab('pms'); setActiveChat(null); }}
              className={`flex-1 min-w-0 h-11 rounded-full text-xs font-black uppercase tracking-wider transition-all truncate px-2 ${
                activeTab === 'pms' ? 'bg-blue-600 text-white shadow' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
            >
              💬 PMs{totalUnread > 0 ? ` (${totalUnread})` : ''}
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'letters'}
              onClick={() => { setActiveTab('letters'); setActiveLetter(null); }}
              className={`flex-1 min-w-0 h-11 rounded-full text-xs font-black uppercase tracking-wider transition-all truncate px-2 relative ${
                activeTab === 'letters' ? 'bg-blue-600 text-white shadow' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
            >
              📬 Letters
              {unreadLetters > 0 && (
                <span className="absolute top-1.5 right-2 w-2 h-2 bg-rose-500 rounded-full border border-white" />
              )}
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'requests'}
              onClick={() => setActiveTab('requests')}
              className={`flex-1 min-w-0 h-11 rounded-full text-xs font-black uppercase tracking-wider transition-all truncate px-2 ${
                activeTab === 'requests' ? 'bg-blue-600 text-white shadow' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
            >
              👥 Invites{requests.length > 0 ? ` (${requests.length})` : ''}
            </button>
          </div>

          {/* Inbox at a Glance */}
          <div className="shrink-0 px-3 pb-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="shrink-0 text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2.5 py-1.5 whitespace-nowrap">
                {conversations.length} chats
              </span>
              <span className="shrink-0 text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2.5 py-1.5 whitespace-nowrap">
                {totalUnread} unread
              </span>
              <span className="shrink-0 text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2.5 py-1.5 whitespace-nowrap">
                {unreadLetters} unread letters
              </span>
              <span className="shrink-0 text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2.5 py-1.5 whitespace-nowrap">
                {requests.length} invites
              </span>
              <button onClick={() => navigate('/duels')}
                className="shrink-0 text-[11px] font-extrabold text-white bg-[#2563eb] rounded-full px-2.5 py-1.5 whitespace-nowrap hover:bg-blue-700 transition-all">
                ⚔️ Duels
              </button>
            </div>
          </div>

          {activeTab === 'pms' && (
            <div className="shrink-0 px-3 pb-2 flex gap-1.5" role="tablist" aria-label="Chat filter">
              {(['all', 'unread', 'friends'] as const).map((f) => (
                <button key={f} role="tab" aria-selected={pmFilter === f} onClick={() => setPmFilter(f)}
                  className={`h-9 px-3.5 rounded-full text-xs font-black uppercase tracking-wider transition-all ${pmFilter === f ? 'bg-[#1e3a8a] text-white shadow' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'}`}>
                  {f === 'all' ? 'All' : f === 'unread' ? `Unread${totalUnread > 0 ? ` (${totalUnread})` : ''}` : 'Friends'}
                </button>
              ))}
            </div>
          )}

          {/* List */}
          <div className="flex-1 min-h-0 md:overflow-y-auto no-scrollbar pb-2">
            {activeTab === 'pms' && (
              filteredConversations.length === 0 ? (
                <div className="text-center px-6 py-7 sm:py-14">
                  <span className="text-5xl block mb-3 opacity-60">💬</span>
                  <h4 className="font-black text-slate-900 text-sm uppercase tracking-wider mb-1">
                    {q ? 'No matching chats' : 'No chats found'}
                  </h4>
                  <p className="text-sm text-slate-500 font-medium">
                    {q ? `Nothing matches "${listSearch}".` : 'Tap + to start a new message.'}
                  </p>
                </div>
              ) : (
                <div>
                  <p className="px-4 pt-1 pb-1 text-[11px] font-black uppercase tracking-widest text-slate-400">
                    Active Threads
                  </p>
                  {filteredConversations.map((conv) => {
                    const isUnread = conv.unreadCount > 0;
                    const other = !conv.isGroup ? conv.participants[0] : undefined;
                    const online = other ? isUserOnline(other) : false; const otherPresence = other ? presenceState(other) : 'offline';
                    const isActive = activeChat?.id === conv.id;
                    return (
                      <button
                        key={conv.id}
                        onClick={() => setActiveChat(conv)}
                        className={`w-full flex items-center gap-3 px-3 py-3 min-h-[76px] text-left transition-colors ${
                          isActive ? 'bg-blue-50 md:border-r-[3px] md:border-blue-600' : 'hover:bg-blue-50/70'
                        }`}
                      >
                        <div className="relative shrink-0">
                          {conv.isGroup ? (
                            <div className="w-12 h-12 rounded-full bg-blue-100 border border-blue-200 flex items-center justify-center text-xl">
                              {conv.icon || '👥'}
                            </div>
                          ) : (
                            <Avatar
                              src={other?.avatar}
                              name={other?.name || 'Member'}
                              className="w-12 h-12 rounded-full object-cover border border-blue-200"
                            />
                          )}
                          {!conv.isGroup && otherPresence !== 'offline' && (
                            <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 border-2 border-white rounded-full ${otherPresence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500'}`} />
                          )}
                          {isUnread && (
                            <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 bg-blue-600 text-white text-[11px] font-black rounded-full flex items-center justify-center border-2 border-white">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <h4 className={`text-[15px] truncate ${isUnread ? 'font-black text-slate-900' : 'font-bold text-slate-900'}`}>
                              {conv.isGroup ? (conv.groupName || 'Group Chat') : (other?.name || 'Member')}
                            </h4>
                            <span className={`shrink-0 text-xs font-semibold ${isUnread ? 'text-blue-600' : 'text-slate-400'}`}>
                              {conv.timestamp}
                            </span>
                          </div>
                          <p className={`text-sm truncate mt-0.5 ${isUnread ? 'font-bold text-slate-700' : 'font-medium text-slate-500'}`}>
                            {stripBBCode(conv.lastMessage)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}

            {activeTab === 'letters' && (
              filteredLetters.length === 0 ? (
                <div className="text-center px-6 py-7 sm:py-14">
                  <span className="text-5xl block mb-3 opacity-60">📬</span>
                  <p className="text-sm font-black text-slate-500 uppercase tracking-widest">
                    {q ? 'No matching letters' : 'No letters in your inbox'}
                  </p>
                </div>
              ) : (
                <div>
                  <p className="px-4 pt-1 pb-1 text-[11px] font-black uppercase tracking-widest text-slate-400">
                    My Community Mailbox
                  </p>
                  {filteredLetters.map((letter) => {
                    const isActive = activeLetter?.id === letter.id;
                    return (
                      <button
                        key={letter.id}
                        onClick={() => handleOpenLetter(letter)}
                        className={`w-full flex items-start gap-3 px-3 py-3 min-h-[76px] text-left transition-colors relative ${
                          isActive ? 'bg-blue-50 md:border-r-[3px] md:border-blue-600' : 'hover:bg-blue-50/70'
                        }`}
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            src={letter.senderAvatar}
                            name={letter.sender}
                            className="w-12 h-12 rounded-full object-cover border border-blue-200"
                          />
                          {!letter.isRead && (
                            <span className="absolute top-0 right-0 w-3 h-3 bg-blue-600 border-2 border-white rounded-full" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[13px] font-black text-blue-700 truncate">{letter.sender}</span>
                            <span className="shrink-0 text-xs font-semibold text-slate-400">{letter.timestamp}</span>
                          </div>
                          <h4 className={`text-[15px] truncate mt-0.5 ${!letter.isRead ? 'font-black text-slate-900' : 'font-bold text-slate-800'}`}>
                            {letter.title}
                          </h4>
                          <p className="text-sm text-slate-500 truncate mt-0.5">{stripBBCode(letter.content)}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )
            )}

            {activeTab === 'requests' && (
              filteredRequests.length === 0 ? (
                <div className="text-center px-6 py-7 sm:py-14">
                  <span className="text-5xl block mb-3 opacity-60">✨</span>
                  <p className="text-sm font-black text-slate-500 uppercase tracking-widest">
                    {q ? 'No matching invites' : 'Inbox clean! No invites.'}
                  </p>
                </div>
              ) : (
                <div>
                  <p className="px-4 pt-1 pb-1 text-[11px] font-black uppercase tracking-widest text-slate-400">
                    Pending Requests
                  </p>
                  <AnimatePresence mode="popLayout">
                    {filteredRequests.map((req) => (
                      <motion.div
                        key={req.id}
                        layout
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, x: -50 }}
                        className="flex items-center gap-3 px-3 py-3 min-h-[76px] hover:bg-blue-50/70 transition-colors"
                      >
                        <Avatar
                          src={req.avatar}
                          name={req.name}
                          className="w-12 h-12 rounded-full object-cover border border-blue-200 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <span className="text-[11px] font-black text-blue-600 uppercase tracking-widest block">
                            {req.type}
                          </span>
                          <h4 className="font-bold text-[15px] text-slate-900 truncate">{req.name}</h4>
                          <p className="text-xs text-slate-500 font-medium truncate">
                            {req.mutual} {typeof req.mutual === 'number' ? 'Mutual Mates' : 'Activity'}
                          </p>
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <button
                            onClick={() => handleRequestAction(req.id, req.name, true)}
                            aria-label={`Accept request from ${req.name}`}
                            className="w-11 h-11 bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-600 border border-emerald-500/30 rounded-full flex items-center justify-center transition-all active:scale-95 text-base font-black"
                          >
                            ✓
                          </button>
                          <button
                            onClick={() => handleRequestAction(req.id, req.name, false)}
                            aria-label={`Decline request from ${req.name}`}
                            className="w-11 h-11 bg-rose-500/15 hover:bg-rose-500/30 text-rose-600 border border-rose-500/30 rounded-full flex items-center justify-center transition-all active:scale-95 text-base font-black"
                          >
                            ✕
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )
            )}
          </div>
        </aside>

        {/* ── RIGHT: chat / detail pane (desktop) ── */}
        <main className="hidden md:flex flex-1 flex-col min-w-0 bg-[#f0f7ff]">
          {activeTab === 'pms' && activeChat ? (
            <ChatPane
              key={activeChat.id}
              chat={activeChat}
              messages={chatMessages}
              newMessageText={newMessageText}
              setNewMessageText={handleTextChange}
              typingName={typingName}
              isSending={isSending}
              onSend={handleSendMessage}
              onSendText={handleSendText}
              showEmoji={showEmoji}
              setShowEmoji={setShowEmoji}
            />
          ) : activeTab === 'letters' && activeLetter ? (
            <LetterDetailPane
              letter={activeLetter}
              onClose={() => setActiveLetter(null)}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <span className="text-6xl mb-4">💬</span>
              <h3 className="text-lg font-black text-[#1e3a8a]">
                {activeTab === 'letters'
                  ? 'Select a letter to read it'
                  : activeTab === 'requests'
                    ? 'Invites'
                    : 'Select a conversation'}
              </h3>
              <p className="text-sm text-slate-500 font-medium mt-1 max-w-xs">
                {activeTab === 'letters'
                  ? 'Choose a letter from your mailbox to read the full message.'
                  : activeTab === 'requests'
                    ? 'Accept or decline pending friend requests and invites from the list.'
                    : 'Choose a chat from the list, or start a new message with the + button.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2 mt-5">
                <span className="text-xs font-extrabold text-blue-700 bg-white border border-[#cfe0f5] rounded-full px-3 py-2">
                  {conversations.length} chats
                </span>
                <span className="text-xs font-extrabold text-blue-700 bg-white border border-[#cfe0f5] rounded-full px-3 py-2">
                  {totalUnread} unread
                </span>
                <span className="text-xs font-extrabold text-blue-700 bg-white border border-[#cfe0f5] rounded-full px-3 py-2">
                  {letters.length} letters
                </span>
                <span className="text-xs font-extrabold text-blue-700 bg-white border border-[#cfe0f5] rounded-full px-3 py-2">
                  {requests.length} invites
                </span>
              </div>
              {activeTab === 'pms' && (
                <button
                  onClick={() => setIsComposing(true)}
                  className="mt-5 h-11 px-5 rounded-full bg-blue-600 text-white text-xs font-black uppercase tracking-wider hover:bg-blue-500 active:scale-95 transition-all"
                >
                  ➕ New Message
                </button>
              )}
            </div>
          )}
        </main>
      </div>

      {/* ── MOBILE: full-screen chat overlay ── */}
      {showChatMobile && activeChat && (
        <div className="fixed inset-0 z-[60] bg-[#f0f7ff] flex flex-col md:hidden">
          <ChatPane
            key={activeChat.id}
            chat={activeChat}
            messages={chatMessages}
            newMessageText={newMessageText}
            setNewMessageText={handleTextChange}
              typingName={typingName}
            isSending={isSending}
            onSend={handleSendMessage}
            onSendText={handleSendText}
            onBack={() => setActiveChat(null)}
            showEmoji={showEmoji}
            setShowEmoji={setShowEmoji}
          />
        </div>
      )}

      {/* ── MOBILE: full-screen letter overlay ── */}
      {showLetterMobile && activeLetter && (
        <div className="fixed inset-0 z-[60] bg-white flex flex-col md:hidden">
          <LetterDetailPane
            letter={activeLetter}
            onClose={() => setActiveLetter(null)}
          />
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
                      <Avatar src={friend.avatar} name={friend.name} className="w-11 h-11 rounded-full object-cover border border-blue-500/30 group-hover:border-blue-400 shrink-0 transition-all" />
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


