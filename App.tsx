
import React, { useState, useEffect, useCallback } from 'react';
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
// MongoDB backend — no Firebase imports needed
import { User } from './types';
import { MOCK_USER, MOCK_FRIENDS, syncContextWithSession } from './constants';
import { validateSession, clearLocalSession, invalidateSession } from './services/sessionService';
import { QUIZ_SYSTEM_HIDDEN } from './utils/quizVisibility';

// Chat removed 2026-12-16: Inbox is the only messaging surface.
// Old /chat links land in the Inbox, keeping ?userId= so the thread opens.
const ChatRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const uid = params.get('userId');
  return <Navigate to={uid ? `/inbox?userId=${encodeURIComponent(uid)}` : '/inbox'} replace />;
};

// Pages
import Welcome from './pages/Welcome';
import Auth from './pages/Auth';
import Home from './pages/Home';
import Profile from './pages/Profile';
import UserProfile from './pages/UserProfile';
import { ErrorBoundary } from './components/ErrorBoundary';
import Apps from './pages/Apps';
import Friends from './pages/Friends';
import Leaderboard from './pages/Leaderboard';
import TopMembers from './pages/TopMembers';
import Achievements from './pages/Achievements';
import Rewards from './pages/Rewards';
import Tournament from './pages/Tournament';
import Quiz from './pages/Quiz';
import ManualQuiz from './pages/ManualQuiz';
import TournamentAnnouncement from './pages/TournamentAnnouncement';
import AddNewQuizForm from './pages/AddNewQuizForm';
import UniversalRewardForm from './pages/UniversalRewardForm';
import ExecutiveApprovalDashboard from './pages/ExecutiveApprovalDashboard';
import TournamentDashboard from './pages/TournamentDashboard';
import LiveTVDashboard from './pages/LiveTVDashboard';
import SiteStatsDashboard from './pages/SiteStatsDashboard';
import Statistics from './pages/Statistics';
import StatsList from './pages/StatsList';
import Support from './pages/Support';
import Rules from './pages/Rules';
import EliteUpgradeDashboard from './pages/EliteUpgradeDashboard';
import Subscribe from './pages/Subscribe';
import EliteTools from './pages/EliteTools';
import Templates from './pages/Templates';
import Settings from './pages/Settings';
import Shop from './pages/Shop';
import Notifications from './pages/Notifications';
import ConferenceList from './pages/ConferenceList';
import Conference from './pages/Conference';
import ShoutHistory from './pages/ShoutHistory';
import Smiley from './pages/Smiley';
import AdminPanel from './pages/AdminPanel';
import ManageUser from './pages/ManageUser';
import ModTools from './pages/ModTools';
import ModToolRunner from './pages/ModToolRunner';
import ModTasks from './pages/ModTasks';
import ModToolPermissions from './pages/ModToolPermissions';
import StaffPinGate from './components/StaffPinGate';
import { clearStaffPinUnlock } from './services/staffPin';
import GoldenCoinGame from './pages/GoldenCoinGame';
import GoldenCoinLeaderboard from './pages/GoldenCoinLeaderboard';
import SilverCoinGame from './pages/SilverCoinGame';
import SilverCoinLeaderboard from './pages/SilverCoinLeaderboard';
import ColorBallGame from './pages/ColorBallGame';
import ColorBallLeaderboard from './pages/ColorBallLeaderboard';
import LottoService from './pages/LottoService';
import Reminders from './pages/Reminders';
import DailyMissions from './pages/DailyMissions';
import APLeaderboard from './pages/APLeaderboard';
import CommunityMembers from './pages/CommunityMembers';
import ModernQuizDashboard from './pages/ModernQuizDashboard';
import RpHostDashboard from './pages/RpHostDashboard';
import RpChampions from './pages/RpChampions';
import RpCosmetics from './pages/RpCosmetics';
import MonsterCatcher from './pages/MonsterCatcher';

