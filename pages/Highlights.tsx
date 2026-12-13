import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User, ShoutEntry } from '../types';
import { triggerToast } from '../components/NotificationToast';
import { API_BASE, mongoService } from '../services/mongoService';
import { photoTagsApi, sfErr } from '../services/siteFeatures';
import { EliteName } from '../components/EliteIdentity';
import { xpBadgeName } from '../utils/xpBadge';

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

const Highlights: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') || 'shouter';
  
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [users, setUsers] = useState<User[]>([]);
  const [shouts, setShouts] = useState<ShoutEntry[]>([]);
  const [photos, setPhotos] = useState<HighlightPhoto[]>([]);
  const [newCaption, setNewCaption] = useState('');
  const [newPhotoUrl, setNewPhotoUrl] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState<HighlightPhoto | null>(null);
  // ── 47 site features: tag a member in the open photo ──
  const [tagUsername, setTagUsername] = useState('');
  const [tagBusy, setTagBusy] = useState(false);
  const [tagMsg, setTagMsg] = useState('');
  const [photoTags, setPhotoTags] = useState<{ userId: string; username: string; name: string; avatar: string }[]>([]);
  // Viewer for tag-remove permission (owner, tagged user, or admin).
  const viewer: any = (() => { try { return JSON.parse(localStorage.getItem('user_session') || '{}'); } catch { return {}; } })();

  // Load the tags on the open photo (GET /photos/:id/tags).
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
  
  const [wavedUsers, setWavedUsers] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const tabFromUrl = searchParams.get('tab');
    if (tabFromUrl && tabFromUrl !== activeTab) {
      setActiveTab(tabFromUrl);
    }
  }, [searchParams]);

  useEffect(() => {
    setSearchParams({ tab: activeTab });
  }, [activeTab, setSearchParams]);

  useEffect(() => {
    const unsubscribeUsers = mongoService.listenUsers((loadedUsers) => {
      setUsers(loadedUsers);
    });

    const unsubscribeShouts = mongoService.listenShouts((loadedShouts) => {
      setShouts(loadedShouts);
    });

    const unsubscribePhotos = mongoService.listenPhotos((loadedPhotos) => {
      setPhotos(loadedPhotos);
    });

    return () => {
      unsubscribeUsers();
      unsubscribeShouts();
      unsubscribePhotos();
    };
  }, []);

  // Compute midnight of today
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  // Filter 24 hours (today only) data
  const todayShouts = shouts.filter(s => s.timestamp >= midnight);
  const todayPhotos = photos.filter(p => p.timestamp >= midnight);

  const getTodayXP = (usr: User) => {
    const sCount = todayShouts.filter(s => s.userId === usr.id || s.user === usr.name).length;
    const pCount = todayPhotos.filter(p => p.uploadedBy === usr.username || p.uploadedBy === usr.name).length;
    return (sCount * 10) + (pCount * 20); // 10 XP per shout, 20 XP per photo today
  };

  const activeUsersToday = users.filter(usr => getTodayXP(usr) > 0 || usr.isOnline || (usr.lastActiveTime && usr.lastActiveTime >= midnight));
  const topMembersToday = [...activeUsersToday].sort((a, b) => getTodayXP(b) - getTodayXP(a));

  const getShouterStats = () => {
    const counts: Record<string, { user: string; avatar: string; count: number }> = {};
    todayShouts.forEach(s => {
      const uId = s.userId || 'unknown';
      if (!counts[uId]) {
        counts[uId] = { user: s.user, avatar: s.avatar, count: 0 };
      }
      counts[uId].count += 1;
    });
    return Object.values(counts).sort((a, b) => b.count - a.count);
  };

  const handlePhotoUpload = (e: React.FormEvent) => {
    e.preventDefault();
    const activeUserStr = localStorage.getItem('user_session');
    let activeUser: any = { name: 'Guest' };
    if (activeUserStr) {
      try {
        activeUser = JSON.parse(activeUserStr);
      } catch (e) {}
    }

    const urlToUse = newPhotoUrl.trim() || `https://picsum.photos/seed/${Math.random().toString()}/600/400`;

    const newPhoto: HighlightPhoto = {
      id: 'photo_' + Date.now(),
      url: urlToUse,
      caption: newCaption.trim() || 'A beautiful moment shared on FriendsBD!',
      uploadedBy: activeUser.username || activeUser.name,
      likes: 1,
      timestamp: Date.now()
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
      isRead: false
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

    // NEW: the photo uploader gets a LIKE notification — LIKE previously had
    // no real sender anywhere in the app. The uploader is stored as a
    // username, so resolve it to a user id via the same /users/by-username
    // endpoint handleMentions uses. Once per photo per session.
    // (activeUser here is read from the session — this handler has no
    // component-level activeUser; handlePhotoUpload defines its own local one.)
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
        .then((users: any[]) => {
          const owner = Array.isArray(users) ? users[0] : null;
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
              isRead: false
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
      message: `You waved 👋 to @${username}!`, timestamp: Date.now(), isRead: false
    });

    const currentNotifs = JSON.parse(localStorage.getItem('friends_bd_notifications') || '[]');
    const newNotif = {
      id: 'wave_notif_' + Date.now(), senderId: 'current', senderName: 'Your Buddy',
      senderAvatar: 'https://picsum.photos/seed/mehedi/100', type: 'SYSTEM',
      message: `@${username} waved back at you! 😊`, timestamp: Date.now() + 2000, isRead: false
    };
    
    setTimeout(() => {
      localStorage.setItem('friends_bd_notifications', JSON.stringify([newNotif, ...currentNotifs]));
      triggerToast(newNotif as any);
    }, 2000);
  };

  const shouters = getShouterStats();

  return (
    <div className="min-h-screen bg-transparent flex flex-col pb-4 sm:pb-24 font-inter text-[#e2e8f0] overflow-x-hidden">
      {/* Dark Theme Modern Header */}
      <header className="relative bg-[#f0f7ff]/80 backdrop-blur-xl border-b border-[#cfe0f5] p-4 sm:p-6 pb-16 sm:pb-20 shrink-0 overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-blue-600/10 rounded-full blur-3xl" />
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-blue-600/10 rounded-full blur-3xl" />
        
        <div className="relative z-10 flex flex-wrap items-center gap-4">
          <button 
            onClick={() => navigate('/home')} 
            className="w-10 h-10 bg-white hover:bg-[#cfe0f5] rounded-xl flex items-center justify-center border border-[#cfe0f5] transition-all active:scale-95"
            title="Go Home"
          >
            ⬅️
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight italic text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-blue-500">Today's Highlights</h1>
            <p className="text-xs sm:text-sm font-black uppercase tracking-[0.2em] text-blue-700 mt-1">Daily 24H Activities & Trends</p>
          </div>
        </div>
      </header>

      {/* Floating Category Navigation */}
      <div className="px-5 -mt-6 relative z-20">
        <div className="bg-white/90 backdrop-blur-md rounded-[2.5rem] p-2 shadow-2xl border border-[#cfe0f5] flex flex-wrap overflow-x-auto no-scrollbar gap-1">
          {[
            { id: 'shouter', label: '📢 Shouter' },
            { id: 'top-member', label: '👑 Top Member' },
            { id: 'active', label: '⚡ Active' },
            { id: 'photos', label: '📸 Gallery' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-5 py-3 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-wider shrink-0 transition-all ${
                activeTab === tab.id 
                  ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-lg' 
                  : 'text-slate-400 hover:text-slate-900 hover:bg-[#cfe0f5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content Container */}
      <div className="px-5 mt-6 flex-1">
        <AnimatePresence mode="wait">
          {activeTab === 'shouter' && (
            <motion.div
              key="shouter"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="space-y-4"
            >
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-slate-900 leading-none">📢 Today's Shouter Stats</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1 mb-5">Members who shouted most today</p>

                {shouters.length === 0 ? (
                  <div className="text-center py-3 sm:py-6 text-slate-500 text-sm font-medium italic">No shouts yet today. Be the first!</div>
                ) : (
                  <div className="divide-y divide-[#cfe0f5]">
                    {shouters.map((sh, idx) => (
                      <div key={sh.user + idx} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={`w-6 text-center text-sm font-black ${idx === 0 ? 'text-amber-500' : idx === 1 ? 'text-slate-600' : 'text-[#8b5a2b]'}`}>
                            {idx + 1}
                          </span>
                          <img src={sh.avatar} className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#cfe0f5]" alt="" />
                          <div>
                            <p className="text-sm font-black text-slate-900">{sh.user}</p>
                            <p className="text-sm text-blue-600 font-bold uppercase tracking-wider">Today Rank {idx + 1}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="bg-blue-900/30 text-blue-700 font-mono text-sm font-black px-3 py-1 rounded-full uppercase border border-blue-500/20">
                            {sh.count} {sh.count === 1 ? 'shout' : 'shouts'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Shouts */}
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h4 className="text-sm font-black text-blue-700 uppercase tracking-widest mb-4">Today's Shared Broadcasts</h4>
                {todayShouts.length === 0 ? (
                  <div className="text-center py-3 sm:py-6 text-slate-500 text-sm font-medium italic">No broadcasts today.</div>
                ) : (
                  <div className="space-y-4">
                    {todayShouts.slice(0, 10).map(s => (
                      <div key={s.id} className="p-4 bg-[#f0f7ff] rounded-3xl border border-[#cfe0f5] flex flex-wrap gap-3">
                        <div className="relative shrink-0">
                          <img src={s.avatar} className="w-9 h-9 rounded-xl object-cover border border-[#cfe0f5]" alt="" />
                          {s.authorOnline !== null && !s.isAnonymous && s.userId !== 'anonymous' && (
                            <span
                              title={s.authorOnline ? 'Online' : 'Offline'}
                              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 border-2 border-white rounded-full ${s.authorOnline ? 'bg-emerald-500' : 'bg-slate-400'}`}
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="text-sm font-black text-slate-900 truncate"><EliteName user={{ isPremium: s.isPremium, activeCosmetics: { nameColor: s.nameColor } }} name={s.user} showBadge className="text-sm font-black" /></span>
                            <span className="text-sm font-bold font-mono text-slate-500 ml-auto">{s.time}</span>
                          </div>
                          <p className="text-sm text-slate-600 leading-relaxed font-bold">{s.content}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'top-member' && (
            <motion.div
              key="top-member"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="space-y-4"
            >
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-base font-black text-slate-900 leading-none">👑 Today's Elite Leaderboard</h3>
                    <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1">Based on Today's 24H XP Activity</p>
                  </div>
                  <span className="text-2xl animate-pulse">🏆</span>
                </div>

                {topMembersToday.length === 0 ? (
                   <div className="text-center py-3 sm:py-6 text-slate-500 text-sm font-medium italic">No activity recorded today yet!</div>
                ) : (
                  <div className="grid grid-cols-1 gap-3">
                    {topMembersToday.map((usr, idx) => (
                      <div 
                        key={usr.id} 
                        onClick={() => navigate(`/profile/${usr.username}`)}
                        className="p-4 rounded-3xl bg-[#f0f7ff] hover:bg-[#cfe0f5]/50 border border-[#cfe0f5] transition-all duration-300 flex flex-wrap items-center justify-between gap-3 cursor-pointer group"
                      >
                        <div className="flex flex-wrap items-center gap-3 min-w-0">
                          <div className="flex items-center justify-center shrink-0 w-8 h-8 rounded-full bg-white font-mono text-sm font-black text-slate-600 border border-[#cfe0f5] shadow-inner group-hover:border-blue-500">
                            {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                          </div>
                          <img src={usr.avatar} className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[#cfe0f5] shadow-md" alt="" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1">
                              <p className="text-sm font-black text-slate-900 truncate group-hover:text-blue-600 transition-colors">{usr.name}</p>
                              {usr.isVerified && <span className="text-xs sm:text-sm">✔️</span>}
                              {usr.isPremium && <span className="text-xs sm:text-sm">👑</span>}
                            </div>
                            <p className="text-sm font-black text-blue-600 uppercase tracking-widest mt-0.5">Today's XP: {getTodayXP(usr)}</p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-sm font-bold text-slate-400 uppercase tracking-widest block">
                            {xpBadgeName(usr.points)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'active' && (
            <motion.div
              key="active"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="space-y-4"
            >
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-slate-900 leading-none">⚡ Today's Online Status</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mt-1 mb-5">Members active on FriendsBD today</p>

                {activeUsersToday.length === 0 ? (
                  <div className="text-center py-3 sm:py-6 text-slate-500 text-sm font-medium italic">No members active today yet!</div>
                ) : (
                  <div className="space-y-3.5">
                    {activeUsersToday.map((usr) => (
                      <div 
                        key={usr.id} 
                        className="p-3.5 rounded-3xl bg-[#f0f7ff] border border-[#cfe0f5] flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="relative">
                            <img src={usr.avatar} className="w-10 h-10 rounded-xl object-cover border border-[#cfe0f5]" alt="" />
                            <span className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#ffffff] ${usr.isOnline ? 'bg-emerald-500 animate-pulse shadow-[0_0_8px_#10b981]' : 'bg-slate-500'}`} />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="text-sm font-black text-slate-900">{usr.name}</span>
                              {usr.isPremium && <span className="text-xs sm:text-sm">👑</span>}
                            </div>
                            <p className="text-sm text-slate-400 font-bold">
                              {usr.isOnline ? 'Active now' : 'Active earlier today'}
                            </p>
                          </div>
                        </div>
                        
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            onClick={() => handleWave(usr.username)}
                            disabled={wavedUsers[usr.username]}
                            className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider border transition-all ${
                              wavedUsers[usr.username]
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 cursor-not-allowed'
                                : 'bg-white hover:bg-[#cfe0f5] border-[#cfe0f5] text-slate-600 active:scale-95'
                            }`}
                          >
                            {wavedUsers[usr.username] ? 'Waved ' : '👋 Wave'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {activeTab === 'photos' && (
            <motion.div
              key="photos"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="space-y-3 sm:space-y-6"
            >
              {/* Image Upload Box */}
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <h3 className="text-base font-black text-slate-900 leading-none mb-1">📸 Upload Today's Photo</h3>
                <p className="text-xs sm:text-sm text-blue-700 font-bold uppercase tracking-wider mb-4">Share a moment from today (resets at midnight!)</p>

                <form onSubmit={handlePhotoUpload} className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="url"
                      placeholder="Image URL (optional)"
                      value={newPhotoUrl}
                      onChange={(e) => setNewPhotoUrl(e.target.value)}
                      className="flex-1 bg-[#f0f7ff] p-3 rounded-2xl text-xs sm:text-sm font-bold text-slate-900 placeholder-slate-500 border border-[#cfe0f5] focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <input
                      type="text"
                      placeholder="Photo caption (e.g. Bangladesh cup win!)"
                      value={newCaption}
                      onChange={(e) => setNewCaption(e.target.value)}
                      required
                      className="flex-1 bg-[#f0f7ff] p-3 rounded-2xl text-xs sm:text-sm font-bold text-slate-900 placeholder-slate-500 border border-[#cfe0f5] focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      className="bg-gradient-to-r from-blue-600 to-blue-600 hover:from-blue-500 hover:to-blue-500 text-white text-xs sm:text-sm font-black uppercase tracking-wider px-5 rounded-2xl transition-all active:scale-95 shadow-[0_0_15px_rgba(37, 99, 235,0.3)]"
                    >
                      Share
                    </button>
                  </div>
                </form>
              </div>

              {/* Photo grid */}
              <div className="bg-white/80 backdrop-blur-md rounded-[2.5rem] p-4 sm:p-6 border border-[#cfe0f5] shadow-xl text-left">
                <p className="text-xs sm:text-sm font-black text-blue-700 uppercase tracking-wider mb-4">Today's Gallery (Resets at midnight)</p>
                {todayPhotos.length === 0 ? (
                  <div className="text-center py-3 sm:py-6 text-slate-500 text-sm font-medium italic">No photos uploaded today. Share the first one!</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 md:grid-cols-1 sm:grid-cols-2 gap-4 sm:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {todayPhotos.map(p => (
                      <div 
                        key={p.id}
                        onClick={() => setSelectedPhoto(p)}
                        className="group cursor-pointer bg-[#f0f7ff] border border-[#cfe0f5] rounded-3xl overflow-hidden shadow-sm hover:shadow-[0_0_15px_rgba(37, 99, 235,0.4)] hover:border-blue-500/50 transition-all duration-300 relative aspect-square"
                      >
                        <img referrerPolicy="no-referrer" src={p.url} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-90 group-hover:opacity-100" alt="" />
                        
                        <div className="absolute inset-0 bg-gradient-to-t from-[#ffffff]/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-3 text-white">
                          <p className="text-sm font-black uppercase tracking-wide text-blue-700">📸 @{p.uploadedBy}</p>
                          <p className="text-sm font-bold truncate">{p.caption}</p>
                        </div>

                        <div className="absolute top-2 right-2 bg-[#f0f7ff]/60 backdrop-blur-md text-slate-900 border border-[#cfe0f5] rounded-full px-2 py-0.5 text-sm font-black flex flex-wrap items-center gap-1 uppercase">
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
      </div>

      {/* Lightbox / Enlarged Photo Modal */}
      <AnimatePresence>
        {selectedPhoto && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-[#0f2040]/70 z-[300] flex items-center justify-center p-4 sm:p-6 backdrop-blur-sm"
            onClick={() => setSelectedPhoto(null)}
          >
            <motion.div 
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              className="bg-white text-[#e2e8f0] border border-[#cfe0f5] rounded-[3rem] max-w-lg w-full overflow-hidden shadow-[0_0_40px_rgba(37, 99, 235,0.2)] relative"
              onClick={e => e.stopPropagation()}
            >
              {/* Close Button */}
              <button 
                onClick={() => setSelectedPhoto(null)}
                className="absolute top-4 right-4 w-10 h-10 bg-[#f0f7ff]/80 text-slate-900 rounded-full flex items-center justify-center text-sm font-bold z-50 hover:bg-rose-500/20 hover:text-rose-600 border border-[#cfe0f5] hover:border-rose-500/30 transition-all"
              >
                ✕
              </button>

              <div className="p-1">
                <img referrerPolicy="no-referrer" src={selectedPhoto.url} className="w-full text-center h-48 sm:h-64 md:h-80 object-cover rounded-[2.5rem] shadow-inner" alt="" />
              </div>
              
              <div className="p-4 sm:p-6 md:p-8 text-left">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981] animate-pulse" />
                    <p className="text-sm text-blue-600 font-black uppercase tracking-widest leading-none">Shared By @{selectedPhoto.uploadedBy}</p>
                  </div>
                  <button 
                    onClick={(e) => handleLikePhoto(selectedPhoto.id, e)}
                    className="flex flex-wrap items-center gap-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-600 px-3.5 py-1.5 rounded-2xl text-xs sm:text-sm font-black uppercase tracking-wider transition-colors active:scale-95"
                  >
                    ❤️ {selectedPhoto.likes} Likes
                  </button>
                </div>

                <p className="text-sm font-bold text-slate-600 leading-relaxed mb-4">
                  {selectedPhoto.caption}
                </p>

                {/* Tag a member in this photo (47 site features) */}
                <div className="mb-4">
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={tagUsername}
                      onChange={e => { setTagUsername(e.target.value); setTagMsg(''); }}
                      placeholder="Tag a member by username…"
                      className="flex-1 min-w-[160px] bg-[#f0f7ff] p-3 rounded-2xl text-xs sm:text-sm font-bold text-slate-900 placeholder-slate-500 border border-[#cfe0f5] outline-none"
                    />
                    <button onClick={handleTagPhoto} disabled={tagBusy || !tagUsername.trim()}
                      className="bg-[#2563eb] text-white text-sm font-black uppercase tracking-wider px-4 py-3 min-h-[44px] rounded-2xl transition-all disabled:opacity-50">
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

                <div className="border-t border-[#cfe0f5] pt-4 flex flex-wrap gap-2">
                  <input
                    type="text"
                    disabled
                    placeholder="Comments disabled for this public highlight"
                    className="flex-1 bg-[#f0f7ff] p-3 rounded-2xl text-xs sm:text-sm font-bold text-slate-500 placeholder-slate-600 border border-[#cfe0f5] outline-none"
                  />
                  <button
                    disabled
                    className="bg-[#cfe0f5] text-slate-500 text-sm font-black uppercase tracking-wider px-4 rounded-2xl transition-all"
                  >
                    Post
                  </button>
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

