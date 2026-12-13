import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { mongoService } from '../services/mongoService';
import { formatLargeNumber } from '../utils/formatNumber';

const typeDetails: Record<string, { title: string, metricLabel: string }> = {
  'all-members': { title: 'All Members', metricLabel: 'Status' },
  'males': { title: 'Males', metricLabel: 'Gender' },
  'females': { title: 'Females', metricLabel: 'Gender' },
  'top-posters': { title: 'Top Posters', metricLabel: 'Posts' },
  'top-shouters': { title: 'Top Shouters', metricLabel: 'Shouts' },
  'longest-online': { title: 'Longest Online', metricLabel: 'Online Time' },
  'golden-coins': { title: 'Top Golden Coins', metricLabel: 'Coins' },
  'account-balance': { title: 'Top Account Balance', metricLabel: 'Balance' },
  'top-profile-viewers': { title: 'Top Profile Viewers', metricLabel: 'Views' },
  'top-topics': { title: 'Top Topics Creator', metricLabel: 'Topics' },
  'staff': { title: 'Staff Members', metricLabel: 'Role' },
  'verified': { title: 'Verified Users', metricLabel: 'Status' },
  'premium': { title: 'Premium Users', metricLabel: 'Status' },
  'banned': { title: 'Banned Users', metricLabel: 'Status' },
  'shout-banned': { title: 'Shout Banned', metricLabel: 'Status' },
  'inbox-banned': { title: 'Inbox Banned', metricLabel: 'Status' },
  'birthdays': { title: 'Birthday Today', metricLabel: 'Birthday' },
};

const StatsList: React.FC = () => {
  const { type } = useParams<{ type: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const details = type && typeDetails[type] ? typeDetails[type] : { title: 'Statistics List', metricLabel: 'Value' };
  const { title, metricLabel } = details;

  useEffect(() => {
    if (!type) return;
    setLoading(true);
    mongoService.getStatsList(type, 20, 0)
      .then(res => {
        setData(res.data || []);
        setLoading(false);
      })
      .catch(err => {
        console.error('Error fetching list:', err);
        setLoading(false);
      });
  }, [type]);

  // Helper for formatting time (Longest Online)
  const formatTime = (seconds: number) => {
    if (!seconds) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const getMetricDisplay = (user: any) => {
    if (type === 'longest-online') return formatTime(user.metricValue);
    if (user.metricValue !== null && user.metricValue !== undefined) return formatLargeNumber(user.metricValue);
    
    // For roles/booleans where metric is purely presence
    if (type === 'staff') return <span className="inline-block px-1.5 sm:px-2 py-0.5 bg-red-500/10 text-red-600 rounded-md uppercase text-[10px] sm:text-sm font-black whitespace-nowrap">{user.role}</span>;
    if (type === 'verified') return '✅';
    if (type === 'premium') return '💎';
    if (type === 'banned') return '🔨';
    if (type === 'all-members') return 'Active';
    if (type === 'males') return 'Male';
    if (type === 'females') return 'Female';
    if (type === 'birthdays') return '🎂';
    if (type && type.includes('banned')) return '🚫';

    return '-';
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f7ff] via-[#f0f7ff] to-[#f0f7ff] font-sans pb-4 sm:pb-20 pt-6 px-4 overflow-x-hidden">
      <div className="max-w-full max-w-3xl mx-auto px-0 sm:px-6 mx-auto">
        
        {/* Header */}
        <div className="flex items-center gap-4 mb-4 sm:mb-8 flex-wrap">
          <button onClick={() => navigate(-1)} className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center text-slate-500 hover:bg-blue-100 hover:text-slate-900 transition-all">
            ←
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">
              {title}
            </h1>
            <p className="text-xs sm:text-sm font-bold text-slate-600 uppercase tracking-[0.2em] mt-1">
              Top 20 Aggregate
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#cfe0f5] rounded-3xl p-3 sm:p-6 shadow-md">
          <div className="space-y-3">
            {loading ? (
              // Skeleton Loader
              [...Array(6)].map((_, i) => (
                <div key={i} className="flex flex-nowrap sm:flex-wrap items-center gap-3 p-3 sm:p-4 bg-blue-50 rounded-2xl animate-pulse">
                  <div className="w-6 h-6 bg-blue-100 rounded-lg" />
                  <div className="w-10 h-10 bg-blue-100 rounded-xl shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-1/3 bg-blue-100 rounded-md" />
                    <div className="h-2 w-1/4 bg-blue-100 rounded-md" />
                  </div>
                  <div className="w-12 h-6 bg-blue-100 rounded-md" />
                </div>
              ))
            ) : data.length === 0 ? (
              <div className="text-center py-10 sm:py-20">
                <span className="text-4xl opacity-20">📭</span>
                <p className="text-sm font-bold text-slate-600 uppercase mt-4">No Data Available</p>
              </div>
            ) : (
              data.map((user, index) => (
                <div 
                  key={user.id} 
                  onClick={() => navigate(`/profile/${user.id}`)}
                  className="flex flex-nowrap sm:flex-wrap items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-white hover:bg-[#f0f7ff] border border-transparent hover:border-blue-500/20 rounded-2xl cursor-pointer transition-all group"
                >
                  {/* Rank Badge */}
                  <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center bg-blue-50 text-xs sm:text-sm font-black text-slate-500 rounded-xl shrink-0 group-hover:text-blue-600 transition-colors">
                    #{index + 1}
                  </div>
                  
                  {/* Avatar */}
                  <img 
                    src={user.avatar || 'https://i.ibb.co/tCq9gM1/default-avatar.png'} 
                    alt={user.name}
                    className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl object-cover border border-[#cfe0f5] group-hover:border-blue-500/50 transition-all shrink-0"
                  />
                  
                  {/* Name / Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-black text-slate-900 leading-tight min-w-0 break-words [overflow-wrap:anywhere] sm:truncate">{user.name}</span>
                      {user.isVerified && <span className="text-blue-600 text-sm">✅</span>}
                      {user.isPremium && <span className="text-amber-600 text-sm">💎</span>}
                    </div>
                    <span className="block text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-wider sm:tracking-widest break-all sm:truncate">@{user.username}</span>
                  </div>
                  
                  {/* Metric */}
                  <div className="text-right shrink-0 min-w-16 sm:min-w-0 sm:w-auto">
                    <div className="text-[10px] sm:text-sm font-black text-slate-500 uppercase tracking-[0.12em] sm:tracking-[0.2em] mb-1 max-w-16 sm:max-w-none ml-auto break-words">{metricLabel}</div>
                    <div className="text-sm sm:text-base font-black text-[#2563eb] whitespace-nowrap">
                      {getMetricDisplay(user)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

      </div>
    </div>
  );
};

export default StatsList;

