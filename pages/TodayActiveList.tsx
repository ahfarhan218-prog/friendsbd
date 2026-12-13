import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { User } from '../types';
import Avatar from '../components/Avatar';
import { EliteName } from '../components/EliteIdentity';
import { mongoService } from '../services/mongoService';
import { deriveAuthorStatus } from '../utils/authorStatus';
import {
  selectTodayActive,
  todayActiveTimeLabel,
  type TodayActiveMember,
} from '../utils/todayActive';

// Today Active List (2026-12-13): members active today, online first,
// each with their last viewed page as a clickable pill when the stored
// page label maps to a known route. Data and selection rules live in
// utils/todayActive.ts so the Home Highlights row count and this list
// always come from the same source.

type Filter = 'all' | 'online';

const TodayActiveList: React.FC = () => {
  const navigate = useNavigate();
  const [users, setUsers] = useState<User[]>([]);
  const [socketOnlineIds, setSocketOnlineIds] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [retryKey, setRetryKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const loadedRef = useRef(false);

  useEffect(() => {
    loadedRef.current = false;
    setLoaded(false);
    setLoadFailed(false);
    const unsubscribe = mongoService.listenUsers((loadedUsers) => {
      loadedRef.current = true;
      setUsers(Array.isArray(loadedUsers) ? loadedUsers : []);
      setLoaded(true);
      setLoadFailed(false);
      setNow(Date.now());
    });
    const failTimer = window.setTimeout(() => {
      if (!loadedRef.current) setLoadFailed(true);
    }, 12000);
    return () => {
      unsubscribe();
      window.clearTimeout(failTimer);
    };
  }, [retryKey]);

  useEffect(() => {
    let active = true;
    const refreshSocketIds = () => {
      mongoService.getOnlineUserIds()
        .then((ids) => { if (active) setSocketOnlineIds(new Set(ids)); })
        .catch(() => { if (active) setSocketOnlineIds(new Set()); });
    };
    refreshSocketIds();
    const timer = window.setInterval(refreshSocketIds, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [retryKey]);

  const members = useMemo(
    () => selectTodayActive(users, now, socketOnlineIds),
    [users, now, socketOnlineIds],
  );
  const onlineCount = members.filter((m) => m.online).length;
  const visible = filter === 'online' ? members.filter((m) => m.online) : members;

  const openProfile = (member: TodayActiveMember) => {
    if (member.user.username) navigate(`/profile/${encodeURIComponent(member.user.username)}`);
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-slate-900 pb-24 sm:pb-10 font-inter overflow-x-hidden">
      <header className="bg-[#f0f7ff]/90 backdrop-blur-xl border-b border-[#cfe0f5] px-4 sm:px-6 py-4 sm:py-6">
        <div className="max-w-3xl mx-auto flex items-center gap-3">
          <button
            onClick={() => navigate('/highlights')}
            className="w-11 h-11 shrink-0 bg-white hover:bg-[#dbeafe] rounded-xl flex items-center justify-center border border-[#cfe0f5] transition-all active:scale-95"
            title="Back to Highlights"
            aria-label="Back to Highlights"
          >
            ⬅️
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[#1e3a8a] [overflow-wrap:anywhere]">
              🟢 Today Active List
            </h1>
            <p className="text-sm font-bold text-slate-500 mt-0.5">Members active today</p>
          </div>
          <span className="shrink-0 bg-emerald-50 text-emerald-700 border border-emerald-200 text-sm font-black px-3 py-1.5 rounded-full">
            {loaded ? `${members.length} Active Today` : '… Active Today'}
          </span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 mt-5">
        <div className="bg-white rounded-3xl border border-[#cfe0f5] shadow-sm shadow-blue-200/40 p-2 flex gap-1 mb-4" role="tablist" aria-label="Today active filter">
          {([
            { id: 'all' as Filter, label: `All (${members.length})` },
            { id: 'online' as Filter, label: `Online now (${onlineCount})` },
          ]).map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl text-sm font-black transition-all ${
                filter === tab.id
                  ? 'bg-[#2563eb] text-white shadow-md shadow-blue-300/50'
                  : 'text-slate-500 hover:bg-[#f0f7ff] hover:text-[#1e3a8a]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {!loaded && !loadFailed && (
          <div className="bg-white rounded-3xl border border-[#cfe0f5] p-8 text-center shadow-sm shadow-blue-200/40">
            <p className="text-3xl mb-2">🟢</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">Loading active members…</p>
          </div>
        )}

        {loadFailed && (
          <div className="bg-white rounded-3xl border border-[#cfe0f5] p-8 text-center shadow-sm shadow-blue-200/40">
            <p className="text-3xl mb-2">⚠️</p>
            <p className="text-sm font-black text-slate-700">Could not load the active list.</p>
            <p className="text-sm text-slate-500 font-medium mt-1">Check your connection and try again.</p>
            <button
              onClick={() => setRetryKey((k) => k + 1)}
              className="mt-4 min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#2563eb] text-white text-sm font-black active:scale-95 transition-all"
            >
              Try again
            </button>
          </div>
        )}

        {loaded && visible.length === 0 && (
          <div className="bg-white rounded-3xl border border-[#cfe0f5] p-8 text-center shadow-sm shadow-blue-200/40">
            <p className="text-3xl mb-2">🟢</p>
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest">
              {filter === 'online' ? 'Nobody is online right now' : 'No members active today yet'}
            </p>
          </div>
        )}

        {loaded && visible.length > 0 && (
          <div className="bg-white rounded-3xl border border-[#cfe0f5] shadow-sm shadow-blue-200/40 divide-y divide-[#e3eefc] overflow-hidden">
            {visible.map((member) => {
              const user = member.user;
              const status = deriveAuthorStatus(
                user.role,
                (user as any).user_role,
                user.username,
              );
              const timeLabel = todayActiveTimeLabel(member, now);
              return (
                <div
                  key={user.id}
                  onClick={() => openProfile(member)}
                  className="p-3.5 sm:p-4 flex items-start gap-3 cursor-pointer hover:bg-[#f0f7ff] transition-colors"
                >
                  <div className="relative shrink-0">
                    <Avatar
                      src={user.avatar}
                      name={user.name || user.username}
                      className="w-12 h-12 rounded-2xl object-cover border border-[#cfe0f5]"
                    />
                    <span
                      title={member.online ? 'Online' : 'Offline'}
                      className={`absolute -bottom-1 -right-1 w-4 h-4 border-2 border-white rounded-full ${
                        member.online ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[15px] font-black text-slate-900 break-words [overflow-wrap:anywhere]">
                        <EliteName user={user} name={user.name || user.username || '—'} className="text-[15px] font-black" />
                      </span>
                      {status && (
                        <span className={`text-[11px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full border ${status.className}`}>
                          {status.label}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-500 break-words [overflow-wrap:anywhere]">
                      {user.username ? `@${user.username}` : '—'}
                    </p>
                    <div className="mt-2">
                      {member.lastPageLabel && member.lastPageRoute ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(member.lastPageRoute as string);
                          }}
                          className="inline-flex max-w-full min-h-[36px] items-center gap-1 bg-[#dbeafe] hover:bg-[#bfdbfe] text-[#1e3a8a] border border-[#93c5fd] text-[13px] font-black px-3 py-1.5 rounded-full transition-colors active:scale-95"
                          title={`Open ${member.lastPageLabel}`}
                        >
                          <span className="break-words [overflow-wrap:anywhere] text-left">
                            📄 Last page: {member.lastPageLabel}
                          </span>
                          <span aria-hidden="true">→</span>
                        </button>
                      ) : (
                        <span className="inline-flex max-w-full items-center bg-slate-50 text-slate-500 border border-slate-200 text-[13px] font-bold px-3 py-1.5 rounded-full">
                          <span className="break-words [overflow-wrap:anywhere]">
                            📄 Last page: {member.lastPageLabel || '—'}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`shrink-0 text-[13px] font-black px-2.5 py-1 rounded-full border ${
                      member.online
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    {timeLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

export default TodayActiveList;
