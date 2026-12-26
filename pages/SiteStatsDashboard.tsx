import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../services/mongoService';
import { STATUS_TIERS, getUserStatus } from '../utils/statusTiersUtil';

interface UserData {
  id: string;
  username: string;
  plusses: number;
  avatar: string;
  role: string;
}

const SiteStatsDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [totalMembers, setTotalMembers] = useState(0);
  const [tierCounts, setTierCounts] = useState<Record<string, number>>({});
  const [usersByTier, setUsersByTier] = useState<Record<string, UserData[]>>({});
  const [expandedTier, setExpandedTier] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) {
        setCurrentUser(JSON.parse(sess));
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const res = await fetch(`${API_BASE}/users`);
        if (!activeRef.current) return;
        const users: any[] = await res.json();

        const counts: Record<string, number> = {};
        const groups: Record<string, UserData[]> = {};
        STATUS_TIERS.forEach(tier => {
          counts[tier.title] = 0;
          groups[tier.title] = [];
        });

        users.forEach(u => {
          const plusses = u.plusses || 0;
          const resolved = getUserStatus(plusses);
          counts[resolved.title] = (counts[resolved.title] || 0) + 1;
          groups[resolved.title].push({
            id: u.id,
            username: u.username || u.name || 'Anonymous',
            plusses,
            avatar: avatarSrc(u.avatar, u.gender),
            role: u.role || 'user'
          });
        });

        setTierCounts(counts);
        setUsersByTier(groups);
        setTotalMembers(users.length);
        setLoading(false);
      } catch (err) {
        console.error('Failed to aggregate users list:', err);
        if (activeRef.current) setLoading(false);
      }
    };

    fetchUsers();
    const interval = setInterval(fetchUsers, 10000);
    return () => {
      activeRef.current = false;
      clearInterval(interval);
    };
  }, []);

  const handleToggleExpand = (title: string) => {
    setExpandedTier(prev => (prev === title ? null : title));
  };

  const isAdminOrStaff = currentUser?.role === 'admin' || currentUser?.role === 'moderator' || currentUser?.role === 'senior_staff';

  if (!isAdminOrStaff && !loading) {
    return (
      <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] flex flex-col items-center justify-center p-4 sm:p-8 overflow-x-hidden">
        <span className="text-6xl mb-6">🔒</span>
        <h2 className="text-lg font-black uppercase tracking-wider text-rose-500">Access Restricted</h2>
        <p className="text-slate-500 text-sm font-bold uppercase tracking-widest mt-2 max-w-sm text-center">
          You do not have the administrator permissions required to view the Plusses tier statistics.
        </p>
        <button
          onClick={() => navigate('/home')}
          className="mt-6 px-3 sm:px-6 py-3 bg-[#2563eb] hover:bg-blue-700 text-white font-black text-sm uppercase tracking-widest rounded-2xl transition-all active:scale-95 shadow-md shadow-[#2563eb]/20"
        >
          Return Home
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 font-sans antialiased pb-4 sm:pb-32 relative text-left overflow-x-hidden">
      <div className="absolute top-0 right-10 w-full max-w-sm h-96 bg-[#2563eb]/5 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-20 left-10 w-full max-w-sm h-96 bg-blue-600/5 rounded-full blur-[120px] pointer-events-none" />

      <header className="p-4 sm:p-6 max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex items-center justify-between border-b border-[#cfe0f5] bg-white/80 backdrop-blur-md rounded-b-[2rem]">
        <div className="flex flex-wrap items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="p-3 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl text-slate-500 hover:text-slate-900 transition-all active:scale-95 shadow-sm"
          >
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <div>
            <span className="text-sm font-black text-[#2563eb] uppercase tracking-[0.3em] block mb-0.5">Admin Analytics</span>
            <h1 className="text-lg font-black text-[#1e3a8a] tracking-tight">Member Status Engine</h1>
          </div>
        </div>

        <div className="bg-white border border-[#cfe0f5] px-4 py-2 rounded-2xl text-right">
          <span className="text-sm text-slate-500 font-bold uppercase block tracking-wider">Total Members</span>
          <span className="text-sm font-black text-blue-600">{totalMembers} users</span>
        </div>
      </header>

      <main className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto px-3 sm:px-6 mt-6 space-y-3 sm:space-y-6">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-12 sm:py-32 space-y-3">
            <div className="w-10 h-10 border-4 border-[#2563eb]/20 border-t-[#2563eb] rounded-full animate-spin" />
            <span className="text-sm text-slate-500 font-bold uppercase tracking-wider">Aggregating user plusses data...</span>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#cfe0f5] pb-2">
              <h2 className="text-sm font-black text-slate-500 uppercase tracking-widest">Plusses Status Tiers List</h2>
              <span className="text-sm text-slate-600 font-bold uppercase">Dynamic Aggregation</span>
            </div>

            <div className="space-y-3">
              {STATUS_TIERS.map((tier) => {
                const count = tierCounts[tier.title] || 0;
                const percentage = totalMembers > 0 ? (count / totalMembers) * 100 : 0;
                const isExpanded = expandedTier === tier.title;
                const membersList = usersByTier[tier.title] || [];

                return (
                  <div
                    key={tier.title}
                    className="bg-white border border-[#cfe0f5] rounded-2xl overflow-hidden transition-all duration-200"
                  >
                    <div
                      onClick={() => handleToggleExpand(tier.title)}
                      className="p-4 flex flex-wrap items-center justify-between gap-4 cursor-pointer hover:bg-blue-100 transition-colors"
                    >
                      <div className="flex-1 min-w-0 text-left">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-sm font-black uppercase tracking-wider ${tier.color.split(' ')[0]}`}>
                            {tier.title}
                          </span>
                          <span className="px-1.5 py-0.5 text-sm font-bold font-mono bg-[#f0f7ff] border border-[#cfe0f5] rounded-md text-slate-500">
                            {tier.min} - {tier.max === Infinity ? '∞' : tier.max} Plusses
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-3">
                          <div className="flex-1 h-1.5 bg-[#f0f7ff] rounded-full overflow-hidden border border-[#cfe0f5]/50">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${percentage}%` }}
                              transition={{ duration: 0.8, ease: 'easeOut' }}
                              className="h-full bg-[#2563eb] rounded-full"
                            />
                          </div>
                          <span className="text-[9.5px] font-mono font-bold text-slate-500 shrink-0">
                            {percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-wrap items-center gap-2">
                        <div className="bg-blue-50 text-[#2563eb] border border-[#cfe0f5] px-3 py-1.5 rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider shrink-0 shadow-sm">
                          {count} {count === 1 ? 'Member' : 'Members'}
                        </div>
                        <svg
                          className={`w-4 h-4 text-slate-600 transition-transform ${isExpanded ? 'rotate-90 text-blue-600' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                        </svg>
                      </div>
                    </div>

                    <AnimatePresence>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: 'auto' }}
                          exit={{ height: 0 }}
                          className="border-t border-[#cfe0f5]/40 bg-[#f0f7ff]/30 overflow-hidden"
                        >
                          {membersList.length === 0 ? (
                            <div className="py-4 text-center text-slate-600 text-xs sm:text-sm font-bold uppercase tracking-wider">
                              No members currently in this status tier.
                            </div>
                          ) : (
                            <div className="p-3 grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 md:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 gap-2">
                              {membersList.map(u => (
                                <div
                                  key={u.id}
                                  onClick={() => navigate(`/profile/${u.username}`)}
                                  className="bg-[#f0f7ff] border border-[#cfe0f5] p-2.5 rounded-xl flex flex-wrap items-center gap-3 cursor-pointer hover:border-[#2563eb]/40 transition-all hover:scale-[0.99] group text-left"
                                >
                                  <img
                                    src={u.avatar}
                                    className="w-7 h-7 rounded-lg object-cover border border-[#cfe0f5]"
                                    alt={u.username}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors min-w-0 break-all sm:truncate">
                                        @{u.username}
                                      </span>
                                    </div>
                                    <p className="text-sm font-mono text-slate-500 mt-0.5">
                                      {u.plusses} plusses
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default SiteStatsDashboard;


