import { stripBBCode } from '../utils/textUtils';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ShoutEntry, ShoutReply, User } from '../types';
import ShoutCard from '../components/ShoutCard';
import TopReactedShoutCard from '../components/TopReactedShoutCard';
import { mongoService, API_BASE, getAuthHeaders } from '../services/mongoService';
import { getSocket } from '../services/socketService';
import { getReactionEmoji } from '../utils/shoutReactions';
import {
  mergePendingReplies, prunePendingReplies, PendingReplies,
  toggleReaction, applyServerReactions,
  buildOptimisticReply, appendReply, removeReply,
} from '../utils/shoutFeedSync';
import { shoutNotifApi } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';
import { apTransactionService } from '../services/apTransactionService';
import { useLoadTimeout } from '../utils/loadTimeout';
import { SmileyPicker, SmileySuggest } from '../components/SmileyPicker';
import { extractSmileyCodes, recordUsage } from '../services/smileyService';
import { clampPage, pageWindow } from '../utils/shoutPaging';

// ── Shouts page (redesigned 2026-12-01, PR: Shouts redesign) ───────────────
// ALL functions from the previous version are kept — nothing was removed:
//   • Composer: post a shout, edit your own shout, reply-to a shout
//     (with @mention link), Normal / Quiz shout type (admin & moderator
//     only; a quiz shout is pinned + closed for 3 minutes), quick emojis,
//     live character count, lockdown disables posting.
//   • Feed: live sync via mongoService.listenShouts, pinned shouts first,
//     highlight a shout via ?id=, auto-cleanup of expired pins every 5s.
//   • Shout actions (in ShoutCard): 6 reactions + reaction pills & modal,
//     replies (hidden in quiz mode except for admins/own answers), swipe
//     right to reply, three-dot menu (Edit / Pin with durations /
//     Lock-Open comments / Delete / Report), delete logs an admin entry and
//     subtracts AP, pin requires admin/moderator/premium.
//   • Filters: All / My Shouts / Pinned — plus NEW: Quiz filter and search.
// NEW in this redesign:
//   • Search box — searches shout text, author name and @username.
//   • Quiz filter tab — shows quiz shouts only.
//   • Live "new shouts" pill — listenShouts already pushes new shouts
//     live; when new ones arrive while you are scrolled down, a pill
//     appears ("N new shouts") and scrolls you back to the top.
//   • New look: clean white header card (navy title, blue eyebrow, LIVE
//     pill, stats row with dividers), polished composer, sticky
//     search + filter bar. ShoutCard itself is UNCHANGED — its dark
//     content text (#0f172a) and menu-above-card behaviour (z-50 lift,
//     fixed in PR #5) are kept exactly as they were.

const QUICK_EMOJIS = ['🔥', '💯', '🇧🇩', '🏏', '😂', '❤️', '👀', '✨'];

type FilterId = 'all' | 'mine' | 'pinned' | 'quiz';

