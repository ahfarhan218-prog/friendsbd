import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { checkMissionCompletion } from '../utils/missions';
import { triggerToast } from '../components/NotificationToast';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';

// Economy B: this page used to show a fake weekly tab (hardcoded
// progress), fake achievement badges, a hardcoded 3-day streak, fake
// per-mission XP and a bonus chest / claim-all button that credited
// nothing. Everything shown now comes from GET /api/missions — real
// server progress for daily + weekly missions — and every Claim button
// pays through the server (POST /missions/:id/complete or
// /missions/weekly/:id/complete). No progress, no claim, no toast.
interface Mission {
  id: string;
  title: string;
  description: string;
  rewardType: string;
  rewardAmount: number;
  target: number;
  progress: number;
  completed: boolean;
  claimable: boolean;
}

const META: Record<string, { icon: string; navigateTo?: string }> = {
  daily_login: { icon: '☀️' },
  play_game: { icon: '🎮', navigateTo: '/coin-game' },
  send_message: { icon: '✉️', navigateTo: '/inbox' },
  w_post_5: { icon: '📝', navigateTo: '/forum' },
  w_invite: { icon: '👥' },
  w_quiz: { icon: '🧠', navigateTo: '/quiz' },
  w_profile: { icon: '✨', navigateTo: '/profile' },
};

const REWARD_LABELS: Record<string, string> = {
  points: 'Points', goldenCoins: 'Golden Coins', silverPoints: 'Silver',
};

