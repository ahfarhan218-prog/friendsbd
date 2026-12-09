import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Conversation } from '../types';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { ensureKeyPair, getStoredPublicKeyJwk, encryptMessage, decryptMessage } from '../utils/e2eEncryption';
import { getConvId } from '../utils/convId';
import Avatar from '../components/Avatar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { isUserOnline, lastSeenLabel } from '../services/presence';
import { SmileyText } from '../components/SmileyText';
import { SmileyPicker, SmileySuggest } from '../components/SmileyPicker';
import { extractSmileyCodes, recordUsage } from '../services/smileyService';
import { duelsApi, sfErr, sessionUser } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';

interface InboxLetter {
  id: string;
  sender: string;
  senderAvatar: string;
  senderRole: string;
  title: string;
  content: string;
  timestamp: string;
  isRead: boolean;
  isClaimed: boolean;
  pointsReward?: number;
  coinsReward?: number;
}

interface Message {
  id: string;
  sender: string;
  text: string;
  displayText?: string;
  time: string;
  isMe: boolean;
  isRead?: boolean;
  isEncrypted?: boolean;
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
  onFullView: () => void;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  showEmoji: boolean;
  setShowEmoji: (v: boolean) => void;
}

const ChatPane: React.FC<ChatPaneProps> = ({
  chat, messages, newMessageText, setNewMessageText, isSending, onSend, onSendText,
  onBack, onFullView, messagesEndRef, showEmoji, setShowEmoji,
}) => {
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const partner = !chat.isGroup ? chat.participants[0] : undefined;
  const online = partner ? isUserOnline(partner) : false;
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
          {!chat.isGroup && online && (
            <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-white rounded-full" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-bold text-[15px] text-slate-900 truncate">{chatName}</h2>
          <p className="text-xs font-semibold text-slate-500 truncate">
            {chat.isGroup
              ? `${chat.participants.length} members`
              : online ? 'Active now' : seen ? `Active ${seen}` : 'Secure PM'}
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
        <button
          onClick={onFullView}
          className="hidden sm:flex h-11 px-3.5 shrink-0 rounded-full bg-blue-600/10 hover:bg-blue-600/20 text-blue-700 text-xs font-black uppercase tracking-wider items-center transition-all"
        >
          Full View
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
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-4 space-y-2 no-scrollbar">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <span className="text-5xl mb-3">👋</span>
            <p className="font-bold text-slate-900 text-sm">Say hello to {chatName}!</p>
            <p className="text-xs text-slate-500 font-medium mt-1">Messages are end-to-end encrypted.</p>
          </div>
        ) : (
          messages.map((msg, index) => (
            <div key={`${msg.id}-${index}`} className={`flex ${msg.isMe ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[75%] px-3.5 py-2.5 rounded-[1.25rem] text-sm shadow-sm leading-relaxed break-words ${
                msg.isMe
                  ? 'bg-blue-600 text-white rounded-br-md'
                  : 'bg-white text-slate-900 rounded-bl-md border border-[#cfe0f5]'
              }`}>
                {!msg.isMe && (
                  <p className="font-bold text-xs text-blue-600 mb-0.5">{msg.sender}</p>
                )}
                <p className="font-medium text-[14px] leading-snug break-words"><SmileyText text={msg.displayText || msg.text} /></p>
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
        <div ref={messagesEndRef} />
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
        <div className="flex items-center gap-2">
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
  onClaim: (letter: InboxLetter) => void;
}

const LetterDetailPane: React.FC<LetterDetailPaneProps> = ({ letter, onClose, onClaim }) => (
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
        {letter.content}
      </div>
      {(letter.pointsReward || letter.coinsReward) && (
        <div className="p-4 rounded-2xl bg-gradient-to-tr from-white to-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-black uppercase text-blue-600 tracking-widest mb-1">Enclosed Gifts</p>
            <div className="flex flex-wrap gap-2">
              {letter.pointsReward && (
                <span className="text-sm font-black text-emerald-600">✨ {letter.pointsReward} Points</span>
              )}
              {letter.coinsReward && (
                <span className="text-sm font-black text-amber-600">👑 {letter.coinsReward} Gold</span>
              )}
            </div>
          </div>
          <button
            onClick={() => onClaim(letter)}
            disabled={letter.isClaimed}
            className={`h-11 px-4 shrink-0 rounded-xl text-xs font-black uppercase tracking-wider text-white transition-all ${
              letter.isClaimed
                ? 'bg-slate-300 cursor-default'
                : 'bg-emerald-500 hover:bg-emerald-400 active:scale-95'
            }`}
          >
            {letter.isClaimed ? 'Claimed ✓' : 'Claim Reward'}
          </button>
        </div>
      )}
    </div>
  </div>
);

const InboxInner: React.FC = () => {
  const navigate = useNavigate();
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
  const [isTyping, setIsTyping] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const [composeSearch, setComposeSearch] = useState('');
  // Messenger redesign: list search filter + emoji picker toggle (UI only).
  const [listSearch, setListSearch] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [myPublicKey, setMyPublicKey] = useState<JsonWebKey | null>(null);
  const [isSending, setIsSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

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

    // 2. PM Conversations (with ID migration)
    const savedConvs = localStorage.getItem('friends_bd_conversations');
    if (savedConvs) {
      try {
        const parsed = JSON.parse(savedConvs);
        const migrated = parsed.map((c: any) => {
          if (c.id && !c.id.startsWith('pm_') && !c.isGroup && c.participants?.[0]?.id && user?.id) {
            return { ...c, id: getConvId(user.id, c.participants[0].id) };
          }
          return c;
        });
        setConversations(migrated);
        localStorage.setItem('friends_bd_conversations', JSON.stringify(migrated));
      } catch (e) {
        setConversations([]);
      }
    } else {
      setConversations([]);
    }

    // 3. Official letters seeding & loading
    const savedLetters = localStorage.getItem('friends_bd_letters');
    if (savedLetters) {
      // AUDIT-A: an unwrapped JSON.parse here threw inside this effect
      // on a corrupt stored value and unmounted the whole page — a
      // blank white screen on every visit, surviving reloads and
      // re-navigation. Drop the bad value so the next mount re-seeds
      // the defaults; never let stored data kill the page.
      try {
        const parsed = JSON.parse(savedLetters);
        setLetters(Array.isArray(parsed) ? parsed : []);
      } catch (e) {
        console.warn('Corrupt stored letters, re-seeding defaults:', e);
        localStorage.removeItem('friends_bd_letters');
        setLetters([]);
      }
    } else {
      const defaultLetters: InboxLetter[] = [
        {
          id: 'let_1',
          sender: 'FriendsBD Staff',
          senderAvatar: 'https://picsum.photos/seed/staff/150',
          senderRole: '👑 Chief Admin',
          title: 'Welcome to the New Community Hub!',
          content: 'Hi Mehedi,\n\nWe are absolutely delighted to welcome you to the new FriendsBD framework! As one of our premium testers and top active players, we appreciate you setting up tournaments, quizzes, and chat shouts.\n\nTo help you dominate the leaderboard, we have enclosed a welcome gift of 250 Points!\n\nBest Regards,\nThe Staff Team',
          timestamp: '10 mins ago',
          isRead: false,
          isClaimed: false,
          pointsReward: 250,
        },
        {
          id: 'let_2',
          sender: 'Game Master 🚜',
          senderAvatar: 'https://picsum.photos/seed/farm/150',
          senderRole: '🌾 Mini-games Host',
          title: 'Special Golden Coin Claim',
          content: 'Greeting player!\n\nYour recent scores in the Ludo matches and Farm games have triggered a special community bonus grant. We love seeing your high-quality engagement on our feeds.\n\nPlease claim your bonus reward of 5 Golden Coins below to use them immediately in our shop or games.\n\nKeep on rollin\'!',
          timestamp: '2 hours ago',
          isRead: false,
          isClaimed: false,
          coinsReward: 5,
        },
        {
          id: 'let_3',
          sender: 'Lotto Referee',
          senderAvatar: 'https://picsum.photos/seed/lotto/150',
          senderRole: '✨ Event Manager',
          title: 'Weekly Lotto Draw Announcement',
          content: 'Alert: The weekend jackpot registration is officially open.\n\nWe are seeing record participation this week. No reward is attached to this bulletin, but the premium store features an exclusive ticket pack discount right now. Best of luck in the draw!',
          timestamp: 'Yesterday',
          isRead: false,
          isClaimed: false,
        }
      ];
      setLetters(defaultLetters);
      localStorage.setItem('friends_bd_letters', JSON.stringify(defaultLetters));
    }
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
        for (const c of prev) if (!serverIds.has(c.id)) merged.push(c);
        localStorage.setItem('friends_bd_conversations', JSON.stringify(merged));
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

  // Sync scroll for chats
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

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
            displayText = localStorage.getItem(`msg_display_${m.id}`) || m.text;
          }
          return {
            id: m.id,
            sender: m.senderName,
            text: m.text,
            displayText,
            time: m.time,
            isMe,
            isRead: m.isRead,
            isEncrypted: m.isEncrypted,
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
        localStorage.setItem('friends_bd_conversations', JSON.stringify(updated));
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

    if (encrypted) localStorage.setItem(`msg_display_${msgId}`, text);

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
      localStorage.setItem('friends_bd_conversations', JSON.stringify(updated));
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
    localStorage.setItem('friends_bd_conversations', JSON.stringify(updatedConvs));
    
    setActiveChat(newConv);
    setIsComposing(false);
  };

  // Claim rewards from Letter
  const handleClaimReward = (letter: InboxLetter) => {
    if (letter.isClaimed || !currentUser) return;

    // 1. Mark letter as claimed
    const updatedLetters = letters.map(l => l.id === letter.id ? { ...l, isClaimed: true, isRead: true } : l);
    setLetters(updatedLetters);
    localStorage.setItem('friends_bd_letters', JSON.stringify(updatedLetters));

    // Update detail overlay state
    setActiveLetter(prev => prev ? { ...prev, isClaimed: true, isRead: true } : null);

    // 2. Dispatch points/coins to user state info
    let pointsToAdd = letter.pointsReward || 0;
    let coinsToAdd = letter.coinsReward || 0;

    const updatedUser = {
      ...currentUser,
      points: currentUser.points + pointsToAdd,
      goldenCoins: currentUser.goldenCoins + coinsToAdd
    };

    setCurrentUser(updatedUser);
    localStorage.setItem('user_session', JSON.stringify(updatedUser));

    // Trigger toast notification
    let toastMsg = 'Claimed rewards successfully!';
    if (pointsToAdd && coinsToAdd) {
      toastMsg = `Acclaimed +${pointsToAdd} Points & +${coinsToAdd} Golden Coins!`;
    } else if (pointsToAdd) {
      toastMsg = `Acclaimed +${pointsToAdd} Points!`;
    } else if (coinsToAdd) {
      toastMsg = `Acclaimed +${coinsToAdd} Golden Coins!`;
    }

    triggerToast({
      id: 'claim-' + letter.id,
      senderId: 'system',
      senderName: letter.sender,
      senderAvatar: letter.senderAvatar,
      type: 'REWARD',
      message: toastMsg,
      timestamp: Date.now(),
      isRead: false
    });

    // Fire window storage event to let layouts know user stats updated
    window.dispatchEvent(new Event('storage'));
  };

  // Open letter
  const handleOpenLetter = (letter: InboxLetter) => {
    setActiveLetter(letter);

    // Mark as read
    if (!letter.isRead) {
      const updatedLetters = letters.map(l => l.id === letter.id ? { ...l, isRead: true } : l);
      setLetters(updatedLetters);
      localStorage.setItem('friends_bd_letters', JSON.stringify(updatedLetters));
    }
  };

  // Manage Request Actions
  // FIX-16: accepting used to only hide the row locally (and the tab was
  // never populated anyway). Accepting a friend request now follows the
  // sender back (POST /users/:id/follow) and marks the invite read on the
  // server; declining just marks it read.
  const handleRequestAction = async (id: string, name: string, approved: boolean) => {
    const req = requests.find(r => r.id === id);
    setRequests(prev => prev.filter(r => r.id !== id));
    try {
      if (approved && req?.senderId && req.senderId !== currentUser?.id) {
        await fetch(`${API_BASE}/users/${req.senderId}/follow`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: '{}',
        });
      }
      if (currentUser?.id) {
        await fetch(`${API_BASE}/notifications/${currentUser.id}/${id}/read`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: '{}',
        });
      }
    } catch (e) { console.warn('Request action error:', e); }
    
    triggerToast({
      id: `req-toast-${id}`,
      senderId: 'system',
      senderName: 'Notification Unit',
      senderAvatar: 'https://picsum.photos/seed/systemnotify/100',
      type: 'SYSTEM',
      message: approved ? `You accepted ${name}'s request!` : `Declined request from ${name}.`,
      timestamp: Date.now(),
      isRead: false
    });
  };

  // ── Messenger layout: derived values (UI only, no new data) ──
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  const unreadLetters = letters.filter((l) => !l.isRead).length;
  const q = listSearch.trim().toLowerCase();
  const filteredConversations = q
    ? conversations.filter((c) => {
        const name = c.isGroup ? (c.groupName || 'Group') : (c.participants[0]?.name || 'Member');
        return name.toLowerCase().includes(q) || (c.lastMessage || '').toLowerCase().includes(q);
      })
    : conversations;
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
                Level {currentUser?.level || 1} • {currentUser?.points || 0} pts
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
                    const online = other ? isUserOnline(other) : false;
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
                          {!conv.isGroup && online && (
                            <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-white rounded-full" />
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
                            {conv.lastMessage}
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
                          <p className="text-sm text-slate-500 truncate mt-0.5">{letter.content}</p>
                          {(letter.pointsReward || letter.coinsReward) && (
                            <span className="inline-flex flex-wrap gap-1.5 mt-1.5">
                              {letter.pointsReward ? (
                                <span className="text-[11px] bg-emerald-500/10 text-emerald-600 font-black px-2 py-0.5 rounded-full border border-emerald-500/20">
                                  🎁 +{letter.pointsReward} Points
                                </span>
                              ) : null}
                              {letter.coinsReward ? (
                                <span className="text-[11px] bg-amber-500/10 text-amber-700 font-black px-2 py-0.5 rounded-full border border-amber-500/20">
                                  👑 +{letter.coinsReward} Coins
                                </span>
                              ) : null}
                              {letter.isClaimed && (
                                <span className="text-[11px] text-emerald-600 font-black">✓ Claimed</span>
                              )}
                            </span>
                          )}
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
              chat={activeChat}
              messages={chatMessages}
              newMessageText={newMessageText}
              setNewMessageText={setNewMessageText}
              isSending={isSending}
              onSend={handleSendMessage}
              onSendText={handleSendText}
              onFullView={() => navigate('/chat')}
              messagesEndRef={messagesEndRef}
              showEmoji={showEmoji}
              setShowEmoji={setShowEmoji}
            />
          ) : activeTab === 'letters' && activeLetter ? (
            <LetterDetailPane
              letter={activeLetter}
              onClose={() => setActiveLetter(null)}
              onClaim={handleClaimReward}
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
                  ? 'Choose a letter from your mailbox to read the full message and claim any enclosed gifts.'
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
            chat={activeChat}
            messages={chatMessages}
            newMessageText={newMessageText}
            setNewMessageText={setNewMessageText}
            isSending={isSending}
            onSend={handleSendMessage}
            onSendText={handleSendText}
            onBack={() => setActiveChat(null)}
            onFullView={() => navigate('/chat')}
            messagesEndRef={messagesEndRef}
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
            onClaim={handleClaimReward}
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
            className="fixed inset-0 z-[70] bg-[#0f2040]/70 backdrop-blur-sm flex flex-col justify-end"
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


