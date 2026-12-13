import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { AchievementCard } from '../components/ProfileAchievements';
import {
  ACHIEVEMENT_TOTAL, achievementGroups, unlockedAchievements,
} from '../utils/profileAchievements';

// ── Achievements (Apps Center, 2026-12-14) ───────────────────────────
// User rule: "profile all show korbe na app center er ekta list dao
// and profile a jeta achieve hobe seitai show korbe" — the FULL list
// of 35 lives here (Apps Center → Ranks & Rewards → Achievements);
// profiles show unlocked achievements only, with a View All link here.
//
// Shows the logged-in user's own progress. Data: GET /users/:id (self
// view) carries every counter the shared definitions read — balances,
// verifiedTick, rpWins, monster/shout/friend counts, totalOnlineTime
// (server/routes/users.js). Real values only; locked achievements are
// grey with requirement + current/target progress.

const Achievements: React.FC = () => {
  const navigate = useNavigate();
  const [me, setMe] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = JSON.parse(localStorage.getItem('user_session') || 'null');
        if (!session?.id) throw new Error('Please log in to see your achievements.');
        const res = await fetch(`${API_BASE}/users/${session.id}`, {
          headers: getAuthHeaders(),
        });
        if (!res.ok) throw new Error('Could not load your achievements. Please try again.');
        const data = await res.json();
        if (!cancelled) setMe(data);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Could not load your achievements.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const earned = me ? unlockedAchievements(me) : [];

  return (
    <div className="min-h-screen bg-[#f0f7ff] px-3 py-4 sm:px-6 sm:py-6">
      <div className="max-w-3xl mx-auto">
        <button
          onClick={() => navigate('/apps')}
          className="text-sm font-bold text-[#2563eb] hover:underline mb-3"
        >
          ← Apps Center
        </button>

        <div className="bg-white rounded-2xl border border-[#cfe0f5] p-4 sm:p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a] break-words">
              🏅 Achievements
            </h1>
            {!loading && !error && (
              <span className="text-sm sm:text-base font-black text-[#2563eb]">
                {earned.length}/{ACHIEVEMENT_TOTAL} unlocked
              </span>
            )}
          </div>
          {!loading && !error && (
            <div className="h-2 bg-[#eff6ff] rounded-full overflow-hidden mt-3">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-blue-500 transition-all duration-500"
                style={{ width: `${(earned.length / ACHIEVEMENT_TOTAL) * 100}%` }}
              />
            </div>
          )}

          {loading && (
            <p className="text-sm font-semibold text-slate-500 mt-6 text-center">
              Loading your achievements…
            </p>
          )}
          {error && (
            <p className="text-sm font-semibold text-red-600 mt-6 text-center">{error}</p>
          )}

          {!loading && !error && me && achievementGroups().map((group) => (
            <div key={group.category} className="mt-6">
              <h2 className="text-sm font-black uppercase tracking-wider text-[#1e3a8a] mb-2">
                {group.category}
                <span className="text-slate-400 font-bold normal-case tracking-normal">
                  {' '}· {group.items.filter((a) => a.check(me)).length}/{group.items.length}
                </span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {group.items.map((a) => (
                  <AchievementCard key={a.id} achievement={a} user={me} showProgress />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Achievements;
