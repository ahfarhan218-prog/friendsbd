import React, { useState, useEffect } from 'react';
import { rpService, QuizWinner, positionMedal, positionLabel } from '../services/rpService';
import RpCertificate from './RpCertificate';

interface RpWinnersSectionProps {
  quizId: string;
  quizTitle?: string;
}

function fmtDate(ts?: number | string): string {
  if (!ts) return '';
  const d = new Date(typeof ts === 'number' ? ts : String(ts));
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

/**
 * Winners for one quiz — medal + username + RP + reason + date.
 * Loads approved winners from GET /api/quizzes/:quizId/winners.
 */
const RpWinnersSection: React.FC<RpWinnersSectionProps> = ({ quizId, quizTitle }) => {
  const [winners, setWinners] = useState<QuizWinner[]>([]);
  const [loading, setLoading] = useState(true);
  const [certWinner, setCertWinner] = useState<QuizWinner | null>(null);

  useEffect(() => {
    if (!quizId) return;
    let cancelled = false;
    setLoading(true);
    rpService.getQuizWinners(quizId)
      .then(list => { if (!cancelled) setWinners(list); })
      .catch(() => { if (!cancelled) setWinners([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [quizId]);

  if (loading) {
    return (
      <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          <span className="text-sm font-bold text-slate-500">Loading winners…</span>
        </div>
      </div>
    );
  }

  if (winners.length === 0) {
    return (
      <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5 text-center">
        <span className="text-2xl block mb-1">🏆</span>
        <p className="text-sm font-black text-slate-900">No winners yet</p>
        <p className="text-xs text-slate-500 mt-1">Rewards for this quiz will show here once approved.</p>
      </div>
    );
  }

  const sorted = [...winners].sort((a, b) => (a.position || 99) - (b.position || 99));

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 space-y-3">
      <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest">🏆 Winners</h3>
      <div className="space-y-2">
        {sorted.map(w => (
          <div key={`${w.userId}-${w.position}`} className="flex flex-wrap items-center gap-3 p-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl">
            <span className="text-2xl shrink-0" title={positionLabel(w.position)}>{positionMedal(w.position)}</span>
            {w.avatar ? (
              <img src={w.avatar} alt={w.username} className="w-9 h-9 rounded-xl object-cover border border-[#cfe0f5] shrink-0"
                onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
            ) : (
              <span className="w-9 h-9 rounded-xl bg-blue-100 text-[#1e3a8a] font-black flex items-center justify-center text-sm shrink-0">
                {(w.username || '?')[0]?.toUpperCase()}
              </span>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-black text-slate-900 truncate">
                {positionLabel(w.position)} — @{w.username}
              </p>
              {w.reason && <p className="text-xs text-slate-500 truncate">“{w.reason}”</p>}
              {w.created_at && <p className="text-xs text-slate-400">{fmtDate(w.created_at)}</p>}
            </div>
            <span className="shrink-0 px-3 py-1.5 rounded-xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
              +{w.rp_amount} RP
            </span>
            <button
              onClick={() => setCertWinner(w)}
              className="shrink-0 px-3 py-2 bg-white border border-[#cfe0f5] text-[#2563eb] text-xs font-black rounded-xl hover:bg-blue-50 transition-all min-h-[44px]"
            >
              📜 Certificate
            </button>
          </div>
        ))}
      </div>
      {certWinner && (
        <RpCertificate
          winner={certWinner}
          quizTitle={quizTitle || certWinner.quiz_title || 'Quiz'}
          onClose={() => setCertWinner(null)}
        />
      )}
    </div>
  );
};

export default RpWinnersSection;
