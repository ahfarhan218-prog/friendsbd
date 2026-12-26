
import React, { useState, useEffect, useRef } from 'react';
import { Outlet, useNavigate, useLocation, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, SiteNotification } from '../types';
import { PageWrapper } from './PageWrapper';
import { VerifiedTick } from './VerifiedTick';
import { gameService } from '../services/gameService';
import { triggerToast } from './NotificationToast';
import { mongoService } from '../services/mongoService';
import GlobalSearch from './GlobalSearch';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';
import { getSocket, connectSocket } from '../services/socketService';
import FriendsBDLogo from './FriendsBDLogo';
import NewMessageArrivalToast from './NewMessageArrivalToast';
import { useNotificationCounts, formatUnreadBadge, unreadMessagesLabel } from './InboxUnreadBadge';
// Template Shop (2026-12-10): sidebar + mobile nav variants.
import TemplateProvider, { useTemplates } from './TemplateContext';
import { sidebarTplClass, mobileNavTplClass } from './TemplateStyles';
// Tools placement Option A (2026-12-23): Elite entry uses the shared
// premium rule; the Moderator entry for a moderator is confirmed
// against the server-permitted tool list (permission-hidden).
import { isPremiumActive } from '../services/membership';
import { fetchModTools } from '../services/modTools';
import Avatar from './Avatar';



interface LayoutProps {
  user: User;
  onLogout: () => void;
}

const NAV_ITEMS = [
  {
    id: 'home', label: 'Home', path: '/home', emoji: '🏠',
    icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6',
  },
  {
    id: 'shouts', label: 'History', path: '/shouts', emoji: '📣',
    icon: 'M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z',
  },
  {
    id: 'apps', label: 'Apps', path: '/apps', emoji: '🎮',
    icon: 'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z',
  },
  {
    id: 'notifications', label: 'Alerts', path: '/notifications', emoji: '🔔',
    icon: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9',
  },
  {
    id: 'profile', label: 'Me', path: '/profile', emoji: '👤',
    icon: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z',
  },
];

const getPageLocationLabel = (pathname: string): string => {
  if (pathname === '/home') return 'Home Page';
  if (pathname === '/shouts') return 'Shout History';
  if (pathname === '/apps') return 'App Center';
  if (pathname === '/chat') return 'Inbox';
  if (pathname === '/elite-upgrade') return 'FriendsBD Elite';
  if (pathname === '/profile') return 'My Profile';
  if (pathname.startsWith('/profile/')) return 'Viewing Profile';
  if (pathname === '/settings') return 'Settings';
  if (pathname === '/notifications') return 'Notifications';
  if (pathname === '/friends') return 'Friends List';
  if (pathname === '/coin-game') return 'Golden Coin Game';
  if (pathname === '/silver-game') return 'Silver Rush Game';
  if (pathname === '/tournament') return 'Tournaments';
  if (pathname === '/ranks') return 'Leaderboard';
  if (pathname === '/top-members') return 'Top Members';
  if (pathname === '/rewards') return 'Rewards Store';
  if (pathname === '/missions') return 'Daily Missions';
  if (pathname === '/quiz') return 'Quiz Area';
  if (pathname === '/marketplace') return 'Marketplace';
  if (pathname === '/inventory') return 'Inventory';
  if (pathname.startsWith('/blog')) return 'Blog';
  if (pathname === '/clan') return 'Clans';
  if (pathname === '/clan-wars') return 'Clan Wars';
  if (pathname === '/wallet') return 'Wallet';
  if (pathname === '/verified') return 'Verified';
  if (pathname === '/converter') return 'Converter';
  if (pathname === '/cricket-multiplayer') return 'Cricket PvP';
  if (pathname === '/referrals') return 'Referrals';
  if (pathname === '/video-call') return 'Video Call';
  if (pathname === '/calendar') return 'Events';
  if (pathname === '/groups') return 'Groups';
  if (pathname === '/live-tv') return 'Live TV';
  if (pathname === '/gallery') return 'Gallery';
  if (pathname === '/stories') return 'Stories';
  if (pathname === '/forum' || pathname.startsWith('/forum/')) return 'Forum';
  if (pathname === '/highlights') return 'Highlights';
  if (pathname === '/today-active') return 'Today Active List';
  if (pathname === '/members') return 'Members';
  if (pathname === '/stats' || pathname.startsWith('/stats/')) return 'Statistics';
  if (pathname === '/subscribe') return 'Subscribe';
  if (pathname === '/elite-tools') return 'Elite Tools';
  if (pathname === '/templates') return 'Templates';
  if (pathname === '/inbox') return 'Inbox';
  if (pathname === '/monster-catcher') return 'Monster Catcher';
  if (pathname === '/colorball') return 'Color Ball';
  if (pathname === '/shop') return 'Shop';
  if (pathname === '/support') return 'Support';
  if (pathname === '/rules') return 'Rules';
  if (pathname === '/challenges') return 'Challenges';
  if (pathname === '/timeline') return 'Timeline';
  if (pathname === '/requests') return 'Requests';
  if (pathname === '/winners') return 'Winners';
  if (pathname === '/staff') return 'Staff';
  if (pathname === '/saved') return 'Saved';
  if (pathname === '/rooms' || pathname.startsWith('/rooms/')) return 'Rooms';
  if (pathname === '/memories') return 'Memories';
  if (pathname === '/gifts') return 'Gifts';
  if (pathname === '/spin') return 'Spin';
  if (pathname === '/scheduled') return 'Scheduled';
  if (pathname === '/duels') return 'Duels';
  if (pathname === '/clan-wars') return 'Clan Wars';
  if (pathname === '/smiley') return 'Smiley';
  return 'Browsing';
};