// New Missing Pages
import Highlights from './pages/Highlights';
import TopOnlineToday from './pages/TopOnlineToday';
import TodayActiveList from './pages/TodayActiveList';
import Challenges from './pages/Challenges';
// 47 site features — new pages
import SavedPosts from './pages/SavedPosts';
import Rooms from './pages/Rooms';
import RoomDetail from './pages/RoomDetail';
import Memories from './pages/Memories';
import GiftShop from './pages/GiftShop';
import LuckySpin from './pages/LuckySpin';
import ScheduledShouts from './pages/ScheduledShouts';
import Duels from './pages/Duels';
import BBCodeParser from './components/BBCodeParser';
import ForumHome from './pages/ForumHome';
import TopicListView from './pages/TopicListView';
import TopicThreadDetails from './pages/TopicThreadDetails';
import ForumCreateThread from './pages/ForumCreateThread';
import Timeline from './pages/Timeline';
import Requests from './pages/Requests';
import Winners from './pages/Winners';
// District Conquest BD: lazy so the 64-district map data stays out of the main bundle.
const DistrictConquest = React.lazy(() => import('./pages/DistrictConquest'));
// Magic Mystery Castle: lazy like District Conquest (daily game page).
const MagicMysteryCastle = React.lazy(() => import('./pages/MagicMysteryCastle'));
import StaffForum from './pages/StaffForum';

// BBCode System Pages
import BBCodeDashboard from './pages/BBCodeDashboard';
import BBCodeEditor from './pages/BBCodeEditor';
import BBCodeGuide from './pages/BBCodeGuide';
import CricketSystemTesting from './pages/CricketSystemTesting';
import Cricket2 from './pages/Cricket2';

// Inbox Page
import Inbox from './pages/Inbox';
import Marketplace from './pages/Marketplace';
import Inventory from './pages/Inventory';
import Blog from './pages/Blog';
import BlogEditor from './pages/BlogEditor';
import BlogViewer from './pages/BlogViewer';
import Clan from './pages/Clan';
import Calendar from './pages/Calendar';
import Groups from './pages/Groups';
import Gallery from './pages/Gallery';
import Stories from './pages/Stories';
import VerifyEmail from './pages/VerifyEmail';
import ResetPassword from './pages/ResetPassword';

// New Feature Pages
import ClanWars from './pages/ClanWars';
import Wallet from './pages/Wallet';
import Converter from './pages/Converter';
import Verified from './pages/Verified';
import Referrals from './pages/Referrals';
import VideoCall from './pages/VideoCall';
import CricketMultiplayer from './pages/CricketMultiplayer';

// Components
import Layout from './components/Layout';
import NotificationToast from './components/NotificationToast';
import { triggerToast } from './components/NotificationToast';
import ProtectedRoute from './components/ProtectedRoute';
import { mongoService } from './services/mongoService';
import { disconnectSocket } from './services/socketService';
import { registerServiceWorker } from './services/pushService';

const PUBLIC_PATHS = ['/welcome', '/login', '/signup', '/verify-email', '/reset-password', '/account-help'];

// Non-privileged guest placeholder for logged-out renders of the Layout
// shell. It is NOT a user identity: empty id, plain 'user' role, no premium
// and no verified status. Protected routes redirect to /login when there is
// no session, so this is only ever an inert shell while that redirect
// happens. (Deliberately not MOCK_USER: the old fallback impersonated an
// admin. A Navigate-based fallback was not used because on a refresh the
// session is only loaded into state by the effect below, so rendering
// <Navigate to="/login"> before that effect runs would strand a valid
// session on the login page; ProtectedRoute already redirects logged-out
// visits using localStorage directly.)
const GUEST_USER: User = {
  id: '',
  name: '',
  username: '',
  avatar: '',
  level: 1,
  points: 0,
  silverPoints: 0,
  goldenCoins: 0,
  plusses: 0,
  isOnline: false,
  isPremium: false,
  isVerified: false,
  role: 'user',
};

// FIX-02: catch-all page for unknown routes — a dead link used to render
// a blank white page (no matching route renders nothing in the outlet).
const NotFoundPage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-8 shadow-xl text-center space-y-4">
        <span className="text-5xl block">🔍</span>
        <h2 className="text-xl font-black text-slate-900">Page not found</h2>
        <p className="text-sm text-slate-500 leading-relaxed">
          This link doesn&apos;t point to a page anymore. It may have moved —
          go back or head home.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <button
            onClick={() => navigate(-1)}
            className="flex-1 px-5 py-3 bg-white border border-[#cfe0f5] text-slate-700 font-bold rounded-2xl text-sm hover:bg-[#f0f7ff] transition-all"
          >
            ← Back
          </button>
          <button
            onClick={() => navigate('/home')}
            className="flex-1 px-5 py-3 bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-bold rounded-2xl text-sm shadow-lg transition-all"
          >
            Go to Home
          </button>
        </div>
        <button
          onClick={() => navigate(localStorage.getItem('auth_token')
            ? `/support?tab=new&category=Other&subject=${encodeURIComponent('Broken link: ' + window.location.hash.replace(/^#/, ''))}`
            : '/account-help')}
          className="text-sm font-black text-[#2563eb] hover:underline"
        >
          🎧 Contact Support
        </button>
      </div>
    </div>
  );
};

