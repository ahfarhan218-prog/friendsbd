import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, ShoutEntry } from '../types';
import { triggerToast } from '../components/NotificationToast';
import { API_BASE, mongoService } from '../services/mongoService';
import { photoTagsApi, sfErr } from '../services/siteFeatures';
import { EliteName } from '../components/EliteIdentity';
import { BBCodeParser } from '../components/BBCodeParser';
import { xpBadgeName } from '../utils/xpBadge';
import { formatAp } from '../utils/formatNumber';
import { formatTotalOnlineTime } from '../utils/formatOnlineTime';
import { VerifiedTick } from '../components/VerifiedTick';
import {
  filterTodayDhaka, shouterStats, topMembersToday, topOnlineToday, activeTodayDhaka, memberShouts,
  dhakaDateLabel, dhakaTimeLabel, resetCountdownLabel, ShouterStat,
} from '../utils/highlightsToday';

interface HighlightPhoto {
  id: string;
  url: string;
  caption: string;
  uploadedBy: string;
  likes: number;
  timestamp: number;
}

// Photos liked once per session only notify the uploader once (the like
// count itself increments on every tap, by design — notifications don't spam).
const notifiedPhotoLikes = new Set<string>();

const EmptyState: React.FC<{ icon: string; title: string; text: string; cta?: string; onCta?: () => void }> = ({ icon, title, text, cta, onCta }) => (
  <div className="text-center py-10 px-4">
    <div className="text-5xl mb-3">{icon}</div>
    <p className="text-base font-black text-[#1e3a8a]">{title}</p>
    <p className="text-sm text-slate-500 font-bold mt-1 mb-4">{text}</p>
    {cta && onCta && (
      <button onClick={onCta} className="bg-[#2563eb] hover:bg-blue-500 text-white text-sm font-black px-5 py-2.5 rounded-2xl transition-all active:scale-95">
        {cta}
      </button>
    )}
  </div>
);

const Skel: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div aria-hidden="true" className={`animate-pulse bg-[#dbeafe] rounded-2xl ${className}`} />
);

const HighlightsSkeleton: React.FC = () => (
  <div aria-label="Loading highlights" className="space-y-4">
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {[0, 1, 2].map(i => (
        <div key={i} className="bg-white rounded-[2rem] p-4 border border-[#cfe0f5] shadow-xl flex flex-col items-center gap-2">
          <Skel className="w-10 h-10 rounded-full" />
          <Skel className="w-20 max-w-full h-4" />
          <Skel className="w-14 max-w-full h-3" />
        </div>
      ))}
    </div>
    <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl space-y-3">
      {[0, 1, 2, 3].map(i => (
        <div key={i} className="flex items-center gap-3">
          <Skel className="w-11 h-11 shrink-0" />
          <div className="flex-1 space-y-2"><Skel className="w-2/5 h-4" /><Skel className="w-3/5 h-3" /></div>
          <Skel className="w-12 h-8 shrink-0" />
        </div>
      ))}
    </div>
  </div>
);

