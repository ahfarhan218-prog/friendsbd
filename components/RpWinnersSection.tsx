import React, { useState, useEffect } from 'react';
import { rpService, QuizWinner, positionMedal, positionLabel } from '../services/rpService';
import RpCertificate from './RpCertificate';

interface RpWinnersSectionProps {
  /** Quiz Board winners (GET /api/quizzes/:quizId/winners). */
  quizId?: string;
  quizTitle?: string;
  /** Forum topic winners (GET /api/forum/threads/:threadId/winners). */
  threadId?: string;
  threadTitle?: string;
}

/** "Given manually by …" line from the server's givenByRole/givenByName.
 *  Legacy rows (null role) keep the original Admin wording. */
function givenByLabel(w: QuizWinner): string {
  if (w.givenByRole === 'admin') return '🎁 Given manually by Admin';
  if (w.givenByRole === 'moderator') return '🎁 Given manually by Moderator';
  if (w.givenByRole === 'host' || w.givenByRole === 'user') {
    return `🎁 Given manually by ${w.givenByName || 'Admin'}`;
  }
  return '🎁 Given manually by Admin';
}

function fmtDate(ts?: number | string): string {
  if (!ts) return '';
  const d = new Date(typeof ts === 'number' ? ts : String(ts));
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

/**
 * Winners for one quiz or forum topic — medal + username + RP
 * (+ Plusses when > 0) + reason + given-by + date.
 * Loads granted winners from GET /api/quizzes/:quizId/winners or
 * GET /api/forum/threads/:threadId/winners.
 * Rewards are given manually (never auto-granted).
 */
const RpWinnersSection: React.FC<RpWinnersSectionProps> = ({ quizId, quizTitle, threadId, threadTitle }) => {
  const isTopic = !!threadId;
  const [winners, setWinners] = useState<QuizWinner[]>([]);
  const [loading, setLoading] = useState(true);
  const [certWinner, setCertWinner] = useState<QuizWinner | null>(null);
  const [certError, setCertError] = useState<string | null>(null);
  // Certificate privacy (2026-12-22): only the winner themselves sees
  // a Certificate button (admins viewing someone else's win do not);
  // opening fetches through the owner-only server endpoint.
  const sessionUserId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id; } catch { return null; }
  })();
  const openCertificate = async (w: QuizWinner) => {
    if (!sessionUserId || sessionUserId !== w.userId) return;
    setCertError(null);
    if (!w.id) { setCertWinner(w); return; }
    try {
      const cert = await rpService.getCertificate(w.userId, w.id);
      setCertWinner({ ...w, ...cert, username: cert.username || w.username });
    } catch {
      setCertError('Certificates are only available on your own profile.');
    }
  };

  useEffect(() => {
    if (!threadId && !quizId) return;
    let cancelled = false;
    setLoading(true);
    (threadId ? rpService.getTopicWinners(threadId) : rpService.getQuizWinners(quizId!))
      .then(list => { if (!cancelled) setWinners(list); })
      .catch(() => { if (!cancelled) setWinners([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [quizId, threadId]);

  if (loading) {
    return (
      <div className="forum-card p-4">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
          <span className="text-sm font-bold text-slate-500">Loading winners…</span>
        </div>
      </div>
    );
  }

  if (winners.length === 0) {
    return (
      <div className="forum-card p-5 text-center">
        <span className="text-2xl block mb-1">🏆</span>
        <p className="text-sm font-black text-slate-900">No winners yet</p>
        <p className="text-xs text-slate-500 mt-1">
          {isTopic
            ? 'Rewards for this topic will show here once granted.'
            : 'Rewards for this quiz will show here once granted.'}
        </p>
      </div>
    );
  }

  const sorted = [...winners].sort((a, b) => (a.position || 99) - (b.position || 99));

  return (
    <div className="forum-card p-4 space-y-3">
      <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest">🏆 Winners</h3>
      <div className="space-y-2">
        {sorted.map(w => (
          <div key={`${w.userId}-${w.position}`} className="flex flex-wrap items-center gap-3 p-3 bg-gradient-to-br from-[#f0f7ff] to-white border border-[#cfe0f5] rounded-2xl shadow-sm">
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
              <p className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className="forum-badge bg-blue-50 text-[#1e3a8a] border-[#cfe0f5] normal-case tracking-normal">{givenByLabel(w)}</span>
                {w.created_at && <span className="text-xs text-slate-400 font-bold">{fmtDate(w.created_at)}</span>}
              </p>
            </div>
            <span className="shrink-0 px-3 py-1.5 rounded-full text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] shadow-[0_10px_22px_-10px_rgba(37,99,235,0.8)]">
              +{w.rp_amount} RP
            </span>
            {(w.plusses_amount ?? 0) > 0 && (
              <span className="shrink-0 px-3 py-1.5 rounded-full text-sm font-black text-[#1e3a8a] bg-[#f0f7ff] border border-[#93b8ec]">
                +{w.plusses_amount} Plusses
              </span>
            )}
            {sessionUserId && sessionUserId === w.userId && w.canViewCertificate !== false && (
              <button
                onClick={() => openCertificate(w)}
                className="forum-btn-ghost shrink-0 px-3 py-2 text-xs min-h-[44px] normal-case tracking-normal"
              >
                📜 Certificate
              </button>
            )}
          </div>
        ))}
      </div>
      {certError && (
        <p className="text-xs font-bold text-rose-600 text-center">{certError}</p>
      )}
      {certWinner && sessionUserId === certWinner.userId && (
        <RpCertificate
          winner={certWinner}
          quizTitle={isTopic
            ? (threadTitle || certWinner.threadTitle || 'Topic')
            : (quizTitle || certWinner.quiz_title || 'Quiz')}
          variant={isTopic ? 'topic' : 'quiz'}
          onClose={() => setCertWinner(null)}
        />
      )}
    </div>
  );
};

export default RpWinnersSection;
