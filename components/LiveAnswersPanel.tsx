import React, { useState, useEffect } from 'react';
import { rpService } from '../services/rpService';

// ── Live Quiz: host's live-answers panel ────────────────────────────────────
// Polls GET /quizzes/:id/live-answers while open (host/staff only — the
// endpoint enforces it). Written answer text is visible here so the host
// can review + manually mark answers the auto-grader missed. Never shows
// correct answers to players: this panel only ever renders for the host.
interface LiveAnswerRow {
  userId: string;
  username: string;
  avatar: string;
  questionIndex: number;
  optionIndex?: number;
  text?: string;
  correct: boolean;
  flagged: boolean;
  ms?: number | null;
}

interface LiveAnswersPanelProps {
  quizId: string;
  quizTitle: string;
  totalQuestions: number;
  onClose: () => void;
}

const LiveAnswersPanel: React.FC<LiveAnswersPanelProps> = ({ quizId, quizTitle, totalQuestions, onClose }) => {
  const [rows, setRows] = useState<LiveAnswerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchRows = async () => {
    try {
      const data = await rpService.getLiveAnswers(quizId);
      setRows(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Could not load live answers.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRows();
    const t = setInterval(fetchRows, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizId]);

  const handleMark = async (row: LiveAnswerRow, correct: boolean) => {
    const key = `${row.userId}:${row.questionIndex}`;
    setMarking(key);
    try {
      await rpService.markLiveAnswer(quizId, { userId: row.userId, questionIndex: row.questionIndex, correct });
      setRows(prev => prev.map(r =>
        r.userId === row.userId && r.questionIndex === row.questionIndex ? { ...r, correct } : r
      ));
    } catch (e: any) {
      setError(e?.message || 'Mark failed.');
    } finally {
      setMarking(null);
    }
  };

  const grouped = new Map<number, LiveAnswerRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.questionIndex) || [];
    list.push(row);
    grouped.set(row.questionIndex, list);
  }
  const questionIndexes = Array.from(grouped.keys()).sort((a, b) => a - b);

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto">
      <div className="w-full max-w-xl bg-white border border-[#cfe0f5] rounded-[2rem] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="p-4 sm:p-5 border-b border-[#cfe0f5] flex items-center justify-between bg-blue-200">
          <div className="min-w-0">
            <h3 className="text-base font-black text-slate-900 truncate">📥 Live answers — {quizTitle}</h3>
            <p className="text-sm text-slate-500">Answers refresh every 5s · {rows.length} received · {totalQuestions} questions</p>
          </div>
          <button
            onClick={onClose}
            className="w-11 h-11 min-w-11 aspect-square shrink-0 rounded-xl bg-white border border-[#cfe0f5] text-slate-500 hover:text-slate-900 text-lg font-black"
            aria-label="Close live answers"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {error && (
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-600 rounded-xl text-sm font-bold text-center">
              ⚠️ {error}
            </div>
          )}
          {loading ? (
            <div className="py-12 text-center">
              <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
              <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading answers…</p>
            </div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center">
              <span className="text-4xl block mb-2">✍️</span>
              <p className="text-sm font-black text-slate-900">No answers yet</p>
              <p className="text-sm text-slate-500 max-w-xs mx-auto mt-1">Answers appear here the moment players post them.</p>
            </div>
          ) : (
            questionIndexes.map(qi => (
              <div key={qi} className="space-y-2">
                <h4 className="text-sm font-black text-slate-900 uppercase tracking-widest px-1">
                  Question {qi + 1} · {(grouped.get(qi) || []).length} answer{(grouped.get(qi) || []).length === 1 ? '' : 's'}
                </h4>
                {(grouped.get(qi) || []).map((row, i) => (
                  <div key={`${row.userId}-${i}`} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-3 flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-black text-slate-900 truncate">
                        @{row.username || row.userId}
                        {row.flagged && <span className="ml-2 text-xs font-black text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-1.5 py-0.5">⚠️ fast</span>}
                      </p>
                      <p className="text-sm text-slate-700 break-words mt-0.5">
                        {row.text !== undefined && row.text !== null && row.text !== '' ? `“${row.text}”` : row.optionIndex !== undefined ? `Option ${String.fromCharCode(65 + row.optionIndex)}` : '(no answer)'}
                      </p>
                      {typeof row.ms === 'number' && (
                        <p className="text-xs text-slate-500 font-bold mt-0.5">{(row.ms / 1000).toFixed(1)}s</p>
                      )}
                    </div>
                    <span className={`px-2.5 py-1 rounded-lg text-xs font-black shrink-0 ${row.correct ? 'bg-emerald-500/10 text-emerald-700' : 'bg-rose-500/10 text-rose-600'}`}>
                      {row.correct ? '✅ Correct' : '❌ Wrong'}
                    </span>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        disabled={marking === `${row.userId}:${row.questionIndex}` || row.correct}
                        onClick={() => handleMark(row, true)}
                        className="px-3 py-2 min-h-[44px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-sm font-black rounded-xl"
                      >
                        ✓ Mark correct
                      </button>
                      <button
                        disabled={marking === `${row.userId}:${row.questionIndex}` || !row.correct}
                        onClick={() => handleMark(row, false)}
                        className="px-3 py-2 min-h-[44px] bg-white hover:bg-rose-50 border border-[#cfe0f5] disabled:opacity-40 text-rose-600 text-sm font-black rounded-xl"
                      >
                        ✕ Mark wrong
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default LiveAnswersPanel;
