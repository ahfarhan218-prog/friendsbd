import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, Link, useParams } from 'react-router-dom';
import { ShoutEntry } from '../types';
import { API_BASE, mongoService, getAuthHeaders } from '../services/mongoService';
import { isUserOnline, lastSeenLabel, isBotUser } from '../services/presence';
import { isPremiumActive } from '../services/membership';
import PublicRewardHistoryTab from '../components/PublicRewardHistoryTab';
import { uploadImageToImgBB } from '../utils/imgbb';
import ShoutModal from '../components/ShoutModal';
import { triggerToast } from '../components/NotificationToast';
import { formatBalance, formatReputation } from '../utils/formatNumber';
import { normalizeProfile, safeText, safeList, normalizeShout, normalizeThread, normalizePost, normalizeGift, normalizeVisitor, normalizeTaggedPhoto } from '../utils/safeProfile';
import { isSystemAdminAccount } from '../utils/systemAdmin';
import { useLoadTimeout, PAGE_LOAD_TIMEOUT_MS } from '../utils/loadTimeout';
import Avatar from '../components/Avatar';
// Profile Design 2026-12-07: category cards + Last Show box.
import ProfileLastShow from '../components/ProfileLastShow';
import ProfileFeatureCategories from '../components/ProfileFeatureCategories';
// Template-match (2026-12-07): slideshow header, golden avatar frame,
// profile-complete meter, About Me extras (social/interests + birthday
// countdown) and the 1 Year Member chip — all from the profile-preview
// template, all values from the real member record.
import ProfileCoverSlideshow from '../components/ProfileCoverSlideshow';
import { ProfileAvatarFrame } from '../components/ProfileAvatarFrame';
import ProfileCompleteMeter from '../components/ProfileCompleteMeter';
import { ProfileAboutExtras, BirthdayCountdownTag } from '../components/ProfileAboutExtras';
import { membershipYears } from '../utils/profileComplete';
import {
  profileApi, visitorsApi, photoTagsApi, giftsApi, verificationApi,
  achievementsApi, eliteApi, sfErr, Visitor, TaggedPhoto, ReceivedGift,
} from '../services/siteFeatures';
// Elite Tools (Phase 2: IDENTITY): animated nickname + badge, profile
// theme treatment, animated-cover detection.
import { EliteName, effectiveProfileTheme } from '../components/EliteIdentity';
// Fake-ID detection (2026-12-09): staff-only Linked Accounts + login
// history sections, and the NEW badge for accounts under 7 days old.
import LinkedAccountsSection from '../components/LinkedAccountsSection';
import NewBadge from '../components/NewBadge';

function timeAgo(ts: number) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function xpProgress(points: number, level: number) {
  const base = (level - 1) * 150;
  const cap = level * 150;
  return Math.min(100, Math.round(((points - base) / (cap - base)) * 100));
}

const ACHIEVEMENTS = [
  { id: 'veteran', icon: '🏅', label: 'Veteran', desc: '500 XP', check: (u: any) => (u.points || 0) >= 500 },
  { id: 'premium', icon: '💎', label: 'FriendsBD Elite', desc: 'Elite', check: (u: any) => !!u.isPremium },
  { id: 'verified', icon: '✅', label: 'Verified', desc: 'Verified', check: (u: any) => !!u.isVerified },
  { id: 'elite', icon: '💎', label: 'Elite', desc: 'Lv.10', check: (u: any) => (u.level || 0) >= 10 },
  { id: 'goldrush', icon: '🪙', label: 'Gold Rush', desc: '10 coins', check: (u: any) => (u.goldenCoins || 0) >= 10 },
  { id: 'social', icon: '💬', label: 'Social', desc: '50 plusses', check: (u: any) => (u.plusses || 0) >= 50 },
  { id: 'ap_king', icon: '⚡', label: 'AP King', desc: '500 AP', check: (u: any) => (u.ap || 0) >= 500 },
  { id: 'silver', icon: '🔘', label: 'Silver Pro', desc: '100 silver', check: (u: any) => (u.silverPoints || 0) >= 100 },
];