const LayoutInner: React.FC<LayoutProps> = ({ user, onLogout }) => {
  const navigate = useNavigate();
  const location = useLocation();
  // Template Shop: the sidebar + mobile nav variants (server-resolved
  // active templates, preview override applied).
  const { effective: tpl } = useTemplates();
  // Shared effective-unread store (InboxUnreadBadge): one counts
  // poller/socket subscription for sidebar, mobile nav, Home header
  // and Apps tile — same unreadMsg as Inbox header/tab/filter.
  const { unread: unreadNotifs, unreadMsg: unreadMsgs, pulse: msgBadgePulse } = useNotificationCounts(user.id);
  const [goldActive, setGoldActive] = useState(false);
  const [silverActive, setSilverActive] = useState(false);
  const [colorActive, setColorActive] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  // Moderator Tools entry (Option A): admins always have tools; a
  // moderator's entry shows only when the server list confirms at
  // least one permitted tool. Starts hidden and stays hidden on any
  // fetch failure (fail-closed, permission-hidden rule).
  const [modToolsPermitted, setModToolsPermitted] = useState(false);


  const lastActivityRef = useRef<number>(Date.now());
  // The activity interval below is created once per user, so it must read
  // the CURRENT pathname through a ref — closing over `location` froze
  // currentLocation at the page where the session started (usually Home),
  // which made Profile "Last Page" (and Today Active's last-page pill)
  // stale after navigation.
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;
  const contentRef = useRef<HTMLElement | null>(null);

  // Scroll-top fix (2026-12-13): .layout-content is the page scroll
  // container and Layout persists across routes, so the previous page's
  // scroll position carried over — pages like Recent Activity,
  // Notifications and Profile opened showing their bottom. Reset to
  // the top on every pathname change (back navigation included).
  // Query-only changes (tabs/filters) do not reset. Chat-style pages
  // keep their own inner message scrollers, untouched by this.
  useEffect(() => {
    lastActivityRef.current = Date.now();
    if (contentRef.current) contentRef.current.scrollTop = 0;
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    if (!user.id) return;

    const handleActivity = () => {
      lastActivityRef.current = Date.now();
    };

    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('input', handleActivity);
    window.addEventListener('click', handleActivity);
    window.addEventListener('pointerdown', handleActivity);
    window.addEventListener('wheel', handleActivity, { passive: true });
    // Capture inner-container scroll too (element scroll does not
    // reliably bubble to window); reading/scrolling is real activity.
    window.addEventListener('scroll', handleActivity, true);
    window.addEventListener('touchstart', handleActivity, { passive: true });
    window.addEventListener('touchmove', handleActivity, { passive: true });

    let accumulatedSeconds = 0;

    const interval = setInterval(() => {
      const now = Date.now();
      // Online time counts while the page is open, idle included —
      // the server accumulates it and pays hourly buckets from it.
      if (true) {
        accumulatedSeconds += 1;

        try {
          const session = localStorage.getItem('user_session');
          if (session) {
            const parsed = JSON.parse(session);
            const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

            if (parsed.lastOnlineDate !== dateStr) {
              parsed.todayOnlineTime = 1;
              parsed.lastOnlineDate = dateStr;
            } else {
              parsed.todayOnlineTime = (parsed.todayOnlineTime || 0) + 1;
            }
            parsed.totalOnlineTime = (parsed.totalOnlineTime || 0) + 1;

            localStorage.setItem('user_session', JSON.stringify(parsed));
            window.dispatchEvent(new Event('storage'));
          }
        } catch (e) {
          console.error('Failed to update active time locally:', e);
        }

        if (accumulatedSeconds >= 10) {
          const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
          const currentLoc = getPageLocationLabel(pathnameRef.current);
          mongoService.incrementUserOnlineTime(user.id, accumulatedSeconds, dateStr);
          // FIX-11: presence via the heartbeat endpoint. The old
          // updateUser call PATCHed { lastActiveTime, isOnline } too,
          // but the PATCH allow-list (C-3 / H-9) silently drops both —
          // only currentLocation (allow-listed) still goes via PATCH.
          // Only a real interaction since the previous 10s beat stamps
          // lastInteractionAt / opens the District earning window.
          // Page-open/poll heartbeats still credit online time, but
          // they must not fake activity: Online/earning lasts 5
          // minutes after the last real tap/click/scroll/key/touch.
          mongoService.heartbeat(user.id, document.visibilityState === 'visible' && Date.now() - lastActivityRef.current < 15_000);
          mongoService.updateUser(user.id, {
            currentLocation: currentLoc
          });
          accumulatedSeconds = 0;
        }
      }
    }, 1000);

    return () => {
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('input', handleActivity);
      window.removeEventListener('click', handleActivity);
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('wheel', handleActivity);
      window.removeEventListener('scroll', handleActivity, true);
      window.removeEventListener('touchstart', handleActivity);
      window.removeEventListener('touchmove', handleActivity);
      clearInterval(interval);

      if (accumulatedSeconds > 0) {
        const dateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
        mongoService.incrementUserOnlineTime(user.id, accumulatedSeconds, dateStr);
      }
    };
  }, [user.id]);

  // FIX-11: connect the Socket.io session app-wide. Only the Members
  // page used to call connectSocket, so on every other page getSocket()
  // returned null, no socket ever registered the viewer, and
  // GET /users/online never contained them. Layout wraps every
  // authenticated page, so this is the one place that covers them all.
  // connectSocket is a no-op when already connected, and App logout
  // disconnects, so a re-login registers the new user. The server marks
  // the user online on connect (and offline on disconnect).
  useEffect(() => {
    if (!user.id) return;
    try {
      connectSocket(user.id);
    } catch (e) { console.warn('[Layout] socket connect failed, polling fallback active:', e); }
  }, [user.id]);

  // Live Quiz: instant toast when a quiz starts (or a 5-minute bell
  // reminder fires). The server also writes a GAME_ALERT row, which the
  // 5s notification poll picks up for offline users — the toast is only
  // the instant part for users online now. Respects the device-local
  // "Quiz & games" toggle in Settings (default on).
  useEffect(() => {
    if (QUIZ_SYSTEM_HIDDEN) return;
    if (!user.id) return;
    const socket = getSocket();
    if (!socket) return;
    const gamesSilenced = () => {
      try {
        const prefs = JSON.parse(localStorage.getItem(`settings_prefs_${user.id}`) || '{}');
        return prefs.notifGames === false;
      } catch { return false; }
    };
    const quizToast = (message: string, quizId?: string) => {
      if (gamesSilenced()) return;
      triggerToast({
        id: `quiz-toast-${quizId || ''}-${Date.now()}`,
        senderId: 'system',
        senderName: 'FriendsBD',
        senderAvatar: '',
        type: 'GAME_ALERT',
        message,
        timestamp: Date.now(),
        isRead: false,
        link: '/quiz',
      } as unknown as SiteNotification);
    };
    const onStarted = (data: any) => quizToast(`🔴 Live now: "${data?.title || 'A quiz'}" — tap to join!`, data?.quizId);
    const onReminder = (data: any) => quizToast(`⏰ "${data?.title || 'A quiz'}" starts in 5 minutes — tap to join!`, data?.quizId);
    socket.on('quiz:started', onStarted);
    socket.on('quiz:reminder', onReminder);
    return () => {
      socket.off('quiz:started', onStarted);
      socket.off('quiz:reminder', onReminder);
    };
  }, [user.id]);

  // Instant toast for incoming notifications: the server emits
  // 'notification:new' to the recipient (socket). MESSAGE rows are
  // skipped here — new DMs render only in NewMessageArrivalToast, so
  // the old generic toast can never duplicate a message arrival.
  // 'notification:removed' needs no toast.
  useEffect(() => {
    if (!user.id) return;
    const socket = getSocket();
    if (!socket) return;
    const onNotif = (notif: any) => {
      if (!notif || notif.type === 'MESSAGE') return;
      triggerToast({
        id: notif.id || `notif-${Date.now()}`,
        senderId: notif.senderId || 'system',
        senderName: notif.senderName || 'FriendsBD',
        senderAvatar: notif.senderAvatar || '',
        type: notif.type || 'SYSTEM',
        message: notif.message || '',
        timestamp: notif.timestamp || Date.now(),
        isRead: false,
        link: notif.link,
        shoutId: notif.shoutId,
      } as unknown as SiteNotification);
    };
    socket.on('notification:new', onNotif);
    return () => {
      socket.off('notification:new', onNotif);
    };
  }, [user.id]);

  useEffect(() => {
    // Sidebar "online now" count. Uses the shared presence rule
    // (services/presence.ts) on the RAW /users response — the stored
    // isOnline flag alone is stale-prone (see presence.ts header), so it
    // is never counted on its own. The old code counted the raw flag and
    // incremented the count on EVERY 'user:online' event (online AND
    // offline), so the number only ever grew.
    // FIX-11: the old fetch called GET /users with NO auth header, but
    // that route requires authenticateToken (H-7) — it always 401'd, so
    // the sidebar count was always 0. the count endpoint sends the
    // token and normalises isOnline with the shared rule.
    // AUDIT-B: the sidebar passed NO socket-online set to countOnline,
    // so it only used the 5-minute recency fallback — while Home and
    // Members OR in the live socket set from GET /users/online. A user
    // whose socket was connected but whose lastActiveTime had gone stale
    // counted as online on Home ("1 online now") and offline in the
    // sidebar ("0 online"). Fetch both and pass the socket set, so every
    // surface counts from the same source.
    // Bandwidth Phase 1: count-only endpoint (same presence rule
    // server-side) instead of the full user list every 30s / on every
    // presence socket event.
    const fetchOnlineCount = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      mongoService.getOnlineCount().then((c) => setOnlineCount(c.online)).catch(() => {});
    };
    const socket = getSocket();
    if (socket) {
      socket.on('user:online', fetchOnlineCount);
    }
    fetchOnlineCount();
    const interval = setInterval(fetchOnlineCount, 30000);
    return () => { clearInterval(interval); if (socket) { socket.off('user:online', fetchOnlineCount); } };
  }, [user.id]);


  // Reminders fire server-side (server/utils/reminderWatcher.js): the
  // watcher writes a SYSTEM notification and emits 'notification:new',
  // which the socket listener above already turns into a toast. The
  // old device-local localStorage checker is gone — it only ever saw
  // reminders stored on this exact browser.

  useEffect(() => {
    gameService.initSpawner();
    setGoldActive(gameService.checkActiveCoin('gold'));
    setSilverActive(gameService.checkActiveCoin('silver'));
    setColorActive(gameService.checkActiveCoin('color'));
    const onDrop = (e: any) => { if (e.detail.type === 'gold') setGoldActive(true); if (e.detail.type === 'silver') setSilverActive(true); if (e.detail.type === 'color') setColorActive(true); };
    const onClaimGold = () => setGoldActive(false);
    const onClaimSilver = () => setSilverActive(false);
    const onClaimColor = () => setColorActive(false);
    const onStateUpdated = (e: any) => {
      if (e.detail?.type === 'gold') setGoldActive(e.detail.active);
      if (e.detail?.type === 'silver') setSilverActive(e.detail.active);
      if (e.detail?.type === 'color') setColorActive(e.detail.active);
    };
    window.addEventListener('coin-dropped', onDrop);
    window.addEventListener('coin-claimed', onClaimGold);
    window.addEventListener('silver-claimed', onClaimSilver);
    window.addEventListener('color-claimed', onClaimColor);
    window.addEventListener('coin-state-updated', onStateUpdated);
    return () => {
      window.removeEventListener('coin-dropped', onDrop);
      window.removeEventListener('coin-claimed', onClaimGold);
      window.removeEventListener('silver-claimed', onClaimSilver);
      window.removeEventListener('color-claimed', onClaimColor);
      window.removeEventListener('coin-state-updated', onStateUpdated);
    };
  }, []);

  // Confirm a moderator actually has permitted tools before showing
  // the Moderator Tools entry anywhere (sidebar / mobile header).
  // Admins skip the fetch — the server gives them every tool.
  // Members never fetch: the endpoint is staff-only (403).
  useEffect(() => {
    if (user.role !== 'moderator') { setModToolsPermitted(false); return; }
    let cancelled = false;
    fetchModTools()
      .then(tools => { if (!cancelled) setModToolsPermitted(tools.length > 0); })
      .catch(() => { if (!cancelled) setModToolsPermitted(false); });
    return () => { cancelled = true; };
  }, [user.id, user.role]);

  const isActive = (path: string) => location.pathname === path || (path !== '/home' && location.pathname.startsWith(`${path}/`));
  const hideCoinAlerts = /^\/(profile|user|conference|inbox|forum\/topic|topic)(\/|$)/.test(location.pathname);
  const coinAlertsVisible = !hideCoinAlerts && location.pathname !== '/home' && ((goldActive && location.pathname !== '/coin-game') || (silverActive && location.pathname !== '/silver-game') || (colorActive && location.pathname !== '/colorball'));

  // Tools placement Option A (2026-12-23): the Home Elite banner and
  // Moderator Tools card are gone. Elite shows only for active Elite
  // (shared isPremiumActive rule); Moderator shows for admins, and
  // for moderators only with at least one server-permitted tool.
  // Both destinations keep their existing route guards + Staff PIN.
  const showEliteTools = isPremiumActive(user);
  const showModTools = user.role === 'admin' || (user.role === 'moderator' && modToolsPermitted);
  const showMyTools = showEliteTools || showModTools;

  return (
    <div className="layout-root">

      {/* ═══════════════════════════════════════════
          DESKTOP SIDEBAR
      ═══════════════════════════════════════════ */}
      <aside className={`layout-sidebar ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${sidebarTplClass(tpl.sidebar)}`}>

        {/* Sidebar glow */}
        <div className="sidebar-glow" />

        {/* Brand */}
        <div className="sidebar-brand" onClick={() => navigate('/home')}>
          <FriendsBDLogo size={42} />
          {!sidebarCollapsed && (
            <div>
              <span className="brand-title">friends bd</span>
              <span className="brand-sub">Community Platform</span>
            </div>
          )}
          <button className="collapse-btn" onClick={(e) => { e.stopPropagation(); setSidebarCollapsed(c => !c); }} title="Toggle sidebar">
            <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d={sidebarCollapsed ? 'M9 5l7 7-7 7' : 'M15 19l-7-7 7-7'} />
            </svg>
          </button>
        </div>

          {/* User card */}
        {!sidebarCollapsed && (
          <div className="sidebar-user-card" onClick={() => navigate('/profile')}>
            <div className="user-avatar-wrap">
              <Avatar src={user.avatar} fallbackSrc={user.avatarThumb} fallbackSrcs={user.avatarCandidates} name={user.name} gender={user.gender} className="user-avatar" />
              <span className="user-online-dot" />
            </div>
            <div className="user-info">
              <div className="user-name-row">
                <span className="user-name" title={user.name}>{user.name}</span>
                <VerifiedTick tick={(user as any).verifiedTick} />
              </div>
              <span className="user-username">@{user.username}</span>
            </div>
            {user.role === 'admin' && <span className="admin-badge">ADM</span>}
          </div>
        )}
        {!sidebarCollapsed && (
          <div className="px-3 pb-2 flex items-center gap-2 text-xs text-emerald-700 font-bold">
            <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
            {onlineCount} online
          </div>
        )}
        {sidebarCollapsed && (
          <div className="collapsed-avatar-wrap" onClick={() => navigate('/profile')}>
            <Avatar src={user.avatar} fallbackSrc={user.avatarThumb} fallbackSrcs={user.avatarCandidates} name={user.name} gender={user.gender} className="user-avatar" />
            <span className="user-online-dot" />
          </div>
        )}
        {sidebarCollapsed && (
          <div className="text-center pb-2 text-xs text-emerald-700 font-bold">
            <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse inline-block" />
          </div>
        )}

        {/* Nav items */}
        <nav className="sidebar-nav">
          {!sidebarCollapsed && <span className="nav-section-label">Navigation</span>}
          {NAV_ITEMS.map(item => {
            const active = isActive(item.path);
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.path)}
                className={`sidebar-nav-item ${active ? 'nav-item-active' : ''} ${sidebarCollapsed ? 'nav-item-collapsed' : ''}`}
                title={sidebarCollapsed ? item.label : undefined}
              >
                {active && <span className="nav-active-bar" />}
                <span className="nav-emoji">{item.emoji}</span>
                {!sidebarCollapsed && <span className="nav-label">{item.label}</span>}
                {/* 2026-12-09 cleanup: the bottom "Notifications" button
                    (same /notifications destination) is removed, so the
                    unread count lives on this one nav entry instead. */}
                {!sidebarCollapsed && item.id === 'notifications' && unreadNotifs > 0 && (
                  <span className="nav-badge">{unreadNotifs > 9 ? '9+' : unreadNotifs}</span>
                )}
                {sidebarCollapsed && item.id === 'notifications' && unreadNotifs > 0 && (
                  <span className="nav-badge-dot" />
                )}
              </button>
            );
          })}
          {/* Desktop Inbox entry with unread count badge (mobile uses
              the Home header icon + Apps nav badge). Same shared
              effective-unread count as the Inbox page. */}
          <button
            onClick={() => navigate('/inbox')}
            aria-label={unreadMessagesLabel(unreadMsgs)}
            className={`sidebar-nav-item ${isActive('/inbox') ? 'nav-item-active' : ''} ${sidebarCollapsed ? 'nav-item-collapsed' : ''}`}
            title={sidebarCollapsed ? unreadMessagesLabel(unreadMsgs) : undefined}
          >
            {isActive('/inbox') && <span className="nav-active-bar" />}
            <span className="nav-emoji">💬</span>
            {!sidebarCollapsed && <span className="nav-label">Inbox</span>}
            {!sidebarCollapsed && unreadMsgs > 0 && (
              <span key={msgBadgePulse} role="status" aria-label={`${unreadMsgs} unread messages`} className={`nav-badge ${msgBadgePulse ? 'animate-[fbd-badge-pulse_0.7s_ease-out]' : ''}`}>{formatUnreadBadge(unreadMsgs)}</span>
            )}
            {sidebarCollapsed && unreadMsgs > 0 && (
              <span key={msgBadgePulse} role="status" aria-label={`${unreadMsgs} unread messages`} className={`nav-badge-dot ${msgBadgePulse ? 'animate-[fbd-badge-pulse_0.7s_ease-out]' : ''}`} />
            )}
          </button>
          {!sidebarCollapsed && <span className="nav-section-label mt-3">Features</span>}
          {[
            { id: 'clan-wars', label: 'Clan Wars', path: '/clan-wars', emoji: '⚔️' },
            { id: 'wallet', label: 'Wallet', path: '/wallet', emoji: '💰' },
            { id: 'cricket-multiplayer', label: 'Cricket PvP', path: '/cricket-multiplayer', emoji: '🏏' },
            { id: 'referrals', label: 'Referrals', path: '/referrals', emoji: '🤝' },
          ].map(item => {
            const active = isActive(item.path);
            return (
              <button key={item.id} onClick={() => navigate(item.path)} className={`sidebar-nav-item ${active ? 'nav-item-active' : ''} ${sidebarCollapsed ? 'nav-item-collapsed' : ''}`} title={sidebarCollapsed ? item.label : undefined}>
                {active && <span className="nav-active-bar" />}
                <span className="nav-emoji">{item.emoji}</span>
                {!sidebarCollapsed && <span className="nav-label">{item.label}</span>}
              </button>
            );
          })}
          {/* My Tools (Option A, 2026-12-23): compact Elite + Moderator
              entries replace the old Home banner/card. The whole section
              is hidden when neither entry is permitted. */}
          {showMyTools && (
            <>
              {!sidebarCollapsed && <span className="nav-section-label mt-3">My Tools</span>}
              {showEliteTools && (
                <button onClick={() => navigate('/elite-tools')} aria-label="Elite Tools" className={`sidebar-nav-item ${isActive('/elite-tools') ? 'nav-item-active' : ''} ${sidebarCollapsed ? 'nav-item-collapsed' : ''}`} title={sidebarCollapsed ? 'Elite Tools' : undefined}>
                  {isActive('/elite-tools') && <span className="nav-active-bar" />}
                  <span className="nav-emoji">👑</span>
                  {!sidebarCollapsed && <span className="nav-label">Elite Tools</span>}
                </button>
              )}
              {showModTools && (
                <button onClick={() => navigate('/mod-tools')} aria-label="Moderator Tools" className={`sidebar-nav-item ${isActive('/mod-tools') ? 'nav-item-active' : ''} ${sidebarCollapsed ? 'nav-item-collapsed' : ''}`} title={sidebarCollapsed ? 'Moderator Tools' : undefined}>
                  {isActive('/mod-tools') && <span className="nav-active-bar" />}
                  <span className="nav-emoji">🛡️</span>
                  {!sidebarCollapsed && <span className="nav-label">Moderator Tools</span>}
                </button>
              )}
            </>
          )}
        </nav>

        {/* Bottom actions */}
        <div className="sidebar-bottom">
          {/* Admin Tools entry (2026-12-23: "Pc te admin tools dekhay
              na" — the PC sidebar had NO Admin Panel entry at all).
              Admin Panel route is admin-only. Moderator Tools moved
              into the "My Tools" section above (Option A) so there is
              exactly one sidebar entry for it. Permission-hidden
              inside both pages is unchanged. */}
          {user.role === 'admin' && (
            <button className={`sidebar-action-btn ${isActive('/admin') ? 'nav-item-active' : ''}`} onClick={() => navigate('/admin')} title={sidebarCollapsed ? 'Admin Tools' : undefined}>
              <span className="action-icon">🛠️</span>
              {!sidebarCollapsed && <span className="action-label">Admin Tools</span>}
            </button>
          )}
          {/* 2026-12-09 cleanup: the "Notifications" button lived here AND
              as "Alerts" in the nav above — same /notifications
              destination. Kept the nav entry (it is also the mobile
              bottom-nav bell); the unread count moved onto it. */}
          <button className={`sidebar-action-btn ${isActive('/rules') ? 'nav-item-active' : ''}`} onClick={() => navigate('/rules')} title={sidebarCollapsed ? 'Rules' : undefined}>
            <span className="action-icon">📜</span>
            {!sidebarCollapsed && <span className="action-label">Rules</span>}
          </button>
          <button className={`sidebar-action-btn ${isActive('/support') ? 'nav-item-active' : ''}`} onClick={() => navigate('/support')} title={sidebarCollapsed ? 'Support' : undefined}>
            <span className="action-icon">🎧</span>
            {!sidebarCollapsed && <span className="action-label">Support</span>}
          </button>
          <button className={`sidebar-action-btn ${isActive('/settings') ? 'nav-item-active' : ''}`} onClick={() => navigate('/settings')} title={sidebarCollapsed ? 'Settings' : undefined}>
            <span className="action-icon">⚙️</span>
            {!sidebarCollapsed && <span className="action-label">Settings</span>}
          </button>
          <button className="sidebar-action-btn sidebar-logout" onClick={onLogout}>
            <span className="action-icon">🚪</span>
            {!sidebarCollapsed && <span className="action-label">Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* ═══════════════════════════════════════════
          MAIN CONTENT
      ═══════════════════════════════════════════ */}
      <div className={`layout-main ${sidebarCollapsed ? 'main-collapsed' : ''}`}>
        <main className={`layout-content ${coinAlertsVisible ? 'layout-content-coin-alerts' : ''}`} ref={contentRef}>
          {/* FIX-20: one global search on every page (members, shouts,
              forum topics). It lives here, above the page content, so it
              is reachable on desktop and mobile without a separate route. */}
          <div className="relative z-30 mx-auto flex w-full max-w-[1232px] items-start gap-2 px-4 pt-4 sm:px-6 lg:px-0 lg:pb-4">
            <div className="flex-1 min-w-0">
              <GlobalSearch />
            </div>
            {/* Mobile header tools (Option A, 2026-12-23): crown =
                Elite Tools (Elite only), shield = Moderator Tools
                (admin, or moderator with a permitted tool). Hidden
                on PC, where the sidebar "My Tools" section is the
                entry. 40px touch targets; the search box shrinks
                (flex-1 min-w-0) so the row never overflows. */}
            {showMyTools && (
              <div className="flex items-center gap-2 shrink-0 md:hidden">
                {showEliteTools && (
                  <button onClick={() => navigate('/elite-tools')} aria-label="Elite Tools" title="Elite Tools"
                    className={`w-10 h-10 shrink-0 rounded-2xl border shadow-sm flex items-center justify-center text-lg active:scale-95 transition-transform ${isActive('/elite-tools') ? 'bg-[#dbeafe] border-[#2563eb]' : 'bg-white border-[#cfe0f5]'}`}>
                    <span aria-hidden="true">👑</span>
                  </button>
                )}
                {showModTools && (
                  <button onClick={() => navigate('/mod-tools')} aria-label="Moderator Tools" title="Moderator Tools"
                    className={`w-10 h-10 shrink-0 rounded-2xl border shadow-sm flex items-center justify-center text-lg active:scale-95 transition-transform ${isActive('/mod-tools') ? 'bg-[#dbeafe] border-[#2563eb]' : 'bg-white border-[#cfe0f5]'}`}>
                    <span aria-hidden="true">🛡️</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <PageWrapper>
            <Outlet context={{ user, onLogout }} />
          </PageWrapper>

          {/* Coin alerts */}
          <div className={`coin-alerts ${location.pathname === '/home' ? 'coin-alerts-home' : ''}`}>
            <AnimatePresence>
              {!hideCoinAlerts && goldActive && location.pathname !== '/coin-game' && (
                <motion.div key="gold-anim" initial={{ scale: 0, x: 50 }} animate={{ scale: 1, x: 0 }} exit={{ scale: 0, x: 50 }}>
                  <Link to="/coin-game" className="coin-alert-btn coin-gold">💰</Link>
                </motion.div>
              )}
              {!hideCoinAlerts && silverActive && location.pathname !== '/silver-game' && (
                <motion.div key="silver-anim" initial={{ scale: 0, x: 50 }} animate={{ scale: 1, x: 0 }} exit={{ scale: 0, x: 50 }}>
                  <Link to="/silver-game" className="coin-alert-btn coin-silver">🔘</Link>
                </motion.div>
              )}
              {!hideCoinAlerts && colorActive && location.pathname !== '/colorball' && (
                <motion.div key="color-anim" initial={{ scale: 0, x: 50 }} animate={{ scale: 1, x: 0 }} exit={{ scale: 0, x: 50 }}>
                  <Link to="/colorball" className="coin-alert-btn coin-color" aria-label="Color Ball is live — grab it" title="Color Ball is live — grab it">🎨</Link>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>

        {/* ═══════════════════════════════════════════
            MOBILE BOTTOM NAV
        ═══════════════════════════════════════════ */}
        <nav className={`mobile-nav ${mobileNavTplClass(tpl.mobileNav)}`}>
          <div className="mobile-nav-inner">
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.path);
              return (
                <button
                  key={item.id}
                  onClick={() => navigate(item.path)}
                  aria-current={active ? 'page' : undefined} className={`mobile-nav-item ${active ? 'mobile-item-active' : ''} ${item.id === 'apps' ? 'mobile-nav-centre' : ''}`}
                >
                  {active && (
                    <motion.div
                      layoutId="mobile-active-pill"
                      className="mobile-active-bg"
                      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                    />
                  )}
                  <div className="mobile-icon-wrap">
                    <span className="mobile-emoji">{item.emoji}</span>
                    {item.id === 'apps' && unreadMsgs > 0 && (
                      <span key={msgBadgePulse} role="status" aria-label={`${unreadMsgs} unread messages`} className={`mobile-badge ${msgBadgePulse ? 'animate-[fbd-badge-pulse_0.7s_ease-out]' : ''}`}>{formatUnreadBadge(unreadMsgs)}</span>
                    )}
                    {item.id === 'notifications' && unreadNotifs > 0 && (
                      <span className="mobile-badge">{unreadNotifs > 9 ? '9+' : unreadNotifs}</span>
                    )}
                  </div>
                  <span className={`mobile-label ${active ? 'mobile-label-active' : ''}`}>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      <NewMessageArrivalToast userId={user.id} unreadCount={unreadMsgs} />

      {/* ═══════════════════════════════════════════
          STYLES
      ═══════════════════════════════════════════ */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap');

        * { box-sizing: border-box; }

        @keyframes fbd-badge-pulse { 0% { transform: scale(1); } 35% { transform: scale(1.45); } 100% { transform: scale(1); } }
        .layout-root {
          display: flex;
          min-height: 100vh;
          background: #f0f7ff;
          font-family: 'Inter', sans-serif;
          color: #0f172a;
          overflow-x: hidden;
          width: 100%;
          max-width: 100vw;
        }

        /* ── SIDEBAR ── */
        .layout-sidebar {
          width: 260px;
          min-height: 100vh;
          background: #ffffff;
          border-right: 1px solid #dbeafe;
          display: none;
          flex-direction: column;
          padding: 1.5rem 1rem;
          position: fixed;
          inset-y: 0;
          left: 0;
          z-index: 40;
          transition: width 0.3s cubic-bezier(0.4,0,0.2,1);
          overflow: hidden;
          box-shadow: 4px 0 24px rgba(37, 99, 235, 0.08);
        }
        @media (min-width: 768px) {
          .layout-sidebar { display: flex; }
        }
        /* Auto-collapse to icon-only on tablet (768px–1023px) */
        @media (min-width: 768px) and (max-width: 1023px) {
          .layout-sidebar {
            width: 68px !important;
            padding: 1.5rem 0.5rem;
          }
          .layout-sidebar .sidebar-brand > div,
          .layout-sidebar .sidebar-user-card .user-info,
          .layout-sidebar .sidebar-user-card .admin-badge,
          .layout-sidebar .nav-section-label,
          .layout-sidebar .nav-label,
          .layout-sidebar .action-label,
          .layout-sidebar .notif-pill,
          .layout-sidebar .brand-title,
          .layout-sidebar .brand-sub { display: none !important; }
          .layout-sidebar .sidebar-nav-item,
          .layout-sidebar .sidebar-action-btn { justify-content: center !important; padding: 10px !important; }
          .layout-sidebar .collapse-btn { display: none !important; }
          .layout-sidebar .sidebar-brand { justify-content: center; }
          .layout-sidebar .sidebar-user-card { justify-content: center !important; padding: 8px !important; }
        }
        .sidebar-collapsed { width: 72px; }

        .sidebar-glow {
          position: absolute;
          width: 200px; height: 200px;
          background: radial-gradient(circle, rgba(59, 130, 246, 0.12) 0%, transparent 70%);
          top: -50px; left: -50px;
          pointer-events: none;
        }

        /* Brand */
        .sidebar-brand {
          display: flex; align-items: center; gap: 10px;
          padding: 0.5rem 0.5rem 1.25rem;
          cursor: pointer; position: relative; flex-shrink: 0;
        }
        .brand-logo-img { width: 38px; height: 38px; object-fit: contain; flex-shrink: 0; }
        .brand-title {
          display: block; font-size: 1rem; font-weight: 900; font-style: italic;
          background: linear-gradient(135deg, #1d4ed8, #3b82f6);
          -webkit-background-clip: text; -webkit-text-fill-color: transparent;
          background-clip: text; letter-spacing: -0.02em; white-space: nowrap;
        }
        .brand-sub { display: block; font-size: 0.55rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.12em; margin-top: -2px; white-space: nowrap; }
        .collapse-btn {
          margin-left: auto; width: 26px; height: 26px; border-radius: 8px;
          background: #eff6ff; border: 1px solid #dbeafe;
          color: #64748b; display: flex; align-items: center; justify-content: center;
          cursor: pointer; transition: all 0.2s; flex-shrink: 0;
        }
        .collapse-btn:hover { background: #dbeafe; color: #1d4ed8; }

        /* User card */
        .sidebar-user-card {
          display: flex; align-items: center; gap: 8px;
          background: #eff6ff; border: 1px solid #dbeafe;
          border-radius: 16px; padding: 10px 12px; margin-bottom: 1.5rem;
          cursor: pointer; transition: all 0.2s; flex-shrink: 0;
        }
        .sidebar-user-card:hover { background: #dbeafe; border-color: #bfdbfe; }
        .collapsed-avatar-wrap { position: relative; width: 38px; height: 38px; margin: 0 auto 1.5rem; cursor: pointer; flex-shrink: 0; }
        .user-avatar-wrap { position: relative; flex-shrink: 0; }
        .user-avatar { width: 36px; height: 36px; border-radius: 10px; object-fit: cover; border: 2px solid #bfdbfe; }
        .user-online-dot { position: absolute; bottom: -2px; right: -2px; width: 10px; height: 10px; border-radius: 50%; background: #22c55e; border: 2px solid #fff; }
        .user-info { flex: 1; min-width: 0; }
        .user-name-row { display: flex; align-items: center; gap: 4px; }
        .user-name { font-size: 0.78rem; line-height: 1.2; font-weight: 800; color: #0f172a; overflow-wrap: anywhere; }
        .user-username { font-size: 0.6rem; font-weight: 600; color: #2563eb; }
        .admin-badge { background: #fee2e2; color: #b91c1c; border: 1px solid #fecaca; font-size: 0.55rem; font-weight: 900; padding: 2px 7px; border-radius: 6px; flex-shrink: 0; letter-spacing: 0.05em; }

        /* Nav */
        .sidebar-nav { display: flex; flex-direction: column; gap: 4px; flex: 1; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #bfdbfe transparent; }
        .sidebar-nav::-webkit-scrollbar { width: 4px; }
        .sidebar-nav::-webkit-scrollbar-thumb { background: #bfdbfe; border-radius: 4px; }
        .nav-section-label { font-size: 0.55rem; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.15em; padding: 0 8px; margin-bottom: 4px; white-space: nowrap; }
        .sidebar-nav-item {
          position: relative; display: flex; align-items: center; gap: 10px;
          padding: 10px 12px; border-radius: 14px; border: none; background: transparent;
          cursor: pointer; transition: all 0.2s; color: #475569;
          text-align: left; width: 100%; white-space: nowrap; overflow: hidden;
        }
        .sidebar-nav-item:hover { background: #eff6ff; color: #1d4ed8; }
        .nav-item-active { background: linear-gradient(135deg,#2563eb,#1e3a8a) !important; color: #fff !important; border: 1px solid #1e3a8a; box-shadow: 0 8px 20px rgba(37,99,235,.35); font-weight: 900; }
        .nav-item-collapsed { justify-content: center; padding: 10px; }
        .nav-active-bar { position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 3px; height: 60%; border-radius: 0 4px 4px 0; background: #2563eb; }
        .nav-emoji { font-size: 1.1rem; flex-shrink: 0; }
        .nav-label { font-size: 0.72rem; font-weight: 700; flex: 1; }
        .nav-badge { background: #2563eb; color: #fff; font-size: 0.6rem; font-weight: 900; padding: 2px 7px; border-radius: 999px; flex-shrink: 0; }
        .nav-badge-dot { position: absolute; top: 8px; right: 8px; width: 8px; height: 8px; border-radius: 50%; background: #2563eb; border: 2px solid #fff; }

        /* Bottom actions */
        .sidebar-bottom { border-top: 1px solid #dbeafe; padding-top: 0.75rem; display: flex; flex-direction: column; gap: 4px; flex-shrink: 0; }
        .sidebar-action-btn { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 10px 12px; border-radius: 14px; border: none; background: transparent; cursor: pointer; transition: all 0.2s; color: #475569; text-align: left; width: 100%; white-space: nowrap; overflow: hidden; }
        .sidebar-action-btn:hover { background: #eff6ff; color: #1d4ed8; }
        .sidebar-logout:hover { background: #fef2f2 !important; color: #dc2626 !important; }
        .action-icon { font-size: 1rem; flex-shrink: 0; }
        .action-label { font-size: 0.72rem; font-weight: 700; flex: 1; }
        .notif-pill { background: #2563eb; color: #fff; font-size: 0.6rem; font-weight: 900; padding: 2px 8px; border-radius: 999px; margin-left: auto; }
        .notif-dot { width: 8px; height: 8px; border-radius: 50%; background: #2563eb; margin-left: auto; flex-shrink: 0; }
        .notif-indicator { flex-shrink: 0; }

        /* ── MAIN ── */
        .layout-main {
          flex: 1; display: flex; flex-direction: column;
          min-height: 100vh; margin-left: 0;
          transition: margin-left 0.3s cubic-bezier(0.4,0,0.2,1);
          min-width: 0; overflow-x: hidden; width: 100%;
        }
        @media (min-width: 768px) and (max-width: 1023px) {
          /* Tablet: sidebar auto-collapsed at 68px */
          .layout-main { margin-left: 68px !important; }
        }
        @media (min-width: 1024px) {
          .layout-main { margin-left: 260px; }
          .main-collapsed { margin-left: 72px; }
        }
        .layout-content {
          flex: 1; overflow-y: auto; overflow-x: hidden;
          width: 100%; max-width: 100%; min-width: 0;
        }
        @media (max-width: 767px) {
          .layout-content {
            padding-bottom: max(80px, calc(70px + env(safe-area-inset-bottom, 12px))) !important;
          }
        }

        /* Coin alerts */
        .coin-alerts { position: fixed; bottom: 96px; right: 1rem; z-index: 40; pointer-events: none; display: flex; flex-direction: column; gap: 10px; }
        @media (max-width: 767px) {
          /* Mobile: compact horizontal dock in the reserved zone above
             the bottom nav (content gets matching bottom padding), so
             the buttons never cover cards/text at the right edge. */
          .coin-alerts-home { display: none; }
          .coin-alerts { flex-direction: row; bottom: calc(78px + env(safe-area-inset-bottom, 0px)); right: 0.75rem; gap: 8px; }
          .coin-alert-btn { width: 40px !important; height: 40px !important; font-size: 1.05rem !important; border-width: 2px !important; box-shadow: 0 4px 14px rgba(0,0,0,0.22); }
          .layout-content-coin-alerts { padding-bottom: max(132px, calc(122px + env(safe-area-inset-bottom, 12px))) !important; }
        }
        .coin-alert-btn { pointer-events: auto; width: 56px; height: 56px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 1.5rem; border: 3px solid #fff; box-shadow: 0 8px 25px rgba(0,0,0,0.25); text-decoration: none; animation: coinPop 0.5s cubic-bezier(0.34,1.56,0.64,1); }
        .coin-gold { background: linear-gradient(135deg, #f59e0b, #f97316); box-shadow: 0 8px 25px rgba(245,158,11,0.5); }
        .coin-silver { background: linear-gradient(135deg, #94a3b8, #64748b); box-shadow: 0 8px 25px rgba(100,116,139,0.5); }
        .coin-color { background: conic-gradient(from 210deg, #f43f5e, #f59e0b, #22c55e, #2563eb, #a855f7, #f43f5e); box-shadow: 0 8px 25px rgba(168,85,247,0.5); }
        @keyframes coinPop { from { transform: scale(0) rotate(-20deg); } to { transform: scale(1) rotate(0); } }

        /* ── MOBILE BOTTOM NAV ── */
        .mobile-nav { display: flex; justify-content: center; position: fixed; bottom: 0; left: 0; right: 0; padding: 0; z-index: 50; }
        @media (min-width: 768px) { .mobile-nav { display: none; } }

        .mobile-nav-inner {
          display: flex; align-items: center;
          background: rgba(255, 255, 255, 0.96);
          backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
          border-top: 1px solid #dbeafe;
          padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
          gap: 4px;
          box-shadow: 0 -4px 24px rgba(37, 99, 235, 0.1);
          width: 100%;
        }

        .mobile-nav-item { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 6px 4px; border: none; background: transparent; cursor: pointer; position: relative; border-radius: 999px; transition: all 0.2s; }
        .mobile-active-bg { position: absolute; inset: 0; background: linear-gradient(135deg,#2563eb,#1e3a8a); border: 2px solid #93c5fd; border-radius: 999px; box-shadow: 0 8px 20px rgba(37,99,235,.4); }
        .mobile-icon-wrap { position: relative; z-index: 1; display: flex; align-items: center; justify-content: center; }
        .mobile-emoji { font-size: 1.2rem; filter: grayscale(0); transition: transform 0.2s; }
        .mobile-nav-item:not(.mobile-item-active) .mobile-emoji { filter: grayscale(0.5) opacity(0.6); }
        .mobile-item-active .mobile-emoji { transform: scale(1.18); filter: none; } .mobile-item-active .mobile-label { color: #fff; font-weight: 900; }
        .mobile-badge { position: absolute; top: -6px; right: -8px; background: #2563eb; color: #fff; font-size: 0.55rem; font-weight: 900; min-width: 16px; height: 16px; border-radius: 999px; display: flex; align-items: center; justify-content: center; border: 2px solid #fff; padding: 0 3px; }
        .mobile-label { position: relative; z-index: 1; font-size: 0.55rem; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; transition: color 0.2s; white-space: nowrap; }
        .mobile-label-active { color: #1d4ed8; }
      `}</style>
    </div>
  );
};

// Template Shop: the provider wraps the whole layout — the sidebar /
// mobile nav above and every page rendered through <Outlet/> — so all
// of them read the same active templates and preview state.
const Layout: React.FC<LayoutProps> = ({ user, onLogout }) => (
  <TemplateProvider user={user}>
    <LayoutInner user={user} onLogout={onLogout} />
  </TemplateProvider>
);

export default Layout;
