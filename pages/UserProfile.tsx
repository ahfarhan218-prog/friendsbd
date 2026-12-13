import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { User, ShoutEntry } from '../types';
import { API_BASE, mongoService, getAuthHeaders } from '../services/mongoService';
import { isUserOnline, lastSeenLabel, isBotUser } from '../services/presence';
import { isPremiumActive, isStaffUser } from '../services/membership';
import PublicRewardHistoryTab from '../components/PublicRewardHistoryTab';
import { uploadImageToImgBB } from '../utils/imgbb';
import ShoutModal from '../components/ShoutModal';
import { triggerToast } from '../components/NotificationToast';
import { formatBalance, formatReputation } from '../utils/formatNumber';
import { formatTotalOnlineTime } from '../utils/formatOnlineTime';
import { normalizeProfile, safeText, safeList, normalizeShout, normalizeThread, normalizePost, normalizeVisitorMessage } from '../utils/safeProfile';
import { isSystemAdminAccount } from '../utils/systemAdmin';
import { formatSerialUserId } from '../utils/serialUserId';
import Avatar from '../components/Avatar';
// Profile Design 2026-12-07: category cards + Last Show box.
import ProfileLastShow from '../components/ProfileLastShow';
import ProfileFeatureCategories from '../components/ProfileFeatureCategories';
import { visitorsApi, blocksApi, duelsApi, profileApi, eliteApi, sfErr, sessionUser } from '../services/siteFeatures';
// Elite Tools (Phase 2: IDENTITY): animated nickname + badge, profile
// theme treatment, animated-cover detection.
import { EliteName, effectiveProfileTheme } from '../components/EliteIdentity';
// Fake-ID detection (2026-12-09): staff-only Linked Accounts + login
// history sections, and the NEW badge for accounts under 7 days old.
import LinkedAccountsSection from '../components/LinkedAccountsSection';
import NewBadge from '../components/NewBadge';
// Template-match (2026-12-07): slideshow header, golden avatar frame,
// profile-complete meter, About Me extras (social/interests + birthday
// countdown) and the 1 Year Member chip — same treatment as Profile.tsx.
import ProfileCoverSlideshow from '../components/ProfileCoverSlideshow';
import { ProfileAvatarFrame } from '../components/ProfileAvatarFrame';
import ProfileCompleteMeter from '../components/ProfileCompleteMeter';
import { ProfileAboutExtras, BirthdayCountdownTag } from '../components/ProfileAboutExtras';
import { membershipYears } from '../utils/profileComplete';

// 2026-12-09 cleanup: formatOnlineTime lived here only for the About Me
// Online Time row, which is removed (the Last Show box shows today's
// time instead) — the helper goes with it; ProfileLastShow keeps its
// own copy.


function xpProgress(points: number, level: number) {
  const base = (level - 1) * 150;
  const cap = level * 150;
  return Math.min(100, Math.round(((points - base) / (cap - base)) * 100));
}

const ROLE_META: Record<string, { label: string; color: string; bg: string; emoji: string }> = {
  admin:     { label: 'Admin',     color: '#f43f5e', bg: 'rgba(244,63,94,0.12)',    emoji: '🛡️' },
  moderator: { label: 'Moderator', color: '#f97316', bg: 'rgba(249,115,22,0.12)',  emoji: '⚖️' },
  user:      { label: 'Member',    color: '#2563eb', bg: 'rgba(37, 99, 235,0.12)',  emoji: '👤' },
};

const ACHIEVEMENTS = [
  { id: 'veteran',  icon: '🏅', label: 'Veteran',     desc: '500 XP',   check: (u: any) => (u.points||0) >= 500 },
  { id: 'premium',  icon: '💎', label: 'FriendsBD Elite', desc: 'Elite',  check: (u: any) => !!u.isPremium },
  { id: 'verified', icon: '✅', label: 'Verified',    desc: 'Verified', check: (u: any) => !!u.isVerified },
  { id: 'elite',    icon: '💎', label: 'Elite',       desc: 'Lv.10',    check: (u: any) => (u.level||0) >= 10 },
  { id: 'goldrush', icon: '🪙', label: 'Gold Rush',   desc: '10 coins', check: (u: any) => (u.goldenCoins||0) >= 10 },
  { id: 'social',   icon: '💬', label: 'Social',      desc: '50 plusses',check: (u: any) => (u.plusses||0) >= 50 },
  { id: 'ap_king',  icon: '⚡', label: 'AP King',     desc: '500 AP',   check: (u: any) => (u.ap||0) >= 500 },
  { id: 'silver',   icon: '🔘', label: 'Silver Pro',  desc: '100 silver',check: (u: any) => (u.silverPoints||0) >= 100 },
];

