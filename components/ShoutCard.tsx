import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ShoutEntry, User } from '../types';
import { parseMentions, stripBBCode } from '../utils/textUtils';
import { BBCodeParser } from './BBCodeParser';
import Avatar from './Avatar';
import { hasPermission } from '../services/permissions';
import { savedApi, shoutsApi, shoutNotifApi, WhoReactedEntry, sfErr, SHOUT_STYLE_CLASS, SHOUT_STYLE_CSS } from '../services/siteFeatures';
import { getReactionEmoji, countReactions, REACTION_ICON } from '../utils/shoutReactions';
import { SmileyText } from './SmileyText';
import { SmileyPicker } from './SmileyPicker';
import { EliteName } from './EliteIdentity';
import { singleSmileyCode } from '../services/smileyService';
import { triggerToast } from './NotificationToast';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { formatAp } from '../utils/formatNumber';
import { CHATGIRL_AVATAR, isChatgirl } from '../utils/chatgirlAvatar';

const REACTIONS = [
  { type: 'like',  icon: '👍', label: 'Like',  bg: 'from-blue-500 to-blue-600'   },
  { type: 'love',  icon: '❤️', label: 'Love',  bg: 'from-blue-500 to-blue-600'   },
  { type: 'haha',  icon: '😆', label: 'Haha',  bg: 'from-yellow-400 to-amber-500'},
  { type: 'wow',   icon: '😮', label: 'Wow',   bg: 'from-orange-400 to-amber-500'},
  { type: 'sad',   icon: '😢', label: 'Sad',   bg: 'from-sky-400 to-blue-500'    },
  { type: 'fire',  icon: '🔥', label: 'Fire',  bg: 'from-orange-500 to-red-600'  },
];

const PIN_DURATIONS = [
  { label: '1 Min', value: 1 },
  { label: '2 Min', value: 2 },
  { label: '3 Min', value: 3 },
  { label: '5 Min', value: 5 },
  { label: '1 Hour', value: 60 },
  { label: '24 Hours', value: 1440 },
  { label: '7 Days', value: 10080 },
  { label: 'Forever', value: -1 },
];

interface Props {
  shout: ShoutEntry;
  currentUser: User;
  onReact: (id: string, type: string) => void;
  onReply: (id: string, content: string, quote?: string) => void;
  onDelete?: (id: string) => void;
  onPin?: (id: string, minutes?: number) => void;
  onToggleLock?: (id: string) => void;
  onEdit?: (shout: ShoutEntry) => void;
  onSwipeReply?: (shout: ShoutEntry) => void;
  onBoost?: (id: string, boostUntil: number) => void;
  showId?: boolean;
  // Shout notifications: per-shout mute state (fetched once by the parent)
  // and the toggle handler; reply-reaction updates from the server.
  muted?: boolean;
  onToggleMute?: (id: string) => void;
  onReplyReact?: (shoutId: string, replyId: string, reaction: string, reactions?: Record<string, any>) => void;
}

