import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { APP_DRAWER_DATA } from '../constants';
import { triggerToast } from '../components/NotificationToast';
import { mongoService, API_BASE } from '../services/mongoService';

const Apps: React.FC = () => {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [onlineUsers, setOnlineUsers] = useState<number>(0);
  const [totalUsers, setTotalUsers] = useState<number>(0);

  // Define valid routes configured in App.tsx
  const currentUserId = useCallback(() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  }, [])();

  useEffect(() => {
    const uid = currentUserId;
    if (!uid) return;
    const unsub = mongoService.listenUserNotifications(uid, (notifs) => {
      setUnreadNotifs(notifs.filter(n => !n.isRead && n.type !== 'MESSAGE').length);
      setUnreadMsgs(notifs.filter(n => !n.isRead && n.type === 'MESSAGE').length);
    });
    return () => unsub();
  }, [currentUserId]);

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const r = await fetch(`${API_BASE}/users`);
        if (r.ok) {
          const data = await r.json();
          setTotalUsers(data.length);
          setOnlineUsers(data.filter((u: any) => u.isOnline).length);
        }
      } catch {}
    };
    fetchUsers();
    const interval = setInterval(fetchUsers, 30000);
    return () => clearInterval(interval);
  }, []);

  const VALID_ROUTES = new Set([
    'tournament',
    'coin-game',
    'silver-game',
    'lotto',
    'castle',
    'genie-cave',
    'farm',
    'ludo',
    'cricket',
    'football',
    'colorball',
    'monster-catcher',
    'profile/me',
    'inbox',
    'conference',
    'notifications',
    'friends',
    'requests',
    'forum',
    'timeline',
    'shouts',
    'ranks',
    'ap-leaderboard',
    'rewards',
    'missions',
    'quiz',
    'winners',
    'premium',
    'shop',
    'staff',
    'support',
    'reminders',
    'bb-dashboard',
    'bb-editor',
    'bb-guide',
    'cricket-system-testing',
    'cricket-2',
    'marketplace',
    'inventory',
    'stats',
    'blog',
    'clan',
    'calendar',
    'groups',
    'gallery',
    'stories',
    'live-tv'
  ]);

  const handleAppClick = (appId: string, name: string) => {
    if (VALID_ROUTES.has(appId)) {
      navigate(`/${appId}`);
    } else {
      triggerToast({
        id: 'upcoming-' + appId,
        senderId: 'system',
        senderName: 'System Core',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `✨ The "${name}" portal is currently under active development and will launch in the next update!`,
        timestamp: Date.now(),
        isRead: false
      } as any);
    }
  };

  // Filter apps based on search query
  const filteredSections = APP_DRAWER_DATA.map((section) => {
    const matchingApps = section.apps.filter(
      (app) =>
        app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        section.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
    return { ...section, apps: matchingApps };
  }).filter((section) => section.apps.length > 0);

  return (
    <div className="min-h-screen bg-transparent font-inter pb-32 overflow-x-hidden">
      {/* Header Accent */}
      <div className="w-full flex justify-center pt-5 pb-3">
        <div className="w-16 h-1 bg-blue-100 rounded-full shadow-[0_0_10px_rgba(37, 99, 235,0.2)]"></div>
      </div>

      {/* Header & Description */}
      <div className="max-w-full max-w-4xl mx-auto px-4 sm:px-6 mx-auto px-3 sm:px-6 pt-4 space-y-5">
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-indigo-400 uppercase tracking-tight drop-shadow-[0_0_15px_rgba(37, 99, 235,0.4)]">App Center</h2>
          <p className="text-sm text-slate-900/50 font-medium max-w-md mx-auto leading-relaxed">
            Browse and launch all community modules, interactive games, and social tools.
          </p>
        </div>

        {/* Real-time Search Input */}
        <div className="relative max-w-md mx-auto group">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-slate-900/40 group-focus-within:text-blue-600 transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search apps or categories..."
            className="w-full bg-[#1e3a8a]/60 backdrop-blur-xl border border-[#cfe0f5] focus:border-blue-500/50 focus:shadow-[0_0_20px_rgba(37, 99, 235,0.2)] rounded-2xl py-3.5 px-5 pl-12 text-sm text-slate-900 font-medium transition-all outline-none placeholder:text-slate-900/60"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-900/40 hover:text-slate-900 text-xs sm:text-sm font-black uppercase tracking-widest transition-colors"
            >
              ✕ Clear
            </button>
          )}
        </div>
      </div>

      {/* Categories / Grid Lists */}
      <div className="max-w-full max-w-4xl mx-auto px-4 sm:px-6 mx-auto px-3 sm:px-6 mt-10 space-y-8">
        {filteredSections.length === 0 ? (
          <div className="bg-white/60 backdrop-blur-xl border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 sm:p-12 text-center space-y-3 shadow-xl max-w-md mx-auto">
            <span className="text-5xl block drop-shadow-[0_0_15px_rgba(37, 99, 235,0.2)]">🔍</span>
            <h4 className="font-black text-sm text-slate-900">No Apps Match Your Search</h4>
            <p className="text-xs sm:text-sm text-slate-900/40 font-medium leading-relaxed max-w-xs mx-auto">
              We couldn't find any tools matching "{searchQuery}". Try double-checking your spelling.
            </p>
          </div>
        ) : (
          filteredSections.map((section) => (
            <div
              key={section.id}
              className="bg-white/40 backdrop-blur-xl border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 shadow-2xl hover:border-blue-500/30 transition-all duration-500 animate-fade-in relative overflow-hidden group"
            >
              <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/5 rounded-full blur-3xl group-hover:bg-blue-500/10 transition-colors pointer-events-none" />
              
              {/* Category Header */}
              <div className="flex items-center justify-between pb-4 border-b border-[#cfe0f5] relative z-10">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-[#cfe0f5] flex items-center justify-center text-2xl shadow-inner shadow-white/5">
                    {section.icon || '✨'}
                  </div>
                  <div>
                    <h3 className="font-black text-base text-slate-900 tracking-tight">{section.name}</h3>
                    <p className="text-xs sm:text-sm text-slate-900/40 font-bold uppercase tracking-widest mt-1">{section.desc}</p>
                  </div>
                </div>
                <span className="text-xs sm:text-sm font-black text-blue-700 bg-blue-500/20 border border-blue-500/30 px-3 py-1 rounded-full shadow-[0_0_10px_rgba(37, 99, 235,0.2)]">
                  {section.apps.length} {section.apps.length === 1 ? 'App' : 'Apps'}
                </span>
              </div>

              {/* Apps Grid Layout */}
              <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-x-2 gap-y-6 sm:gap-x-4 sm:gap-y-8 pt-8 relative z-10">
                {section.apps.map((app) => (
                  <button
                    key={app.id}
                    onClick={() => handleAppClick(app.id, app.name)}
                    className="flex flex-col items-center group/app active:scale-95 transition-transform duration-300 select-none cursor-pointer outline-none"
                  >
                    <div className="relative">
                      {/* Squirclish Icon Container */}
                      <div className={`${app.color} w-16 h-16 rounded-[1.25rem] flex items-center justify-center text-3xl shadow-lg border backdrop-blur-md transition-all duration-300 group-hover/app:scale-110 group-hover/app:shadow-blue-500/20 group-hover/app:border-blue-500/50`}>
                        <span className="drop-shadow-md select-none group-hover/app:animate-bounce">{app.icon}</span>
                      </div>

                      {/* Pill Badge (real data overrides mock) */}
                      {(() => {
                        const badgeMap: Record<string, string> = {
                          'inbox': `${unreadMsgs}`,
                          'notifications': `${unreadNotifs}`,
                          'conference': `${onlineUsers}`,
                          'friends': (() => { try { const s = JSON.parse(localStorage.getItem('user_session') || '{}'); const fol = (s.following || []).length; return `${Math.min(fol, onlineUsers)}/${fol}`; } catch { return app.badge; } })(),
                        };
                        const realBadge = badgeMap[app.id];
                        const showBadge = realBadge !== undefined ? (realBadge !== '0' && realBadge !== '0/0') : !!app.badge;
                        if (!showBadge) return null;
                        return (
                          <span className="absolute -top-2 -right-2 bg-gradient-to-r from-rose-500 to-blue-500 text-white text-[10px] sm:text-xs font-black px-1.5 py-0.5 rounded-full border border-rose-400 shadow-[0_0_10px_rgba(244,63,94,0.5)] z-10 whitespace-nowrap">
                            {realBadge !== undefined ? realBadge : app.badge}
                          </span>
                        );
                      })()}
                    </div>

                    <span className="text-xs sm:text-sm font-black text-slate-900/60 mt-3 text-center leading-tight truncate w-full px-1 group-hover/app:text-blue-700 transition-colors duration-300">
                      {app.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      <style>{`
        .animate-fade-in {
          animation: fadeIn 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards;
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(15px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
};

export default Apps;