const GAMIFIED_BADGES: Record<string, { label: string; icon: string; color: string; bg: string }> = {
  prediction_master: { label: 'Prediction Master', icon: '🔮', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
  league_champion:   { label: 'League Champion',   icon: '🥇', color: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' },
  shout_king:        { label: 'Shout King',        icon: '💥', color: 'text-blue-700', bg: 'bg-blue-50 border-blue-200' },
  night_owl:         { label: 'Night Owl',         icon: '🌙', color: 'text-indigo-700', bg: 'bg-indigo-50 border-indigo-200' },
  coin_tycoon:       { label: 'Coin Tycoon',       icon: '💎', color: 'text-cyan-700', bg: 'bg-cyan-50 border-cyan-200' },
  verified_merchant: { label: 'Verified Merchant', icon: '🛡️', color: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' }
};
const Profile: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const targetUid = id || (session ? session.id : null);
  const isOwnProfile = session && (targetUid === session.id || targetUid === session.username);

  const [profile, setProfile] = useState<any>(null);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  // FIX-21: `loading` only cleared when the listenUser poller first fires.
  // If the backend hangs, the spinner stayed forever. After 5s show a
  // retry state instead; the poller keeps running, so a late response
  // still lands and clears this.
  const loadTimedOut = useLoadTimeout(loading, PAGE_LOAD_TIMEOUT_MS, reloadKey);
  const [authErr, setAuthErr] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [bioText, setBioText] = useState('');
  const [userThreads, setUserThreads] = useState<any[]>([]);
  const [allForumThreads, setAllForumThreads] = useState<any[]>([]);
  const [userPosts, setUserPosts] = useState<any[]>([]);
  const [activitySubTab, setActivitySubTab] = useState<'topics' | 'posts' | 'shouts' | 'visitors' | 'tagged'>('topics');

  // ── 47 site features ──
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [visitorsLoading, setVisitorsLoading] = useState(false);
  const [taggedPhotos, setTaggedPhotos] = useState<TaggedPhoto[]>([]);
  const [taggedLoading, setTaggedLoading] = useState(false);
  const [receivedGifts, setReceivedGifts] = useState<ReceivedGift[]>([]);
  const [giftsLoading, setGiftsLoading] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  // Rules of Hooks (live crash 2026-12-07): these scroll-target refs MUST
  // be declared here, before the early returns below. Declaring a hook
  // after an early return changes the hook count between the loading
  // render and the loaded render; production React then misaligns hook
  // state and throws #310 on load. Never move a hook below a return.
  const activityRef = useRef<HTMLDivElement>(null);
  const achievementsRef = useRef<HTMLDivElement>(null);
  const [editingStatus, setEditingStatus] = useState(false);
  const [editStatusText, setEditStatusText] = useState('');
  const [editMood, setEditMood] = useState('');
  const [editDob, setEditDob] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [musicTrack, setMusicTrack] = useState('');
  const [musicArtist, setMusicArtist] = useState('');
  const [editingMusic, setEditingMusic] = useState(false);
  const [savingMusic, setSavingMusic] = useState(false);
  const [verifyReason, setVerifyReason] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyState, setVerifyState] = useState<string | null>(null);
  const [achievementsMsg, setAchievementsMsg] = useState('');
  const [checkingAchievements, setCheckingAchievements] = useState(false);

  const [editingAbout, setEditingAbout] = useState(false);
  const [editLoc, setEditLoc] = useState('');
  const [editGen, setEditGen] = useState('Male');
  const [editEdu, setEditEdu] = useState('');
  const [editWork, setEditWork] = useState('');

  const [statusInput, setStatusInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarShoutId, setAvatarShoutId] = useState<string | null>(null);
  const [showShoutModal, setShowShoutModal] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);


  const saveAboutMe = async () => {
    if (!profile) return;
    const updates = { fromCountry: editLoc, gender: editGen, education: editEdu, work: editWork };
    try {
      await mongoService.updateUser(profile.id, updates);
      setProfile((p: any) => p ? { ...p, ...updates } : p);
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, ...updates }));
      setEditingAbout(false);
    } catch (err) { console.error(err); }
  };

  useEffect(() => {
    if (profile) {
      setEditLoc(profile.fromCountry || 'Bangladesh');
      setEditGen(profile.gender || 'Not specified');
      setEditEdu(profile.education || '');
      setEditWork(profile.work || '');
      setEditStatusText(profile.status || '');
      setEditMood(profile.mood || '');
      setEditDob(profile.dateOfBirth ? new Date(profile.dateOfBirth).toISOString().slice(0, 10) : '');
      if (profile.musicStatus) {
        setMusicTrack(profile.musicStatus.track || '');
        setMusicArtist(profile.musicStatus.artist || '');
      }
    }
  }, [profile]);

  // ── 47 site features: visitors (own profile), tagged photos, gifts ──
  useEffect(() => {
    if (!targetUid) return;
    setGiftsLoading(true);
    giftsApi.forUser(targetUid)
      .then(g => { setReceivedGifts(safeList(g, normalizeGift)); })
      .catch(() => setReceivedGifts([]))
      .finally(() => setGiftsLoading(false));
    setTaggedLoading(true);
    photoTagsApi.taggedForUser(targetUid)
      .then(p => { setTaggedPhotos(safeList(p, normalizeTaggedPhoto)); })
      .catch(() => setTaggedPhotos([]))
      .finally(() => setTaggedLoading(false));
    if (isOwnProfile) {
      // Elite Tools (Phase 2): visitor insights are Elite-only — the
      // server 403s the list for non-Elite owners, so do not even ask.
      if (isPremiumActive(profile)) {
        setVisitorsLoading(true);
        visitorsApi.mine()
          .then(v => { setVisitors(safeList(v, normalizeVisitor)); })
          .catch(() => setVisitors([]))
          .finally(() => setVisitorsLoading(false));
      } else {
        setVisitors([]);
      }
      verificationApi.mine().then(m => setVerifyState(m?.status || null)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUid, isOwnProfile, profile?.isPremium, profile?.premiumExpiry]);

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    // Elite Tools (Phase 2): a video file is an animated cover — Elite
    // only, mp4/webm, max 5 MB, through POST /api/upload (the same
    // checked pipeline as photos). Images keep the imgbb path.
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
      await profileApi.updateMe({ coverPhoto: imageUrl, coverType });
      setProfile({ ...profile, coverPhoto: imageUrl, coverType });
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, coverPhoto: imageUrl, coverType }));
      triggerToast({ id: 'cover-ok', type: 'SYSTEM', message: coverType === 'video' ? 'Animated cover is live!' : 'Cover photo updated!', senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } catch (err: any) {
      triggerToast({ id: 'cover-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } finally {
      setCoverUploading(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const saveStatusMood = async () => {
    if (!profile) return;
    setSavingStatus(true);
    try {
      const dobMs = editDob ? new Date(editDob + 'T00:00:00').getTime() : undefined;
      await profileApi.updateMe({ status: editStatusText.slice(0, 120), mood: editMood.slice(0, 40), dateOfBirth: dobMs });
      const patch: any = { status: editStatusText.slice(0, 120), mood: editMood.slice(0, 40) };
      if (dobMs) patch.dateOfBirth = dobMs;
      setProfile((p: any) => p ? { ...p, ...patch } : p);
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, ...patch }));
      setEditingStatus(false);
    } catch (err: any) {
      triggerToast({ id: 'status-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } finally {
      setSavingStatus(false);
    }
  };

  const saveMusic = async () => {
    if (!profile || !musicTrack.trim()) return;
    setSavingMusic(true);
    try {
      await profileApi.updateMusic(musicTrack.trim(), musicArtist.trim());
      setProfile((p: any) => p ? { ...p, musicStatus: { track: musicTrack.trim(), artist: musicArtist.trim(), updatedAt: Date.now() } } : p);
      setEditingMusic(false);
    } catch (err: any) {
      triggerToast({ id: 'music-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } finally {
      setSavingMusic(false);
    }
  };

  const clearMusic = async () => {
    if (!profile) return;
    try {
      await profileApi.clearMusic();
      setProfile((p: any) => p ? { ...p, musicStatus: undefined } : p);
      setMusicTrack('');
      setMusicArtist('');
    } catch (err: any) {
      triggerToast({ id: 'music-clear-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    }
  };

  const applyVerification = async () => {
    if (!verifyReason.trim()) return;
    setVerifyBusy(true);
    try {
      await verificationApi.apply(verifyReason.trim());
      setVerifyState('pending');
      setVerifyReason('');
      triggerToast({ id: 'verify-ok', type: 'SYSTEM', message: 'Verification request sent — an admin will review it.', senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } catch (err: any) {
      triggerToast({ id: 'verify-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    } finally {
      setVerifyBusy(false);
    }
  };

  const checkAchievements = async () => {
    setCheckingAchievements(true);
    try {
      const res: any = await achievementsApi.check();
      const unlocked = res?.newlyUnlocked || res?.unlocked || [];
      setAchievementsMsg(Array.isArray(unlocked) && unlocked.length > 0
        ? `🎉 You unlocked: ${unlocked.map((a: any) => a.name || a.title || a.id).join(', ')}`
        : 'No new achievements yet — keep posting, playing and winning!');
    } catch (err: any) {
      setAchievementsMsg(sfErr(err));
    } finally {
      setCheckingAchievements(false);
    }
  };

  // Birthday today? (month/day match on dateOfBirth)
  const isBirthdayToday = (() => {
    if (!profile?.dateOfBirth) return false;
    const d = new Date(profile.dateOfBirth);
    const now = new Date();
    return d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  })();

  useEffect(() => {
    let active = true;
    let unsubUser = () => {};
    let unsubShouts = () => {};

    const loadData = async () => {
      try {
        const raw = localStorage.getItem('user_session');
        const session = raw ? JSON.parse(raw) : null;
        if (!targetUid) { setAuthErr('You must be logged in.'); setLoading(false); return; }
        
        // Listen to active user profile
        unsubUser = mongoService.listenUser(targetUid, (userData) => {
          if (!active) return;
          if (userData) {
            // React #310 guard (live crash 2026-12-07): the profile renders
            // many record fields directly, and a non-conforming (object)
            // value in any of them throws "Objects are not valid as a React
            // child". Coerce the record back to its declared types here,
            // the single point where API/session data enters profile state.
            const profileData = normalizeProfile(isOwnProfile ? { ...session, ...userData } : userData);
            setProfile(profileData);
            setBioText(profileData.bio || '');
            if (profileData.customStatus) setStatusInput(profileData.customStatus);
            if (isOwnProfile) localStorage.setItem('user_session', JSON.stringify(profileData));
            
          } else {
            if (isOwnProfile) { const safeSession = normalizeProfile(session); setProfile(safeSession); setBioText(safeSession?.bio || ''); }
            else setAuthErr('User not found.');
          }
          setLoading(false);
        });

        // Listen to shouts
        unsubShouts = mongoService.listenShouts((shoutsData) => {
          if (active) { setShouts(safeList(shoutsData, normalizeShout).filter((s: any) => s.userId === targetUid || s.username === targetUid)); }
        });

        // One-off fetch for forum data (no listeners in mongoService)
        if (active) {
          try {
            const [threadsRes, postsRes] = await Promise.all([
              fetch(`${API_BASE}/forum/threads`), fetch(`${API_BASE}/forum/posts`)
            ]);
            if (threadsRes.ok) {
              const threadsData = await threadsRes.json();
              if (active) { setAllForumThreads(safeList(threadsData, normalizeThread)); setUserThreads(safeList(threadsData, normalizeThread).filter((t: any) => t.authorId === targetUid)); }
            }
            if (postsRes.ok) {
              const postsData = await postsRes.json();
              if (active) { setUserPosts(safeList(postsData, normalizePost).filter((p: any) => p.authorId === targetUid && !p.is_deleted)); }
            }
          } catch (e) { }
        }
      } catch (err) { 
        console.warn('Profile load error', err); 
        if (active) setLoading(false);
      }
    };
    
    setAuthErr(''); setLoading(true); loadData();

    return () => {
      active = false;
      unsubUser();
      unsubShouts();
    };
  }, [id, targetUid, isOwnProfile, reloadKey]);

  useEffect(() => {
    if (!profile) return;
    const profileShouts = shouts.filter(s => s.userId === profile.id && s.content.includes('Updated their profile picture'));
    if (profileShouts.length > 0) {
      profileShouts.sort((a, b) => b.timestamp - a.timestamp);
      setAvatarShoutId(profileShouts[0].id);
    }
  }, [shouts, profile]);

  // Template-match (2026-12-07): the admin's live record has NO
  // activeCosmetics (proved by the TEMP-DIAG), so the golden frame
  // would never render. One-time free grant: when an admin views their
  // OWN profile, equip the shop's Golden Frame (frame_gold, 500 points
  // in the shop — NO points are deducted, this is a free admin grant
  // via POST /api/users/:userId/equip-frame) and set a localStorage
  // flag only on success, so failures retry on the next visit and the
  // grant never repeats. Runs only for the admin's own profile.
  useEffect(() => {
    if (!profile || !isOwnProfile || profile.role !== 'admin') return;
    if (profile.activeCosmetics?.frame) return;
    // Wallet audit M6: a purchased RP frame is equipped too — do not
    // hide it behind the free admin shop grant. (Shop frame still wins
    // over the RP frame at render; see equippedFrame below.)
    if (profile.rpCosmetics?.frame && profile.rpCosmetics.frame !== 'none') return;
    if (localStorage.getItem('fbd_frame_granted_gold') === '1') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/users/${profile.id}/equip-frame`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ frameId: 'frame_gold', reason: 'Template-match golden frame grant' }),
        });
        if (!res.ok) return;
        if (!cancelled) {
          localStorage.setItem('fbd_frame_granted_gold', '1');
          setProfile((p: any) => (p ? { ...p, activeCosmetics: { ...(p.activeCosmetics || {}), frame: 'frame_gold' } } : p));
        }
      } catch { /* offline / old server: retry on next visit */ }
    })();
    return () => { cancelled = true; };
  }, [profile?.id, profile?.role, profile?.activeCosmetics?.frame, profile?.rpCosmetics?.frame, isOwnProfile]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !profile) return;
    setUploadingAvatar(true);
    try {
      const imageUrl = await uploadImageToImgBB(file);
      // updateUser swallows PATCH failures (returns false) — a failed save
      // must NOT toast success or post the avatar shout: throw before
      // either, so the catch below tells the user it didn't save.
      const saved = await mongoService.updateUser(profile.id, { avatar: imageUrl });
      if (!saved) throw new Error('Photo uploaded but could not be saved to your profile. Please try again.');
      const newShout = { id: 'sh_' + Date.now(), displayId: Date.now(), user: profile.name, username: profile.username, userId: profile.id, avatar: imageUrl, content: `Updated their profile picture \n\n [img]${imageUrl}[/img]`, time: 'Just now', timestamp: Date.now(), userReactions: {}, replies: [], isPremium: !!profile.isPremium, isPinned: false, isClosed: false };
      await mongoService.addShout(newShout as any);
      triggerToast({ id: 'avatar-update', type: 'SYSTEM', message: 'Profile picture updated!', senderId: 'system', senderName: 'System', senderAvatar: imageUrl, timestamp: Date.now(), isRead: false });
      setProfile({ ...profile, avatar: imageUrl });
      const s = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (s.id === profile.id) localStorage.setItem('user_session', JSON.stringify({ ...s, avatar: imageUrl }));
    } catch (err: any) {
      // Was an empty catch — the upload 401'd silently and nothing happened
      // at all. Surface the real error like the cover handler does.
      triggerToast({ id: 'avatar-fail', type: 'SYSTEM', message: sfErr(err), senderId: 'system', senderName: 'System', senderAvatar: profile.avatar, timestamp: Date.now(), isRead: false });
    }
    finally { setUploadingAvatar(false); if (fileInputRef.current) fileInputRef.current.value = ''; }
  };

  const saveBio = useCallback(async () => {
    if (!profile) return;
    setProfile((p: any) => p ? { ...p, bio: bioText } : p);
    await mongoService.updateUser(profile.id, { bio: bioText });
    const s = JSON.parse(localStorage.getItem('user_session') || '{}');
    localStorage.setItem('user_session', JSON.stringify({ ...s, bio: bioText }));
    setEditingBio(false);
  }, [profile, bioText]);

  const updatePremiumSettings = useCallback(async (updates: any) => {
    if (!profile) return;
    setProfile((p: any) => ({ ...p, ...updates }));
    await mongoService.updateUser(profile.id, updates);
    const s = JSON.parse(localStorage.getItem('user_session') || '{}');
    localStorage.setItem('user_session', JSON.stringify({ ...s, ...updates }));
  }, [profile]);

  const handleReaction = async (shoutId: string, reaction: string) => {
    const session = JSON.parse(localStorage.getItem('user_session') || 'null');
    if (!session) return;
    try {
      const res = await fetch(`${API_BASE}/shouts/${shoutId}/react`, { method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify({ reaction }) });
      if (res.ok) { const { userReactions } = await res.json(); setShouts(prev => prev.map(s => s.id === shoutId ? { ...s, userReactions } : s)); }
    } catch (err) { console.error(err); }
  };

  if (loading) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center gap-4 p-4 overflow-x-hidden">
      {loadTimedOut ? (
        <>
          <p className="text-slate-700 font-bold text-sm text-center">Profile is taking too long to load.<br />Check your connection and try again.</p>
          <button onClick={() => setReloadKey(k => k + 1)} className="bg-blue-600 text-white font-bold text-sm px-6 py-3 rounded-xl hover:bg-blue-500">Retry</button>
        </>
      ) : (
        <div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
      )}
    </div>
  );
  if (authErr || !profile) return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col items-center justify-center gap-4 p-4 sm:p-8 overflow-x-hidden">
      <p className="text-red-600 font-bold text-sm">{authErr || 'Profile not found.'}</p>
      <button onClick={() => navigate('/login')} className="bg-blue-600 text-white font-bold text-sm px-3 sm:px-6 py-3 rounded-xl hover:bg-blue-500">Go to Login</button>
    </div>
  );

  const role = profile.role || 'user';
  const isStaff = role === 'admin' || role === 'moderator';
  // FIX-09: shared premium definition — flag set and not expired;
  // a missing expiry means "never expires" (seeded premium accounts).
  const premiumActive = isPremiumActive(profile);
  // Elite Tools (Phase 2): the profile theme the owner actually renders
  // — the stored id, but only while the owner is active Elite.
  const profileTheme = effectiveProfileTheme(profile);
  const earned = ACHIEVEMENTS.filter(a => a.check(profile));
  const lvl = profile.level || 1;
  const progress = xpProgress(profile.points || 0, lvl);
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

  // Profile Design 2026-12-07: Activity Overview stat tiles.
  // 2026-12-09 cleanup: the tiles are DISPLAY-ONLY now — they used to
  // open the matching Activity tab and scroll to it, duplicating the
  // Activity tabs below. The numbers stay visible; the tab-switching
  // onClick is gone. (openActivityTab is still used by the category
  // cards via onOpenActivityTab — Guestbook / Profile Views rows.)
  // (activityRef / achievementsRef are declared with the other refs at the
  // top of the component — Rules of Hooks, see above.)
  const openActivityTab = (tab: 'topics' | 'posts' | 'shouts' | 'visitors' | 'tagged') => {
    setActivitySubTab(tab);
    activityRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const walletItems = [
    // 2026-12-09 cleanup (AP check): ACTIVE POINTS (`ap`) and TOTAL AP
    // (`totalAp`) are genuinely DIFFERENT fields, so both rows stay.
    // `ap` is the spendable balance (server/routes/ap.js: decreased by
    // deductions/spending); `totalAp` is lifetime AP earned (only ever
    // increased, never decreased). Same source family, different values.
    { label: 'Active Points', value: profile.ap || 0, icon: '⚡', color: '#f97316' },
    // Wallet audit E4: Total AP is lifetime AP earned — if totalAp is
    // missing, show "—", never the spendable `ap` as a lifetime total.
    { label: 'Total AP', value: typeof profile.totalAp === 'number' ? profile.totalAp : '—', icon: '📊', color: '#c084fc' },
    // Wallet audit M4: todayAp is tracked server-side (Dhaka day) but
    // had no display — "—" when unknown, never a fake 0.
    { label: 'Today AP', value: typeof profile.todayAp === 'number' ? profile.todayAp : '—', icon: '📅', color: '#0ea5e9' },
    { label: 'Profile Points', value: profile.points || 0, icon: '⭐', color: '#fbbf24' },
    { label: 'Golden Coins', value: profile.goldenCoins || 0, icon: '🪙', color: '#f59e0b' },
    { label: 'Silver Points', value: profile.silverPoints || 0, icon: '🔘', color: '#94a3b8' },
    { label: 'Color Balls', value: profile.colorBalls || 0, icon: '🎨', color: '#3b82f6' },
    // Wallet audit M12: Golden Balls (monster) were invisible outside
    // the monster game — show the real balance here.
    { label: 'Golden Balls', value: profile.goldenBalls || 0, icon: '🏐', color: '#eab308' },
    { label: 'Plusses', value: profile.plusses || 0, icon: '➕', color: '#3b82f6' },
    // Wallet audit E8: "AP Balance" (same `ap` as Active Points) and
    // "Total RP" (same `reputation_points` as Reputation) were
    // duplicate tiles — removed. E6: "Total Plusses" was a dead counter
    // (total_plusses is never written server-side) — removed. #4:
    // "Magic Points" is a dead field (no server earn, no spend) —
    // removed.
    // AUDIT-B: nothing awards reputation — a stored 0 means "none yet",
    // so render an em-dash instead of a misleading 0 (formatReputation).
    { label: 'Reputation', value: formatReputation(profile.reputation_points), icon: '💎', color: '#3b82f6' },
    { label: 'Taka Balance', value: profile.balance_taka || 0, icon: '💵', color: '#22c55e' },
    // Profile Design 2026-12-07: balances are OWNER-ONLY. Other viewers
    // see the card with locked tiles. The public projection never carries
    // wallet fields anyway (server/routes/users.js PUBLIC_FIELDS audit),
    // so the lock is display honesty, not the security boundary — the
    // server is.
  ].map((item) => (isOwnProfile ? item : { ...item, value: '🔒' }));

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#dbeafe] to-[#f0f7ff] font-sans pb-4 sm:pb-20 overflow-x-hidden text-slate-900">
      <style>{`
        @keyframes gradient-shift { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
        .pf-card { background:#fff; border:1px solid #dbeafe; border-radius:20px; box-shadow:0 2px 10px rgba(37,99,235,.07); transition:all .3s; }
        .pf-card:hover { border-color:rgba(37,99,235,0.15); }
        .pf-gradient-text { background:linear-gradient(135deg,#2563eb,#3b82f6); -webkit-background-clip:text; -webkit-text-fill-color:transparent; }
        .pf-glass { background:rgba(239,246,255,0.8); border:1px solid #dbeafe; backdrop-filter:blur(20px); }
        .pf-mini-stat { background:#eff6ff; border:1px solid #dbeafe; border-radius:16px; padding:16px 12px; text-align:center; transition:all .3s; }
        .pf-mini-stat:hover { border-color:rgba(37,99,235,0.3); transform:translateY(-2px); background:rgba(37,99,235,0.1); }
        .pf-input { background:#eff6ff; border:1px solid #dbeafe; border-radius:12px; padding:10px 14px; color:#0f172a; font-size:0.85rem; outline:none; transition:all .3s; }
        .pf-input:focus { border-color:#3b82f6; background:#fff; }
        .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
        .pf-btn-primary { background:#2563eb; color:#fff; }
        .pf-btn-primary:hover { transform:translateY(-1px); background:#1d4ed8; box-shadow:0 8px 25px rgba(37,99,235,0.3); }
        .pf-btn-ghost { background:#eff6ff; color:#1d4ed8; border:1px solid #dbeafe; }
        .pf-btn-ghost:hover { background:#dbeafe; }
        .pf-tab { padding:8px 16px; border-radius:12px; font-size:0.75rem; font-weight:700; color:#64748b; cursor:pointer; transition:all .3s; background:transparent; border:none; white-space:nowrap; }
        .pf-tab-active { background:rgba(37,99,235,0.15); color:#1d4ed8; }
        .pf-tab:hover { color:#0f172a; }
        .pf-toggle { width:44px; height:24px; border-radius:12px; border:none; cursor:pointer; position:relative; transition:all .3s; }
        .pf-toggle-knob { width:18px; height:18px; border-radius:50%; background:#fff; position:absolute; top:3px; transition:all .3s; box-shadow:0 2px 4px rgba(15,23,42,0.2); }
        ::-webkit-scrollbar { width:4px; } ::-webkit-scrollbar-track { background:transparent; } ::-webkit-scrollbar-thumb { background:#bfdbfe; border-radius:4px; }
      `}</style>

      {/* Header — template-match (2026-12-07): 3-slide cover slideshow
          from the profile-preview template. The member's own cover photo
          is slide 1 when set; otherwise the template's 3 illustrations.
          Back / Share / Change Cover live inside the component.
          Elite Tools (Phase 2): Elite owners may also pick a video file
          for an animated cover. */}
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

      <div className="mx-auto max-w-6xl px-4 sm:px-6 -mt-16 relative z-10">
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
                  {/* Wallet audit M6: equipped frame — the Profile Shop
                      frame (activeCosmetics.frame) wins; the RP-shop
                      frame (rpCosmetics.frame: frame-golden /
                      frame-sapphire / frame-emerald) is the fallback, so
                      a bought RP frame finally renders. 'none' = no ring. */}
                  <ProfileAvatarFrame frame={
                    (profile.activeCosmetics?.frame && profile.activeCosmetics.frame !== 'none')
                      ? profile.activeCosmetics.frame
                      : (profile.rpCosmetics?.frame && profile.rpCosmetics.frame !== 'none'
                        ? profile.rpCosmetics.frame
                        : undefined)
                  }>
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
                <EliteName user={profile} name={profile.name} showBadge className="text-xl font-black" /> <NewBadge createdAt={profile.createdAt} /> {isBirthdayToday && <span title="Birthday today!">🎂</span>} {profile.isVerified && <svg width="20" height="20" className="w-5 h-5 text-blue-600" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>}
              </h1>

              <div className="inline-flex flex-wrap items-center gap-1.5 mt-2 px-3 py-1 rounded-full text-sm font-bold" style={{
                background: role === 'admin' ? 'rgba(244,63,94,0.15)' : role === 'moderator' ? 'rgba(249,115,22,0.15)' : 'rgba(37,99,235,0.12)',
                color: role === 'admin' ? '#fb7185' : role === 'moderator' ? '#fb923c' : '#2563eb'
              }}>
                {role === 'admin' ? '🛡️' : role === 'moderator' ? '⚖️' : '👤'} {role.charAt(0).toUpperCase() + role.slice(1)}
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
                {/* Wallet audit M6: the equipped RP-shop title
                    (rpCosmetics.title, e.g. "Quiz Royalty") renders as
                    a chip under the name — a bought title finally shows. */}
                {profile.rpCosmetics?.title ? (
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-violet-500/10 text-violet-700 border border-violet-500/20">🏅 {profile.rpCosmetics.title}</span>
                ) : null}
                {profileTheme.id !== 'default' && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold border" style={{ background: profileTheme.soft, color: profileTheme.accent, borderColor: profileTheme.accent + '55' }}>🌈 {profileTheme.label} Theme</span>
                )}
              </div>

              {/* Profile Design 2026-12-07 — identity quick links. Edit is
                  owner-only; Manage is admin/moderator-only and links to
                  /manage-user/<this profile's real id> — never a hardcoded
                  id, never the username. (Edit opens /settings: that one
                  page holds profile editing and the banner-theme picker.)
                  2026-12-09 cleanup: the ⚙️ Settings button lived here AND
                  in the sidebar — kept the sidebar one, removed this. */}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {isOwnProfile && (
                  <button onClick={() => navigate('/settings')} className="px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]" title="Edit profile">✏️ Edit</button>
                )}
                {isStaff && (
                  <Link to={`/manage-user/${profile.id}`} className="px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]" title="User Management">🛡️ Manage</Link>
                )}
              </div>

              {profile.customStatus && (
                <p className="text-sm text-blue-700 mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                  {profile.customStatus}
                </p>
              )}

              {/* Status / Mood (47 site features) */}
              {editingStatus ? (
                <div className="mt-3 space-y-2 text-left">
                  <input className="pf-input w-full" value={editStatusText} maxLength={120} onChange={e => setEditStatusText(e.target.value)} placeholder="Status — what's up? (max 120 chars)" />
                  <input className="pf-input w-full" value={editMood} maxLength={40} onChange={e => setEditMood(e.target.value)} placeholder="Mood (e.g. Happy, Focused…)" />
                  <div>
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Birthday</label>
                    <input type="date" className="pf-input w-full mt-1" value={editDob} onChange={e => setEditDob(e.target.value)} />
                  </div>
                  <div className="flex gap-2">
                    <button className="pf-btn pf-btn-ghost flex-1" onClick={() => setEditingStatus(false)}>Cancel</button>
                    <button className="pf-btn pf-btn-primary flex-1" onClick={saveStatusMood} disabled={savingStatus}>{savingStatus ? 'Saving…' : 'Save'}</button>
                  </div>
                </div>
              ) : (
                <div className="mt-2">
                  {profile.status && <p className="text-sm text-slate-700 font-medium">💭 {profile.status}</p>}
                  {profile.mood && <p className="text-sm text-slate-500 mt-0.5">Mood: <span className="font-bold text-slate-700">{profile.mood}</span></p>}
                  {isBirthdayToday && <p className="text-sm font-black text-amber-700 mt-1">🎂 Happy Birthday! 🎉</p>}
                  {isOwnProfile && (
                    <button onClick={() => setEditingStatus(true)} className="text-xs font-bold text-blue-600 hover:text-blue-800 mt-1.5">
                      {profile.status || profile.mood || profile.dateOfBirth ? 'Edit status / mood / birthday' : '✏️ Add status, mood & birthday'}
                    </button>
                  )}
                </div>
              )}

              {/* Music status (47 site features) */}
              {editingMusic ? (
                <div className="mt-3 space-y-2 text-left">
                  <input className="pf-input w-full" value={musicTrack} maxLength={100} onChange={e => setMusicTrack(e.target.value)} placeholder="Song / track name" />
                  <input className="pf-input w-full" value={musicArtist} maxLength={100} onChange={e => setMusicArtist(e.target.value)} placeholder="Artist" />
                  <div className="flex gap-2">
                    <button className="pf-btn pf-btn-ghost flex-1" onClick={() => setEditingMusic(false)}>Cancel</button>
                    <button className="pf-btn pf-btn-primary flex-1" onClick={saveMusic} disabled={savingMusic || !musicTrack.trim()}>{savingMusic ? 'Saving…' : 'Save'}</button>
                  </div>
                </div>
              ) : profile.musicStatus?.track ? (
                <p className="text-sm text-slate-600 mt-2">
                  🎵 Listening to <span className="font-bold text-slate-900">{profile.musicStatus.track}</span>
                  {profile.musicStatus.artist ? ` — ${profile.musicStatus.artist}` : ''}
                  {isOwnProfile && (
                    <>
                      {' '}
                      <button onClick={() => setEditingMusic(true)} className="text-xs font-bold text-blue-600">Edit</button>
                      {' · '}
                      <button onClick={clearMusic} className="text-xs font-bold text-rose-600">Clear</button>
                    </>
                  )}
                </p>
              ) : isOwnProfile ? (
                <button onClick={() => setEditingMusic(true)} className="text-xs font-bold text-blue-600 hover:text-blue-800 mt-2">🎵 Share what you&apos;re listening to</button>
              ) : null}

              {/* Level Bar */}
              <div className="mt-4 px-2">
                <div className="flex justify-between text-xs sm:text-sm text-slate-500 font-bold mb-1.5">
                  <span>Level {lvl}</span>
                  <span>{formatBalance(profile.points || 0)} / {lvl * 150} XP</span>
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

              {/* Quick Stats */}
              <div className="grid grid-cols-2 gap-2 mt-5">
                {[
                  { icon: '⚡', label: 'AP', value: profile.ap || 0, color: '#f97316' },
                  // AUDIT-B: the old `|| allUsers.length` fallback showed
                  // the count of ALL other users whenever this user had 0
                  // followers (0 is falsy). Followers is the server
                  // record's followers array — 0 means 0 followers.
                  { icon: '👥', label: 'Followers', value: profile.followers?.length ?? 0, color: '#3b82f6' },
                  // AUDIT-B: "Posts" used to read shouts.length, so it
                  // showed 0 while the Activity tab's Posts (forum posts)
                  // showed 10. Same source as the Activity tab now.
                  { icon: '📝', label: 'Posts', value: userPosts.length, color: '#60a5fa' },
                  { icon: '🏆', label: 'Badges', value: earned.length, color: '#f59e0b' },
                ].map((s, i) => (
                  <div key={i} className="pf-mini-stat">
                    <div className="text-lg mb-1" style={{ color: s.color }}>{s.icon}</div>
                    {/* FIX-07: the AP quick-stat rendered the raw value —
                        15.700000000000001 AP. All stats go through
                        formatBalance (≤ 2 decimals); counts are unaffected. */}
                    <div className="text-lg font-black text-slate-900">{typeof s.value === 'number' ? formatBalance(s.value) : safeText(s.value)}</div>
                    <div className="text-sm font-bold text-slate-500 uppercase tracking-wider mt-0.5">{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Profile Design 2026-12-07: the standalone Total Online Time
                  box is replaced by the Last Show box — Last Seen + Last
                  Page from real server data, and Online Time showing
                  TODAY's total (2026-12-09 cleanup), not the cumulative. */}
              <div className="mt-3">
                <ProfileLastShow profile={profile} />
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
                <div className="grid grid-cols-2 gap-2">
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
                {/* Real achievements — server evaluates triggers from real data. */}
                <button onClick={checkAchievements} disabled={checkingAchievements} className="pf-btn pf-btn-ghost w-full mt-3">
                  {checkingAchievements ? 'Checking…' : '🏆 Check for New Achievements'}
                </button>
                {achievementsMsg && <p className="text-xs text-slate-600 font-bold mt-2 text-center">{achievementsMsg}</p>}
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

              {/* 2026-12-09 cleanup: the "Edit Profile" button lived here
                  AND as ✏️ Edit in the identity card (and Edit in the
                  About Me header) — all three opened /settings. Kept the
                  identity-card Edit and the About Me Edit; removed this. */}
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
                    // (#10) via profile.userId — PR #81 used profile.id
                    // (the internal string, #admin_user) by mistake.
                    // Admin ID gating (2026-12-10): the System Admin
                    // account's serial is never shown — not on its own
                    // profile, not to anyone else. Other members keep
                    // their User ID row.
                    ...(isSystemAdminAccount(profile) ? [] : [
                      { icon: '🆔', label: 'User ID', val: `#${profile.userId ?? profile.id}` },
                    ]),
                    { icon: '📍', label: 'Location', val: profile.fromCountry || 'Bangladesh' },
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
                  <h2 className="text-lg font-black text-slate-900 mt-0.5">Profile Activity</h2>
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
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  // 2026-12-09 cleanup: display-only tiles (see the
                  // openActivityTab comment above) — no onClick, no
                  // tab-switching; the Activity tabs below do that.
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
                  <span>Level {lvl} · {formatBalance(profile.points || 0)} XP</span>
                  <span>Level {lvl + 1} e aro {formatBalance(Math.max(0, lvl * 150 - (profile.points || 0)))} XP baki</span>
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
                {!isOwnProfile && (
                  <span className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-[0.15em]">🔒 Private</span>
                )}
              </div>
              {!isOwnProfile && (
                <p className="text-xs text-slate-500 mb-3">Balances are private — only {profile.name} can see them.</p>
              )}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {walletItems.map((s, i) => (
                  <div key={i} className="bg-[#eff6ff]/50 rounded-xl p-3 border border-[#cfe0f5] flex flex-wrap items-center gap-3 hover:bg-[#eff6ff] transition-all">
                    <div className="text-xl shrink-0" style={{ color: s.color }}>{s.icon}</div>
                    <div className="min-w-0">
                      <div className="text-base font-black text-slate-900 truncate" title={String(s.value)}>
                        {/* FIX-07: formatLargeNumber passes values < 1000
                            through raw, so a stored 15.700000000000001 AP
                            rendered verbatim. Balances always go through
                            formatBalance (≤ 2 decimals). */}
                        {typeof s.value === 'number' ? formatBalance(s.value) : safeText(s.value)}
                      </div>
                      <div className="text-sm font-bold text-slate-500 uppercase tracking-wider truncate">{s.label}</div>
                    </div>
                  </div>
                ))}
              </div>
              {/* Wallet audit M2/#10: link to the full Wallet page —
                  the button removed 2026-12-09 is restored (the sidebar
                  link alone was not discoverable from this card). */}
              <Link to="/wallet" className="mt-4 inline-flex items-center gap-1.5 text-sm font-black text-blue-700 hover:text-blue-900">
                👛 Puro Wallet page khulo →
              </Link>
            </div>

            {/* Profile Design 2026-12-07 — 5 category cards; default shows
                only the categories, tapping one opens its feature list. */}
            <ProfileFeatureCategories
              profile={profile}
              isOwner={!!isOwnProfile}
              counts={{
                topics: userThreads.length,
                posts: userPosts.length,
                shouts: shouts.length,
                visitors: visitors.length,
                tagged: taggedPhotos.length,
                friends: profile.following?.length || 0,
                badges: earned.length,
                guestbook: visitors.length,
              }}
              shouts={shouts}
              posts={userPosts}
              onOpenShout={(id) => setShowShoutModal(id)}
              onOpenActivityTab={openActivityTab}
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
                {(['topics', 'posts', 'shouts', ...(isOwnProfile ? ['visitors'] as const : []), 'tagged'] as const).map(tab => (
                  <button key={tab} onClick={() => setActivitySubTab(tab)}
                    className={`px-4 py-2 rounded-xl text-sm font-black transition-all tracking-wider ${activitySubTab === tab
                      ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg shadow-blue-900/40 scale-105'
                      : 'bg-[#eff6ff] text-slate-500 border border-[#cfe0f5] hover:border-blue-500/40 hover:text-slate-700'}`}>
                    {tab === 'topics' ? '📝 Topics' : tab === 'posts' ? '💬 Posts' : tab === 'shouts' ? '📢 Shouts' : tab === 'visitors' ? '👀 Visitors' : '🏷️ Tagged'}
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

              {activitySubTab === 'visitors' && isOwnProfile && (
                !premiumActive ? (
                  <div className="text-center py-8">
                    <p className="text-slate-500 text-sm">👀 Profile Visitor Insights is an Elite benefit.</p>
                    <p className="text-slate-400 text-xs mt-1">Subscribe to Elite to see who visited your profile. Ghost-mode visits are never recorded.</p>
                    <button onClick={() => navigate('/subscribe')} className="pf-btn pf-btn-primary mt-3">Subscribe to unlock</button>
                  </div>
                ) : visitorsLoading ? <p className="text-slate-500 text-sm text-center py-8">Loading visitors…</p>
                  : visitors.length === 0 ? <p className="text-slate-500 text-sm text-center py-8">No one has visited your profile yet.</p>
                  : <div className="space-y-2 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {visitors.map((v, i) => (
                      <div key={`${v.userId}-${i}`} className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-[#eff6ff]/40 border border-[#cfe0f5]/50">
                        <Avatar src={v.avatar} name={v.name || v.username} className="w-10 h-10 rounded-xl object-cover border border-blue-100 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-700 truncate">{v.hidden ? '🕵️ Hidden visitor' : (v.name || v.username)}</p>
                          <p className="text-xs text-slate-500">{v.hidden ? 'Ghost-mode visit' : `@${v.username}`} · {v.visitedAt ? new Date(v.visitedAt).toLocaleString() : ''}</p>
                        </div>
                        {!v.hidden && (
                          <button onClick={() => navigate(`/profile/${v.username || v.userId}`)} className="pf-btn pf-btn-ghost">View</button>
                        )}
                      </div>
                    ))}
                  </div>
              )}

              {activitySubTab === 'tagged' && (
                taggedLoading ? <p className="text-slate-500 text-sm text-center py-8">Loading tagged photos…</p>
                  : taggedPhotos.length === 0 ? <p className="text-slate-500 text-sm text-center py-8">No photos tagged with this member yet.</p>
                  : <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                    {taggedPhotos.map(p => (
                      <div key={p.id} className="rounded-xl overflow-hidden border border-[#cfe0f5] bg-[#eff6ff]/40">
                        {(p.image || p.url) && <img src={p.image || p.url} alt={p.caption || 'Tagged photo'} className="w-full h-32 object-cover" loading="lazy" />}
                        <p className="text-xs text-slate-600 font-medium p-2 truncate">{p.caption || 'Tagged photo'}</p>
                      </div>
                    ))}
                  </div>
              )}
            </div>



            {/* Received gifts (47 site features) */}
            <div className="pf-card p-5">
              <h2 className="text-lg font-black text-slate-900 mb-1">🎁 Received Gifts</h2>
              <p className="text-xs text-slate-500 mb-3">Virtual gifts sent by other members for golden coins.</p>
              {giftsLoading ? (
                <p className="text-slate-500 text-sm text-center py-4">Loading gifts…</p>
              ) : receivedGifts.length === 0 ? (
                <p className="text-slate-500 text-sm text-center py-4">No gifts yet.{isOwnProfile ? ' Gifts you receive will show up here.' : ''}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {receivedGifts.map((g, i) => (
                    <span key={`${g.giftId}-${i}`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-sm font-bold text-amber-800" title={`from ${g.fromUsername || g.fromUserId} · ${g.at ? new Date(g.at).toLocaleDateString() : ''}`}>
                      <span className="text-lg">{g.emoji || '🎁'}</span> {g.giftName || g.giftId}
                    </span>
                  ))}
                </div>
              )}
              {isOwnProfile && (
                <button onClick={() => navigate('/gifts')} className="pf-btn pf-btn-ghost w-full mt-4">Send a Gift →</button>
              )}
            </div>

            {/* Verification application (47 site features) */}
            {isOwnProfile && !profile.isVerified && (
              <div className="pf-card p-5">
                <h2 className="text-lg font-black text-slate-900 mb-1">✅ Get Verified</h2>
                {verifyState === 'pending' ? (
                  <p className="text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Your verification request is pending admin review.</p>
                ) : (
                  <>
                    <p className="text-xs text-slate-500 mb-3">Tell the admins why you should get the verified badge.</p>
                    <div className="flex flex-wrap gap-2">
                      <input value={verifyReason} onChange={e => setVerifyReason(e.target.value)} placeholder="Why should you be verified?" maxLength={200}
                        className="pf-input flex-1 min-w-[180px]" />
                      <button onClick={applyVerification} disabled={verifyBusy || !verifyReason.trim()} className="pf-btn pf-btn-primary">Apply</button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Premium Tools */}
            {premiumActive && (
              <div className="pf-card p-5">
                <h2 className="text-lg font-black text-slate-900 mb-4">💎 Elite Tools</h2>
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <input type="text" maxLength={80} value={statusInput} onChange={e => setStatusInput(e.target.value)} placeholder="Custom status..." className="pf-input flex-1" />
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
                history — staff-only (this page is the owner's own profile,
                so isStaff here is the viewer's own role; the server still
                enforces admin/mod and 403s anyone else). */}
            {isStaff && (
              <LinkedAccountsSection profileId={profile.id} profileName={profile.name} isAdmin={role === 'admin'} />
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
      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 3px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #bfdbfe; border-radius: 10px; }
      `}</style>
      {showShoutModal && (
        <ShoutModal shoutId={showShoutModal} onClose={() => setShowShoutModal(null)} currentUser={profile as any} />
      )}
    </div>
  );
};

export default Profile;