const formatShoutTime = (timestamp: number): string => {
  if (!timestamp) return 'Just now';
  const diff = Date.now() - timestamp;
  if (diff < 30000) {
    return 'Just now';
  }
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

const ShoutCard: React.FC<Props> = ({ shout, currentUser, onReact, onReply, onDelete, onPin, onToggleLock, onEdit, onSwipeReply, onBoost, muted, onToggleMute, onReplyReact }) => {
  const [showReactions, setShowReactions] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showPinMenu, setShowPinMenu] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [showAllReplies, setShowAllReplies] = useState(false);
  const [showReplySmileyPicker, setShowReplySmileyPicker] = useState(false);
  const [replyReactPickerFor, setReplyReactPickerFor] = useState<string | null>(null);
  const [replyReactionsOverride, setReplyReactionsOverride] = useState<Record<string, Record<string, any>>>({});
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isDraggedPast, setIsDraggedPast] = useState(false);
  const [timeLabel, setTimeLabel] = useState(() => formatShoutTime(shout.timestamp));
  const [showReactionsModal, setShowReactionsModal] = useState(false);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  // Who reacted (idea 1): live data from GET /api/shouts/:id/reactions.
  // Null until fetched; the modal falls back to the local userReactions
  // map (with the cached user list) when the endpoint is unreachable.
  const [whoReacted, setWhoReacted] = useState<WhoReactedEntry[] | null>(null);
  const [whoLoading, setWhoLoading] = useState(false);
  // Saved / boost (47 site features) — saved state is checked lazily
  // when the menu first opens, so the feed doesn't fire one request
  // per card on load.
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savedChecked, setSavedChecked] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [boostBusy, setBoostBusy] = useState(false);
  const [reported, setReported] = useState(false);
  const [reportBusy, setReportBusy] = useState(false);
  const isBoosted = !!shout.boostUntil && shout.boostUntil > Date.now();

  // WALLET AUDIT M11 (2026-12-10): the Report button rendered with
  // no onClick at all — clicking did nothing. It now files a real
  // report via POST /api/reports (server/routes/reports.js), which
  // queues it into the mod queue for review.
  const handleReport = async () => {
    if (reported || reportBusy) return;
    setReportBusy(true);
    try {
      const res = await fetch(`${API_BASE}/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          targetId: shout.id,
          targetType: 'shout',
          targetName: (shout as any).userName || (shout as any).username || '',
          reason: 'Reported from shout',
          details: typeof shout.content === 'string' ? shout.content.slice(0, 500) : '',
        }),
      });
      if (!res.ok) throw new Error('Report failed');
      setReported(true);
      triggerToast({ id: 'report-' + Date.now(), senderId: 'system', senderName: 'Moderation', senderAvatar: '', type: 'SYSTEM', message: '🚩 Shout reported — a moderator will review it.', timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'report-fail-' + Date.now(), senderId: 'system', senderName: 'Moderation', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setReportBusy(false);
      setShowMenu(false);
    }
  };

  const checkSaved = async () => {
    if (savedChecked) return;
    setSavedChecked(true);
    try {
      const mine = await savedApi.mine();
      const found = (Array.isArray(mine) ? mine : []).find(s => s.kind === 'shout' && s.targetId === shout.id);
      if (found) setSavedId(found.id);
    } catch { /* saved state is best-effort; the menu still works */ }
  };

  const toggleSave = async () => {
    setSaveBusy(true);
    try {
      if (savedId) {
        await savedApi.unsave(savedId);
        setSavedId(null);
      } else {
        const res = await savedApi.save('shout', shout.id);
        setSavedId(res.saved?.id || 'saved');
        triggerToast({ id: 'save-' + Date.now(), senderId: 'system', senderName: 'Saved', senderAvatar: '', type: 'SYSTEM', message: '🔖 Shout saved — find it in Saved Posts.', timestamp: Date.now(), isRead: false } as any);
      }
    } catch (e: any) {
      triggerToast({ id: 'save-fail-' + Date.now(), senderId: 'system', senderName: 'Saved', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setSaveBusy(false);
      setShowMenu(false);
    }
  };

  // Boost choice: 50 golden or 100 AP per 6h (Gold Tick pays half,
  // server-side). Toast shows the actual paid amount + new balance
  // from the server response; session balances are synced from it.
  const handleBoost = async (payWith: 'goldenCoins' | 'ap') => {
    setBoostBusy(true);
    try {
      const res: any = await shoutsApi.boost(shout.id, 6, payWith);
      const until = res?.boostUntil || Date.now() + 6 * 3600 * 1000;
      onBoost?.(shout.id, until);
      if (res && typeof res === 'object') {
        try {
          const s = JSON.parse(localStorage.getItem('user_session') || '{}');
          if (typeof res.goldenCoins === 'number') s.goldenCoins = res.goldenCoins;
          if (typeof res.ap === 'number') s.ap = res.ap;
          if (typeof res.balance_ap === 'number') s.balance_ap = res.balance_ap;
          localStorage.setItem('user_session', JSON.stringify(s));
          window.dispatchEvent(new Event('storage'));
        } catch { /* session sync is best-effort */ }
      }
      const paidLabel = res?.payWith === 'ap' ? 'AP' : 'golden';
      const paidNote = typeof res?.paid === 'number'
        ? ` Paid ${res.paid} ${paidLabel}${res?.discountApplied ? ' (Gold Tick 50% off)' : ''}.${typeof res?.balance === 'number' ? ` Balance: ${paidLabel === 'AP' ? formatAp(res.balance) : res.balance} ${paidLabel}.` : ''}`
        : '';
      triggerToast({ id: 'boost-' + Date.now(), senderId: 'system', senderName: 'Boost', senderAvatar: '', type: 'SYSTEM', message: `🚀 Shout boosted for 6 hours — it pins to the top of the feed!${paidNote}`, timestamp: Date.now(), isRead: false } as any);
    } catch (e: any) {
      triggerToast({ id: 'boost-fail-' + Date.now(), senderId: 'system', senderName: 'Boost', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setBoostBusy(false);
      setShowMenu(false);
    }
  };
  const menuRef = useRef<HTMLDivElement>(null);
  const reactionsRef = useRef<HTMLDivElement>(null);

  const isOwner = currentUser.id === shout.userId;
  // Power Checklist (services/permissions.ts): admins hold every power;
  // a moderator holds only the ticked keys. Edit stays owner-or-admin
  // (the server only lets owners/admins change shout content).
  const isSuperAdmin = currentUser.role === 'admin';
  const canDeleteShout = isSuperAdmin || hasPermission(currentUser, 'shout.delete');
  const canPinShout = isSuperAdmin || hasPermission(currentUser, 'shout.pin');
  // userReactions entries are plain strings on legacy rows and
  // {reaction, at} objects on new rows — always normalise via the helper.
  const myReaction = getReactionEmoji(shout.userReactions?.[currentUser.id]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
        setShowPinMenu(false);
      }
      if (reactionsRef.current && !reactionsRef.current.contains(e.target as Node)) {
        setShowReactions(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setTimeLabel(formatShoutTime(shout.timestamp));
    }, 10000);
    return () => clearInterval(interval);
  }, [shout.timestamp]);

  useEffect(() => {
    if (showReactionsModal) {
      try {
        const saved = localStorage.getItem('friends_bd_users');
        if (saved) setAllUsers(JSON.parse(saved));
      } catch (e) {}
      // Live who-reacted list; on failure whoReacted stays null and the
      // modal falls back to the local userReactions map below.
      setWhoLoading(true);
      shoutNotifApi.whoReacted(shout.id)
        .then(list => { if (Array.isArray(list)) setWhoReacted(list); })
        .catch(() => {})
        .finally(() => setWhoLoading(false));
    } else {
      setWhoReacted(null);
    }
  }, [showReactionsModal, shout.id]);

  // Modal a11y (2026-12-06): Escape closes, body scroll locks while open.
  useEffect(() => {
    if (!showReactionsModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowReactionsModal(false); };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [showReactionsModal]);

  // Reply draft autosave (idea 14): restore when the reply composer
  // opens, save debounced (~300ms) while typing, clear on send.
  const replyDraftKey = `shout_reply_draft:${shout.id}`;
  useEffect(() => {
    if (!showReplies) return;
    try {
      const draft = localStorage.getItem(replyDraftKey);
      if (draft) setReplyText(draft);
    } catch (e) {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showReplies]);

  const handleReplyTextChange = (value: string) => {
    setReplyText(value);
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      try {
        if (value.trim()) localStorage.setItem(replyDraftKey, value);
        else localStorage.removeItem(replyDraftKey);
      } catch (e) {}
    }, 300);
  };

  // Toggle a reaction on a reply (idea 3): only after res.ok does the
  // parent state update with the server's reactions map — never a fake
  // success. Without a parent handler, keep the server map locally.
  const handleReplyReact = async (replyId: string, type: string) => {
    setReplyReactPickerFor(null);
    try {
      const res = await shoutNotifApi.reactToReply(shout.id, replyId, type);
      if (res?.reactions) {
        if (onReplyReact) onReplyReact(shout.id, replyId, type, res.reactions);
        else setReplyReactionsOverride(prev => ({ ...prev, [replyId]: res.reactions }));
      }
    } catch (e: any) {
      triggerToast({ id: 'reply-react-fail-' + Date.now(), senderId: 'system', senderName: 'Reactions', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    }
  };

  const reactionCounts = countReactions(shout.userReactions);

  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite shout style: a gold border + crown, rendered ONLY when the
  // server stored eliteStyle AND the author is STILL active Elite
  // (isPremium is live-enriched on every feed read). A lapsed Elite
  // member's old gold shouts render as normal shouts.
  const isEliteStyle = shout.eliteStyle === true && shout.isPremium === true;

  const totalReactions = Object.values(reactionCounts).reduce((a, b) => a + b, 0);

  const handleSendReply = () => {
    if (!replyText.trim()) return;
    // Quote reply (idea 10): the parent shout travels with the reply.
    onReply(shout.id, replyText, shout.content.slice(0, 120));
    try { localStorage.removeItem(replyDraftKey); } catch (e) {}
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    setReplyText('');
    setShowReplySmileyPicker(false);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`relative rounded-[1.75rem] overflow-visible ${showMenu || showPinMenu ? 'z-50' : 'z-0'} ${shout.isPinned
        ? 'ring-2 ring-amber-400/40 shadow-xl shadow-amber-900/20'
        : isEliteStyle
          ? 'ring-2 ring-amber-400/70 shadow-xl shadow-amber-500/25'
          : 'shadow-lg shadow-black/20'}`}>
      {/* Pinned badge */}
      {shout.isPinned && (
        <div className="absolute -top-3 -right-2 z-20 bg-gradient-to-r from-amber-400 to-orange-500 text-white text-sm font-black uppercase tracking-widest px-3 py-1.5 rounded-full shadow-lg shadow-amber-500/30 flex flex-wrap items-center gap-1">
          📌 Pinned
        </div>
      )}

      {/* Elite shout-style badge — gold border + crown (Phase 4) */}
      {isEliteStyle && !shout.isPinned && (
        <div className="absolute -top-3 -right-2 z-20 bg-gradient-to-r from-amber-400 to-yellow-500 text-amber-950 text-sm font-black uppercase tracking-widest px-3 py-1.5 rounded-full shadow-lg shadow-amber-500/30 flex flex-wrap items-center gap-1">
          👑 Elite
        </div>
      )}
      {isEliteStyle && shout.isPinned && (
        <div className="absolute -top-3 left-3 z-20 bg-gradient-to-r from-amber-400 to-yellow-500 text-amber-950 text-sm font-black uppercase tracking-widest px-3 py-1.5 rounded-full shadow-lg shadow-amber-500/30 flex flex-wrap items-center gap-1">
          👑 Elite
        </div>
      )}

      {/* Boost badge — live while boostUntil is in the future */}
      {isBoosted && (
        <div className="absolute -top-3 left-3 z-20 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-black uppercase tracking-widest px-3 py-1.5 rounded-full shadow-lg shadow-blue-900/30 flex flex-wrap items-center gap-1">
          🚀 Boosted
        </div>
      )}

      {/* Swipe Reply Background Indicator */}
      {onSwipeReply && (
        <div className="absolute inset-y-0 left-0 pl-6 flex items-center justify-start pointer-events-none z-0">
          <motion.div
            animate={{
              scale: isDraggedPast ? 1.25 : 0.95,
              opacity: isDraggedPast ? 1 : 0.4,
              backgroundColor: isDraggedPast ? 'rgba(37, 99, 235, 0.4)' : 'rgba(37, 99, 235, 0.1)',
            }}
            transition={{ type: 'spring', stiffness: 300, damping: 20 }}
            className="w-10 h-10 rounded-full border border-blue-500/30 flex items-center justify-center text-blue-400 text-sm"
          >
            ↩️
          </motion.div>
        </div>
      )}

      <motion.div
        drag={onSwipeReply ? "x" : false}
        dragDirectionLock
        dragConstraints={{ left: 0, right: 100 }}
        dragElastic={{ left: 0, right: 0.5 }}
        onDrag={(event, info) => {
          if (info.offset.x > 60) {
            if (!isDraggedPast) setIsDraggedPast(true);
          } else {
            if (isDraggedPast) setIsDraggedPast(false);
          }
        }}
        onDragEnd={(event, info) => {
          setIsDraggedPast(false);
          if (info.offset.x > 60 && onSwipeReply) {
            onSwipeReply(shout);
          }
        }}
        className={`rounded-[1.75rem] border overflow-visible relative z-10 ${SHOUT_STYLE_CLASS(shout.shoutStyle)} ${shout.isPinned
          ? 'bg-gradient-to-br from-amber-50 to-white border-amber-300'
          : isEliteStyle
            ? 'bg-gradient-to-br from-amber-50 via-yellow-50/60 to-white border-amber-400'
            : 'bg-white border-blue-100'}`}
        style={{ x: 0 }}
      >
        {/* Shout-style CSS (owned cosmetics from the Profile Shop) */}
        <style>{SHOUT_STYLE_CSS}</style>

        {/* CARD HEADER */}
        <div className="flex flex-nowrap items-start justify-between gap-2 p-4 pb-0">
          {/* Avatar stays beside the name on one row (never above it):
              nowrap + shrinkable name block, badges wrap inside it. */}
          <div className="flex flex-nowrap items-center gap-3 min-w-0 flex-1">
            <Link to={`/profile/${shout.username}`} className="shrink-0">
              <div className="relative">
                <Avatar src={isChatgirl(shout.userId, shout.username) ? CHATGIRL_AVATAR : shout.avatar} name={shout.user} className="w-11 h-11 rounded-xl object-cover border-2 border-blue-100 shrink-0" />
                {/* Presence indicator (2026-12-13): real server presence —
                    green online, grey offline (same colours as Members).
                    Anonymous shouts show NO dot (authorOnline null), so
                    presence can never leak the hidden author. */}
                {shout.authorOnline !== null && !shout.isAnonymous && shout.userId !== 'anonymous' && (
                  <div
                    title={shout.authorPresence === 'idle' ? 'Idle' : shout.authorOnline ? 'Online' : 'Offline'}
                    className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 border-2 border-white rounded-full ${shout.authorPresence === 'idle' ? 'bg-amber-400' : shout.authorOnline ? 'bg-emerald-500' : 'bg-red-500'}`}
                  />
                )}
              </div>
            </Link>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                <Link to={`/profile/${shout.username}`} className="text-sm font-black text-slate-900 hover:text-blue-600 transition-colors">
                  {/* Elite Tools (Phase 2): animated nickname + crown for
                      active Elite authors (server-enriched isPremium). */}
                  <EliteName user={{ isPremium: shout.isPremium, verifiedTick: shout.authorVerifiedTick, activeCosmetics: { nameColor: shout.nameColor } }} name={shout.user} showBadge className="text-sm font-black" />
                </Link>
                {(shout.userId === 'bot_chatgirl' || shout.username === 'chatgirl' || shout.userId === 1) && (
                  <span className="text-[10px] sm:text-sm bg-blue-500/20 text-blue-700 px-1.5 py-0.5 rounded-full font-black uppercase tracking-wider sm:tracking-widest border border-blue-500/30 whitespace-nowrap">🤖 Bot</span>
                )}
                {/* Special Day auto-wish (2026-12-16): server-set flag on
                    the FriendsBD official auto shout only. */}
                {shout.isOfficial && (
                  <span className="text-[10px] sm:text-sm bg-[#006a4e]/10 text-[#006a4e] px-1.5 py-0.5 rounded-full font-black uppercase tracking-wider sm:tracking-widest border border-[#006a4e]/30 whitespace-nowrap">🇧🇩 Official</span>
                )}
                {shout.isQuiz && <span className="text-sm bg-blue-500/20 text-blue-700 px-1.5 py-0.5 rounded-full font-black uppercase tracking-widest">❓ Quiz</span>}
                {shout.isClosed && <span className="text-sm bg-blue-400/20 text-blue-700 px-1.5 py-0.5 rounded-full font-black uppercase tracking-widest">{shout.isQuiz ? 'Comments Hidden' : 'Locked'}</span>}
              </div>
              <p className="text-sm text-slate-600 font-bold mt-0.5">
                {timeLabel}
                {shout.pinExpiry && <span className="text-amber-600 ml-2">· Expires {new Date(shout.pinExpiry).toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' })}</span>}
              </p>
            </div>
          </div>

          {/* Options Menu */}
          <div className="relative z-50 shrink-0" ref={menuRef}>
            <button onClick={() => { if (!showMenu) checkSaved(); setShowMenu(!showMenu); setShowPinMenu(false); }}
              className="w-8 h-8 flex items-center justify-center rounded-xl bg-blue-50 hover:bg-blue-100 text-slate-500 hover:text-blue-700 active:scale-90 transition-all">
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                <circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/>
              </svg>
            </button>

            <AnimatePresence>
              {showMenu && (
                <motion.div initial={{ opacity: 0, scale: 0.9, y: -5 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: -5 }}
                  className="absolute top-10 right-0 w-48 bg-white border border-blue-100 rounded-2xl shadow-2xl p-2 z-[60]">
                  {(isOwner || isSuperAdmin) && (
                    <button onClick={() => { onEdit?.(shout); setShowMenu(false); }}
                      className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-slate-600 hover:bg-blue-100 hover:text-blue-700 rounded-xl transition-all flex flex-wrap items-center gap-3">
                      ✏️ Edit Shout
                    </button>
                  )}
                  {/* Save / Boost (47 site features) */}
                  <button onClick={toggleSave} disabled={saveBusy}
                    className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-slate-600 hover:bg-blue-100 hover:text-blue-700 rounded-xl transition-all flex flex-wrap items-center gap-3 disabled:opacity-50">
                    {savedId ? '🔖 Saved — tap to remove' : '🔖 Save Shout'}
                  </button>
                  {isOwner && !isBoosted && (
                    <>
                      <button onClick={() => handleBoost('goldenCoins')} disabled={boostBusy}
                        className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-blue-700 hover:bg-blue-100 rounded-xl transition-all flex flex-wrap items-center gap-3 disabled:opacity-50">
                        🚀 Boost · {currentUser.verifiedTick === 'gold' ? 25 : 50} golden / 6h
                      </button>
                      <button onClick={() => handleBoost('ap')} disabled={boostBusy}
                        className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-emerald-700 hover:bg-emerald-50 rounded-xl transition-all flex flex-wrap items-center gap-3 disabled:opacity-50">
                        ⚡ Boost · {currentUser.verifiedTick === 'gold' ? 50 : 100} AP / 6h
                      </button>
                    </>
                  )}
                  {canPinShout && (
                    <>
                      <div className="relative">
                        <button onClick={() => shout.isPinned ? (onPin?.(shout.id), setShowMenu(false)) : setShowPinMenu(!showPinMenu)}
                          className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase rounded-xl transition-all flex items-center justify-between text-amber-400/70 hover:bg-amber-400/10 hover:text-amber-400">
                          <span className="flex flex-wrap items-center gap-3">📌 {shout.isPinned ? 'Unpin' : 'Pin Shout'}</span>
                          {!shout.isPinned && <span className="text-slate-500">›</span>}
                        </button>
                        <AnimatePresence>
                          {showPinMenu && (
                            <motion.div initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }}
                              className="absolute right-full top-0 mr-2 w-36 bg-white border border-blue-100 rounded-xl shadow-2xl p-1.5 z-50">
                              {PIN_DURATIONS.map(d => (
                                <button key={d.label} onClick={() => { onPin?.(shout.id, d.value); setShowPinMenu(false); setShowMenu(false); }}
                                  className="w-full text-left px-3 py-2 text-sm font-black uppercase text-slate-500 hover:bg-blue-100 hover:text-blue-700 rounded-lg transition-all">
                                  {d.label}
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                      <button onClick={() => { onToggleLock?.(shout.id); setShowMenu(false); }}
                        className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-slate-600 hover:bg-orange-400/10 hover:text-orange-400 rounded-xl transition-all flex flex-wrap items-center gap-3">
                        {shout.isClosed ? '🔓 Open Comments' : '🔒 Hide/Close Comments'}
                      </button>
                    </>
                  )}
                  {/* Mute notifications (idea 6) — other people's shouts only;
                      muting your own shout's notifications is meaningless. */}
                  {!isOwner && onToggleMute && (
                    <button onClick={() => { onToggleMute(shout.id); setShowMenu(false); }}
                      className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-slate-600 hover:bg-blue-100 hover:text-blue-700 rounded-xl transition-all flex flex-wrap items-center gap-3">
                      {muted ? '🔔 Unmute notifications' : '🔕 Mute notifications'}
                    </button>
                  )}
                  {(isOwner || canDeleteShout) && (
                    <button onClick={() => { onDelete?.(shout.id); setShowMenu(false); }}
                      className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-rose-400/70 hover:bg-rose-400/10 hover:text-rose-400 rounded-xl transition-all flex flex-wrap items-center gap-3">
                      🗑️ Delete
                    </button>
                  )}
                  {!isOwner && !canDeleteShout && !canPinShout && (
                    <button onClick={handleReport} disabled={reported || reportBusy}
                      className="w-full text-left px-3 py-2.5 text-xs sm:text-sm font-black uppercase text-blue-600 hover:bg-blue-400/10 hover:text-blue-700 rounded-xl transition-all flex flex-wrap items-center gap-3 disabled:opacity-50">
                      {reported ? '✓ Reported' : '🚩 Report'}
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* CONTENT */}
        <div className="px-4 py-3">
          <div className="text-sm leading-relaxed font-medium text-[#0f172a] bbcode-render">
            {/* Design A: only the profile-pic auto-shout frames its photo;
                every other [img] shout keeps the full-width render. */}
            <BBCodeParser rawText={shout.content} profilePicFrame={shout.content?.includes('Updated their profile picture')} />
          </div>
        </div>

        {/* REACTION PILLS */}
        {totalReactions > 0 && (
          <div 
            onClick={() => setShowReactionsModal(true)} 
            className="px-4 pb-2 flex flex-wrap gap-1.5 cursor-pointer hover:opacity-80 transition-opacity"
            title="View who reacted"
          >
            {Object.entries(reactionCounts).map(([type, count]) => (
              <div key={type} className="flex flex-wrap items-center gap-1 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-full">
                <span className="text-sm">{REACTIONS.find(r => r.type === type)?.icon || '👍'}</span>
                <span className="text-sm font-black text-slate-500">{count}</span>
              </div>
            ))}
          </div>
        )}

        {/* ACTION BAR */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-blue-100">

          {/* React Button */}
          <div className="relative" ref={reactionsRef}>
            <button
              onClick={() => !shout.isClosed && setShowReactions(!showReactions)}
              disabled={shout.isClosed}
              className={`flex flex-wrap items-center gap-2 px-4 py-2 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all active:scale-95 ${
                myReaction
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-900/30'
                  : 'bg-blue-50 text-slate-500 hover:bg-blue-100 hover:text-blue-700'
              } ${shout.isClosed ? 'opacity-30 cursor-not-allowed' : ''}`}>
              <span>{myReaction ? REACTIONS.find(r => r.type === myReaction)?.icon : '👍'}</span>
              <span>{myReaction || 'React'}</span>
            </button>

            <AnimatePresence>
              {showReactions && !shout.isClosed && (
                <motion.div initial={{ opacity: 0, y: 8, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.9 }}
                  className="absolute bottom-full left-0 mb-2 flex flex-wrap gap-1 p-2 bg-white border border-blue-100 rounded-2xl shadow-2xl z-[60]">
                  {REACTIONS.map(r => (
                    <button key={r.type} onClick={() => { onReact(shout.id, r.type); setShowReactions(false); }}
                      title={r.label}
                      className={`w-9 h-9 flex items-center justify-center rounded-xl transition-all hover:scale-125 active:scale-90 ${myReaction === r.type ? `bg-gradient-to-br ${r.bg}` : 'hover:bg-blue-100'}`}>
                      <span className="text-lg">{r.icon}</span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Reply Toggle */}
          <button 
            onClick={() => setShowReplies(!showReplies)}
            className={`flex flex-wrap items-center gap-2 px-4 py-2 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-wider transition-all active:scale-95 ${
              shout.isClosed 
                ? 'bg-blue-500/10 text-blue-700 border border-blue-500/20 hover:bg-blue-500/20'
                : showReplies 
                  ? 'bg-blue-100 text-blue-700'
                  : 'bg-blue-50 text-slate-500 hover:bg-blue-100 hover:text-blue-700'
            }`}
          >
            <span>{shout.isClosed ? '🔒' : '💬'}</span>
            <span>{shout.isClosed ? `Quiz Mode (${shout.replies?.length || 0})` : shout.replies?.length || 0}</span>
          </button>
        </div>

        {/* REPLIES */}
        <AnimatePresence>
          {showReplies && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              className="border-t border-blue-100 overflow-hidden">
              <div className="p-4 space-y-3">
                {/* Quiz/Hidden Comments Banner */}
                {shout.isClosed && (
                  <div className="text-center py-2 px-3 text-sm font-black text-blue-700 uppercase tracking-widest bg-blue-500/5 rounded-xl border border-blue-500/10">
                    {isSuperAdmin 
                      ? '🔒 Quiz/Private Mode Active (Showing all replies to Admins)' 
                      : '🔒 Quiz Active: Your answers are hidden from other members.'}
                  </div>
                )}

                {/* Existing replies — reply thread (idea 11): collapse
                    after the first 3 with a "View all N replies" expander. */}
                {(() => {
                  const visibleReplies = [...(shout.replies || [])]
                    .filter(reply => !shout.isClosed || isSuperAdmin || reply.userId === currentUser.id)
                    .sort((a, b) => b.timestamp - a.timestamp);
                  const shownReplies = showAllReplies ? visibleReplies : visibleReplies.slice(0, 3);

                  return visibleReplies.length > 0 ? (
                    <div>
                      <div className="space-y-2 max-h-96 overflow-y-auto">
                        {shownReplies.map(reply => {
                          const replyReactions = replyReactionsOverride[reply.id] ?? reply.reactions ?? {};
                          const replyCounts = countReactions(replyReactions as any);
                          const replyTotal = Object.values(replyCounts).reduce((a, b) => a + b, 0);
                          const myReplyReaction = getReactionEmoji((replyReactions as any)?.[currentUser.id]);
                          const stickerCode = singleSmileyCode(reply.content || '');
                          return (
                            <div key={reply.id} className="flex flex-wrap items-start gap-2.5">
                              <div className="relative shrink-0 mt-0.5">
                                <Avatar src={reply.userAvatar} name={reply.userName} className="w-7 h-7 rounded-lg object-cover border border-blue-100" />
                                {reply.authorOnline !== null && reply.userId !== 'anonymous' && (
                                  <div
                                    title={reply.authorPresence === 'idle' ? 'Idle' : reply.authorOnline ? 'Online' : 'Offline'}
                                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 border-2 border-white rounded-full ${reply.authorPresence === 'idle' ? 'bg-amber-400' : reply.authorOnline ? 'bg-emerald-500' : 'bg-red-500'}`}
                                  />
                                )}
                              </div>
                              <div className="flex-1 bg-blue-50 rounded-2xl px-3 py-2 min-w-0">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-0.5">
                                  <Link
                                    to={`/profile/${reply.username}`}
                                    className="text-xs sm:text-sm font-black text-blue-700 hover:text-blue-800 transition-colors"
                                  >
                                    {/* Elite Tools (Phase 2): crown for active
                                        Elite repliers (server-enriched). */}
                                    <EliteName user={{ isPremium: reply.isPremium, verifiedTick: reply.authorVerifiedTick, activeCosmetics: { nameColor: reply.nameColor } }} name={reply.userName} showBadge className="text-xs sm:text-sm font-black" />
                                  </Link>
                                  <span className="text-sm text-slate-600 font-bold font-mono">
                                    {new Date(reply.timestamp).toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                  </span>
                                </div>
                                {/* Quote reply (idea 10): context line above the reply. */}
                                {reply.quote && (
                                  <p className="text-xs text-slate-500 border-l-2 border-blue-300 pl-2 mb-1 italic truncate">
                                    Replying to: {stripBBCode(reply.quote)}
                                  </p>
                                )}
                                {/* Smiley sticker reply (idea 12): a reply that is a
                                    single :code: renders big (110px) like Big Sticker
                                    mode; everything else renders through BBCodeParser,
                                    which already expands inline :code: smileys. */}
                                {stickerCode ? (
                                  <SmileyText text={reply.content} big />
                                ) : (
                                  <div className="text-sm leading-snug text-[#0f172a] bbcode-render">
                                    <BBCodeParser rawText={reply.content} />
                                  </div>
                                )}
                                {/* Reply reactions (idea 3): counts + picker. */}
                                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                  {Object.entries(replyCounts).map(([type, count]) => (
                                    <span key={type} className="flex flex-wrap items-center gap-0.5 bg-white border border-blue-100 px-1.5 py-0.5 rounded-full text-xs font-black text-slate-500">
                                      <span>{REACTION_ICON[type] || '👍'}</span>
                                      <span>{count}</span>
                                    </span>
                                  ))}
                                  <div className="relative">
                                    <button
                                      onClick={() => setReplyReactPickerFor(replyReactPickerFor === reply.id ? null : reply.id)}
                                      title="React to this reply"
                                      className={`text-xs font-black px-2 py-0.5 rounded-full border transition-all active:scale-90 ${myReplyReaction ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-blue-100 hover:bg-blue-100'}`}
                                    >
                                      {myReplyReaction ? REACTION_ICON[myReplyReaction] || '👍' : '👍 React'}
                                    </button>
                                    {replyReactPickerFor === reply.id && (
                                      <div className="absolute bottom-full left-0 mb-1 flex flex-wrap gap-1 p-1.5 bg-white border border-blue-100 rounded-2xl shadow-2xl z-50">
                                        {REACTIONS.map(r => (
                                          <button key={r.type} onClick={() => handleReplyReact(reply.id, r.type)} title={r.label}
                                            className={`w-8 h-8 flex items-center justify-center rounded-xl transition-all hover:scale-125 active:scale-90 ${myReplyReaction === r.type ? `bg-gradient-to-br ${r.bg}` : 'hover:bg-blue-100'}`}>
                                            <span className="text-base">{r.icon}</span>
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {visibleReplies.length > 3 && (
                        <button
                          onClick={() => setShowAllReplies(v => !v)}
                          className="mt-2 text-xs font-black uppercase tracking-widest text-blue-600 hover:text-blue-800 transition-colors"
                        >
                          {showAllReplies ? 'Show less' : `View all ${visibleReplies.length} replies`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-center text-xs sm:text-sm text-slate-500 font-bold uppercase tracking-widest py-2">
                      {shout.isClosed && !isSuperAdmin ? 'Your answers will appear here' : 'No replies yet'}
                    </p>
                  );
                })()}

                {/* Quote of the parent shout above the reply composer (idea 10). */}
                <div className="bg-white border border-blue-100 rounded-xl px-3 py-2">
                  <p className="text-xs text-slate-500 truncate">
                    <span className="font-black text-blue-600">↩️ Replying to {shout.user}:</span>{' '}
                    {stripBBCode(shout.content).slice(0, 120)}
                  </p>
                </div>

                {/* Reply input */}
                <div className="flex flex-wrap items-center gap-2 bg-blue-50 border border-blue-100 rounded-2xl px-3 focus-within:border-blue-500/40 transition-colors">
                  <Avatar src={currentUser.avatar} fallbackSrc={currentUser.avatarThumb} fallbackSrcs={currentUser.avatarCandidates} name={currentUser.name} gender={currentUser.gender} className="w-7 h-7 rounded-lg object-cover border border-blue-100 shrink-0" />
                  <input value={replyText} onChange={e => handleReplyTextChange(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendReply(); } }}
                    placeholder={shout.isClosed ? "Write your answer..." : "Write a reply..."}
                    className="flex-1 bg-transparent border-none text-sm text-slate-800 placeholder-slate-400 py-3 outline-none font-medium" />
                  {/* Smiley picker (idea 12): inserts :code: into the reply. */}
                  <button onClick={() => setShowReplySmileyPicker(v => !v)} title="Smiley picker"
                    className={`w-8 h-8 shrink-0 rounded-xl flex items-center justify-center text-base active:scale-90 transition-all ${showReplySmileyPicker ? 'bg-[#2563eb] text-white' : 'bg-white hover:bg-blue-100'}`}>
                    😊
                  </button>
                  <button onClick={handleSendReply} disabled={!replyText.trim()}
                    className="w-10 h-10 bg-blue-600 disabled:opacity-30 text-white rounded-xl flex items-center justify-center active:scale-90 transition-all shrink-0">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                    </svg>
                  </button>
                </div>
                {showReplySmileyPicker && (
                  <SmileyPicker
                    onInsert={(code) => handleReplyTextChange(replyText + `:${code}: `)}
                    onSendSticker={(code) => { handleReplyTextChange(`:${code}:`); }}
                    onClose={() => setShowReplySmileyPicker(false)}
                  />
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* REACTIONS DETAIL MODAL — portaled to document.body (2026-12-06):
          the card root is `relative` + z-0 (a stacking context) and
          framer-motion transforms it, so a `fixed` modal rendered inside
          the card was capped at the card's z-index and later sibling
          cards painted OVER it (live bug: rows cut off mid-way). */}
      {createPortal(
        <AnimatePresence>
          {showReactionsModal && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowReactionsModal(false)}
                className="fixed inset-0 bg-black/85 z-[300] backdrop-blur-sm"
              />
            {/* Centering wrapper (2026-12-13): framer-motion animates
                `transform` (scale/y) on the modal, which overrides
                Tailwind's -translate-x/y-1/2 centering — the modal's
                top-left corner landed at viewport center, pushed
                bottom-right and half cut off on mobile. Flex-center
                the modal inside a fixed wrapper instead; the wrapper
                is pointer-events-none so backdrop taps still close. */}
            <div className="fixed inset-0 z-[301] flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="pointer-events-auto bg-white border border-blue-500/20 rounded-[2rem] shadow-2xl p-4 sm:p-6 w-full max-w-sm max-h-[70vh] overflow-y-auto font-inter text-slate-900"
            >
              <div className="flex items-center justify-between pb-4 border-b border-blue-100 mb-4">
                <h3 className="text-sm font-black uppercase tracking-wider text-blue-700">👍 Reactions ({totalReactions})</h3>
                <button
                  onClick={() => setShowReactionsModal(false)}
                  className="text-slate-500 hover:text-blue-700 bg-blue-50 w-6 h-6 rounded-full flex items-center justify-center transition-all text-sm"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-2">
                {whoLoading && !whoReacted && (
                  <p className="text-center text-xs font-black text-slate-500 uppercase tracking-widest py-4">Loading reactions…</p>
                )}
                {/* Live list from GET /api/shouts/:id/reactions when it
                    loaded; otherwise the local userReactions map. */}
                {(whoReacted || []).map((entry) => {
                  const reactIcon = REACTION_ICON[entry.reaction] || '👍';
                  return (
                    <div key={entry.userId} className="flex items-center justify-between p-2.5 bg-blue-50 rounded-2xl hover:bg-blue-100 transition-colors">
                      <Link
                        to={`/profile/${entry.username}`}
                        onClick={() => setShowReactionsModal(false)}
                        className="flex flex-wrap items-center gap-3 min-w-0"
                      >
                        <Avatar src={entry.avatar} name={entry.name} gender={entry.gender} className="w-9 h-9 rounded-xl object-cover border border-blue-100 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-black text-slate-900 truncate"><EliteName user={{ isPremium: entry.isPremium, activeCosmetics: { nameColor: entry.nameColor } }} name={entry.name} showBadge className="text-sm font-black" /></p>
                          <p className="text-sm text-blue-600 font-bold">@{entry.username}</p>
                        </div>
                      </Link>
                      <span className="text-xl bg-blue-50 w-8 h-8 rounded-full flex items-center justify-center border border-blue-100 shadow-md">
                        {reactIcon}
                      </span>
                    </div>
                  );
                })}
                {!whoReacted && !whoLoading && Object.entries(shout.userReactions || {}).map(([userId, entry]) => {
                  const u = allUsers.find(x => x.id === userId) || {
                    id: userId,
                    name: 'User',
                    username: 'user_' + userId.substring(0, 4),
                    avatar: ''
                  };
                  const type = getReactionEmoji(entry);
                  const reactIcon = REACTION_ICON[type || ''] || '👍';
                  return (
                    <div key={userId} className="flex items-center justify-between p-2.5 bg-blue-50 rounded-2xl hover:bg-blue-100 transition-colors">
                      <Link
                        to={`/profile/${u.username}`}
                        onClick={() => setShowReactionsModal(false)}
                        className="flex flex-wrap items-center gap-3 min-w-0"
                      >
                        <Avatar src={u.avatar} name={u.name} gender={u.gender} className="w-9 h-9 rounded-xl object-cover border border-blue-100 shrink-0" />
                        <div className="min-w-0">
                          {/* Elite Tools (Phase 2): crown for active Elite
                              reactors, from the cached user record (an
                              unknown id counts as non-Elite). */}
                          <p className="text-sm font-black text-slate-900 truncate"><EliteName user={allUsers.find(x => x.id === userId) ?? null} name={u.name} showBadge className="text-sm font-black" /></p>
                          <p className="text-sm text-blue-600 font-bold">@{u.username}</p>
                        </div>
                      </Link>
                      <span className="text-xl bg-blue-50 w-8 h-8 rounded-full flex items-center justify-center border border-blue-100 shadow-md">
                        {reactIcon}
                      </span>
                    </div>
                  );
                })}
              </div>
            </motion.div>
            </div>
          </>
        )}
        </AnimatePresence>,
        document.body
      )}
    </motion.div>
  );
};

export default ShoutCard;