const ShoutHistory: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightedId = searchParams.get('id');
  // Paging (2026-12-23): page 1 = latest 50 shouts, every following
  // page = 10, all older shouts reachable. Page lives in the URL
  // (?page=N) so refresh/back/share keep the place.
  const page = clampPage(searchParams.get('page'));

  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [activeUser, setActiveUser] = useState<User | null>(null);
  // FIX-03: the header total comes from the server (GET /shouts/count),
  // not from shouts.length — the list endpoint is capped at the latest
  // 50, so the list length is not a total. `shoutsLoaded` is false
  // until the first poll returns: before that the page must show a
  // loading state, never "0 Shouts / No shouts here yet" — a slow or
  // cold backend made the page report 0 while Home showed 6.
  const [totalShouts, setTotalShouts] = useState<number | null>(null);
  const [shoutsLoaded, setShoutsLoaded] = useState(false);
  // FIX-21: `shoutsLoaded` only flips when the poller first fires. If the
  // backend hangs, "Loading shouts…" stayed forever. After 5s show a
  // retry instead; the poller keeps running, so a late response still
  // fills the feed and clears this.
  const loadTimedOut = useLoadTimeout(!shoutsLoaded);
  const [filter, setFilter] = useState<FilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  // Server paging meta for the CURRENT filter/search (total counts the
  // same match as the list — blocked authors excluded server-side).
  const [pageTotal, setPageTotal] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageOffset, setPageOffset] = useState(0);
  const [filterCounts, setFilterCounts] = useState<{ all: number; mine: number; pinned: number; quiz: number } | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const fetchSeqRef = useRef(0);
  const pageRef = useRef(page); pageRef.current = page;
  const filterRef = useRef(filter); filterRef.current = filter;
  const queryRef = useRef(debouncedQuery); queryRef.current = debouncedQuery;
  const [shoutText, setShoutText] = useState('');
  const [showSmileyPicker, setShowSmileyPicker] = useState(false);
  const [editingShout, setEditingShout] = useState<ShoutEntry | null>(null);
  const [replyingTo, setReplyingTo] = useState<ShoutEntry | null>(null);
  const [shoutType, setShoutType] = useState<'normal' | 'quiz'>('normal');
  const [isLockdown, setIsLockdown] = useState(false);
  // Per-shout mute (idea 6): fetched once, passed down to ShoutCard.
  const [mutedShouts, setMutedShouts] = useState<string[]>([]);
  const [newShoutsCount, setNewShoutsCount] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const shoutsRef = useRef<ShoutEntry[]>([]);
  shoutsRef.current = shouts;
  const prevShoutCountRef = useRef(0);
  // Pending replies (2026-12-06 live fix): optimistic replies the server
  // has not echoed yet. The 3s poll replaces state with server truth,
  // so without this an in-flight reply (Render cold start ~21–30s)
  // vanished at the next poll and only reappeared after a refresh.
  const pendingRepliesRef = useRef<PendingReplies>({});

  useEffect(() => {
    // Load active user session
    const savedSession = localStorage.getItem('user_session');
    if (savedSession) {
      try {
        setActiveUser(JSON.parse(savedSession));
      } catch (e) {
        console.error(e);
      }
    }

    // Load lockdown state
    setIsLockdown(localStorage.getItem('friends_bd_lockdown') === 'true');

    // Live socket updates (same as Home): server-confirmed reacts and
    // reply saves land immediately instead of waiting for the next poll.
    const socket = getSocket();
    if (socket) {
      socket.on('shout:updated', (s: ShoutEntry) => {
        const merged = mergePendingReplies([s], pendingRepliesRef.current)[0];
        pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, [s]);
        setShouts(prev => {
          const i = prev.findIndex(x => x.id === s.id);
          if (i >= 0) { const c = [...prev]; c[i] = merged; return c; }
          // A brand-new shout only joins the list on page 1 / All / no
          // search — on older pages it would break the page contents.
          if (pageRef.current === 1 && filterRef.current === 'all' && !queryRef.current) {
            return [merged, ...prev].slice(0, 50);
          }
          return prev;
        });
      });
      socket.on('shout:reacted', (data: { id: string; userReactions: any }) => {
        setShouts(prev => applyServerReactions(prev, data.id, data.userReactions));
      });
    }

    // Authoritative total (same count Home/Admin use). Refreshed on
    // mount and whenever the list size changes (a post/delete anywhere
    // moves every page by the same 1).
    mongoService.getShoutCount().then(setTotalShouts).catch(() => {});

    // Muted shouts (idea 6) — once on mount; mute state lives server-side.
    shoutNotifApi.mutedMine().then(ids => { if (Array.isArray(ids)) setMutedShouts(ids); }).catch(() => {});

    // Auto cleanup expired pins and comments locking every 5 seconds
    const cleanupInterval = setInterval(() => {
      const now = Date.now();
      shoutsRef.current.forEach(async (shout) => {
        if (shout.pinExpiry && shout.pinExpiry < now) {
          if (shout.isPinned || shout.isClosed) {
            try {
              const cleanedShout = JSON.parse(JSON.stringify({
                ...shout,
                isPinned: false,
                isClosed: false,
                pinExpiry: null
              }));
              await mongoService.addShout(cleanedShout);
            } catch (e) {
              console.warn('Failed to auto-cleanup shout:', e);
            }
          }
        }
      });
    }, 5000);

    return () => {
      if (socket) { socket.off('shout:updated'); socket.off('shout:reacted'); }
      clearInterval(cleanupInterval);
    };
  }, []);

  // Debounce search so typing does not fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const goPage = (n: number) => {
    const next = new URLSearchParams(searchParams);
    next.delete('id');
    if (n <= 1) next.delete('page'); else next.set('page', String(n));
    setSearchParams(next);
  };

  // Paged fetch: page/filter/search/retry. A sequence guard drops
  // stale responses so fast page taps never render an older page.
  useEffect(() => {
    const seq = ++fetchSeqRef.current;
    setPageLoading(true);
    mongoService.getShoutsPage(page, filter, debouncedQuery)
      .then(data => {
        if (fetchSeqRef.current !== seq) return;
        const merged = mergePendingReplies(data.shouts, pendingRepliesRef.current);
        pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, data.shouts);
        setShouts(merged);
        setPageTotal(data.total);
        setPageCount(Math.max(1, data.totalPages));
        setPageOffset(data.offset);
        if (data.counts) setFilterCounts(data.counts);
        setShoutsLoaded(true);
        setPageError(false);
        if (data.page && data.page !== page) goPage(data.page);
      })
      .catch(() => { if (fetchSeqRef.current === seq) { setPageError(true); setShoutsLoaded(true); } })
      .finally(() => { if (fetchSeqRef.current === seq) setPageLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, filter, debouncedQuery, reloadTick]);

  // Live poll ONLY on page 1 / All / no search (the old 3s feed).
  // Older pages stay put while reading; new shouts wait on page 1.
  useEffect(() => {
    if (page !== 1 || filter !== 'all' || debouncedQuery) return;
    const iv = setInterval(() => {
      const seq = ++fetchSeqRef.current;
      mongoService.getShoutsPage(1, 'all', '')
        .then(data => {
          if (fetchSeqRef.current !== seq) return;
          const merged = mergePendingReplies(data.shouts, pendingRepliesRef.current);
          pendingRepliesRef.current = prunePendingReplies(pendingRepliesRef.current, data.shouts);
          setShouts(merged);
          setPageTotal(data.total);
          setPageCount(Math.max(1, data.totalPages));
          setPageOffset(data.offset);
          if (data.counts) setFilterCounts(data.counts);
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(iv);
  }, [page, filter, debouncedQuery]);

  // Scroll to top on page change (not on first mount / highlight jump).
  const firstPageRef = useRef(true);
  useEffect(() => {
    if (firstPageRef.current) { firstPageRef.current = false; return; }
    if (!highlightedId) window.scrollTo({ top: 0, behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // FIX-03: keep the server total in step when the list grows/shrinks
  // (someone else posting or deleting while this page is open).
  useEffect(() => {
    if (!shoutsLoaded) return;
    mongoService.getShoutCount().then(setTotalShouts).catch(() => {});
  }, [shouts.length, shoutsLoaded]);

  // "New shouts" pill: when the live feed grows while the user is
  // scrolled down, show a pill instead of yanking the page to the top.
  useEffect(() => {
    const prev = prevShoutCountRef.current;
    prevShoutCountRef.current = shouts.length;
    if (pageRef.current === 1 && shouts.length > prev && prev > 0 && window.scrollY > 240) {
      setNewShoutsCount(c => c + (shouts.length - prev));
    }
  }, [shouts.length]);

  useEffect(() => {
    // Clear the pill once the user scrolls back to the top.
    const onScroll = () => {
      if (window.scrollY < 120) setNewShoutsCount(0);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    // Auto-scroll to highlighted shout if present
    if (highlightedId && shouts.length > 0) {
      setTimeout(() => {
        const el = document.getElementById(`shout-${highlightedId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 500);
    }
  }, [highlightedId, shouts]);

  // Returns the newest shout's post promise when watchFirst is set, so the
  // composer can roll back a word-filter block; otherwise every post stays
  // fire-and-forget (reactions/replies/edits must never surface unhandled
  // rejections from a list re-post).
  const saveShouts = (newShouts: ShoutEntry[], watchFirst = false) => {
    setShouts(newShouts);
    localStorage.setItem('friends_bd_shouts', JSON.stringify(newShouts));
    const posts = newShouts.map(sh => {
      const cleanSh = JSON.parse(JSON.stringify(sh));
      return mongoService.addShout(cleanSh);
    });
    if (watchFirst) return posts[0];
    posts.forEach(p => p.catch(() => {}));
    return Promise.resolve();
  };

  const handleAddShout = () => {
    if (!shoutText.trim() || isLockdown) return;
    if (editingShout) {
      const updated = shouts.map(s =>
        s.id === editingShout.id ? { ...s, content: shoutText, time: 'Edited' } : s
      );
      saveShouts(updated);
      setEditingShout(null);
      triggerToast({
        id: 'shout-edited-' + Date.now(),
        senderId: 'system',
        senderName: 'FriendsBD',
        senderAvatar: activeUser.avatar,
        type: 'SYSTEM',
        message: '✏️ Shout updated successfully!',
        timestamp: Date.now(),
        isRead: false
      });
    } else {
      const counter = parseInt(localStorage.getItem('shout_id_counter') || '100') + 1;
      const targetUsername = replyingTo
        ? (replyingTo.username || replyingTo.user.toLowerCase().replace(/\s+/g, ''))
        : '';

      const contentWithReply = replyingTo
        ? `@${targetUsername} [Reply to #${replyingTo.displayId}](/shouts?id=${replyingTo.id}) ${shoutText}`
        : shoutText;

      const isQuiz = shoutType === 'quiz';
      const newShout: ShoutEntry = {
        id: Date.now().toString(),
        displayId: counter,
        user: activeUser.name,
        username: activeUser.username || activeUser.name.toLowerCase().replace(/\s+/g, ''),
        userId: activeUser.id,
        avatar: activeUser.avatar,
        content: contentWithReply,
        time: 'Just now',
        timestamp: Date.now(),
        userReactions: {},
        replies: [],
        isPremium: !!activeUser.isPremium,
        isPinned: isQuiz ? true : false,
        isClosed: isQuiz ? true : false,
        pinExpiry: isQuiz ? Date.now() + 3 * 60 * 1000 : undefined,
        isQuiz: isQuiz
      };
      if (page !== 1) goPage(1);
      // The live toast only fires once the server accepted the shout; on a
      // word-filter block the optimistic shout is rolled back instead.
      saveShouts([newShout, ...shouts], true)
        .then(() => {
          triggerToast({
            id: 'shout-ok-' + Date.now(),
            senderId: 'system',
            senderName: 'FriendsBD',
            senderAvatar: activeUser.avatar,
            type: 'SYSTEM',
            message: '🚀 Your shout is live!',
            timestamp: Date.now(),
            isRead: false
          });
        })
        .catch((e: any) => {
          if (String(e?.message || '').includes('blocked-word')) {
            const kept = shouts.filter(s => s.id !== newShout.id);
            setShouts(kept);
            localStorage.setItem('friends_bd_shouts', JSON.stringify(kept));
            triggerToast({
              id: 'shout-blocked-' + Date.now(),
              senderId: 'system',
              senderName: 'FriendsBD',
              senderAvatar: activeUser.avatar,
              type: 'SYSTEM',
              message: '🚫 Your shout was blocked by the word filter.',
              timestamp: Date.now(),
              isRead: false
            });
          }
        });
      setShoutType('normal');
      localStorage.setItem('shout_id_counter', counter.toString());

      apTransactionService.adjustUserAP(activeUser.id, 'SHOUT_POSTED', newShout.id).catch(e => console.warn('AP Add Failed:', e));

      mongoService.addActivity({
        id: 'act_' + Date.now(),
        time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
        username: activeUser.username || activeUser.name,
        msg: 'Posted a shout.',
        timestamp: Date.now(),
        link: '/shouts'
      });

      // The server sends the REPLY notification for reply-to shouts now
      // (client-side sends were removed — they duplicated the server's).
      // Mentions stay client-side: new-shout @mentions are not
      // server-handled.
      import('../services/notificationService').then(({ notificationService }) => {
        notificationService.handleMentions(
          contentWithReply,
          { id: activeUser.id, name: activeUser.name, avatar: activeUser.avatar },
          '/shouts',
          `shout`
        );
      }).catch(err => console.warn('Mentions trigger error:', err));

      setReplyingTo(null);
    }
    // Record smiley usage for Trending (fire-and-forget).
    void recordUsage(extractSmileyCodes(shoutText));
    setShoutText('');
  };

  // Reaction (2026-12-06 live fix): this used to only update local state
  // via saveShouts, which re-POSTs the whole shout — but the server's
  // POST allow-list deliberately excludes `userReactions` ("managed by
  // PATCH /:id/react"), so the reaction was never persisted and the 3s
  // poll wiped it within seconds. It now goes through PATCH /:id/react
  // (same flow as Home): optimistic toggle, server confirm, rollback.
  // The server sends the REACTION notification now — the client-side
  // send that lived here was removed (it duplicated the server's).
  const handleReact = async (id: string, type: string) => {
    if (isLockdown || !activeUser) return;
    const shout = shoutsRef.current.find(s => s.id === id);
    if (!shout) return;
    const prevReactions = shout.userReactions || {};
    const { reactions: optimisticReactions } = toggleReaction(
      prevReactions, activeUser.id, type, getReactionEmoji(prevReactions[activeUser.id])
    );
    setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: optimisticReactions } : s));
    try {
      const res = await fetch(`${API_BASE}/shouts/${id}/react`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ reaction: type }),
      });
      if (res.ok) {
        const data = await res.json();
        setShouts(prev => applyServerReactions(prev, id, data.userReactions));
      } else {
        setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: prevReactions } : s));
      }
    } catch (err) {
      setShouts(prev => prev.map(s => s.id === id ? { ...s, userReactions: prevReactions } : s));
      console.warn('Reaction failed:', err);
    }
  };

  // Per-shout mute toggle (idea 6): state only changes after res.ok.
  const handleToggleMute = async (id: string) => {
    const isMuted = mutedShouts.includes(id);
    try {
      if (isMuted) await shoutNotifApi.unmute(id);
      else await shoutNotifApi.mute(id);
      setMutedShouts(prev => isMuted ? prev.filter(x => x !== id) : [...prev, id]);
    } catch (e) {
      console.warn('Mute toggle failed:', e);
    }
  };

  // Reply-reaction state update (idea 3): ShoutCard already called the
  // endpoint and only invokes this after res.ok, with the server map.
  const handleReplyReact = (shoutId: string, replyId: string, _reaction: string, reactions?: Record<string, any>) => {
    if (!reactions) return;
    setShouts(prev => prev.map(s => s.id === shoutId
      ? { ...s, replies: (s.replies || []).map(r => r.id === replyId ? { ...r, reactions } : r) }
      : s));
  };

  // Reply (2026-12-06 live fix): the optimistic reply used to vanish at
  // the next 3s poll whenever its POST was still in flight (Render cold
  // start) — it only reappeared after a manual refresh. The reply is
  // now tracked as pending and merged back into every poll/socket
  // update until the server echoes it, and the save is a single-shout
  // POST whose failure rolls the reply back with the real reason
  // (instead of the old whole-list fire-and-forget re-POST).
  // The server sends the REPLY notification and handles @mentions in
  // replies now — the client-side sends that lived here were removed
  // (they duplicated the server's).
  const handleReply = async (id: string, content: string, quote?: string) => {
    if (isLockdown || !activeUser) return;
    const shout = shoutsRef.current.find(s => s.id === id);
    if (!shout) return;
    const reply: ShoutReply = buildOptimisticReply(activeUser, content, quote);
    pendingRepliesRef.current = {
      ...pendingRepliesRef.current,
      [id]: [...(pendingRepliesRef.current[id] || []), reply],
    };
    const updated = { ...shout, replies: [...(shout.replies || []), reply] };
    setShouts(prev => appendReply(prev, id, reply));
    try {
      const res = await fetch(`${API_BASE}/shouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(JSON.parse(JSON.stringify(updated))),
      });
      if (!res.ok) {
        let msg = '';
        try { msg = (await res.json())?.error || ''; } catch (_) {}
        throw new Error(msg || `Reply failed (${res.status})`);
      }
      // Server echo (poll or shout:updated socket) prunes the pending entry.
    } catch (e: any) {
      pendingRepliesRef.current = {
        ...pendingRepliesRef.current,
        [id]: (pendingRepliesRef.current[id] || []).filter(r => r.id !== reply.id),
      };
      setShouts(prev => removeReply(prev, id, reply.id));
      const msg = String(e?.message || '');
      triggerToast({
        id: 'reply-fail-' + Date.now(),
        senderId: 'system', senderName: 'FriendsBD', senderAvatar: activeUser.avatar, type: 'SYSTEM',
        message: msg.includes('blocked-word')
          ? '🚫 Your reply was blocked by the word filter.'
          : msg.includes('Only the shout author')
            ? '🚫 You cannot reply to this shout.'
            : '❌ Reply failed — please try again.',
        timestamp: Date.now(), isRead: false,
      });
    }
  };

  const handlePin = (id: string, minutes?: number) => {
    if (!['admin','moderator'].includes(activeUser.role || '') && !activeUser.isPremium) return;
    saveShouts(shouts.map(s => {
      if (s.id !== id) return s;
      const pinning = !s.isPinned;
      return { ...s, isPinned: pinning, pinExpiry: pinning && minutes && minutes !== -1 ? Date.now() + minutes * 60000 : undefined };
    }));
  };

  const handleToggleLock = (id: string) => {
    saveShouts(shouts.map(s => s.id === id ? { ...s, isClosed: !s.isClosed } : s));
  };

  const handleDelete = (id: string) => {
    const shoutToDelete = shouts.find(x => x.id === id);
    if (shoutToDelete) {
      const preview = (shoutToDelete.content || '').replace(/\[.*?\]/g, '').trim().substring(0, 80);
      mongoService.addAdminLog({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        action: 'SHOUT_DELETED',
        targetId: id,
        targetType: 'shout',
        deletedBy: activeUser.id,
        deletedByName: activeUser.name,
        details: `"${preview}" by @${shoutToDelete.username}`,
        timestamp: Date.now()
      }).catch(e => console.warn('Failed to log deletion:', e));

      // AP delete-reversal (2026-12-11): the server deducts the shout's
      // recorded +0.3 from the AUTHOR on DELETE. The old code called
      // adjustUserAP here, which always deducted from the CALLER — so an
      // admin deleting someone else's shout from Shout History lost 0.3
      // AP themselves while the author kept it. No client deduction now.
    }
    mongoService.deleteShout(id);
    const remaining = shouts.filter(x => x.id !== id);
    setShouts(remaining);
    if (remaining.length === 0 && page > 1) goPage(page - 1);
    else setReloadTick(t => t + 1);
  };

  const handleEdit = (shout: ShoutEntry) => {
    setEditingShout(shout);
    setShoutText(shout.content);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBoost = (id: string, boostUntil: number) => {
    setShouts(prev => prev.map(x => x.id === id ? { ...x, boostUntil } : x));
  };

  const jumpToTop = () => {
    setNewShoutsCount(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // ── Counts, search & filters ─────────────────────────────────────────────
  const pinnedCount = filterCounts?.pinned ?? shouts.filter(s => s.isPinned).length;
  const quizCount = filterCounts?.quiz ?? shouts.filter(s => s.isQuiz).length;
  const myCount = filterCounts?.mine ?? (activeUser ? shouts.filter(s => s.userId === activeUser.id).length : 0);

  // Filter + search are applied server-side across ALL shouts (not
  // just this page); here we only keep pinned-first display order.
  const query = debouncedQuery.toLowerCase();
  const filtered = [...shouts]
    .sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return b.timestamp - a.timestamp;
    });

  const FILTERS: { id: FilterId; label: string; icon: string; count: number }[] = [
    // FIX-03: the All tab shows the server total, like the header.
    { id: 'all', label: 'All Shouts', icon: '📢', count: filterCounts?.all ?? totalShouts ?? shouts.length },
    { id: 'mine', label: 'My Shouts', icon: '👤', count: myCount },
    { id: 'pinned', label: 'Pinned', icon: '📌', count: pinnedCount },
    { id: 'quiz', label: 'Quiz', icon: '❓', count: quizCount },
  ];

  if (!activeUser) return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden">
      <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-4 sm:pb-24 font-inter text-slate-900 overflow-x-hidden">
      <div className="mx-auto flex w-full max-w-[1232px] flex-col gap-4 px-4 pt-4 sm:pt-6 lg:px-0">

        {/* ── New header: clean white card (replaces the navy gradient hero) ── */}
        <header className="bg-white border border-[#cfe0f5] rounded-3xl p-5 sm:p-6 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <button
                onClick={() => navigate('/home')}
                aria-label="Back to home"
                className="p-2.5 bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#cfe0f5] rounded-full active:scale-90 transition-all shrink-0"
              >
                <svg width="20" height="20" className="w-5 h-5 text-[#1e3a8a]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
              </button>
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#2563eb]">FriendsBD · Live feed</p>
                <h1 className="text-xl sm:text-3xl font-black text-[#1e3a8a] leading-tight">Shouts</h1>
                <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
                  Say it out loud — the whole community is listening.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => navigate('/saved')}
                className="bg-blue-600 text-white text-[11px] font-black uppercase tracking-widest px-3 py-1.5 rounded-full hover:bg-blue-700 transition-all">
                🔖 Saved
              </button>
              <span className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-black uppercase tracking-widest px-3 py-1.5 rounded-full">
                <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                Live
              </span>
            </div>
          </div>

          {/* Stats row with dividers */}
          <div className="flex items-stretch divide-x divide-[#cfe0f5] mt-5 pt-4 border-t border-[#cfe0f5]">
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#1e3a8a] tabular-nums">{shoutsLoaded ? (totalShouts ?? shouts.length) : '—'}</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Shouts</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-amber-600 tabular-nums">{pinnedCount}</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Pinned</p>
            </div>
            <div className="flex-1 text-center px-2">
              <p className="text-lg sm:text-xl font-black text-[#2563eb] tabular-nums">{myCount}</p>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">My shouts</p>
            </div>
          </div>
        </header>

        {/* Most loved shout this week — moved from Home (2026-12-23).
            Same component/data/actions, now on the History page. */}
        {page === 1 && <TopReactedShoutCard
          currentUser={activeUser}
          onReact={handleReact}
          onReply={handleReply}
          onDelete={handleDelete}
          onPin={handlePin}
          onToggleLock={handleToggleLock}
          onEdit={handleEdit}
          onSwipeReply={setReplyingTo}
          onBoost={handleBoost}
          mutedIds={mutedShouts}
          onToggleMute={handleToggleMute}
          onReplyReact={handleReplyReact}
        />}

        {/* ── Composer ── */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className={`bg-white border rounded-3xl overflow-hidden shadow-sm transition-colors ${
            editingShout ? 'border-amber-400' : 'border-[#cfe0f5] focus-within:border-[#2563eb]/40'
          }`}
        >
          {editingShout && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-widest text-amber-600">✏️ Editing shout</span>
              <button
                onClick={() => { setEditingShout(null); setShoutText(''); }}
                className="text-xs font-black text-slate-500 hover:text-slate-900 uppercase tracking-widest"
              >
                Cancel
              </button>
            </div>
          )}

          {replyingTo && (
            <div className="bg-[#eff6ff] border-b border-[#cfe0f5] px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-xs font-black uppercase tracking-widest text-[#2563eb]">↩️ Replying to @{replyingTo.username || replyingTo.user.toLowerCase().replace(/\s+/g, '')}</span>
                <p className="text-xs text-slate-500 truncate mt-0.5">{stripBBCode(replyingTo.content)}</p>
              </div>
              <button
                onClick={() => setReplyingTo(null)}
                className="text-xs font-black text-slate-500 hover:text-slate-900 bg-white border border-[#cfe0f5] w-6 h-6 rounded-full flex items-center justify-center transition-all shrink-0"
              >
                ✕
              </button>
            </div>
          )}

          <div className="flex items-center gap-3 px-4 pt-4">
            <img src={activeUser.avatar} className="w-10 h-10 rounded-2xl object-cover border-2 border-[#cfe0f5] shrink-0" alt="" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-black text-slate-900 truncate">{activeUser.name}</p>
              <p className="text-xs text-slate-500 font-bold">Broadcasting to the community</p>
            </div>
            <span className="text-xs font-bold text-slate-500 font-mono tabular-nums shrink-0">{shoutText.length} chars</span>
          </div>

          {['admin', 'moderator'].includes(activeUser.role || '') && (
            <div className="flex gap-2 px-4 pt-3">
              <button
                type="button"
                onClick={() => setShoutType('normal')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                  shoutType === 'normal'
                    ? 'bg-[#2563eb] text-white shadow-md shadow-blue-900/20'
                    : 'bg-[#eff6ff] text-slate-500 hover:text-slate-900'
                }`}
              >
                📢 Normal Shout
              </button>
              <button
                type="button"
                onClick={() => setShoutType('quiz')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                  shoutType === 'quiz'
                    ? 'bg-rose-600 text-white shadow-md shadow-rose-900/20'
                    : 'bg-[#eff6ff] text-slate-500 hover:text-slate-900'
                }`}
              >
                ❓ Quiz Shout (3m Lock)
              </button>
            </div>
          )}

          <div className="px-4 pt-2 pb-3">
            <textarea
              ref={textareaRef}
              value={shoutText}
              onChange={e => setShoutText(e.target.value)}
              disabled={isLockdown}
              placeholder={isLockdown ? '🔒 Posting is locked by administration' : 'What is on your mind? Shout it out!'}
              rows={3}
              className="w-full bg-transparent border-none text-sm text-[#0f172a] placeholder-slate-400 outline-none resize-none font-medium leading-relaxed"
            />
            <SmileySuggest beforeCaret={shoutText} onPick={(code) => setShoutText(prev => prev + `:${code}: `)} />
          </div>

          {showSmileyPicker && (
            <div className="px-4 pb-3">
              <SmileyPicker onInsert={(code) => setShoutText(prev => prev + `:${code}: `)} onClose={() => setShowSmileyPicker(false)} />
            </div>
          )}

          <div className="flex items-center justify-between gap-3 px-4 pb-4 border-t border-[#cfe0f5] pt-3">
            <div className="flex gap-1 flex-wrap">
              <button
                onClick={() => !isLockdown && setShowSmileyPicker(v => !v)}
                disabled={isLockdown}
                title="Smiley picker"
                className={`w-8 h-8 min-w-8 aspect-square shrink-0 rounded-xl flex items-center justify-center text-base active:scale-90 transition-all disabled:opacity-30 ${showSmileyPicker ? 'bg-[#2563eb] text-white' : 'bg-[#eff6ff] hover:bg-[#dbeafe]'}`}
              >
                😊
              </button>
              {QUICK_EMOJIS.map(e => (
                <button
                  key={e}
                  onClick={() => !isLockdown && setShoutText(prev => prev + e)}
                  disabled={isLockdown}
                  className="w-8 h-8 min-w-8 aspect-square shrink-0 rounded-xl bg-[#eff6ff] hover:bg-[#dbeafe] flex items-center justify-center text-sm active:scale-90 transition-all disabled:opacity-30"
                >
                  {e}
                </button>
              ))}
            </div>
            <button
              onClick={handleAddShout}
              disabled={!shoutText.trim() || isLockdown}
              className="flex items-center gap-2 bg-[#2563eb] hover:bg-blue-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-black text-sm uppercase tracking-wider px-5 py-2.5 rounded-2xl shadow-lg shadow-blue-900/30 active:scale-95 transition-all shrink-0"
            >
              <svg width="16" height="16" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
              </svg>
              {editingShout ? 'Update' : 'Shout'}
            </button>
          </div>
        </motion.div>

        {/* ── Sticky search + filter bar ── */}
        <div className="sticky top-0 z-40 bg-[#f0f7ff]/85 backdrop-blur-xl py-2 -mx-1 px-1">
          <div className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm p-2 space-y-2">
            <div className="flex items-center gap-2 px-3 py-1.5">
              <svg width="16" height="16" className="w-4 h-4 text-slate-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); if (page !== 1) goPage(1); }}
                placeholder="Search shouts, people…"
                className="w-full bg-transparent border-none text-sm text-slate-900 placeholder-slate-400 outline-none font-medium py-1"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="text-slate-500 hover:text-slate-900 text-sm font-black shrink-0">✕</button>
              )}
            </div>
            <div className="flex gap-1.5 overflow-x-auto">
              {FILTERS.map(f => (
                <button
                  key={f.id}
                  onClick={() => { setFilter(f.id); if (page !== 1) goPage(1); }}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-2xl text-xs font-black uppercase tracking-wider transition-all whitespace-nowrap shrink-0 ${
                    filter === f.id
                      ? 'bg-[#2563eb] text-white shadow-md shadow-blue-600/25'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-[#eff6ff]'
                  }`}
                >
                  <span>{f.icon}</span>
                  <span>{f.label}</span>
                  {' '}
                  <span className={`text-[11px] font-black ml-1 px-2 py-0.5 rounded-full tabular-nums ${filter === f.id ? 'bg-white/25 text-white' : 'bg-[#eff6ff] text-[#2563eb]'}`}>
                    {f.count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── New shouts pill ── */}
        <AnimatePresence>
          {newShoutsCount > 0 && (
            <motion.button
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              onClick={jumpToTop}
              className="self-center bg-[#1e3a8a] text-white text-xs font-black uppercase tracking-wider px-4 py-2.5 rounded-full shadow-xl shadow-blue-900/30 active:scale-95 transition-all"
            >
              ↑ {newShoutsCount} new {newShoutsCount === 1 ? 'shout' : 'shouts'} — tap to view
            </motion.button>
          )}
        </AnimatePresence>

        {pageLoading && shoutsLoaded && (
          <p className="text-center text-xs font-black uppercase tracking-widest text-[#2563eb]">Loading page {page}…</p>
        )}
        {pageError && (
          <div className="bg-white border border-rose-200 rounded-3xl p-4 text-center shadow-sm">
            <p className="text-sm font-black text-rose-600">Could not load shouts.</p>
            <button onClick={() => setReloadTick(t => t + 1)} className="mt-3 min-h-[44px] px-5 rounded-2xl bg-[#2563eb] text-white text-xs font-black uppercase tracking-wider active:scale-95 transition-all">Retry</button>
          </div>
        )}

        {/* ── Feed ── */}
        <div className="space-y-4" ref={scrollContainerRef}>
          <AnimatePresence mode="popLayout">
            {!shoutsLoaded ? (
              // FIX-03: loading state — never show the "No shouts here
              // yet" empty state before the first fetch resolves.
              // FIX-21: never a permanent spinner either — retry after 5s.
              <motion.div
                key="shouts-loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="py-8 sm:py-16 text-center bg-white rounded-3xl border border-[#cfe0f5] shadow-sm"
              >
                {loadTimedOut ? (
                  <>
                    <span className="text-3xl block mb-2">⏱️</span>
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest">Shouts are taking too long to load</p>
                    <button onClick={() => window.location.reload()} className="mt-4 bg-blue-600 text-white font-bold text-sm px-6 py-3 rounded-xl hover:bg-blue-500">Retry</button>
                  </>
                ) : (
                  <>
                    <div className="w-10 h-10 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
                    <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-4">Loading shouts…</p>
                  </>
                )}
              </motion.div>
            ) : filtered.length > 0 ? (
              filtered.map(s => (
                <div
                  key={s.id}
                  id={`shout-${s.id}`}
                  className={`transition-all duration-300 ${
                    highlightedId === s.id ? 'ring-4 ring-blue-500/30 rounded-[2rem]' : ''
                  }`}
                >
                  <ShoutCard
                    shout={s}
                    currentUser={activeUser}
                    onReact={handleReact}
                    onReply={handleReply}
                    onDelete={handleDelete}
                    onPin={handlePin}
                    onToggleLock={handleToggleLock}
                    onEdit={handleEdit}
                    onSwipeReply={setReplyingTo}
                    showId={false}
                    muted={mutedShouts.includes(s.id)}
                    onToggleMute={handleToggleMute}
                    onReplyReact={handleReplyReact}
                  />
                </div>
              ))
            ) : (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="py-8 sm:py-16 text-center bg-white rounded-3xl border border-[#cfe0f5] shadow-sm"
              >
                <div className="text-5xl mb-4">{query ? '🔍' : '📜'}</div>
                <p className="text-sm font-black text-slate-500 uppercase tracking-widest">
                  {query ? 'No shouts match your search' : 'No shouts here yet'}
                </p>
                <p className="text-xs text-slate-500 font-bold mt-1">
                  {query ? `Nothing found for "${searchQuery.trim()}" — try another word` : 'Try changing your filter, or be the first to shout!'}
                </p>
                {(query || filter !== 'all') && (
                  <button
                    onClick={() => { setSearchQuery(''); setFilter('all'); if (page !== 1) goPage(1); }}
                    className="mt-4 px-4 py-2 rounded-2xl bg-[#2563eb] text-white text-xs font-black uppercase tracking-wider shadow-md shadow-blue-900/20 active:scale-95 transition-all"
                  >
                    Clear search & filters
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <p className="text-center text-[11px] font-bold uppercase tracking-widest text-slate-500">
          {pageTotal > 0
            ? `Showing ${pageOffset + 1}–${pageOffset + filtered.length} of ${pageTotal} shouts · Page ${page} of ${pageCount}`
            : 'No shouts'}
          {page === 1 && filter === 'all' && !query ? ' · Updates live' : ''}
        </p>

        {/* ── Pager: page 1 = 50 shouts, later pages = 10 ── */}
        {pageCount > 1 && (
          <nav aria-label="Shout history pages" className="flex items-center gap-1.5 overflow-x-auto pb-2 px-0.5">
            <button
              onClick={() => goPage(page - 1)} disabled={page <= 1 || pageLoading}
              className="min-h-[44px] shrink-0 px-4 rounded-2xl bg-white border border-[#cfe0f5] text-xs font-black uppercase tracking-wider text-[#1e3a8a] disabled:opacity-30 active:scale-95 transition-all"
            >← Prev</button>
            {pageWindow(page, pageCount).map((n, i) => n === '…' ? (
              <span key={`gap-${i}`} className="shrink-0 px-1 text-slate-400 font-black">…</span>
            ) : (
              <button
                key={n} onClick={() => goPage(n)} disabled={pageLoading}
                aria-current={n === page ? 'page' : undefined}
                className={`min-h-[44px] min-w-[44px] shrink-0 px-2 rounded-2xl text-sm font-black tabular-nums active:scale-95 transition-all ${
                  n === page ? 'bg-[#2563eb] text-white shadow-md shadow-blue-600/25' : 'bg-white border border-[#cfe0f5] text-[#1e3a8a]'
                }`}
              >{n}</button>
            ))}
            <button
              onClick={() => goPage(page + 1)} disabled={page >= pageCount || pageLoading}
              className="min-h-[44px] shrink-0 px-4 rounded-2xl bg-white border border-[#cfe0f5] text-xs font-black uppercase tracking-wider text-[#1e3a8a] disabled:opacity-30 active:scale-95 transition-all"
            >Next →</button>
          </nav>
        )}
      </div>
    </div>
  );
};

export default ShoutHistory;