// Audit C (2026-12-05): legacy `#/user/:username` links 404'd — profiles
// live at `#/profile/:userId`, and UserProfile resolves both id and
// username server-side (GET /users/:userId), so redirect the old shape
// onto the canonical one. `#/elite` is deliberately NOT aliased here:
// Elite stays hidden (FIX-18) because its purchase handlers can
// self-grant Premium when the backend call fails.
const UserAliasRedirect: React.FC = () => {
  const { username } = useParams<{ username: string }>();
  return <Navigate to={`/profile/${username}`} replace />;
};

const AppContent: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  // ── Shared logout handler ──────────────────────────────────────────────────
  const handleLogout = useCallback((reason?: string) => {
    const uid = user?.id || (JSON.parse(localStorage.getItem('user_session') || '{}').id);

    // Clear local state first
    setUser(null);
    clearLocalSession();
    // FIX-11: drop the socket so the server's disconnect handler clears
    // this user's online flag immediately — and so a later login as a
    // different user gets a fresh socket (connectSocket returns the
    // existing connected socket, so without this the new user would
    // never register their own socket presence).
    disconnectSocket();

    Object.assign(MOCK_USER, {
      id: '', name: '', username: '', avatar: '',
      level: 1, points: 0, silverPoints: 0, goldenCoins: 0,
      plusses: 0, isOnline: false, isPremium: false, isVerified: false, role: 'user'
    });
    MOCK_FRIENDS.length = 0;

    // Invalidate session on explicit user logout (not forced expiry/other-device)
    if (uid && !reason) {
      invalidateSession(uid).catch(() => {});
    }

    if (reason === 'expired') {
      triggerToast({
        id: 'session-expired-' + Date.now(),
        senderId: 'system',
        senderName: 'Session Guard',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: '⏰ Your session has expired. Please log in again.',
        timestamp: Date.now(),
        isRead: false,
      } as any);
    } else if (reason === 'other_device') {
      triggerToast({
        id: 'other-device-' + Date.now(),
        senderId: 'system',
        senderName: 'Session Guard',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: '📱 You were logged out because your account signed in on another device.',
        timestamp: Date.now(),
        isRead: false,
      } as any);
    }

    navigate('/login');
  }, [user, navigate]);

  // ── Load session on mount / path change ───────────────────────────────────
  useEffect(() => {
    const loadUser = () => {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          // Quick expiry check without Firestore
          if (parsed.sessionExpiry && Date.now() > parsed.sessionExpiry) {
            handleLogout('expired');
            return;
          }
          setUser(parsed);
          Object.assign(MOCK_USER, parsed);
          syncContextWithSession();
        } catch (_) {
          clearLocalSession();
          navigate('/login');
        }
      } else {
        if (!PUBLIC_PATHS.includes(location.pathname)) {
          navigate('/login');
        }
      }
    };

    loadUser();

    // Register PWA service worker
    registerServiceWorker();

    const handleStorage = () => {
      const saved = localStorage.getItem('user_session');
      if (saved) {
        try { setUser(JSON.parse(saved)); } catch (_) {}
      } else {
        // Another tab cleared the session
        if (!PUBLIC_PATHS.includes(location.pathname)) {
          setUser(null);
          navigate('/login');
        }
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [location.pathname]); // eslint-disable-line

  // ── Session validator — runs every 30 seconds ─────────────────────────────
  // Checks: (1) 1-hour expiry, (2) single-device token mismatch
  useEffect(() => {
    if (!user) return;

    const checkSession = async () => {
      const result = await validateSession();
      if (result === 'expired') {
        handleLogout('expired');
      } else if (result === 'other_device') {
        handleLogout('other_device');
      } else if (result === 'must_change_password') {
        // H-2: the server answered /auth/me with 403 MUST_CHANGE_PASSWORD
        // (seed/one-time password). Send the user to the reset flow instead
        // of logging them out — the page's logged-in mode changes the
        // password via POST /auth/change-password.
        navigate('/reset-password');
      } else if (result === 'no_session') {
        handleLogout();
      }
    };

    // Run immediately, then every 30 seconds
    checkSession();
    const sessionIntervalId = setInterval(checkSession, 30_000);
    return () => clearInterval(sessionIntervalId);
  }, [user?.id]); // eslint-disable-line

  // ── Hourly online reward: server-paid from per-day online time ──────
  // No localStorage timer and no document.hidden stop: a plain heartbeat
  // every 60s (background tabs throttle timers, the server credits the
  // capped elapsed gap). Grants arrive in the heartbeat response;
  // mongoService syncs balances and dispatches here only to refresh
  // the session — NO toast popup and NO notification for the hourly
  // reward, Chatgirl inbox message only (user rule 2026-12-23).
  useEffect(() => {
    if (!user || !user.id) return;
    const beat = () => { mongoService.heartbeat(user.id); };
    beat();
    const intervalId = setInterval(beat, 60_000);
    const onReward = (e: Event) => {
      const saved = localStorage.getItem('user_session');
      if (saved) { try { setUser(JSON.parse(saved)); } catch { /* ignore */ } }
    };
    window.addEventListener('hourly-online-reward', onReward);
    return () => { clearInterval(intervalId); window.removeEventListener('hourly-online-reward', onReward); };
  }, [user?.id]); // eslint-disable-line

  // ── Login handler (called from Auth page) ─────────────────────────────────
  const handleLogin = (u: User) => {
    // Staff PIN gate: a fresh login always starts PIN-locked.
    clearStaffPinUnlock();
    setUser(u);
    localStorage.setItem('user_session', JSON.stringify(u));
    Object.assign(MOCK_USER, u);
    syncContextWithSession();
    // H-2: a login response flagging mustChangePassword (seed/one-time
    // password) goes straight to the reset flow — the server blocks every
    // other API call until the password is changed, so /home would be a
    // dead end of 403s.
    if ((u as any).mustChangePassword === true) {
      navigate('/reset-password');
      return;
    }
    navigate('/home');
  };

  // ── Wrap a page element in ProtectedRoute ──────────────────────────────────
  const protect = (element: React.ReactNode) => (
    <ProtectedRoute>{element}</ProtectedRoute>
  );

  // Admin pages: real JWT + DB-role check (ProtectedRoute verifies via
  // GET /auth/me). Matches the server, where every admin endpoint is
  // admin-only — a forged localStorage session no longer opens /admin.
  // Staff PIN gate (2026-12-22): admin/staff tool pages sit behind the
  // PIN screen; the server enforces the same gate on the tool APIs.
  const protectAdmin = (element: React.ReactNode) => (
    <ProtectedRoute requireAdmin><StaffPinGate>{element}</StaffPinGate></ProtectedRoute>
  );

  // Staff pages (Profile Design 2026-12-07): admin OR moderator, verified
  // live via GET /auth/me (ProtectedRoute allowedRoles checks the DB role,
  // not the localStorage session). Used by /manage-user — moderators may
  // VIEW the manage record, but the admin-only tools inside (role
  // assignment, change password, admin-update) stay admin-only on the
  // server; the page hides them for moderators.
  const protectStaff = (element: React.ReactNode) => (
    <ProtectedRoute allowedRoles={['admin', 'moderator']}><StaffPinGate>{element}</StaffPinGate></ProtectedRoute>
  );

  return (
    <>
      <NotificationToast />
      <Routes>
        <Route path="/" element={<Navigate to={user ? '/home' : '/login'} />} />

        {/* Public pages — no sidebar/navbar */}
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/login"   element={<Auth mode="login"  onAuth={handleLogin} />} />
        <Route path="/signup"  element={<Auth mode="signup" onAuth={handleLogin} />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        {/* Public account help (2026-12-26): FAQ + ban/deactivation
            guidance for logged-out members. No guest tickets. */}
        <Route path="/account-help" element={<Support guest />} />

        {/* Authenticated pages — wrapped in Layout + ProtectedRoute */}
        <Route element={<Layout user={user || GUEST_USER} onLogout={handleLogout} />}>
          <Route path="/home"              element={protect(<Home />)} />
          <Route path="/profile"           element={protect(<ErrorBoundary><Profile /></ErrorBoundary>)} />
          {/* Profile Design 2026-12-07: the Apps Center "My Profile" tile
              used to link #/profile/me, which matched /profile/:userId with
              userId 'me' and showed "User not found" for the signed-in
              admin (Mobile-View-Full-Site-Report #1). The tile now links to
              /profile (types.ts MY_PROFILE); this alias keeps any old
              /profile/me link or bookmark working. */}
          <Route path="/profile/me"        element={<Navigate to="/profile" replace />} />
          {/* FIX-03 (round-3 crash fix): /profile/:userId had NO
              ErrorBoundary, unlike /profile — a render crash there
              unmounted the whole app (blank white page, no sidebar,
              no error card). Now it shows the same boundary card. */}
          <Route path="/profile/:userId"   element={protect(<ErrorBoundary><UserProfile /></ErrorBoundary>)} />
          <Route path="/apps"              element={protect(<Apps />)} />
          <Route path="/friends"           element={protect(<Friends />)} />
          <Route path="/chat"              element={protect(<ChatRedirect />)} />
          <Route path="/ranks"             element={protect(<Leaderboard />)} />
          {/* Top Members (2026-12-13): Apps Center Top Member tile —
              full member list by User Rank, #1 to last. */}
          <Route path="/top-members"       element={protect(<TopMembers />)} />
          {/* Achievements (2026-12-14): Apps Center full list of 35;
              profiles show unlocked only + View All to here. */}
          <Route path="/achievements"      element={protect(<Achievements />)} />
          <Route path="/rewards"           element={protect(<Rewards />)} />
          {/* FIX-02: the cricket pages render inside an ErrorBoundary — a
              crash now shows a message + Back button, never a blank
              white page. */}
          <Route path="/cricket-2"         element={protect(<ErrorBoundary><Cricket2 /></ErrorBoundary>)} />
          <Route path="/cricket-multiplayer" element={protect(<ErrorBoundary><CricketMultiplayer /></ErrorBoundary>)} />
          <Route path="/cricket-system-testing" element={protect(<ErrorBoundary><CricketSystemTesting /></ErrorBoundary>)} />
          <Route path="/tournament"        element={protect(<TournamentDashboard />)} />
          <Route path="/quiz"              element={QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps" replace /> : protect(<Quiz />)} />
          {/* Manual Forum Quiz (2026-12-24): announcement board; old Quiz Board stays hidden above. */}
          <Route path="/manual-quiz"       element={protect(<ManualQuiz />)} />
          {/* Tournament Announcement (2026-12-25): match schedule synced to tournaments. */}
          <Route path="/tournament-announcement" element={protect(<TournamentAnnouncement />)} />
          <Route path="/quiz/new"          element={QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps" replace /> : protect(<AddNewQuizForm />)} />
          {/* RP Reward System */}
          <Route path="/rp/host"           element={QUIZ_SYSTEM_HIDDEN ? <Navigate to="/apps" replace /> : protect(<RpHostDashboard />)} />
          <Route path="/rp/champions"      element={protect(<RpChampions />)} />
          <Route path="/rp/cosmetics"      element={protect(<RpCosmetics />)} />
          <Route path="/reward-form"       element={protect(<UniversalRewardForm />)} />
          <Route path="/admin/approvals"   element={protectAdmin(<ExecutiveApprovalDashboard />)} />
          <Route path="/admin/stats"       element={protectAdmin(<SiteStatsDashboard />)} />
          <Route path="/stats"             element={protect(<Statistics />)} />
          <Route path="/stats/:type"       element={protect(<StatsList />)} />
          <Route path="/live-tv"           element={protect(<LiveTVDashboard />)} />
          <Route path="/support"           element={protect(<Support />)} />
          <Route path="/rules"             element={protect(<Rules />)} />
          <Route path="/elite-upgrade"     element={protect(<EliteUpgradeDashboard />)} />
          <Route path="/subscribe"         element={protect(<Subscribe />)} />
          <Route path="/elite-tools"       element={protect(<EliteTools />)} />
          <Route path="/templates"         element={protect(<Templates />)} />
          <Route path="/settings"          element={protect(<Settings />)} />
          <Route path="/shop"              element={protect(<Shop />)} />
          <Route path="/notifications"     element={protect(<Notifications />)} />
          <Route path="/conference"        element={protect(<ConferenceList />)} />
          <Route path="/conference/:roomId" element={protect(<Conference />)} />
          <Route path="/shouts"            element={protect(<ShoutHistory />)} />
          <Route path="/smiley"            element={protect(<Smiley />)} />
          <Route path="/admin"             element={protectAdmin(<AdminPanel />)} />
          <Route path="/manage-user/:userId" element={protectStaff(<ManageUser />)} />
          <Route path="/mod-tools"         element={protectStaff(<ModTools />)} />
          {/* P3: tasks (staff) + permission tick-list (admin only) are
              not registry tools — static routes, ranked above :tool. */}
          <Route path="/mod-tools/tasks"   element={protectStaff(<ModTasks />)} />
          <Route path="/mod-tools/permissions" element={protectAdmin(<ModToolPermissions />)} />
          {/* P2: dedicated mod-accessible tool pages — the destination-gap
              fix for the P1 cards that pointed at admin-only /admin. */}
          <Route path="/mod-tools/:tool"   element={protectStaff(<ModToolRunner />)} />
          <Route path="/coin-game"         element={protect(<GoldenCoinGame />)} />
          <Route path="/coin-leaderboard"  element={protect(<GoldenCoinLeaderboard />)} />
          <Route path="/silver-game"       element={protect(<SilverCoinGame />)} />
          <Route path="/silver-leaderboard" element={protect(<SilverCoinLeaderboard />)} />
          <Route path="/lotto"             element={protect(<LottoService />)} />
          {/* Old Mystery Castle removed (2026-12-23): /castle now redirects to Magic Mystery Castle. */}
          <Route path="/castle"            element={<Navigate to="/magic-mystery-castle" replace />} />
          <Route path="/reminders"         element={protect(<Reminders />)} />
          <Route path="/missions"          element={protect(<DailyMissions />)} />
          <Route path="/ap-leaderboard"    element={protect(<APLeaderboard />)} />
          <Route path="/members"           element={protect(<CommunityMembers />)} />

          {/* 47 site features — new pages */}
          <Route path="/saved"             element={protect(<SavedPosts />)} />
          <Route path="/rooms"             element={protect(<Rooms />)} />
          <Route path="/rooms/:id"         element={protect(<RoomDetail />)} />
          <Route path="/memories"          element={protect(<Memories />)} />
          <Route path="/gifts"             element={protect(<GiftShop />)} />
          <Route path="/spin"              element={protect(<LuckySpin />)} />
          <Route path="/scheduled"         element={protect(<ScheduledShouts />)} />
          <Route path="/duels"             element={protect(<Duels />)} />

          {/* New Feature Routes */}
          <Route path="/clan-wars"         element={protect(<ClanWars />)} />
          <Route path="/wallet"            element={protect(<Wallet />)} />
          <Route path="/converter"         element={protect(<Converter />)} />
          <Route path="/verified"          element={protect(<Verified />)} />
          <Route path="/referrals"         element={protect(<Referrals />)} />
          <Route path="/video-call/:userId" element={protect(<VideoCall />)} />

          {/* New Routes */}
          <Route path="/highlights"        element={protect(<Highlights />)} />
          <Route path="/highlights/top-online" element={protect(<TopOnlineToday />)} />
          <Route path="/today-active"      element={protect(<TodayActiveList />)} />
          <Route path="/challenges"        element={protect(<Challenges />)} />
          <Route path="/forum"             element={protect(<ForumHome />)} />
          <Route path="/forum/cat/:slug"   element={protect(<TopicListView />)} />
          <Route path="/forum/thread/:threadId" element={protect(<ErrorBoundary><TopicThreadDetails /></ErrorBoundary>)} />
          <Route path="/forum/create"      element={protect(<ForumCreateThread />)} />
          <Route path="/timeline"          element={protect(<Timeline />)} />
          <Route path="/requests"          element={protect(<Requests />)} />
          <Route path="/winners"           element={protect(<Winners />)} />
          <Route path="/staff"             element={<ProtectedRoute allowedRoles={['admin', 'moderator']}><StaffForum /></ProtectedRoute>} />
          <Route path="/inbox"             element={protect(<Inbox />)} />
          <Route path="/colorball"         element={protect(<ColorBallGame />)} />
          <Route path="/color-ball-leaderboard" element={protect(<ColorBallLeaderboard />)} />
          <Route path="/monster-catcher"   element={protect(<MonsterCatcher />)} />
          <Route path="/district-conquest" element={protect(<React.Suspense fallback={<div className="p-8 text-center font-bold text-[#1e3a8a]">Loading District Conquest BD...</div>}><DistrictConquest /></React.Suspense>)} />
          {/* Magic Mystery Castle (2026-12-23): daily ticket→bus→target→key game. */}
          <Route path="/magic-mystery-castle" element={protect(<React.Suspense fallback={<div className="p-8 text-center font-bold text-[#1e3a8a]">Loading Magic Mystery Castle...</div>}><MagicMysteryCastle /></React.Suspense>)} />

          {/* BBCode System Routes */}
          <Route path="/bb-dashboard"      element={protect(<BBCodeDashboard />)} />
          <Route path="/bb-editor"         element={protect(<BBCodeEditor />)} />
          <Route path="/bb-guide"          element={<ProtectedRoute><BBCodeGuide /></ProtectedRoute>} />

          {/* New Feature Routes */}
          <Route path="/marketplace"       element={protect(<Marketplace />)} />
          <Route path="/inventory"         element={protect(<Inventory />)} />
          <Route path="/blog"              element={protect(<Blog />)} />
          <Route path="/blog/new"          element={protect(<BlogEditor />)} />
          <Route path="/blog/edit/:id"     element={protect(<BlogEditor />)} />
          <Route path="/blog/view/:id"     element={protect(<BlogViewer />)} />
          <Route path="/clan"              element={protect(<Clan />)} />
          <Route path="/calendar"          element={protect(<Calendar />)} />
          <Route path="/groups"            element={protect(<Groups />)} />
          <Route path="/gallery"           element={protect(<Gallery />)} />
          <Route path="/stories"           element={protect(<Stories />)} />
          {/* FIX-02: catch-all — an unknown / dead link used to render a
              blank white page inside the Layout (no matching route renders
              nothing). Now it shows a message + Back button instead. */}
          {/* Audit C (2026-12-05): aliases for legacy / bookmarked hashes
              that hit the "Page not found" screen — each target is the
              live route. Placed BEFORE the catch-all `*` below so they
              match first; the catch-all still handles everything else.
              `#/elite` is deliberately left out (FIX-18: hidden by design). */}
          <Route path="/messages"    element={<Navigate to="/inbox" replace />} />
          <Route path="/leaderboard"  element={<Navigate to="/ranks" replace />} />
          <Route path="/top-member"   element={<Navigate to="/top-members" replace />} />
          <Route path="/top_member"   element={<Navigate to="/top-members" replace />} />
          {/* Subscribe (2026-12-09): the old /premium page simulated its
              purchase in localStorage, so it was never routed. It now
              redirects to the Shop, where the Elite pack lives now
              (2026-12-24 swap: Reveal packs are on /subscribe). */}
          <Route path="/premium"      element={<Navigate to="/shop" replace />} />
          {/* Most Loved tile (2026-12-07): opens the Ranks page scrolled
              straight to the "Most Loved This Week" section — the tile id
              'most-loved' has no page of its own, so it redirects here. */}
          <Route path="/most-loved"   element={<Navigate to="/ranks?section=most-loved" replace />} />
          <Route path="/leaderboards" element={<Navigate to="/ranks" replace />} />
          <Route path="/rankings"     element={<Navigate to="/ranks" replace />} />
          <Route path="/forums"       element={<Navigate to="/forum" replace />} />
          <Route path="/coin"         element={<Navigate to="/coin-game" replace />} />
          <Route path="/user/:username" element={<UserAliasRedirect />} />
          <Route path="*"                 element={protect(<NotFoundPage />)} />
        </Route>
      </Routes>
    </>
  );
};

const App: React.FC = () => {
  // Hash-routing URL hygiene: shared links like /login#/highlights?tab=shouter
  // or /district-conquest keep a stray pathname the router ignores.
  // Normalize once to /#/route so copied links are always clean.
  React.useEffect(() => {
    const { pathname, search, hash } = window.location;
    if (pathname !== '/') {
      const targetHash = hash.startsWith('#/') ? hash : `#${pathname}${search}`;
      window.history.replaceState(null, '', `/${targetHash}`);
    }
  }, []);
  return (
    <HashRouter>
      <AppContent />
    </HashRouter>
  );
};

export default App;