const GAMIFIED_BADGES: Record<string, { label: string; icon: string; color: string; bg: string }> = {
  prediction_master: { label: 'Prediction Master', icon: '🔮', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
  league_champion:   { label: 'League Champion',   icon: '🥇', color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  shout_king:        { label: 'Shout King',        icon: '💥', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
  night_owl:         { label: 'Night Owl',         icon: '🌙', color: 'text-indigo-700', bg: 'bg-indigo-50 border-indigo-200' },
  coin_tycoon:       { label: 'Coin Tycoon',       icon: '💎', color: 'text-cyan-700', bg: 'bg-cyan-50 border-cyan-200' },
  verified_merchant: { label: 'Verified Merchant', icon: '🛡️', color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' }
};

const UserProfile: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  const [viewerSession, setViewerSession] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);
  const navigate = useNavigate();

  const [profile, setProfile] = useState<any>(null);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [authErr, setAuthErr] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioText, setBioText] = useState('');
  const [userThreads, setUserThreads] = useState<any[]>([]);
  const [allForumThreads, setAllForumThreads] = useState<any[]>([]);
  const [userPosts, setUserPosts] = useState<any[]>([]);
  const [activitySubTab, setActivitySubTab] = useState<'topics' | 'posts' | 'shouts'>('topics');

  const fileInputRef = useRef<HTMLInputElement>(null);
  // Template-match (2026-12-07): cover upload (owner only) — the other
  // user's profile never had a cover handler; the slideshow's Change
  // Cover button needs one. Hook above the early returns, per the
  // Rules-of-Hooks fix (PR #86).
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverUploading, setCoverUploading] = useState(false);
  // Rules of Hooks (live crash 2026-12-07): these scroll-target refs MUST
  // be declared here, before the early returns below. Declaring a hook
  // after an early return changes the hook count between the loading
  // render and the loaded render; production React then misaligns hook
  // state and throws #310 on load. Never move a hook below a return.
  const activityRef = useRef<HTMLDivElement>(null);
  const achievementsRef = useRef<HTMLDivElement>(null);
  const guestbookRef = useRef<HTMLDivElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [avatarShoutId, setAvatarShoutId] = useState<string | null>(null);
  const [showShoutModal, setShowShoutModal] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);

  const [editingAbout, setEditingAbout] = useState(false);
  const [editLoc, setEditLoc] = useState('');
  const [editGen, setEditGen] = useState('Male');
  const [editEdu, setEditEdu] = useState('');
  const [editWork, setEditWork] = useState('');

  const [statusInput, setStatusInput] = useState('');
  const [visitorMessages, setVisitorMessages] = useState<any[]>([]);
  // ── 47 site features: visit recording, mute/block, duel challenge ──
  const [blockState, setBlockState] = useState<'mute' | 'block' | null>(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [duelGame, setDuelGame] = useState<'ludo' | 'cricket' | 'colorball'>('ludo');
  const [duelBusy, setDuelBusy] = useState(false);
  const [duelSent, setDuelSent] = useState(false);
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite arena toggle: double prizes, both duelists must be Elite.
  const viewerElite = isPremiumActive(sessionUser());
  const [eliteDuel, setEliteDuel] = useState(false);

  // Record the visit once (server dedupes same viewer+day, never records
  // ghost-mode viewers or self) and load this viewer's mute/block state.
  useEffect(() => {
    if (!profile?.id || !viewerSession?.id) return;
    if (String(profile.id) !== String(viewerSession.id)) {
      visitorsApi.record(String(profile.id)).catch(() => {});
    }
    blocksApi.mine()
      .then(list => {
        const found = (Array.isArray(list) ? list : []).find(b => String(b.targetUserId) === String(profile.id));
        setBlockState(found ? found.kind : null);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, viewerSession?.id]);

  const toggleBlock = async (kind: 'mute' | 'block') => {
    if (!profile?.id || blockBusy) return;
    setBlockBusy(true);
    try {
      if (blockState === kind) {
        await blocksApi.remove(String(profile.id));
        setBlockState(null);
        triggerToast({ id: 'unblock-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: kind === 'block' ? 'User unblocked.' : 'User unmuted.', timestamp: Date.now(), isRead: false });
      } else {
        await blocksApi.add(String(profile.id), kind);
        setBlockState(kind);
        triggerToast({ id: 'block-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: kind === 'block' ? 'User blocked — their shouts and DMs are hidden from you.' : 'User muted — their shouts are hidden from your feed.', timestamp: Date.now(), isRead: false });
      }
    } catch (e: any) {
      triggerToast({ id: 'block-fail-' + Date.now(), senderId: 'system', senderName: 'System', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false });
    } finally {
      setBlockBusy(false);
    }
  };

  const challengeDuel = async () => {
    if (!profile?.id || duelBusy) return;
    setDuelBusy(true);
    try {
      await duelsApi.challenge(String(profile.id), duelGame, eliteDuel);
      setDuelSent(true);
      triggerToast({ id: 'duel-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: `${eliteDuel ? '👑 Elite ' : ''}⚔️ ${duelGame} duel challenge sent to ${profile.name}!`, timestamp: Date.now(), isRead: false });
    } catch (e: any) {
      triggerToast({ id: 'duel-fail-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false });
    } finally {
      setDuelBusy(false);
    }
  };

  const isBirthdayToday = (() => {
    if (!profile?.dateOfBirth) return false;
    const d = new Date(profile.dateOfBirth);
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  })();

  useEffect(() => {
    if (!profile) return;
    const profileShouts = shouts.filter(s => s.userId === profile.id && s.content.includes('Updated their profile picture'));
    if (profileShouts.length > 0) {
      profileShouts.sort((a, b) => b.timestamp - a.timestamp);
      setAvatarShoutId(profileShouts[0].id);
    }
  }, [shouts, profile]);

  const currentUser = allUsers.find(u => u.id === viewerSession?.id);

  useEffect(() => {
    if (currentUser && profile) {
      setIsFollowing(currentUser.following?.includes(profile.id) || false);
    }
    // Heal the stale stored session (same root cause as the isStaff fix
    // below): if the server record says the viewer's role changed since
    // login, persist it so the Layout ADM badge and other session-role
    // checks see the fresh role too. Only touches role fields, never
    // anything the server owns (points/AP/coins).
    if (currentUser) {
      try {
        const s = JSON.parse(localStorage.getItem('user_session') || '{}');
        if (s.id === currentUser.id && (s.role !== (currentUser as any).role || s.user_role !== (currentUser as any).user_role)) {
          localStorage.setItem('user_session', JSON.stringify({ ...s, role: (currentUser as any).role, user_role: (currentUser as any).user_role }));
          setViewerSession((prev: any) => (prev ? { ...prev, role: (currentUser as any).role, user_role: (currentUser as any).user_role } : prev));
        }
      } catch {}
    }
  }, [currentUser, profile]);

  const handleFollow = async () => {
    if (!currentUser || !profile) return;
    const newIsFollowing = !isFollowing;
    setIsFollowing(newIsFollowing);
    try {
      // Follow state lives on the server now (PR #17): PATCHing
      // following/followers is dropped, so use the /follow endpoints.
      const res = await fetch(`${API_BASE}/users/${profile.id}/follow`, { method: newIsFollowing ? 'POST' : 'DELETE', headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Follow failed');
      const data = await res.json();
      setProfile((p: any) => p ? { ...p, followers: data.followers } : p);
      setAllUsers(prev => prev.map(u => u.id === currentUser.id ? { ...u, following: newIsFollowing ? [...(u.following || []), profile.id] : (u.following || []).filter((x: string) => x !== profile.id) } : u));

      // NEW: the followed user gets a friend-request notification, so the
      // Requests page (which reads FRIEND_REQ notifications) actually has
      // something to show. FRIEND_REQ was never sent by anyone before.
      if (newIsFollowing) {
        import('../services/notificationService').then(({ notificationService }) => {
          notificationService.sendNotification(
            profile.id,
            'FRIEND_REQ',
            { id: currentUser.id, name: currentUser.name, avatar: currentUser.avatar },
            `started following you.`,
            `/profile/${currentUser.username || currentUser.id}`
          );
        }).catch(err => console.warn('Follow notification error:', err));
      }
    } catch (err) {
      console.error('Follow toggle failed', err);
      setIsFollowing(!newIsFollowing);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    setUploadingAvatar(true);
    try {
      const imageUrl = await uploadImageToImgBB(file);
      // updateUser swallows PATCH failures (returns false) — a failed save
      // must NOT toast success or post the avatar shout.
      const saved = await mongoService.updateUser(profile.id, { avatar: imageUrl });
      if (!saved) throw new Error('Photo uploaded but could not be saved to your profile. Please try again.');
      const shoutId = 'sh_' + Date.now();
      const newShout = { id: shoutId, displayId: Date.now(), user: profile.name, username: profile.username, userId: profile.id, avatar: imageUrl, content: `Updated their profile picture \n\n [img]${imageUrl}[/img]`, time: 'Just now', timestamp: Date.now(), userReactions: {}, replies: [], isPremium: !!profile.isPremium, isPinned: false, isClosed: false };
      await mongoService.addShout(newShout as any);
      triggerToast({ id: 'avatar-update', type: 'SYSTEM', message: 'Profile picture updated!', senderId: 'system', senderName: 'System', senderAvatar: imageUrl, timestamp: Date.now(), isRead: false });
      setProfile({ ...profile, avatar: imageUrl });
      try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, avatar: imageUrl })); } catch {}
    } catch (err: any) {
      triggerToast({ id: 'avatar-error', type: 'SYSTEM', message: 'Failed to upload: ' + err.message, senderId: 'system', senderName: 'System', senderAvatar: 'https://picsum.photos/seed/sys/200', timestamp: Date.now(), isRead: false });
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Template-match (2026-12-07): cover upload for the owner's own
  // profile — mirrors Profile.tsx's handler (same imgbb upload, same
  // PATCH, same toasts). No cover handler existed here before.
  // Elite Tools (Phase 2): a video file is an animated cover — Elite
  // only, mp4/webm, max 5 MB, through POST /api/upload.
  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    const isVideoFile = file.type === 'video/mp4' || file.type === 'video/webm' || /\.mp4$/i.test(file.name) || /\.webm$/i.test(file.name);
    setCoverUploading(true);
    try {
      let imageUrl: string;
      let coverType: 'image' | 'video' = 'image';
      if (isVideoFile) {
        if (!isPremiumActive(profile)) throw new Error('Animated covers are an Elite benefit. Subscribe to unlock them.');
        if (file.size > 5 * 1024 * 1024) throw new Error('Video cover must be at most 5 MB.');
        imageUrl = await eliteApi.uploadCoverVideo(file);
        coverType = 'video';
      } else {
        imageUrl = await uploadImageToImgBB(file);
      }
      const saved = await profileApi.updateMe({ coverPhoto: imageUrl, coverType });
      if (!saved) throw new Error('Cover uploaded but could not be saved to your profile. Please try again.');
      triggerToast({ id: 'cover-update', type: 'SYSTEM', message: coverType === 'video' ? 'Animated cover is live!' : 'Cover photo updated!', senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
      setProfile({ ...profile, coverPhoto: imageUrl, coverType });
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, coverPhoto: imageUrl, coverType }));
    } catch (err: any) {
      triggerToast({ id: 'cover-fail', type: 'SYSTEM', message: 'Failed to upload cover: ' + sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    }
    finally { setCoverUploading(false); if (coverInputRef.current) coverInputRef.current.value = ''; }
  };

  const saveAboutMe = async () => {
    if (!profile) return;
    const updates = { fromCountry: editLoc, gender: editGen, education: editEdu, work: editWork };
    try {
      await mongoService.updateUser(profile.id, updates);
      setProfile((p: any) => p ? { ...p, ...updates } : p);
      try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, ...updates })); } catch {}
      setEditingAbout(false);
    } catch(err) { console.error(err); }
  };

  useEffect(() => {
    if (profile) {
      setEditLoc(profile.fromCountry || 'Bangladesh');
      setEditGen(profile.gender || 'Not specified');
      setEditEdu(profile.education || '');
      setEditWork(profile.work || '');
    }
  }, [profile]);

  useEffect(() => {
    let active = true;
    try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); if (s && s.id) setViewerSession(s); } catch {}
    if (!userId) { setNotFound(true); setLoading(false); return; }
    setLoading(true);
    const loadTargetUser = async () => {
      try {
        // FIX (2026-12-01, "User not found" on other users' profiles):
        // GET /users/:userId requires authenticateToken since the security
        // hardening (H-7) — it resolves BOTH id and username server-side,
        // but this raw fetch sent no Authorization header, so the server
        // answered 401 and the code below treated every 401 as "not found".
        // Send the token; a 401 now means the session expired (go to login),
        // and only a real 404 means the user does not exist.
        const res = await fetch(`${API_BASE}/users/${userId}`, { headers: getAuthHeaders() });
        if (res.status === 401) {
          if (active) { setAuthErr('Session expired. Please log in again.'); setLoading(false); }
        } else if (res.ok) {
          const userData = await res.json();
          if (active) {
            const safeProfileData = normalizeProfile(userData);
            // React #310 guard (live crash 2026-12-07): see utils/safeProfile.
            // The profile renders many record fields directly; coerce the
            // record back to its declared types here, the single point
            // where API data enters profile state.
            setProfile(safeProfileData);
            setNotFound(false);
            try {
              const [shoutsRes, usersRes, actRes, threadsRes, postsRes] = await Promise.all([
                fetch(`${API_BASE}/shouts`), fetch(`${API_BASE}/users`, { headers: getAuthHeaders() }), fetch(`${API_BASE}/activities`), fetch(`${API_BASE}/forum/threads`), fetch(`${API_BASE}/forum/posts`)
              ]);
              if (shoutsRes.ok) { const shoutsData = await shoutsRes.json(); setShouts(safeList(shoutsData, normalizeShout).filter((s: any) => s.userId === userData.id || s.username === userData.username)); }
              // Round 2: the raw /users list feeds `currentUser` — the
              // follow effect does currentUser.following?.includes(...),
              // which throws if following is not an array. Normalise
              // every record (role/musicStatus/following included).
              if (usersRes.ok) { const usersData = await usersRes.json(); setAllUsers(safeList(usersData, normalizeProfile)); }
              if (threadsRes.ok) { const threadsData = await threadsRes.json(); setAllForumThreads(safeList(threadsData, normalizeThread)); setUserThreads(safeList(threadsData, normalizeThread).filter((t: any) => t.authorId === userData.id)); }
              if (postsRes.ok) { const postsData = await postsRes.json(); setUserPosts(safeList(postsData, normalizePost).filter((p: any) => p.authorId === userData.id && !p.is_deleted)); }
              const vmRes = await fetch(`${API_BASE}/visitor-messages/${userData.id}`);
              if (vmRes.ok) { const vmData = await vmRes.json(); setVisitorMessages(safeList(vmData, normalizeVisitorMessage)); }
            } catch (e) { console.warn('Failed related fetches'); }
            setLoading(false);
          }
        } else { if (active) { setNotFound(true); setLoading(false); } }
      } catch (err) { console.error('Failed to load target user', err); if (active) { setNotFound(true); setLoading(false); } }
    };
    loadTargetUser();
    return () => { active = false; };
  }, [userId]);

  // Wallet audit M9: live refresh — the page used to fetch the user
  // record ONCE, so balances went stale while open. Same 5s
  // listenUser poller Profile uses: re-fetch the record (public
  // projection for another user, full record for self) and refresh the
  // profile state. Related lists (shouts/threads/posts) stay one-off.
  useEffect(() => {
    if (!userId) return;
    const unsub = mongoService.listenUser(userId, (userData) => {
      if (!userData) return;
      setProfile(normalizeProfile(userData));
    });
    return unsub;
  }, [userId]);

  const saveBio = useCallback(async () => {
    if (!profile) return;
    setProfile((p: any) => p ? { ...p, bio: bioText } : p);
    await mongoService.updateUser(profile.id, { bio: bioText } as any);
    try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, bio: bioText })); } catch {}
    setEditingBio(false);
  }, [profile, bioText]);

  const updatePremiumSettings = useCallback(async (updates: any) => {
    if (!profile) return;
    setProfile((p: any) => ({ ...p, ...updates }));
    await mongoService.updateUser(profile.id, updates as any);
    try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, ...updates })); } catch {}
  }, [profile]);

  const handleReaction = async (shoutId: string, reaction: string) => {
    const session = JSON.parse(localStorage.getItem('user_session') || 'null');
    if (!session) return;
    try {
      const res = await fetch(`${API_BASE}/shouts/${shoutId}/react`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ reaction }) });
      if (res.ok) { const { userReactions } = await res.json(); setShouts((prev: any) => prev.map((s: any) => s.id === shoutId ? { ...s, userReactions } : s)); }
    } catch (err) { console.error(err); }
  };

  if (loading) return (
    <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden">
      <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
    </div>
  );
  if (notFound) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center gap-4 p-4 sm:p-8 overflow-x-hidden">
      <p className="text-red-600 font-bold text-sm">User not found.</p>
      <button onClick={() => navigate('/')} className="bg-blue-600 text-white font-bold text-sm px-3 sm:px-6 py-3 rounded-xl hover:bg-blue-500">Go Home</button>
    </div>
  );
  if (authErr || !profile) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center gap-4 p-4 sm:p-8 overflow-x-hidden">
      <p className="text-red-600 font-bold text-sm">{authErr || 'Profile not found.'}</p>
      <button onClick={() => navigate('/login')} className="bg-blue-600 text-white font-bold text-sm px-3 sm:px-6 py-3 rounded-xl hover:bg-blue-500">Go to Login</button>
    </div>
  );

  // FIX (2026-12-01, "Edit This User" link missing on user profiles):
  // isStaff used to read `role` from `viewerSession` — a frozen copy of the
  // login response in localStorage `user_session`, written once at login
  // (App.tsx handleLogin) and never re-synced from the server afterwards
  // (Layout/App only mutate online-time/plusses/bio in it). A role granted
  // or changed after that login left isStaff permanently false, hiding the
  // whole Admin Control Panel card (incl. "Edit This User"). AdminPanel
  // itself verifies the role live via GET /auth/me, so the panel worked
  // while this link stayed hidden. Derive staff from the fresh server
  // record instead — `currentUser` comes from authenticated GET /users,
  // already fetched on this page — falling back to the stored session.
  // Check BOTH role fields against the shared staff definition
  // (services/membership.ts): an account that is staff via `user_role`
  // only (head_moderator, senior_moderator, …) counts as staff, and so
  // does one that is staff via `role` only.
  // FIX-10: shared staff definition (role OR user_role holding a staff tier).
  const viewerRecord: any = currentUser || viewerSession;
  const isStaff = isStaffUser(viewerRecord);
  // Profile Design 2026-12-07: the Manage link must match the server gate
  // exactly — the /manage-user route and GET /:id/manage admit only DB
  // `role` admin/moderator. isStaff (role OR user_role) is broader: a
  // head_moderator whose role is still 'user' would see the link but be
  // bounced to /home by the route guard. Gate the link on the role only.
  // The Admin Panel card itself stays isStaff-gated (pre-existing).
  const viewerCanManage = viewerRecord?.role === 'admin' || viewerRecord?.role === 'moderator';
  // FIX-09: shared premium definition — flag set and not expired;
  // a missing expiry means "never expires" (seeded premium accounts).
  const premiumActive = isPremiumActive(profile);
  // Elite Tools (Phase 2): the profile theme the owner actually renders
  // — the stored id, but only while the owner is active Elite.
  const profileTheme = effectiveProfileTheme(profile);
  const isOwnProfile = viewerSession?.id === profile?.id;

  const roleMeta = ROLE_META[profile.role || 'user'] || ROLE_META.user;
  const earned = ACHIEVEMENTS.filter(a => a.check(profile));
  const lvl = profile.level || 1;
  const pts = profile.points || 0;
  const progress = xpProgress(pts, lvl);
  const online = isUserOnline(profile);
  const onlineLabel = isBotUser(profile) ? 'Always online' : profile.ghostMode ? 'Offline' : online ? 'Online now' : (lastSeenLabel(profile) || 'Offline');
  const shareProfile = async () => {
    const url = `${window.location.origin}/#/profile/${profile.username || profile.id}`;
    try { await navigator.clipboard.writeText(url); } catch {
      const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
    }
    setShareCopied(true);
    triggerToast({ id: 'profile-share', type: 'SYSTEM', message: 'Profile link copied!', senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    setTimeout(() => setShareCopied(false), 2000);
  };

  // Profile Design 2026-12-07: the Guestbook row scrolls to the
  // Visitor Messages section.
  // (activityRef / achievementsRef / guestbookRef are declared with the
  // other refs at the top of the component — Rules of Hooks, see above.)
  // 2026-12-09 cleanup: the Activity Overview tiles are display-only
  // now (no tab-switching onClick), so openActivityTab is gone — the
  // Activity tabs below do the switching.
  const openGuestbook = () => {
    guestbookRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Wallet PUBLIC including balances (user decision 2026-12-10, built
  // 2026-12-12): a visitor sees the VISITED user's balances — the server
  // public projection carries them now. Unknown values show "—", never
  // a fake 0 and never the viewer's numbers. Same tiles as Profile.tsx.
  const bal = (v: any) => (typeof v === 'number' ? v : '—');
  const walletItems = [
    // 2026-12-09 cleanup (AP check): ACTIVE POINTS (`ap`) and TOTAL AP
    // (`totalAp`) are genuinely DIFFERENT fields, so both rows stay.
    // `ap` is the spendable balance (server/routes/ap.js: decreased by
    // deductions/spending); `totalAp` is lifetime AP earned (only ever
    // increased, never decreased). Same source family, different values.
    { label: 'Active Points', value: bal(profile.ap), icon: '⚡', color: '#f97316' },
    // Wallet audit E4: Total AP is lifetime AP earned — if totalAp is
    // missing, show "—", never the spendable `ap` as a lifetime total.
    { label: 'Total AP', value: bal(profile.totalAp), icon: '📊', color: '#c084fc' },
    { label: 'Today AP', value: bal(profile.todayAp), icon: '📅', color: '#0ea5e9' },
    { label: 'Profile Points', value: bal(profile.points), icon: '⭐', color: '#fbbf24' },
    { label: 'Golden Coins', value: bal(profile.goldenCoins), icon: '🪙', color: '#f59e0b' },
    { label: 'Silver Points', value: bal(profile.silverPoints), icon: '🔘', color: '#94a3b8' },
    { label: 'Color Balls', value: bal(profile.colorBalls), icon: '🎨', color: '#3b82f6' },
    { label: 'Golden Balls', value: bal(profile.goldenBalls), icon: '🏐', color: '#eab308' },
    { label: 'Plusses', value: bal(profile.plusses), icon: '➕', color: '#3b82f6' },
    // Wallet audit E8: "AP Balance" (same `ap` as Active Points) and
    // "Total RP" (same `reputation_points` as Reputation) were
    // duplicate tiles — removed. E6: "Total Plusses" was a dead counter
    // (total_plusses is never written server-side) — removed. #4:
    // "Magic Points" is a dead field (no server earn, no spend) —
    // removed.
    // AUDIT-B: nothing awards reputation — a stored 0 means "none yet",
    // so render an em-dash instead of a misleading 0 (formatReputation).
    { label: 'Reputation', value: formatReputation(profile.reputation_points), icon: '💎', color: '#3b82f6' },
    { label: 'Taka Balance', value: bal(profile.balance_taka), icon: '💵', color: '#22c55e' },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#dbeafe] to-[#f0f7ff] font-sans pb-4 sm:pb-20 overflow-x-hidden text-slate-900">
      <style>{`
        @keyframes gradient-shift { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
        .pf-card { background:#fff; border:1px solid #dbeafe; border-radius:20px; box-shadow:0 2px 10px rgba(37,99,235,.07); transition:all .3s; }
        .pf-card:hover { border-color:rgba(37,99,235,0.15); }
        .pf-glass { background:rgba(239,246,255,0.8); border:1px solid #dbeafe; backdrop-filter:blur(20px); }
        .pf-mini-stat { background:#eff6ff; border:1px solid #dbeafe; border-radius:16px; padding:16px 12px; text-align:center; transition:all .3s; }
        .pf-mini-stat:hover { border-color:rgba(37,99,235,0.3); transform:translateY(-2px); background:rgba(37,99,235,0.1); }
        .pf-input { background:#eff6ff; border:1px solid #dbeafe; border-radius:12px; padding:10px 14px; color:#0f172a; font-size:0.85rem; outline:none; transition:all .3s; }
        .pf-input:focus { border-color:#3b82f6; background:#fff; }
        .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
        .pf-btn-primary { background:#2563eb; color:#fff; }
        .pf-btn-primary:hover { transform:translateY(-1px); background:#1d4ed8; box-shadow:0 8px 25px rgba(37,99,235,0.3); }
        .pf-btn-secondary { background:#eff6ff; color:#64748b; }
        .pf-btn-secondary:hover { background:#dbeafe; color:#0f172a; }
        .pf-btn-ghost { background:#eff6ff; color:#1d4ed8; border:1px solid #dbeafe; }
        .pf-btn-ghost:hover { background:#dbeafe; }
        .pf-btn-follow { background:linear-gradient(135deg,#2563eb,#3b82f6); color:#fff; }
        .pf-btn-follow:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37,99,235,0.3); }
        .pf-btn-following { background:#eff6ff; color:#1d4ed8; border:1px solid #dbeafe; }
        .pf-btn-following:hover { background:#dbeafe; }
        .pf-tab { padding:8px 16px; border-radius:12px; font-size:0.75rem; font-weight:700; color:#64748b; cursor:pointer; transition:all .3s; background:transparent; border:none; white-space:nowrap; }
        .pf-tab-active { background:rgba(37,99,235,0.15); color:#1d4ed8; }
        .pf-tab:hover { color:#0f172a; }
        .pf-toggle { width:44px; height:24px; border-radius:12px; border:none; cursor:pointer; position:relative; transition:all .3s; }
        .pf-toggle-knob { width:18px; height:18px; border-radius:50%; background:#fff; position:absolute; top:3px; transition:all .3s; box-shadow:0 2px 4px rgba(15,23,42,0.2); }
        ::-webkit-scrollbar { width:4px; } ::-webkit-scrollbar-track { background:transparent; } ::-webkit-scrollbar-thumb { background:#bfdbfe; border-radius:4px; }
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #bfdbfe; border-radius: 10px; }
      `}</style>

      {/* Header — template-match (2026-12-07): 3-slide cover slideshow,
          same as Profile.tsx. The member's own cover photo is slide 1
          when set; otherwise the template's 3 illustrations. This page
          previously rendered only a static gradient — no cover photo
          at all. */}
      <input type="file" accept="image/*,video/mp4,video/webm" ref={coverInputRef} onChange={handleCoverUpload} hidden />
      <ProfileCoverSlideshow
        coverPhoto={profile.coverPhoto}
        coverType={profile.coverType}
        isElite={premiumActive}
        isOwner={!!isOwnProfile}
        coverUploading={coverUploading}
        shareCopied={shareCopied}
        onBack={() => navigate(-1)}
        onShare={shareProfile}
        onChangeCover={() => coverInputRef.current?.click()}
      />

      <div className="mx-auto max-w-6xl px-4 sm:px-6 -mt-20 relative z-10">
        <div className="flex flex-col lg:flex-row gap-6">

          {/* Left Column */}
          <div className="lg:w-80 shrink-0">
            {/* Profile Card — Elite Tools (Phase 2): the owner's Elite
                theme tints the card's top border and adds a gradient
                strip + theme chip; non-Elite renders the default. */}
            <div className="pf-card p-4 sm:p-6 text-center" style={profileTheme.id !== 'default' ? { borderTop: `4px solid ${profileTheme.accent}` } : undefined}>
              {profileTheme.id !== 'default' && (
                <div className="h-2 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 mb-4 rounded-t-2xl" style={{ background: profileTheme.gradient }} />
              )}
              <input type="file" accept="image/*" ref={fileInputRef} onChange={handleAvatarUpload} hidden />
              <div className="relative inline-block" onClick={() => { if (isOwnProfile) { fileInputRef.current?.click(); } else if (avatarShoutId) { setShowShoutModal(avatarShoutId); } }} style={{ cursor: isOwnProfile || avatarShoutId ? 'pointer' : 'default' }}>
                <div className="relative">
                  {/* Template-match (2026-12-07): golden frame ring from the
                      member's equipped cosmetics (activeCosmetics.frame). */}
                  <ProfileAvatarFrame frame={profile.activeCosmetics?.frame}>
                    <Avatar src={profile.avatar} name={profile.name} className="w-24 h-24 rounded-2xl object-cover border-2 border-blue-500/30 mx-auto shadow-xl" textClassName="text-2xl" style={{ animation: 'float 4s ease-in-out infinite' }} />
                  </ProfileAvatarFrame>
                  {uploadingAvatar && <div className="absolute inset-0 bg-black/60 rounded-2xl flex items-center justify-center"><div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" /></div>}
                  {isOwnProfile && (
                    <button onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }} className="absolute -bottom-1 -right-1 w-8 h-8 bg-blue-600 text-white rounded-xl flex items-center justify-center border-2 border-[#f0f7ff] shadow-lg hover:bg-blue-500 transition-all">
                      <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                    </button>
                  )}
                </div>
                <span className={`absolute bottom-1 right-3 w-3.5 h-3.5 rounded-full border-2 border-[#f0f7ff] ${online ? 'bg-emerald-500' : 'bg-slate-400'}`} title={onlineLabel} />
              </div>

              <h1 className="text-xl font-black text-slate-900 mt-4 flex flex-wrap items-center justify-center gap-2">
                <EliteName user={profile} name={profile.name} showBadge className="text-xl font-black" /> <NewBadge createdAt={profile.createdAt} /> {profile.isVerified && <svg width="20" height="20" className="w-5 h-5 text-blue-600" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>}
              </h1>

              <div className="inline-flex flex-wrap items-center gap-1.5 mt-2 px-3 py-1 rounded-full text-sm font-bold" style={{
                background: roleMeta.bg,
                color: roleMeta.color
              }}>
                {roleMeta.emoji} {roleMeta.label}
              </div>

              <p className="text-sm font-bold text-slate-500 mt-1.5">@{profile.username}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${online ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                  <span className={`w-2 h-2 rounded-full ${online ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                  {onlineLabel}
                </span>
                {/* Template-match (2026-12-07): the template has NO Elite
                    chip in the header — premium stays visible in the
                    Wallet card and Admin panel. 1 Year Member chip from
                    the real createdAt. */}
                {membershipYears(profile.createdAt) >= 1 && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 border border-amber-500/20">🎖️ {membershipYears(profile.createdAt)} Year Member</span>
                )}
                {profileTheme.id !== 'default' && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold border" style={{ background: profileTheme.soft, color: profileTheme.accent, borderColor: profileTheme.accent + '55' }}>🌈 {profileTheme.label} Theme</span>
                )}
              </div>

              {profile.customStatus && (
                <p className="text-sm text-blue-700 mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                  {profile.customStatus}
                </p>
              )}

              {/* Level Bar — `points` is public since 2026-12-12; the
                  "—" guard stays for malformed/legacy records. */}
              <div className="mt-4 px-2">
                <div className="flex justify-between text-xs sm:text-sm text-slate-500 font-bold mb-1.5">
                  <span>Level {lvl}</span>
                  <span>{typeof profile.points === 'number' ? formatBalance(profile.points) : '—'} / {lvl * 150} XP</span>
                </div>
                <div className="h-1.5 bg-[#eff6ff] rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-blue-500 transition-all duration-500" style={{ width: `${progress}%` }} />
                </div>
              </div>

              {/* Bio */}
              <div className="mt-4 px-1">
                {editingBio ? (
                  <div className="space-y-2">
                    <textarea className="pf-input w-full resize-none" value={bioText} maxLength={150} rows={3} autoFocus onChange={e => setBioText(e.target.value)} placeholder="Tell people about yourself…" />
                    <div className="flex items-center justify-between">
                      <span className="text-xs sm:text-sm text-slate-500">{bioText.length}/150</span>
                      <div className="flex flex-wrap gap-2">
                        <button className="pf-btn pf-btn-ghost" onClick={() => setEditingBio(false)}>Cancel</button>
                        <button className="pf-btn pf-btn-primary" onClick={saveBio}>Save Bio</button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500 leading-relaxed cursor-pointer hover:text-slate-900 transition-colors" onClick={() => isOwnProfile && setEditingBio(true)}>
                    {profile.bio || (isOwnProfile ? 'Tap to add your bio ✏️' : 'No bio yet.')}
                  </p>
                )}
              </div>

              {/* Status / mood / music / birthday (47 site features) */}
              {(profile.status || profile.mood || profile.musicStatus?.track) && (
                <div className="mt-3 space-y-1 text-center">
                  {profile.status && <p className="text-sm text-slate-700 font-medium">💭 {profile.status}</p>}
                  {profile.mood && <p className="text-sm text-slate-500">Mood: <span className="font-bold text-slate-700">{profile.mood}</span></p>}
                  {profile.musicStatus?.track && (
                    <p className="text-sm text-slate-600">🎵 {profile.musicStatus.track}{profile.musicStatus.artist ? ` — ${profile.musicStatus.artist}` : ''}</p>
                  )}
                </div>
              )}
              {isBirthdayToday && <p className="text-sm font-black text-amber-700 text-center mt-2">🎂 Birthday today! 🎉</p>}

              {/* Follow / Message / Edit Buttons */}
              <div className="flex flex-wrap gap-2 mt-5">
                {!isOwnProfile ? (
                  <>
                    <button onClick={() => navigate('/chat?userId=' + profile.id)} className="pf-btn pf-btn-primary flex flex-wrap-1 flex flex-wrap items-center justify-center gap-1.5">
                      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
                      Message
                    </button>
                    <button onClick={handleFollow} className={`pf-btn flex flex-wrap-1 flex flex-wrap items-center justify-center gap-1.5 ${isFollowing ? 'pf-btn-ghost' : 'pf-btn-follow'}`}>
                      {isFollowing ? (
                        <><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg> Following</>
                      ) : (
                        <><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg> Follow</>
                      )}
                    </button>
                    {/* Duel challenge (47 site features) */}
                    <div className="flex flex-wrap gap-2 w-full">
                      <select value={duelGame} onChange={e => setDuelGame(e.target.value as any)} disabled={duelSent}
                        className="pf-input !w-auto flex-1 min-w-[120px]" aria-label="Duel game">
                        <option value="ludo">🎲 Ludo</option>
                        <option value="cricket">🏏 Cricket</option>
                        <option value="colorball">🎨 Color Ball</option>
                      </select>
                      {viewerElite && (
                        <button onClick={() => setEliteDuel(v => !v)} disabled={duelSent}
                          className={`pf-btn flex-1 min-w-[140px] ${eliteDuel ? '!bg-amber-400 !text-amber-950' : 'pf-btn-ghost'}`}
                          title="Elite arena — both duelists must be Elite, winner gets +40 RP + 20 golden">
                          👑 Elite arena {eliteDuel ? '· on' : ''}
                        </button>
                      )}
                      <button onClick={challengeDuel} disabled={duelBusy || duelSent} className="pf-btn pf-btn-primary flex-1 min-w-[140px]">
                        {duelBusy ? 'Sending…' : duelSent ? '⚔️ Challenge Sent' : '⚔️ Challenge to Duel'}
                      </button>
                      <button onClick={() => navigate('/duels')} className="pf-btn pf-btn-ghost">My Duels</button>
                    </div>
                    {/* Mute / Block (47 site features) */}
                    <div className="flex flex-wrap gap-2 w-full">
                      <button onClick={() => toggleBlock('mute')} disabled={blockBusy}
                        className={`pf-btn flex-1 ${blockState === 'mute' ? 'pf-btn-primary' : 'pf-btn-ghost'}`}>
                        {blockState === 'mute' ? '🔇 Muted — tap to unmute' : '🔇 Mute'}
                      </button>
                      <button onClick={() => toggleBlock('block')} disabled={blockBusy}
                        className={`pf-btn flex-1 ${blockState === 'block' ? 'bg-rose-600 text-white' : 'pf-btn-ghost'}`}>
                        {blockState === 'block' ? '🚫 Blocked — tap to unblock' : '🚫 Block'}
                      </button>
                    </div>
                  </>
                ) : (
                  <button onClick={() => navigate('/settings')} className="pf-btn pf-btn-primary w-full">
                    Edit Profile
                  </button>
                )}
              </div>

              {/* Profile Round 2 (2026-12-09): Manage link for an admin /
                  moderator viewing another member — sits with the identity
                  quick links, like the own profile's Manage link. Same
                  gate as the old Admin Panel button (viewerCanManage). */}
              {viewerCanManage && !isOwnProfile && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Link to={`/manage-user/${profile.id}`} className="px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]" title="User Management">🛡️ Manage</Link>
                </div>
              )}

              {/* Profile Design 2026-12-07: the standalone Total Online Time
                  box is replaced by the Last Show box — Last Seen + Last
                  Page from real server data, and Online Time showing
                  TODAY's total (2026-12-09 cleanup), not the cumulative. */}
              <div className="mt-5">
                <ProfileLastShow profile={profile} />
              </div>

              {/* Quick Stats (2026-12-13, user decision; moved below the
                  Last Show box same day per user order): USER RANK /
                  FOLLOWERS / TOTAL ONLINE TIME / BADGES — the visited
                  member's real values; AP and POSTS tiles removed (AP
                  stays in the wallet card). User Rank is the
                  server-computed combined rank; "—" only if unknown. */}
              <div className="grid grid-cols-2 gap-2 mt-3">
                {[
                  { icon: '🏆', label: 'User Rank', value: typeof profile.userRank === 'number' ? `#${profile.userRank}` : '—', color: '#f59e0b' },
                  { icon: '👥', label: 'Followers', value: Array.isArray(profile.followers) ? profile.followers.length : (typeof profile.followersCount === 'number' ? profile.followersCount : '—'), color: '#3b82f6' },
                  { icon: '🕐', label: 'Total Online Time', value: formatTotalOnlineTime(profile.totalOnlineTime), color: '#0ea5e9' },
                  { icon: '🏅', label: 'Badges', value: earned.length, color: '#f59e0b' },
                ].map((s, i) => (
                  <div key={i} className="pf-mini-stat">
                    <div className="text-lg mb-1" style={{ color: s.color }}>{s.icon}</div>
                    <div className="text-lg font-black text-slate-900">{typeof s.value === 'number' ? formatBalance(s.value) : safeText(s.value)}</div>
                    <div className="text-sm font-bold text-slate-500 uppercase tracking-wider mt-0.5">{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Template-match (2026-12-07): profile-complete meter,
                  owner-only, below the Last Show box. Display only — no
                  points or bonus are granted. */}
              {isOwnProfile && (
                <div className="mt-1">
                  <ProfileCompleteMeter profile={profile} />
                </div>
              )}

              {/* Achievements */}
              <div ref={achievementsRef} className="mt-5 pt-5 border-t border-[#cfe0f5]">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">Achievements</h3>
                  <span className="text-xs sm:text-sm font-bold text-blue-600">{earned.length}/{ACHIEVEMENTS.length}</span>
                </div>
                <div className="h-1.5 bg-[#eff6ff] rounded-full overflow-hidden mb-3">
                  <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-blue-500 transition-all duration-500" style={{ width: `${(earned.length / ACHIEVEMENTS.length) * 100}%` }} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ACHIEVEMENTS.map(a => {
                    const unlocked = a.check(profile);
                    return (
                      <div key={a.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold transition-all ${unlocked ? 'bg-blue-500/10 text-blue-600' : 'bg-[#eff6ff]/50 text-slate-500'}`}>
                        <span className={unlocked ? '' : 'grayscale opacity-30'}>{a.icon}</span>
                        <span>{a.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Special Badges */}
              {profile.badges && profile.badges.length > 0 && (
                <div className="mt-5 pt-5 border-t border-[#cfe0f5]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-emerald-600/80 uppercase tracking-wider">🎮 Gamified Badges</h3>
                    <span className="text-xs sm:text-sm font-bold text-emerald-600">{profile.badges.length} Unlocked</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {profile.badges.map((b: string) => {
                      const badge = GAMIFIED_BADGES[b];
                      if (!badge) return null;
                      return (
                        <div key={b} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-black border ${badge.bg} ${badge.color}`}>
                          <span>{badge.icon}</span>
                          <span>{badge.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Round 2 (2026-12-09) — About Me in the left column,
                under the identity card; inner fields are a single column
                (2 columns would be cramped at 320px). Rows unchanged. */}
            <div className="pf-card p-5 mt-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-500 uppercase tracking-wider">About Me</h3>
                {isOwnProfile && (
                  <button onClick={() => setEditingAbout(!editingAbout)} className="text-xs sm:text-sm font-bold text-blue-600 hover:text-blue-600 transition-colors">
                    {editingAbout ? 'Cancel' : 'Edit'}
                  </button>
                )}
              </div>
              {editingAbout ? (
                <div className="space-y-2.5 text-left">
                  {['Location', 'Gender', 'Education', 'Work'].map((field, i) => (
                    <div key={field}>
                      <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-wider">{field}</label>
                      {field === 'Gender' ? (
                        <select className="pf-input w-full mt-1" value={editGen} onChange={e => setEditGen(e.target.value)}>
                          <option>Male</option><option>Female</option><option>Other</option><option>Not specified</option>
                        </select>
                      ) : (
                        <input type="text" className="pf-input w-full mt-1"
                          value={[editLoc, editEdu, editWork][i]}
                          onChange={e => {
                            const setters = [setEditLoc, setEditEdu, setEditWork];
                            setters[i](e.target.value);
                          }}
                          placeholder={`Enter ${field.toLowerCase()}...`} />
                      )}
                    </div>
                  ))}
                  <button onClick={saveAboutMe} className="pf-btn pf-btn-primary w-full mt-1">Save Details</button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-y-2 text-left">
                  {[
                    // Template-match (2026-12-07): the SERIAL user number
                    // (#11) via profile.userId — PR #81 used profile.id
                    // (the internal string, #user_shahriar) by mistake.
                    // Admin ID gating (2026-12-10): the System Admin
                    // account's serial is never shown — not on its own
                    // profile, not to anyone else. Other members keep
                    // their User ID row.
                    ...(isSystemAdminAccount(profile) ? [] : [
                      { icon: '🆔', label: 'User ID', val: formatSerialUserId(profile.userId) },
                    ]),
                    { icon: '📍', label: 'Location', val: profile.fromCountry || 'Not specified' },
                    { icon: '⚧️', label: 'Gender', val: profile.gender || 'Not specified' },
                    { icon: '🎓', label: 'Education', val: profile.education || 'Not specified' },
                    { icon: '💼', label: 'Work', val: profile.work || 'Not specified' },
                  ].map((item, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2.5 text-sm">
                      <span className="text-base">{item.icon}</span>
                      <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-20 shrink-0">{item.label}</span>
                      <span className="text-slate-600 font-medium truncate">{item.val}</span>
                    </div>
                  ))}
                  {profile.createdAt && (
                    <div className="flex flex-wrap items-center gap-2.5 text-sm">
                      <span className="text-base">📅</span>
                      <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-20 shrink-0">Joined</span>
                      <span className="text-slate-600 font-medium">{new Date(profile.createdAt).toLocaleDateString()}</span>
                    </div>
                  )}
                  {profile.dateOfBirth ? (
                    <div className="flex flex-wrap items-center gap-2.5 text-sm">
                      <span className="text-base">🎂</span>
                      <span className="text-slate-500 text-xs sm:text-sm font-bold uppercase tracking-wider w-20 shrink-0">Birthday</span>
                      <span className="text-slate-600 font-medium">{new Date(profile.dateOfBirth).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                      {/* Template-match (2026-12-07): birthday countdown from
                          the real dateOfBirth. */}
                      <BirthdayCountdownTag dateOfBirth={profile.dateOfBirth} />
                    </div>
                  ) : null}
                  {/* Template-match (2026-12-07): Social links + Interests
                      chips — render only when the record carries the data;
                      nothing is invented. */}
                  <ProfileAboutExtras profile={profile} />
                  {/* 2026-12-09 cleanup: the Online Time row lived here AND
                      in the Last Show box — kept the Last Show one, which
                      now shows TODAY's online time (see ProfileLastShow). */}
                </div>
              )}
            </div>
          </div>

          {/* Right Column */}
          <div className="flex-1 space-y-5 min-w-0">
            {/* Activity Overview */}
            <div className="pf-card p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <p className="text-xs sm:text-sm font-bold text-blue-600 uppercase tracking-[0.15em]">Activity Overview</p>
                  <h2 className="text-lg font-black text-slate-900 mt-0.5">{profile.name}'s Activity</h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Template-match (2026-12-07): streak chip from the real
                      dailyStreakCount — same source as the Daily Streak
                      category row. Shows only when the streak is > 0. */}
                  {(profile.dailyStreakCount || 0) > 0 && (
                    <span className="px-3 py-1 rounded-full text-xs sm:text-sm font-bold bg-amber-500/10 text-amber-700 border border-amber-500/20">🔥 {profile.dailyStreakCount}-day streak</span>
                  )}
                  {premiumActive && <span className="px-3 py-1 rounded-full text-xs sm:text-sm font-bold bg-orange-500/10 text-orange-600 border border-orange-500/20">🔥 Rising</span>}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  // 2026-12-09 cleanup: display-only tiles — no onClick,
                  // no tab-switching; the Activity tabs below do that.
                  { icon: '🧵', label: 'Topics', value: userThreads.length, color: '#2563eb' },
                  { icon: '💬', label: 'Posts', value: userPosts.length, color: '#60a5fa' },
                  { icon: '📣', label: 'Shouts', value: shouts.length, color: '#34d399' },
                  { icon: '🏆', label: 'Achievements', value: earned.length, color: '#fbbf24' },
                ].map((s, i) => (
                  <div key={i} className="bg-[#eff6ff]/50 rounded-xl p-4 border border-[#cfe0f5] text-left">
                    <div className="text-lg mb-1">{s.icon}</div>
                    <div className="text-xl font-black text-slate-900">{s.value}</div>
                    <div className="text-sm font-bold text-slate-500 uppercase tracking-wider mt-1">{s.label}</div>
                  </div>
                ))}
              </div>
              {/* Template-match (2026-12-07): level progress bar from the
                  real XP data — same formula as the identity card's Level
                  Bar (lvl * 150 cap). */}
              <div className="mt-4">
                <div className="flex justify-between text-xs sm:text-sm text-slate-500 font-bold mb-1.5">
                  <span>Level {lvl} · {typeof profile.points === 'number' ? formatBalance(profile.points) : '—'} XP</span>
                  <span>Level {lvl + 1} e aro {typeof profile.points === 'number' ? formatBalance(Math.max(0, lvl * 150 - profile.points)) : '—'} XP baki</span>
                </div>
                <div className="h-2 bg-[#eff6ff] rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-blue-500 to-blue-600 transition-all duration-500" style={{ width: `${progress}%` }} />
                </div>
              </div>
            </div>

            {/* Wallet */}
            <div className="pf-card p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-black text-slate-900 flex flex-wrap items-center gap-2">🔥 Wallet</h2>
                {/* Wallet audit F11: the "LIVE" badge was a static label
                    that never reflected the socket/poller state — dropped
                    rather than faking a live status. */}
              </div>
              {/* Wallet public (2026-12-12): balances above are the
                  visited user's. No /wallet link for visitors — that
                  page is always the viewer's own wallet. */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {walletItems.map((s, i) => (
                  <div key={i} className="bg-[#eff6ff]/50 rounded-xl p-3 border border-[#cfe0f5] flex flex-wrap items-center gap-3 hover:bg-[#eff6ff] transition-all">
                    <div className="text-xl shrink-0" style={{ color: s.color }}>{s.icon}</div>
                    <div className="min-w-0">
                      <div className="text-base font-black text-slate-900 truncate" title={String(s.value)}>
                        {/* FIX-07: balances always through formatBalance
                            (≤ 2 decimals) — formatLargeNumber passed
                            values < 1000 through raw. */}
                        {typeof s.value === 'number' ? formatBalance(s.value) : safeText(s.value)}
                      </div>
                      <div className="text-sm font-bold text-slate-500 uppercase tracking-wider truncate">{s.label}</div>
                    </div>
                  </div>
                ))}
              </div>
              {isOwnProfile && (
                <Link to="/wallet" className="mt-4 inline-flex items-center gap-1.5 text-sm font-black text-blue-700 hover:text-blue-900">
                  👛 Puro Wallet page khulo →
                </Link>
              )}
            </div>

            {/* Profile Design 2026-12-07 — 5 category cards; default shows
                only the categories, tapping one opens its feature list.
                This page has no visitors/tagged tabs, so onOpenActivityTab
                is not passed — the Guestbook row scrolls to the Visitor
                Messages section instead. */}
            <ProfileFeatureCategories
              profile={profile}
              isOwner={!!isOwnProfile}
              counts={{
                topics: userThreads.length,
                posts: userPosts.length,
                shouts: shouts.length,
                friends: Array.isArray(profile.following) ? profile.following.length : (typeof profile.followingCount === 'number' ? profile.followingCount : undefined),
                badges: earned.length,
                guestbook: visitorMessages.length,
              }}
              shouts={shouts}
              posts={userPosts}
              onOpenShout={(id) => setShowShoutModal(id)}
              onOpenGuestbook={openGuestbook}
              onShareProfile={shareProfile}
            />

            {/* Activity Section */}
            <div className="pf-card p-5" ref={activityRef}>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-black text-slate-900">📋 Activity</h2>
                {/* 2026-12-09 cleanup: the 🧵/💬/📣 summary count chips
                    lived here, above the tabs — same numbers as the
                    Activity Overview tiles above and the tabs below.
                    Removed; the tabs still switch the lists. */}
              </div>

              <div className="flex flex-wrap gap-1.5 mb-4 overflow-x-auto pb-1">
                {(['topics', 'posts', 'shouts'] as const).map(tab => (
                  <button key={tab} onClick={() => setActivitySubTab(tab)}
                    className={`px-4 py-2 rounded-xl text-sm font-black transition-all tracking-wider ${activitySubTab === tab
                      ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                      : 'bg-[#eff6ff] text-slate-500 border border-[#cfe0f5] hover:border-blue-500/40 hover:text-slate-700'}`}>
                    {tab === 'topics' ? '📝 Topics' : tab === 'posts' ? '💬 Posts' : '📢 Shouts'}
                  </button>
                ))}
              </div>



              {activitySubTab === 'topics' && (
                userThreads.length === 0 ? <p className="text-slate-500 text-sm text-center py-4 sm:py-8">No topics created yet.</p>
                  : <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {[...userThreads].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(t => (
                      <Link key={t.id} to={`/forum/thread/${t.id}`} className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[#eff6ff]/40 border border-[#cfe0f5]/50 hover:bg-[#eff6ff] hover:border-blue-500/30 transition-all group">
                        <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-lg shrink-0">🧵</div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-700 truncate group-hover:text-blue-600 transition-colors">{t.title}</p>
                          <p className="text-xs sm:text-sm text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
                            <span>{t.createdAt ? new Date(t.createdAt).toLocaleDateString() : '—'}</span>
                            <span className="w-1 h-1 rounded-full bg-slate-300"></span>
                            <span>{t.replyCount || 0} replies</span>
                            {t.viewCount ? <><span className="w-1 h-1 rounded-full bg-slate-300"></span><span>{t.viewCount} views</span></> : null}
                            {t.lastActivity ? <><span className="w-1 h-1 rounded-full bg-slate-300"></span><span>Last: {new Date(t.lastActivity).toLocaleDateString()}</span></> : null}
                          </p>
                        </div>
                        {t.isPinned && <span className="text-xs sm:text-sm px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20 font-bold">📌</span>}
                        <svg width="16" height="16" className="w-4 h-4 text-slate-500 shrink-0 group-hover:text-blue-600/40 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                      </Link>
                    ))}
                  </div>
              )}

              {activitySubTab === 'posts' && (
                userPosts.length === 0 ? <p className="text-slate-500 text-sm text-center py-4 sm:py-8">No posts yet.</p>
                  : <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {[...userPosts].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).map(p => {
                      const thread = allForumThreads.find((t: any) => t.id === p.threadId);
                      const preview = (p.content || '').replace(/\[.*?\]/g, '').trim();
                      const reactions = Object.keys(p.userReactions || {}).length;
                      const isLiked = reactions > 0;
                      return (
                        <Link key={p.id} to={`/forum/thread/${p.threadId}`} className="flex flex-wrap items-start gap-3 p-3 rounded-xl bg-[#eff6ff]/40 border border-[#cfe0f5]/50 hover:bg-[#eff6ff] hover:border-blue-500/30 transition-all group">
                          <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-lg shrink-0">💬</div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-blue-700 truncate group-hover:text-blue-600 transition-colors">{thread ? thread.title : `Thread #${p.threadId}`}</p>
                            <p className="text-sm text-slate-600 truncate mt-0.5">{preview.substring(0, 100)}{preview.length > 100 ? '…' : ''}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <span className="text-xs sm:text-sm text-slate-500">{p.timestamp ? new Date(p.timestamp).toLocaleDateString() : '—'}</span>
                              {isLiked && <span className="text-xs sm:text-sm text-rose-600/60">❤️ {reactions}</span>}
                              {p.replyTo && <span className="text-xs sm:text-sm text-slate-500">↪️ reply</span>}
                            </div>
                          </div>
                          {isLiked && <span className="text-xs sm:text-sm px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 border border-rose-500/20 font-bold">{reactions}</span>}
                        </Link>
                      );
                    })}
                  </div>
              )}

              {activitySubTab === 'shouts' && (
                shouts.length === 0 ? <p className="text-slate-500 text-sm text-center py-4 sm:py-8">No shouts yet.</p>
                  : <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {[...shouts].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).map(s => {
                      const preview = (s.content || '').replace(/\[.*?\]/g, '').trim();
                      const reactions = Object.keys(s.userReactions || {}).length;
                      const replies = (s.replies || []).length;
                      return (
                        <div key={s.id} className={`flex flex-wrap items-start gap-3 p-3 rounded-xl border transition-all ${s.isPinned
                          ? 'bg-amber-500/5 border-amber-500/20'
                          : 'bg-[#eff6ff]/40 border-[#cfe0f5]/50 hover:bg-[#eff6ff] hover:border-blue-500/30'}`}>
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 ${s.isPinned ? 'bg-amber-500/10' : 'bg-emerald-500/10'}`}>📣</div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {s.isPinned && <span className="text-xs sm:text-sm px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/20 font-bold leading-none">📌 Pinned</span>}
                            </div>
                            <p className="text-sm text-slate-600 truncate mt-1">{preview.substring(0, 100)}{preview.length > 100 ? '…' : ''}</p>
                            <div className="flex flex-wrap items-center gap-3 mt-1">
                              <span className="text-xs sm:text-sm text-slate-500">{s.timestamp ? new Date(s.timestamp).toLocaleDateString() : '—'}</span>
                              {reactions > 0 && <span className="text-xs sm:text-sm text-rose-600/60">❤️ {reactions}</span>}
                              {replies > 0 && <span className="text-xs sm:text-sm text-blue-700">💬 {replies}</span>}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1 shrink-0">
                            {reactions > 0 && <span className="text-xs sm:text-sm px-2 py-1 rounded-lg bg-rose-500/10 text-rose-600 font-bold">❤️{reactions}</span>}
                            {replies > 0 && <span className="text-xs sm:text-sm px-2 py-1 rounded-lg bg-blue-500/10 text-blue-600 font-bold">💬{replies}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
              )}
            </div>

            {/* Visitor Messages — 2026-12-09 cleanup: on another
                person's profile, when there are NO visitor messages the
                whole section is hidden (empty state AND composer both go
                away). Consequence: a first message cannot be left from
                this profile while it is hidden. When messages DO exist
                they show normally. (The own profile, pages/Profile.tsx,
                has no Visitor Messages section — visitors live in its
                Activity tab instead — so this page is the only place the
                rule applies.) */}
            {visitorMessages.length > 0 && (
            <div className="pf-card p-5" ref={guestbookRef}>
              <h2 className="text-lg font-black text-slate-900 mb-4 flex items-center gap-2">💬 Visitor Messages</h2>
              <div className="space-y-3 mb-4 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
                {visitorMessages.length === 0 ? (
                  <p className="text-slate-500 text-sm text-center py-4">No messages yet. Leave one below!</p>
                ) : (
                  visitorMessages.slice(0, 10).map((vm: any) => (
                    <div key={vm.id} className="flex items-start gap-3 bg-[#eff6ff] rounded-xl p-3">
                      <Avatar src={vm.authorAvatar} name={vm.authorName} className="w-8 h-8 rounded-lg object-cover" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-blue-600">{vm.authorName}</p>
                        <p className="text-sm text-slate-700">{vm.message}</p>
                        <p className="text-xs text-slate-500 mt-1">{new Date(vm.createdAt).toLocaleDateString()}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {viewerSession && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Write a message..."
                    className="flex-1 bg-[#eff6ff] border border-[#cfe0f5] rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500/40"
                    id="vm-input-up"
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        const input = e.target as HTMLInputElement;
                        const msg = input.value.trim();
                        if (!msg) return;
                        fetch(`${API_BASE}/visitor-messages`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                          body: JSON.stringify({
                            id: `vm_${Date.now()}`,
                            profileUserId: profile.id,
                            authorId: viewerSession.id,
                            authorName: viewerSession.name,
                            authorAvatar: viewerSession.avatar,
                            message: msg
                          })
                        }).then(() => {
                          input.value = '';
                          setVisitorMessages(prev => [normalizeVisitorMessage({ id: `vm_${Date.now()}`, authorId: viewerSession.id, authorName: viewerSession.name, authorAvatar: viewerSession.avatar, message: msg, createdAt: Date.now() }), ...prev]);
                        }).catch(err => console.warn(err));
                      }
                    }}
                  />
                </div>
              )}
            </div>
            )}

            {/* Premium Tools — OWNER only. This used to render whenever
                the VISITED user was Elite, handing every visitor Ghost
                Mode / Hidden Visits toggles wired to the visited user's
                id (and writing the result into the viewer's session). */}
            {isOwnProfile && premiumActive && (
              <div className="pf-card p-5">
                <h2 className="text-lg font-black text-slate-900 mb-4">💎 Elite Tools</h2>
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <input type="text" maxLength={30} value={statusInput} onChange={e => setStatusInput(e.target.value)} placeholder="Custom status..." className="pf-input flex-1" />
                    <button onClick={() => updatePremiumSettings({ customStatus: statusInput })} className="pf-btn pf-btn-primary">Set</button>
                  </div>
                  {[
                    { key: 'ghostMode', title: '👻 Ghost Mode', desc: 'Appear offline while browsing' },
                    { key: 'hiddenVisit', title: '🕵️ Hidden Visits', desc: 'Visit profiles anonymously' },
                  ].map(t => (
                    <div key={t.key} className="flex items-center justify-between p-3 rounded-xl bg-[#eff6ff]/50">
                      <div>
                        <p className="text-sm font-bold text-slate-700">{t.title}</p>
                        <p className="text-xs sm:text-sm text-slate-500">{t.desc}</p>
                      </div>
                      <button className="pf-toggle" style={{ background: profile[t.key] ? '#2563eb' : '#cfe0f5' }}
                        onClick={() => updatePremiumSettings({ [t.key]: !profile[t.key] })}>
                        <div className="pf-toggle-knob" style={{ left: profile[t.key] ? '23px' : '3px' }} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Fake-ID detection (2026-12-09): Linked Accounts + login
                history — admin/moderator viewers only, gated on the
                viewer's DB role (viewerCanManage, same gate as the Manage
                link and the server's requireAdminOrMod); the server still
                enforces it and 403s anyone else. */}
            {viewerCanManage && (
              <LinkedAccountsSection profileId={profile.id} profileName={profile.name} isAdmin={viewerRecord?.role === 'admin'} />
            )}

            {/* Admin Panel */}
            {isStaff && (
              <div className="pf-card p-4 sm:p-6 text-center">
                <span className="text-4xl block mb-3">🛡️</span>
                <h3 className="text-slate-900 font-black text-lg mb-1">Admin Control Panel</h3>
                {/* 2026-12-09 cleanup: the "Go to Admin Panel" button
                    duplicated the identity-card 🛡️ Manage link (same
                    admin tools, one tap away) — removed; Manage stays. */}
                <p className="text-slate-500 text-sm">Access site management and moderation tools.</p>
              </div>
            )}

            {/* Reward History */}
            <div className="pf-card p-5">
              <PublicRewardHistoryTab profileUserId={profile.id} />
            </div>
          </div>
        </div>


      </div>

      {showShoutModal && (
        <ShoutModal
          shoutId={showShoutModal}
          onClose={() => setShowShoutModal(null)}
          currentUser={profile as any}
        />
      )}
    </div>
  );
};

export default UserProfile;

