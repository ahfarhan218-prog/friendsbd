import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { duelsApi, sfErr, Duel, sessionUser } from '../services/siteFeatures';
import { isPremiumActive } from '../services/membership';
import { triggerToast } from '../components/NotificationToast';
import { GameClosedCard, formatDhakaDateTime } from '../components/GameClosedCard';

const GAME_LABEL: Record<string, string> = { ludo: '🎲 Ludo', cricket: '🏏 Cricket', colorball: '🎨 Color Ball' };
const STATUS_LABEL: Record<string, string> = {
  pending: '⏳ Pending',
  accepted: '✅ Accepted',
  declined: '❌ Declined',
  completed: '🏆 Completed',
  disputed: '⚠️ Disputed — admin review',
  cancelled: '🚫 Cancelled',
  expired: '⌛ Expired',
};

const Duels: React.FC = () => {
  const navigate = useNavigate();
  const me = sessionUser();
  const isElite = isPremiumActive(me);
  const [duels, setDuels] = useState<Duel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [winnerPick, setWinnerPick] = useState<Record<string, string>>({});

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const data = await duelsApi.mine();
      setDuels(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(sfErr(e));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);
  // While a server-game duel is waiting on the opponent, refresh quietly
  // so the revealed round / next turn appears without a manual reload.
  const waitingOnOpponent = duels.some(d => d.status === 'accepted' && d.gameState?.enabled && d.gameState.myMoveSubmitted && !d.gameState.opponentMoveSubmitted);
  useEffect(() => {
    if (!waitingOnOpponent) return;
    const t = setInterval(() => load(true), 8000);
    return () => clearInterval(t);
  }, [waitingOnOpponent]);

  const act = async (id: string, fn: () => Promise<any>, msg: string) => {
    setBusy(id);
    try {
      await fn();
      triggerToast({ id: 'duel-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: msg, timestamp: Date.now(), isRead: false } as any);
      load();
    } catch (e: any) {
      triggerToast({ id: 'duel-fail-' + Date.now(), senderId: 'system', senderName: 'Duels', senderAvatar: '', type: 'SYSTEM', message: sfErr(e), timestamp: Date.now(), isRead: false } as any);
    } finally {
      setBusy(null);
    }
  };

  const isChallenger = (d: Duel) => String(d.challengerId) === String(me?.id);
  const otherName = (d: Duel) => isChallenger(d) ? (d.opponentName || 'Opponent') : (d.challengerName || 'Challenger');
  const otherId = (d: Duel) => isChallenger(d) ? d.opponentId : d.challengerId;

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 overflow-x-hidden">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 pb-16 rounded-b-[2rem] shadow-lg shadow-blue-900/30">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-2.5 bg-white/15 rounded-xl hover:bg-white/25 active:scale-90 transition-all border border-white/20 shrink-0" aria-label="Back">
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
          </button>
          <div>
            <h1 className="text-xl font-black tracking-tight">⚔️ Game Duels</h1>
            <p className="text-xs text-blue-100 font-medium">Hidden number 1–6, best of 5 rounds — higher number wins the round, first to 3 rounds wins +20 RP + 10 golden{isElite ? ' · 👑 Elite duels pay double: +40 RP + 20 golden' : ''}</p>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-6 space-y-3">
        {loading ? (
          <div className="bg-white rounded-2xl border border-[#cfe0f5] p-12 text-center">
            <div className="w-8 h-8 mx-auto border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-black text-slate-500 uppercase tracking-widest mt-3">Loading duels…</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl border border-red-200 p-6 text-center">
            <p className="text-sm font-bold text-red-600">{error}</p>
            <button onClick={() => load()} className="mt-3 bg-[#2563eb] text-white font-bold text-sm px-6 py-2.5 min-h-[44px] rounded-xl">Retry</button>
          </div>
        ) : duels.length === 0 ? (
          <GameClosedCard
            icon="⚔️"
            name="Duels"
            pill="Waiting"
            tone="waiting"
            meta={<>No duels yet.<br />Challenge someone from their profile or inbox to start a duel.</>}
            actionLabel="Find Members"
            actionTo="/members"
          />
        ) : (
          duels.map(d => {
            const waitingOnOpponentItem = d.status === 'accepted' && d.gameState?.enabled && d.gameState.myMoveSubmitted && !d.gameState.opponentMoveSubmitted;
            const compactStatus = waitingOnOpponentItem || ['completed', 'disputed', 'declined', 'cancelled', 'expired'].includes(d.status);
            if (compactStatus) {
              const g = d.gameState;
              const scoreText = g?.enabled
                ? `Round ${g.round} · You ${isChallenger(d) ? g.challengerWins : g.opponentWins} — ${isChallenger(d) ? g.opponentWins : g.challengerWins} ${otherName(d)}`
                : '';
              const resultText = d.status === 'completed' && d.winnerId
                ? `🏆 Winner: ${String(d.winnerId) === String(me?.id) ? `You! +${d.eliteOnly ? 40 : 20} RP + ${d.eliteOnly ? 20 : 10} golden` : otherName(d)}`
                : d.status === 'disputed'
                  ? 'Both players reported different winners — an admin will decide.'
                  : waitingOnOpponentItem
                    ? `🔒 Your number is locked in. Waiting for ${otherName(d)} to pick…`
                    : STATUS_LABEL[d.status] || d.status;
              return (
                <GameClosedCard
                  key={d.id}
                  icon="⚔️"
                  name={`${GAME_LABEL[d.game] || d.game} vs ${otherName(d)}`}
                  pill={waitingOnOpponentItem ? 'Waiting' : d.status}
                  tone={d.status === 'completed' ? 'completed' : waitingOnOpponentItem || d.status === 'disputed' ? 'waiting' : 'closed'}
                  meta={<>{resultText}{scoreText ? <><br />{scoreText}</> : null}{d.expiresAt && d.status === 'pending' ? <><br />Expires {formatDhakaDateTime(d.expiresAt)}</> : null}</>}
                  actionLabel="Find Members"
                  actionTo="/members"
                />
              );
            }
            return (
            <div key={d.id} className="bg-white rounded-2xl border border-[#cfe0f5] p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-base font-black text-slate-900">{GAME_LABEL[d.game] || d.game} vs {otherName(d)} {d.eliteOnly ? <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 align-middle">👑 Elite · +40 RP + 20 golden</span> : null}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isChallenger(d) ? 'You challenged' : 'Challenged you'} · {d.createdAt ? new Date(d.createdAt).toLocaleDateString() : ''}
                  </p>
                </div>
                <span className="text-xs font-black px-2.5 py-1 rounded-full bg-blue-50 border border-blue-100 text-blue-700">{STATUS_LABEL[d.status] || d.status}</span>
              </div>

              {d.status === 'pending' && (
                <p className="text-xs text-slate-500 mt-2">
                  {d.expiresAt ? `Challenge expires ${new Date(d.expiresAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} if not accepted.` : ''}
                </p>
              )}
              {d.status === 'pending' && isChallenger(d) && (
                <button onClick={() => act(d.id, () => duelsApi.cancel(d.id), 'Challenge cancelled.')} disabled={busy === d.id}
                  className="mt-3 w-full sm:w-auto px-5 bg-white text-rose-600 font-black text-sm py-2.5 min-h-[44px] rounded-xl border border-rose-200 disabled:opacity-50">Cancel challenge</button>
              )}

              {d.status === 'pending' && !isChallenger(d) && (
                <div className="flex gap-2 mt-3">
                  <button onClick={() => act(d.id, () => duelsApi.accept(d.id), 'Duel accepted — good luck!')} disabled={busy === d.id}
                    className="flex-1 bg-[#2563eb] text-white font-black text-sm py-2.5 min-h-[44px] rounded-xl disabled:opacity-50">Accept</button>
                  <button onClick={() => act(d.id, () => duelsApi.decline(d.id), 'Duel declined.')} disabled={busy === d.id}
                    className="flex-1 bg-white text-slate-600 font-black text-sm py-2.5 min-h-[44px] rounded-xl border border-[#cfe0f5] disabled:opacity-50">Decline</button>
                </div>
              )}

              {d.status === 'accepted' && d.gameState?.enabled && (() => {
                const g = d.gameState;
                const myWins = isChallenger(d) ? g.challengerWins : g.opponentWins;
                const theirWins = isChallenger(d) ? g.opponentWins : g.challengerWins;
                return (
                <div className="mt-3 space-y-3">
                  <p className="text-sm font-bold text-slate-700">
                    Round {g.round} · You {myWins} — {theirWins} {otherName(d)} · first to {g.winsNeeded} round wins.
                    Pick a hidden number 1–6; the higher number wins the round, a tie replays it.
                  </p>
                  {g.myMoveSubmitted ? (
                    <p className="text-sm font-black text-blue-700 bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                      🔒 Your number is locked in. {g.opponentMoveSubmitted ? 'Revealing…' : `Waiting for ${otherName(d)} to pick…`}
                    </p>
                  ) : (
                    <div className="grid grid-cols-6 gap-2">
                      {[1, 2, 3, 4, 5, 6].map(n => (
                        <button key={n} onClick={() => act(d.id, () => duelsApi.move(d.id, n), 'Number locked in — waiting for your opponent.')} disabled={busy === d.id}
                          className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-3 min-h-[44px] text-xl font-black text-[#1e3a8a] hover:bg-blue-100 active:scale-95 transition-all disabled:opacity-50">{n}</button>
                      ))}
                    </div>
                  )}
                  {g.rounds.length > 0 && (
                    <div className="text-xs font-bold text-slate-500 space-y-1">
                      {g.rounds.map((r, i) => {
                        const mine = isChallenger(d) ? r.challengerMove : r.opponentMove;
                        const theirs = isChallenger(d) ? r.opponentMove : r.challengerMove;
                        const label = !r.winnerId ? 'tie — replayed' : String(r.winnerId) === String(me?.id) ? 'you won the round' : `${otherName(d)} won the round`;
                        return <p key={i}>Round {r.round}: you {mine} vs {theirs} — {label}</p>;
                      })}
                    </div>
                  )}
                </div>
                );
              })()}

              {d.status === 'accepted' && !d.gameState?.enabled && (
                <div className="mt-3 space-y-2">
                  <p className="text-sm font-bold text-slate-700">Legacy duel (started before the server game) — report the result; both players report, and if you disagree it goes to admin review.</p>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => setWinnerPick(p => ({ ...p, [d.id]: String(me?.id) }))}
                      className={`flex-1 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-black border ${winnerPick[d.id] === String(me?.id) ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-[#cfe0f5]'}`}>I won</button>
                    <button onClick={() => setWinnerPick(p => ({ ...p, [d.id]: String(otherId(d)) }))}
                      className={`flex-1 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-black border ${winnerPick[d.id] === String(otherId(d)) ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-[#cfe0f5]'}`}>{otherName(d)} won</button>
                    <button onClick={() => winnerPick[d.id] && act(d.id, () => duelsApi.result(d.id, winnerPick[d.id]), 'Result reported.')} disabled={!winnerPick[d.id] || busy === d.id}
                      className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] text-white font-black text-sm rounded-xl disabled:opacity-50">Submit result</button>
                  </div>
                </div>
              )}

              {d.status === 'completed' && d.winnerId && (
                <p className="text-sm font-bold text-emerald-700 mt-3">
                  🏆 Winner: {String(d.winnerId) === String(me?.id) ? `You! +${d.eliteOnly ? 40 : 20} RP + ${d.eliteOnly ? 20 : 10} golden` : otherName(d)}
                  {d.gameState?.enabled ? ` · final score ${isChallenger(d) ? d.gameState.challengerWins : d.gameState.opponentWins}–${isChallenger(d) ? d.gameState.opponentWins : d.gameState.challengerWins}` : ''}
                </p>
              )}
              {d.status === 'disputed' && (
                <p className="text-sm font-bold text-amber-700 mt-3">Both players reported different winners — an admin will decide.</p>
              )}
            </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default Duels;