const DailyMissions: React.FC = () => {
  const { user } = useOutletContext<{ user: User }>();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'daily' | 'weekly'>('daily');
  const [daily, setDaily] = useState<Mission[]>([]);
  const [weekly, setWeekly] = useState<Mission[]>([]);
  const [loading, setLoading] = useState(true);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/missions`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json();
      setDaily(Array.isArray(data.daily) ? data.daily : []);
      setWeekly((Array.isArray(data.weekly) ? data.weekly : []).filter((m: Mission) => !(QUIZ_SYSTEM_HIDDEN && m.id === 'w_quiz')));
    } catch {
      setNotice('Could not load missions. Pull to retry by reopening this page.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user || user.id === 'me') { setLoading(false); return; }
    // Daily check-in pays on visit (server-verified), then load real
    // progress so the list shows the credited state.
    checkMissionCompletion(user, 'daily_login')
      .then((updatedUser) => {
        if (updatedUser && updatedUser.id === user.id) {
          const session = localStorage.getItem('user_session');
          if (session && JSON.parse(session).id === updatedUser.id) {
            localStorage.setItem('user_session', JSON.stringify(updatedUser));
          }
        }
      })
      .catch(() => {})
      .finally(load);
  }, [user, load]);

  const claim = async (mission: Mission, weeklyMission: boolean) => {
    setClaimingId(mission.id);
    setNotice(null);
    try {
      const path = weeklyMission
        ? `/missions/weekly/${mission.id}/complete`
        : `/missions/${mission.id}/complete`;
      const res = await fetch(`${API_BASE}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (data.completed && !data.alreadyCompleted) {
        triggerToast({
          id: `mission-${mission.id}-${Date.now()}`, senderId: 'system',
          senderName: 'Mission Completed', senderAvatar: '', type: 'REWARD',
          message: `You earned ${mission.rewardAmount} ${REWARD_LABELS[mission.rewardType] || mission.rewardType}!`,
          timestamp: Date.now(), isRead: false,
        } as any);
        if (data.user) {
          const session = localStorage.getItem('user_session');
          if (session && JSON.parse(session).id === data.user.id) {
            localStorage.setItem('user_session', JSON.stringify({ ...JSON.parse(session), ...data.user }));
            window.dispatchEvent(new Event('storage'));
          }
        }
      } else if (data.alreadyCompleted) {
        setNotice('Already claimed for this period.');
      } else {
        setNotice(data.reason || 'Requirement not met yet — nothing was credited.');
      }
    } catch {
      setNotice('Claim failed. Nothing was credited — try again.');
    } finally {
      setClaimingId(null);
      load();
    }
  };

  const list = activeTab === 'daily' ? daily : weekly;
  const doneCount = list.filter(m => m.completed).length;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 font-sans overflow-x-hidden">
      <div className="max-w-xl mx-auto px-4 pt-6">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate(-1)}
            className="w-9 h-9 bg-white border border-[#cfe0f5] rounded-xl flex items-center justify-center text-slate-500"
          >←</button>
          <span className="text-slate-500 text-sm font-bold uppercase tracking-widest">Missions</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-4">
          Daily <span className="text-[#2563eb]">Missions</span>
        </h1>
        <p className="text-slate-600 text-sm mt-1">
          Real progress, real rewards. Daily missions reset at midnight (Dhaka time); weekly missions reset on Monday.
        </p>

        <div className="flex border border-[#cfe0f5] bg-white rounded-2xl p-2 gap-1 mt-5">
          {([
            { id: 'daily' as const, label: '🎯 Daily', count: `${daily.filter(m => m.completed).length}/${daily.length}` },
            { id: 'weekly' as const, label: '📅 Weekly', count: `${weekly.filter(m => m.completed).length}/${weekly.length}` },
          ]).map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider ${
                activeTab === tab.id ? 'bg-[#2563eb] text-white' : 'text-slate-500'
              }`}
            >
              {tab.label} · {tab.count}
            </button>
          ))}
        </div>

        {notice && (
          <p className="mt-3 text-sm font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">{notice}</p>
        )}

        <div className="mt-4 space-y-3">
          {loading ? (
            <div className="flex justify-center py-10">
              <div className="w-6 h-6 border-2 border-slate-200 border-t-blue-600 rounded-full animate-spin" />
            </div>
          ) : list.length === 0 ? (
            <p className="text-sm text-slate-500 font-bold text-center py-8">No missions available right now.</p>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div key={activeTab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
                {list.map((mission) => {
                  const meta = META[mission.id] || { icon: '⭐' };
                  const pct = Math.min(100, Math.round((mission.progress / mission.target) * 100));
                  return (
                    <div
                      key={mission.id}
                      className={`rounded-2xl border p-4 bg-white ${mission.completed ? 'border-emerald-200' : 'border-[#cfe0f5]'}`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-12 h-12 rounded-2xl bg-[#f0f7ff] border border-[#cfe0f5] flex items-center justify-center text-2xl shrink-0">
                          {mission.completed ? '✅' : meta.icon}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className={`font-black text-sm ${mission.completed ? 'text-emerald-600' : 'text-slate-900'}`}>
                            {mission.title}
                          </h3>
                          <p className="text-slate-600 text-xs leading-relaxed">{mission.description}</p>
                          <div className="mt-2 flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-blue-50 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${mission.completed ? 'bg-emerald-400' : 'bg-[#2563eb]'}`}
                                style={{ width: `${mission.completed ? 100 : pct}%` }}
                              />
                            </div>
                            <span className="text-slate-500 text-[10px] font-bold">
                              {mission.completed ? mission.target : mission.progress}/{mission.target}
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-black px-2.5 py-1.5 rounded-xl border bg-amber-500/10 border-amber-500/30 text-amber-700">
                          +{mission.rewardAmount} {REWARD_LABELS[mission.rewardType] || mission.rewardType}
                        </span>
                      </div>
                      <div className="mt-3 flex gap-2">
                        {mission.completed ? (
                          <span className="text-emerald-600 text-xs font-black py-2">Reward claimed ✓</span>
                        ) : (
                          <>
                            <button
                              disabled={!mission.claimable || claimingId === mission.id}
                              onClick={() => claim(mission, activeTab === 'weekly')}
                              className={`flex-1 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-wider ${
                                mission.claimable
                                  ? 'bg-emerald-500 text-white active:scale-95'
                                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              }`}
                            >
                              {claimingId === mission.id ? 'Claiming…' : mission.claimable ? 'Claim reward' : 'In progress'}
                            </button>
                            {meta.navigateTo && (
                              <button
                                onClick={() => navigate(meta.navigateTo!)}
                                className="min-h-[44px] px-4 rounded-xl text-xs font-black uppercase tracking-wider text-[#2563eb] bg-blue-500/10 border border-blue-500/30"
                              >
                                Go →
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            </AnimatePresence>
          )}
        </div>

        {!loading && list.length > 0 && (
          <p className="text-center text-xs font-bold text-slate-500 mt-4">
            {doneCount}/{list.length} {activeTab} missions claimed
          </p>
        )}
      </div>
    </div>
  );
};

export default DailyMissions;
