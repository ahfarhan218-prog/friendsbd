import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpService } from '../services/rpService';
import RpGiveRewardModal from '../components/RpGiveRewardModal';

interface HostQuizRow {
  quizId?: string;
  id?: string;
  title?: string;
  quiz_title?: string;
  status?: 'rewarded' | 'pending' | 'not_yet' | string;
  rewardStatus?: string;
  pendingCount?: number;
  rewardedCount?: number;
  rpPool?: number;
  rpPoolSpent?: number;
}

/**
 * Host dashboard — my quizzes with reward status (rewarded / pending /
 * not yet) + counts from GET /api/rp/host/dashboard. Each quiz links
 * to the quiz and opens the Give Reward modal.
 */
const RpHostDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rewardQuiz, setRewardQuiz] = useState<any | null>(null);
  const currentUser = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}'); } catch { return {}; }
  })();

  const load = () => {
    setLoading(true);
    rpService.getHostDashboard()
      .then(d => { setData(d); setError(null); })
      .catch(err => setError(err?.message || 'Could not load host dashboard.'))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const quizzes: HostQuizRow[] = Array.isArray(data?.quizzes) ? data.quizzes : Array.isArray(data) ? data : [];
  const counts = data?.counts || {};
  const pending = typeof counts.pending === 'number' ? counts.pending : quizzes.filter(q => (q.status || q.rewardStatus) === 'pending').length;
  const rewarded = typeof counts.rewarded === 'number' ? counts.rewarded : quizzes.filter(q => (q.status || q.rewardStatus) === 'rewarded').length;
  const notYet = typeof counts.not_yet === 'number' ? counts.not_yet : quizzes.filter(q => {
    const s = q.status || q.rewardStatus;
    return s === 'not_yet' || !s;
  }).length;

  const statusPill = (s: string) =>
    s === 'rewarded' ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30'
    : s === 'pending' ? 'bg-amber-500/10 text-amber-700 border-amber-500/30'
    : 'bg-slate-500/10 text-slate-600 border-slate-500/30';

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] font-sans antialiased pb-4 sm:pb-24 overflow-x-hidden">
      <header className="p-4 sm:p-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md">
        <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex flex-wrap items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-3 text-slate-500 hover:text-[#1e3a8a] bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] tracking-tight">Host Dashboard</h1>
            <p className="text-sm text-slate-600 mt-1">Your quizzes and their reward status.</p>
          </div>
        </div>
      </header>

      <main className="p-4 sm:p-6 max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto space-y-4">
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: 'Rewarded', value: rewarded, color: 'text-emerald-600' },
            { label: 'Pending approval', value: pending, color: 'text-amber-600' },
            { label: 'Not yet rewarded', value: notYet, color: 'text-slate-600' },
          ].map(s => (
            <div key={s.label} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center">
              <p className={`text-xl sm:text-2xl font-black ${s.color}`}>{s.value}</p>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mt-0.5">{s.label}</p>
            </div>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-10 sm:py-20 gap-2">
            <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <span className="text-sm font-bold text-slate-500">Loading your quizzes…</span>
          </div>
        ) : error ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center">
            <span className="text-3xl block mb-2">⚠️</span>
            <p className="text-sm font-black text-slate-900">{error}</p>
            <button onClick={load} className="mt-4 px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white text-sm font-black rounded-xl">Try again</button>
          </div>
        ) : quizzes.length === 0 ? (
          <div className="py-8 sm:py-16 bg-white border border-[#cfe0f5] rounded-[2rem] text-center space-y-2">
            <span className="text-3xl block">❓</span>
            <p className="text-sm font-black text-slate-900">No quizzes hosted yet</p>
            <p className="text-sm text-slate-500">Create a quiz to start giving RP rewards.</p>
            <button onClick={() => navigate('/quiz/new')} className="mt-2 px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white text-sm font-black rounded-xl">Create a quiz</button>
          </div>
        ) : (
          <div className="space-y-3">
            {quizzes.map(q => {
              const id = q.quizId || q.id || '';
              const status = (q.status || q.rewardStatus || 'not_yet') as string;
              return (
                <div key={id} className="bg-white border border-[#cfe0f5] rounded-2xl p-4 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-black text-slate-900 truncate">{q.title || q.quiz_title || 'Quiz'}</p>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider border ${statusPill(status)}`}>
                        {status === 'not_yet' ? 'Not yet rewarded' : status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium mt-1">
                      Pool: {typeof q.rpPoolSpent === 'number' ? `${q.rpPoolSpent}/` : ''}{q.rpPool ?? 220} RP
                      {typeof q.pendingCount === 'number' ? ` · ${q.pendingCount} pending` : ''}
                      {typeof q.rewardedCount === 'number' ? ` · ${q.rewardedCount} rewarded` : ''}
                    </p>
                  </div>
                  <button
                    onClick={() => navigate('/quiz')}
                    className="px-4 py-2.5 min-h-[44px] bg-white border border-[#cfe0f5] text-[#2563eb] text-sm font-black rounded-xl hover:bg-[#f0f7ff] transition-all"
                  >
                    Open quiz
                  </button>
                  <button
                    onClick={() => setRewardQuiz({ id, title: q.title || q.quiz_title || 'Quiz', rpPool: q.rpPool, rpPoolSpent: q.rpPoolSpent })}
                    className="px-4 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white text-sm font-black rounded-xl transition-all"
                  >
                    🎁 Give Reward
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {rewardQuiz && (
        <RpGiveRewardModal
          quiz={rewardQuiz}
          currentUser={currentUser}
          onClose={() => setRewardQuiz(null)}
          onSubmitted={load}
        />
      )}
    </div>
  );
};

export default RpHostDashboard;