const Highlights: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const VALID_TABS = ['shouter', 'top-member', 'online', 'photos', 'active'];
  const tabParam = searchParams.get('tab') || 'shouter';
  const initialTab = VALID_TABS.includes(tabParam) ? tabParam : 'shouter';

  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [shoutsLoaded, setShoutsLoaded] = useState(false);
  const [photosLoaded, setPhotosLoaded] = useState(false);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [photos, setPhotos] = useState<HighlightPhoto[]>([]);
  const [newCaption, setNewCaption] = useState('');
  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState<HighlightPhoto | null>(null);
  const [selectedShouter, setSelectedShouter] = useState<ShouterStat | null>(null);
  const [now, setNow] = useState(Date.now());
  const [tagUsername, setTagUsername] = useState('');
  const [tagBusy, setTagBusy] = useState(false);
  const [tagMsg, setTagMsg] = useState('');
  const [photoTags, setPhotoTags] = useState<{ userId: string; username: string; name: string; avatar: string }[]>([]);
  const viewer: any = (() => { try { return JSON.parse(localStorage.getItem('user_session') || '{}'); } catch { return {}; } })();
  const [wavedUsers, setWavedUsers] = useState<Record<string, boolean>>({});

  // Tick every 30s so the reset countdown and the Dhaka-day window stay
  // correct across midnight without a reload.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!selectedPhoto) { setPhotoTags([]); return; }
    photoTagsApi.list(selectedPhoto.id).then(setPhotoTags).catch(() => setPhotoTags([]));
  }, [selectedPhoto?.id]);

  const handleUntagPhoto = async (userId: string) => {
    if (!selectedPhoto) return;
    try {
      await photoTagsApi.untag(selectedPhoto.id, userId);
      setPhotoTags(prev => prev.filter(t => t.userId !== userId));
    } catch (e: any) {
      setTagMsg(sfErr(e));
    }
  };

  const handleTagPhoto = async () => {
    if (!selectedPhoto || !tagUsername.trim()) return;
    const target = users.find(u => u.username?.toLowerCase() === tagUsername.trim().toLowerCase() || u.name?.toLowerCase() === tagUsername.trim().toLowerCase());
    if (!target) { setTagMsg('No member found with that username.'); return; }
    setTagBusy(true);
    setTagMsg('');
    try {
      await photoTagsApi.tag(selectedPhoto.id, String(target.id));
      setTagMsg(`🏷️ @${target.username} tagged in this photo!`);
      setTagUsername('');
      photoTagsApi.list(selectedPhoto.id).then(setPhotoTags).catch(() => {});
    } catch (e: any) {
      setTagMsg(sfErr(e));
    } finally {
      setTagBusy(false);
    }
  };

  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    if (tabFromUrl && VALID_TABS.includes(tabFromUrl) && tabFromUrl !== activeTab) setActiveTab(tabFromUrl);
  }, [searchParams]);

  useEffect(() => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', activeTab);
      return next;
    }, { replace: true });
  }, [activeTab, setSearchParams]);

  useEffect(() => {
    const unsubscribeUsers = mongoService.listenUsers((u) => { setUsers(u); setUsersLoaded(true); });
    const unsubscribeShouts = mongoService.listenShouts((s) => { setShouts(s); setShoutsLoaded(true); });
    const unsubscribePhotos = mongoService.listenPhotos((p: any) => { setPhotos(p); setPhotosLoaded(true); });
    // Never skeleton forever if the backend is unreachable: after 12s
    // fall through to the real (empty) states.
    const fallback = setTimeout(() => { setUsersLoaded(true); setShoutsLoaded(true); setPhotosLoaded(true); }, 12000);
    return () => {
      clearTimeout(fallback);
      unsubscribeUsers();
      unsubscribeShouts();
      unsubscribePhotos();
    };
  }, []);

  // "Today" = Asia/Dhaka calendar day, resets 11:59:59 PM Dhaka time.
  const todayShouts = useMemo(() => filterTodayDhaka(shouts, now), [shouts, now]);
  const todayPhotos = useMemo(() => filterTodayDhaka(photos, now), [photos, now]);
  const shouters = useMemo(() => shouterStats(todayShouts), [todayShouts]);
  const topMembers = useMemo(() => topMembersToday(users, todayShouts, todayPhotos, now), [users, todayShouts, todayPhotos, now]);
  const activeMembers = useMemo(() => activeTodayDhaka(users, now), [users, now]);
  const topOnline = useMemo(() => topOnlineToday(users, now), [users, now]);
  const onlineCount = activeMembers.filter(m => m.online).length;
  const broadcasts = useMemo(() => [...todayShouts].sort((a, b) => b.timestamp - a.timestamp).slice(0, 10), [todayShouts]);

  const handlePhotoUpload = (e: React.FormEvent) => {
    e.preventDefault();
    let activeUser: any = { name: 'Guest' };
    try { activeUser = JSON.parse(localStorage.getItem('user_session') || '{}'); } catch {}
    const urlToUse = newPhotoUrl.trim() || `https://picsum.photos/seed/${Math.random().toString()}/600/400`;
    const newPhoto: HighlightPhoto = {
      id: 'photo_' + Date.now(),
      url: urlToUse,
      caption: newCaption.trim() || 'A beautiful moment shared on FriendsBD!',
      uploadedBy: activeUser.username || activeUser.name,
      likes: 1,
      timestamp: Date.now(),
    };
    mongoService.addPhoto(newPhoto);
    setNewCaption('');
    setNewPhotoUrl('');
    triggerToast({
      id: 'photo-upload-' + Date.now(),
      senderId: 'system',
      senderName: 'Activity Hub',
      senderAvatar: activeUser.avatar || 'https://picsum.photos/seed/sys/100',
      type: 'SYSTEM',
      message: 'Your photo was shared with the community!',
      timestamp: Date.now(),
      isRead: false,
    });
  };

  const handleLikePhoto = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = photos.map(p => {
      if (p.id === id) {
        const newer = { ...p, likes: p.likes + 1 };
        mongoService.addPhoto(newer);
        return newer;
      }
      return p;
    });
    setPhotos(updated);
    if (selectedPhoto?.id === id) {
      setSelectedPhoto(prev => prev ? { ...prev, likes: prev.likes + 1 } : null);
    }
    const sessionUser: any = (() => {
      try { return JSON.parse(localStorage.getItem('user_session') || '{}'); }
      catch { return {}; }
    })();
    const likedPhoto = updated.find(p => p.id === id);
    if (likedPhoto && sessionUser.id && likedPhoto.uploadedBy
      && likedPhoto.uploadedBy !== sessionUser.username
      && likedPhoto.uploadedBy !== sessionUser.name
      && !notifiedPhotoLikes.has(id)) {
      notifiedPhotoLikes.add(id);
      fetch(`${API_BASE}/users/by-username/${encodeURIComponent(likedPhoto.uploadedBy.toLowerCase())}`)
        .then(r => r.ok ? r.json() : [])
        .then((list: any[]) => {
          const owner = Array.isArray(list) ? list[0] : null;
          if (owner && owner.id && owner.id !== sessionUser.id) {
            mongoService.addNotification(owner.id, {
              id: `like_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
              senderId: sessionUser.id,
              senderName: sessionUser.name,
              senderAvatar: sessionUser.avatar,
              type: 'LIKE',
              message: `liked your photo: "${(likedPhoto.caption || '').substring(0, 30)}..."`,
              link: '/highlights',
              timestamp: Date.now(),
              isRead: false,
            });
          }
        })
        .catch(err => console.warn('Photo like notification error:', err));
    }
  };

  const handleWave = (username: string) => {
    setWavedUsers(prev => ({ ...prev, [username]: true }));
    triggerToast({
      id: 'wave-' + Date.now(), senderId: 'system', senderName: 'Vibe Match',
      senderAvatar: 'https://picsum.photos/seed/wave/100', type: 'SYSTEM',
      message: `You waved 👋 to @${username}!`, timestamp: Date.now(), isRead: false,
    });
  };

  const loading = !(usersLoaded && shoutsLoaded && photosLoaded);
  const tabs = [
    { id: 'shouter', label: '📢 Shouter', count: shouters.length },
    { id: 'top-member', label: '👑 Members', count: topMembers.length },
    { id: 'online', label: '🕐 Online', count: topOnline.length },
    { id: 'photos', label: '📸 Gallery', count: todayPhotos.length },
    { id: 'active', label: '⚡ Active', count: activeMembers.length },
  ];

  const podium = topMembers.slice(0, 3);
  const podiumOrder = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;

  return (
    <div className="min-h-screen bg-[#f0f7ff] flex flex-col pb-4 sm:pb-24 font-inter overflow-x-hidden">
      {/* Navy hero */}
      <header className="relative bg-gradient-to-br from-[#1e3a8a] via-[#1d4ed8] to-[#2563eb] text-white p-4 sm:p-6 pb-14 shrink-0 overflow-hidden">
        <div className="absolute -top-10 -right-10 w-56 h-56 bg-white/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-16 -left-8 w-48 h-48 bg-sky-300/20 rounded-full blur-3xl" />
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/home')} className="w-10 h-10 shrink-0 bg-white/15 hover:bg-white/25 rounded-xl flex items-center justify-center border border-white/25 transition-all active:scale-95" title="Go Home">
              ⬅️
            </button>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight">✨ Highlights 24H</h1>
              <p className="text-xs sm:text-sm font-bold text-blue-100">{dhakaDateLabel(now)}</p>
            </div>
            <span className="ml-auto shrink-0 bg-white/15 border border-white/25 rounded-full px-3 py-1.5 text-xs font-black">
              ⏳ {resetCountdownLabel(now)}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 mt-4" aria-label={loading ? 'Loading today stats' : undefined}>
            {loading ? (
              <>{[0, 1, 2].map(i => <span key={i} aria-hidden="true" className="animate-pulse bg-white/25 rounded-full w-32 h-8" />)}</>
            ) : (
              <>
                <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1.5 text-xs sm:text-sm font-black">📢 {memberShouts(todayShouts).length} shouts today</span>
                <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1.5 text-xs sm:text-sm font-black">🟢 {activeMembers.length} active today{onlineCount > 0 ? ` · ${onlineCount} online` : ''}</span>
                <span className="bg-white/15 border border-white/25 rounded-full px-3 py-1.5 text-xs sm:text-sm font-black">📸 {todayPhotos.length} new photos</span>
              </>
            )}
          </div>
          <p className="text-[11px] font-bold text-blue-200 mt-3">Resets at 11:59 PM (Dhaka time) — a fresh list starts at midnight.</p>
        </div>
      </header>

      {/* Tabs */}
      <div className="px-3 sm:px-5 -mt-7 relative z-20">
        <div className="bg-white rounded-[2rem] p-2 shadow-xl border border-[#cfe0f5] flex overflow-x-auto no-scrollbar gap-1">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 shrink-0 px-2.5 sm:px-5 py-3 rounded-2xl text-[11px] sm:text-sm font-black uppercase tracking-wide whitespace-nowrap transition-all flex items-center justify-center gap-1.5 ${
                activeTab === tab.id
                  ? 'bg-gradient-to-r from-[#2563eb] to-[#1d4ed8] text-white shadow-lg'
                  : 'text-slate-500 hover:text-[#1e3a8a] hover:bg-[#f0f7ff]'
              }`}
            >
              {tab.label}
              {!loading && (
                <span className={`text-[10px] leading-none px-1.5 py-1 rounded-full font-black ${activeTab === tab.id ? 'bg-white/25 text-white' : 'bg-[#e3eefb] text-[#2563eb]'}`}>{tab.count}</span>
              )}
            </button>
          ))}
        </div>
      </div>


      {/* Today's Champions podium (redesign 2026-12-23): one real #1
          per category, tap opens that list. */}
      {!loading && (
        <div className="px-3 sm:px-5 mt-5">
          <h2 className="text-sm font-black text-[#1e3a8a] uppercase tracking-widest mb-2.5">🏆 Today's Champions</h2>
          <div className="grid grid-cols-3 gap-2 sm:gap-3 items-stretch">
            <button onClick={() => setActiveTab('shouter')} aria-label="Open Top Shouters list" className="bg-gradient-to-b from-amber-50 to-white rounded-[2rem] p-3 sm:p-4 border-2 border-amber-300 shadow-xl text-center min-w-0 active:scale-[0.98] transition-transform">
              <span className="block text-2xl">🥇</span>
              {shouters[0] ? (<>
                <img src={shouters[0].avatar} className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-2xl object-cover border-2 border-amber-400 mt-1" alt="" />
                <span className="block truncate text-xs sm:text-sm font-black text-slate-900 mt-1.5">{shouters[0].user}</span>
                <span className="block text-[11px] font-black text-amber-600">📢 {shouters[0].count} shouts</span>
              </>) : <span className="block text-xs font-bold text-slate-400 mt-2">No shouts yet</span>}
              <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mt-1">Top Shouter</span>
            </button>
            <button onClick={() => setActiveTab('top-member')} aria-label="Open Top Members Today list" className="bg-gradient-to-b from-blue-50 to-white rounded-[2rem] p-3 sm:p-4 border border-[#cfe0f5] shadow-xl text-center min-w-0 active:scale-[0.98] transition-transform">
              <span className="block text-2xl">👑</span>
              {topMembers[0] ? (<>
                <img src={topMembers[0].user.avatar} className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-2xl object-cover border-2 border-[#2563eb] mt-1" alt="" />
                <span className="block truncate text-xs sm:text-sm font-black text-slate-900 mt-1.5">{topMembers[0].user.name}</span>
                <span className="block text-[11px] font-black text-[#2563eb]">{topMembers[0].xpToday} XP · {formatAp(topMembers[0].apToday)} AP</span>
              </>) : <span className="block text-xs font-bold text-slate-400 mt-2">No activity yet today</span>}
              <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mt-1">Top Member</span>
            </button>
            <button onClick={() => navigate('/highlights/top-online')} aria-label="Open Top Online Today ranking" className="bg-gradient-to-b from-emerald-50 to-white rounded-[2rem] p-3 sm:p-4 border border-emerald-200 shadow-xl text-center min-w-0 active:scale-[0.98] transition-transform">
              <span className="block text-2xl">🕐</span>
              {topOnline[0] ? (<>
                <img src={topOnline[0].user.avatar} className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-2xl object-cover border-2 border-emerald-400 mt-1" alt="" />
                <span className="block truncate text-xs sm:text-sm font-black text-slate-900 mt-1.5">{topOnline[0].user.name}</span>
                <span className="block text-[11px] font-black text-emerald-600">{formatTotalOnlineTime(topOnline[0].onlineSecondsToday)} online</span>
              </>) : <span className="block text-xs font-bold text-slate-400 mt-2">No online time yet today</span>}
              <span className="block text-[10px] font-black uppercase tracking-wider text-slate-400 mt-1">Top Online</span>
            </button>
          </div>
        </div>
      )}

      <div className="px-3 sm:px-5 mt-5 flex-1">
        {loading ? <HighlightsSkeleton /> : (
        <AnimatePresence mode="wait">
          {activeTab === 'shouter' && (
            <motion.div key="shouter" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} className="space-y-4">
              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-[#1e3a8a]">📢 Today's Top Shouters</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1 mb-4">Tap the number to see all their shouts today</p>
                {shouters.length === 0 ? (
                  <EmptyState icon="📢" title="No shouts yet today" text="Be the first to shout today!" cta="Go to Shouts" onCta={() => navigate('/home')} />
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                    {shouters.map((sh, idx) => (
                      <div key={sh.userId} className="p-3.5 rounded-3xl bg-[#f0f7ff] border border-[#cfe0f5] flex items-center gap-3 min-w-0">
                        <span className={`w-7 shrink-0 text-center text-base font-black ${idx === 0 ? 'text-amber-500' : idx === 1 ? 'text-slate-500' : idx === 2 ? 'text-[#b45309]' : 'text-slate-400'}`}>
                          {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                        </span>
                        <img src={sh.avatar} className="w-11 h-11 rounded-2xl object-cover shrink-0 border border-[#cfe0f5]" alt="" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-black text-slate-900 break-words">{sh.user}{sh.isPremium ? ' 👑' : ''}</p>
                          <div className="h-2 bg-[#e3eefb] rounded-full mt-1.5 overflow-hidden">
                            <div className={`h-full rounded-full ${idx === 0 ? 'bg-amber-400' : 'bg-[#2563eb]'}`} style={{ width: `${shouters[0].count ? Math.max(6, (sh.count / shouters[0].count) * 100) : 0}%` }} />
                          </div>
                          <p className="text-[11px] font-bold text-slate-400 mt-1">{sh.percent}% of today's shouts</p>
                        </div>
                        <button
                          onClick={() => setSelectedShouter(sh)}
                          title={`See all ${sh.count} shouts by ${sh.user} today`}
                          className={`shrink-0 min-w-[52px] px-3 py-2 rounded-2xl font-black text-base transition-all active:scale-95 shadow ${
                            idx === 0 ? 'bg-amber-400 text-amber-950 hover:bg-amber-300' : 'bg-[#2563eb] text-white hover:bg-blue-500'
                          }`}
                        >
                          {sh.count}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>


              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h4 className="text-sm font-black text-blue-700 uppercase tracking-widest mb-4">Today's Shared Broadcasts</h4>
                {broadcasts.length === 0 ? (
                  <EmptyState icon="📭" title="No broadcasts today" text="Today's shouts will appear here." />
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {broadcasts.map(s => (
                      <div key={s.id} className="p-4 bg-[#f0f7ff] rounded-3xl border border-[#cfe0f5] flex gap-3">
                        <div className="relative shrink-0">
                          <img src={s.avatar} className="w-10 h-10 rounded-2xl object-cover border border-[#cfe0f5]" alt="" />
                          {s.authorOnline !== null && !s.isAnonymous && s.userId !== 'anonymous' && (
                            <span title={s.authorPresence === 'idle' ? 'Idle' : s.authorOnline ? 'Online' : 'Offline'} className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 border-2 border-white rounded-full ${s.authorPresence === 'idle' ? 'bg-amber-400' : s.authorOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="text-sm font-black text-slate-900 break-words"><EliteName user={{ isPremium: s.isPremium, activeCosmetics: { nameColor: s.nameColor } }} name={s.user} showBadge className="text-sm font-black" /></span>
                            <span className="text-xs font-bold font-mono text-slate-500 ml-auto shrink-0">{dhakaTimeLabel(s.timestamp)}</span>
                          </div>
                          <div className="text-sm text-slate-600 leading-relaxed font-bold break-words bbcode-render"><BBCodeParser rawText={s.content} /></div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'top-member' && (
            <motion.div key="top-member" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} className="space-y-4">
              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <button onClick={() => setActiveTab('shouter')} className="text-xs font-black text-[#2563eb] mb-3 active:scale-95 transition-transform">← Back to Highlights</button>
                <h3 className="text-base font-black text-[#1e3a8a]">👑 Today's Top Members</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1 mb-5">By XP + AP earned today</p>
                {topMembers.length === 0 ? (
                  <EmptyState icon="🏆" title="No activity yet today" text="Earn XP or AP today to appear here!" cta="Go to Home" onCta={() => navigate('/home')} />
                ) : (
                  <>
                    {podium.length > 0 && (
                      <div className="flex items-end justify-center gap-2 sm:gap-4 mb-6">
                        {podiumOrder.map(row => {
                          const rank = topMembers.indexOf(row) + 1;
                          const heights = rank === 1 ? 'h-24' : rank === 2 ? 'h-16' : 'h-12';
                          return (
                            <button key={row.user.id} onClick={() => navigate(`/profile/${row.user.username}`)} className="flex flex-col items-center w-24 sm:w-32 active:scale-95 transition-transform">
                              <span className="text-2xl">{rank === 1 ? '🥇' : rank === 2 ? '🥈' : '🥉'}</span>
                              <img src={row.user.avatar} className={`rounded-2xl object-cover border-2 ${rank === 1 ? 'w-16 h-16 border-amber-400' : 'w-12 h-12 border-[#cfe0f5]'}`} alt="" />
                              <p className="text-xs sm:text-sm font-black text-slate-900 text-center break-words mt-1.5 leading-tight">{row.user.name}</p>
                              <p className="text-[11px] font-black text-[#2563eb]">{row.xpToday} XP · {formatAp(row.apToday)} AP</p>
                              <div className={`w-full ${heights} mt-2 rounded-t-2xl flex items-start justify-center pt-1.5 font-black text-white ${rank === 1 ? 'bg-gradient-to-b from-amber-400 to-amber-500' : rank === 2 ? 'bg-gradient-to-b from-slate-400 to-slate-500' : 'bg-gradient-to-b from-[#d97706] to-[#b45309]'}`}>
                                {rank}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {topMembers.map((row, idx) => (
                        <div key={row.user.id} onClick={() => navigate(`/profile/${row.user.username}`)} className="p-3.5 rounded-3xl bg-[#f0f7ff] hover:bg-[#e3eefb] border border-[#cfe0f5] transition-all flex items-center gap-3 cursor-pointer">
                          <span className="w-8 h-8 shrink-0 rounded-full bg-white border border-[#cfe0f5] flex items-center justify-center text-sm font-black text-slate-600">
                            {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                          </span>
                          <img src={row.user.avatar} className="w-11 h-11 rounded-2xl object-cover shrink-0 border border-[#cfe0f5]" alt="" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-black text-slate-900 break-words flex flex-wrap items-center gap-1">
                              {row.user.name}
                              <VerifiedTick tick={(row.user as any).verifiedTick} size={14} />
                              {row.user.isPremium && <span>👑</span>}
                            </p>
                            <p className="text-[11px] font-bold text-slate-500">📢 {row.shoutsToday} shouts · 📸 {row.photosToday} photos today · {xpBadgeName(row.user.points)}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-black text-[#2563eb]">{row.xpToday} XP</p>
                            <p className="text-[11px] font-black text-slate-500">{formatAp(row.apToday)} AP today</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          )}



          {activeTab === 'online' && (
            <motion.div key="online" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} className="space-y-4">
              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-black text-[#1e3a8a]">🕐 Top Online Today</h3>
                    <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1">By online time today (Dhaka day)</p>
                  </div>
                  <button onClick={() => navigate('/highlights/top-online')} className="shrink-0 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black px-4 py-2.5 rounded-2xl transition-all active:scale-95">Full Ranking ›</button>
                </div>
                {topOnline.length === 0 ? (
                  <EmptyState icon="🕐" title="No online time yet today" text="Members online today will appear here." />
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 mt-5">
                    {topOnline.slice(0, 20).map((row, idx) => (
                      <div key={row.user.id} onClick={() => navigate(`/profile/${row.user.username}`)} className="p-3.5 rounded-3xl bg-[#f0f7ff] hover:bg-[#e3eefb] border border-[#cfe0f5] transition-all flex items-center gap-3 cursor-pointer min-w-0">
                        <span className="w-8 h-8 shrink-0 rounded-full bg-white border border-[#cfe0f5] flex items-center justify-center text-sm font-black text-slate-600">
                          {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                        </span>
                        <div className="relative shrink-0">
                          <img src={row.user.avatar} className="w-11 h-11 rounded-2xl object-cover border border-[#cfe0f5]" alt="" />
                          {row.presence !== 'offline' && <span className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-white ${row.presence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500 animate-pulse'}`} />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-black text-slate-900 flex items-center gap-1">
                            <span className="truncate">{row.user.name}</span>
                            <VerifiedTick tick={(row.user as any).verifiedTick} size={14} />
                            {row.user.isPremium && <span>👑</span>}
                          </p>
                          <p className="truncate text-[11px] font-bold text-slate-500">@{row.user.username}{row.presence === 'online' ? ' · 🟢 Online now' : row.presence === 'idle' ? ' · 🟡 Idle' : ''}</p>
                        </div>
                        <p className="shrink-0 text-sm font-black text-emerald-600">🕐 {formatTotalOnlineTime(row.onlineSecondsToday)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'active' && (
            <motion.div key="active" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} className="space-y-4">
              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-[#1e3a8a]">⚡ Active Today</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1 mb-5">{activeMembers.length} Active Today{onlineCount > 0 ? ` · ${onlineCount} online now` : ''}</p>
                {activeMembers.length === 0 ? (
                  <EmptyState icon="⚡" title="No members active today yet" text="Members who come online today will appear here." />
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                    {activeMembers.map(m => (
                      <div key={m.user.id} className="p-3.5 rounded-3xl bg-[#f0f7ff] border border-[#cfe0f5] flex items-center gap-3">
                        <div className="relative shrink-0">
                          <img src={m.user.avatar} className="w-11 h-11 rounded-2xl object-cover border border-[#cfe0f5]" alt="" />
                          <span className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-white ${m.presence === 'online' ? 'bg-emerald-500 animate-pulse' : m.presence === 'idle' ? 'bg-amber-400' : 'bg-slate-400'}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-black text-slate-900 flex flex-wrap items-center gap-1 leading-tight">
                            <span className="break-words">{m.user.name}</span>
                            <VerifiedTick tick={(m.user as any).verifiedTick} size={14} />
                            {m.user.isPremium && <span>👑</span>}
                          </p>
                          <p className="truncate text-[11px] font-bold text-slate-500 leading-tight">
                            {m.user.username ? `@${m.user.username}` : '—'} · {m.user.isBot ? 'Always online' : m.presence === 'online' ? '🟢 Online now' : m.presence === 'idle' ? '🟡 Idle' : `Active ${m.lastActiveTime ? dhakaTimeLabel(m.lastActiveTime) : 'today'}`}
                          </p>
                          {m.presence !== 'offline' ? (
                            m.lastPageLabel && m.lastPageRoute && (
                              <button onClick={() => navigate(m.lastPageRoute!)} className="block max-w-full break-words p-0 text-[#2563eb] hover:text-[#1e3a8a] hover:underline text-[11px] font-bold leading-tight transition-colors text-left">
                                📄 {m.lastPageLabel} →
                              </button>
                            )
                          ) : (
                            <p className="text-[11px] font-bold leading-tight text-red-600">🔴 Offline</p>
                          )}
                        </div>
                        {!m.user.isBot && (
                          <button
                            onClick={() => handleWave(m.user.username)}
                            disabled={wavedUsers[m.user.username]}
                            className={`shrink-0 px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wide border transition-all ${
                              wavedUsers[m.user.username]
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 cursor-not-allowed'
                                : 'bg-white hover:bg-[#e3eefb] border-[#cfe0f5] text-slate-600 active:scale-95'
                            }`}
                          >
                            {wavedUsers[m.user.username] ? 'Waved ✓' : '👋 Wave'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'photos' && (
            <motion.div key="photos" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }} className="space-y-4">
              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-[#1e3a8a] mb-1">📸 Upload Today's Photo</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mb-4">Share a moment from today (resets at midnight!)</p>
                <form onSubmit={handlePhotoUpload} className="space-y-3">
                  <input
                    type="url"
                    placeholder="Image URL (optional)"
                    value={newPhotoUrl}
                    onChange={e => setNewPhotoUrl(e.target.value)}
                    className="w-full bg-[#f0f7ff] p-3 rounded-2xl text-sm font-bold text-slate-900 placeholder-slate-400 border border-[#cfe0f5] focus:outline-none focus:border-[#2563eb]"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Photo caption (e.g. Bangladesh cup win!)"
                      value={newCaption}
                      onChange={e => setNewCaption(e.target.value)}
                      required
                      className="flex-1 min-w-0 bg-[#f0f7ff] p-3 rounded-2xl text-sm font-bold text-slate-900 placeholder-slate-400 border border-[#cfe0f5] focus:outline-none focus:border-[#2563eb]"
                    />
                    <button type="submit" className="shrink-0 bg-[#2563eb] hover:bg-blue-500 text-white text-sm font-black uppercase tracking-wide px-5 rounded-2xl transition-all active:scale-95 shadow">
                      Share
                    </button>
                  </div>
                </form>
              </div>

              <div className="bg-white rounded-[2rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <p className="text-xs sm:text-sm font-black text-blue-700 uppercase tracking-wider mb-4">Today's Gallery · {todayPhotos.length} photos</p>
                {todayPhotos.length === 0 ? (
                  <EmptyState icon="📸" title="No photos today yet" text="Share the first photo of today above!" />
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                    {[...todayPhotos].sort((a, b) => b.timestamp - a.timestamp).map(p => (
                      <div key={p.id} onClick={() => setSelectedPhoto(p)} className="group cursor-pointer bg-[#f0f7ff] border border-[#cfe0f5] rounded-3xl overflow-hidden shadow-sm hover:shadow-lg hover:border-[#2563eb]/50 transition-all relative aspect-square">
                        <img referrerPolicy="no-referrer" src={p.url} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" alt="" />
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1e3a8a]/90 to-transparent p-3 pt-8 text-white">
                          <p className="text-[11px] font-black uppercase tracking-wide">📸 @{p.uploadedBy}</p>
                          <p className="text-xs font-bold truncate">{p.caption}</p>
                        </div>
                        <div className="absolute top-2 right-2 bg-white/90 text-slate-900 border border-[#cfe0f5] rounded-full px-2 py-0.5 text-xs font-black">
                          ❤️ {p.likes}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        )}
      </div>

      {/* Shouter's all shouts today sheet */}
      <AnimatePresence>
        {selectedShouter && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="popup-overlay popup-overlay-flush bg-[#0f2040]/70 flex items-end sm:items-center justify-center backdrop-blur-sm"
            onClick={() => setSelectedShouter(null)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
              className="bg-white border border-[#cfe0f5] rounded-t-[2rem] sm:rounded-[2rem] max-w-lg w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
              onClick={e => e.stopPropagation()}
            >
              <div className="bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white p-4 sm:p-5 flex items-center gap-3 shrink-0">
                <img src={selectedShouter.avatar} className="w-12 h-12 rounded-2xl object-cover border-2 border-white/40 shrink-0" alt="" />
                <div className="min-w-0 flex-1">
                  <p className="font-black break-words">{selectedShouter.user}{selectedShouter.isPremium ? ' 👑' : ''}</p>
                  <p className="text-xs font-bold text-blue-100">📢 {selectedShouter.count} shouts today · newest first</p>
                </div>
                <button onClick={() => setSelectedShouter(null)} className="w-10 h-10 shrink-0 bg-white/15 hover:bg-white/25 rounded-full flex items-center justify-center font-bold border border-white/25 transition-all active:scale-95">✕</button>
              </div>
              <div className="overflow-y-auto p-4 space-y-2.5">
                {selectedShouter.shouts.map((s, i) => (
                  <div key={s.id} className="p-3.5 bg-[#f0f7ff] rounded-2xl border border-[#cfe0f5]">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[11px] font-black text-[#2563eb]">#{selectedShouter.count - i}</span>
                      {i === 0 && <span className="bg-amber-400 text-amber-950 text-[10px] font-black px-2 py-0.5 rounded-full uppercase">Latest</span>}
                      <span className="text-xs font-bold font-mono text-slate-500 ml-auto">{dhakaTimeLabel(s.timestamp)}</span>
                    </div>
                    <div className="text-sm text-slate-700 font-bold leading-relaxed break-words bbcode-render"><BBCodeParser rawText={s.content} /></div>
                  </div>
                ))}
              </div>
              <div className="p-4 pt-2 shrink-0">
                <button onClick={() => setSelectedShouter(null)} className="w-full bg-[#2563eb] hover:bg-blue-500 text-white font-black py-3 rounded-2xl transition-all active:scale-95">
                  ← Back to Top Shouters
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Photo lightbox */}
      <AnimatePresence>
        {selectedPhoto && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="popup-overlay bg-[#0f2040]/70 flex items-center justify-center p-4 sm:p-6 backdrop-blur-sm"
            onClick={() => setSelectedPhoto(null)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 15 }}
              className="bg-white border border-[#cfe0f5] rounded-[2rem] max-w-lg w-full overflow-hidden shadow-2xl relative max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <button onClick={() => setSelectedPhoto(null)} className="absolute top-4 right-4 w-10 h-10 bg-white/90 text-slate-900 rounded-full flex items-center justify-center text-sm font-bold z-50 hover:bg-rose-100 hover:text-rose-600 border border-[#cfe0f5] transition-all">✕</button>
              <img referrerPolicy="no-referrer" src={selectedPhoto.url} className="w-full h-56 sm:h-72 object-cover" alt="" />
              <div className="p-5 text-left">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <p className="text-sm text-[#2563eb] font-black uppercase tracking-wide">📸 @{selectedPhoto.uploadedBy}</p>
                  <button onClick={e => handleLikePhoto(selectedPhoto.id, e)} className="flex items-center gap-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-600 px-3.5 py-1.5 rounded-2xl text-sm font-black uppercase tracking-wide transition-colors active:scale-95">
                    ❤️ {selectedPhoto.likes} Likes
                  </button>
                </div>
                <p className="text-sm font-bold text-slate-600 leading-relaxed mb-4 break-words">{selectedPhoto.caption}</p>
                <div className="mb-2">
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={tagUsername}
                      onChange={e => { setTagUsername(e.target.value); setTagMsg(''); }}
                      placeholder="Tag a member by username…"
                      className="flex-1 min-w-[160px] bg-[#f0f7ff] p-3 rounded-2xl text-sm font-bold text-slate-900 placeholder-slate-400 border border-[#cfe0f5] outline-none"
                    />
                    <button onClick={handleTagPhoto} disabled={tagBusy || !tagUsername.trim()} className="bg-[#2563eb] text-white text-sm font-black uppercase tracking-wide px-4 py-3 min-h-[44px] rounded-2xl transition-all disabled:opacity-50">
                      {tagBusy ? '…' : '🏷️ Tag'}
                    </button>
                  </div>
                  {tagMsg && <p className="text-xs font-bold text-blue-700 mt-2">{tagMsg}</p>}
                  {photoTags.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {photoTags.map(t => {
                        const canRemove = viewer?.role === 'admin' || t.userId === viewer?.id || selectedPhoto.uploadedBy === viewer?.username || selectedPhoto.uploadedBy === viewer?.name;
                        return (
                          <span key={t.userId} className="inline-flex items-center gap-1 bg-[#dbeafe] text-[#1e3a8a] text-xs font-black px-2.5 py-1.5 rounded-full">
                            @{t.username || t.name}
                            {canRemove && (
                              <button onClick={() => handleUntagPhoto(t.userId)} title="Remove tag" className="w-5 h-5 min-w-5 min-h-5 flex items-center justify-center rounded-full bg-white/70 text-xs leading-none">✕</button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 mt-1">The tagged member is notified — tagged photos show on their profile.</p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default Highlights;
