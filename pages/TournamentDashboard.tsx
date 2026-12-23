import React, { useState, useEffect, useRef, useCallback } from 'react';
import { API_BASE } from '../services/mongoService';
import { MatchScoreboard } from '../components/MatchScoreboard';
import { MatchGameControls } from '../components/MatchGameControls';
import { matchService, TournamentState } from '../services/matchService';
import { useOutletContext } from 'react-router-dom';
import { User } from '../types';

// Cricket Tournament (/tournament): paid 1-vs-1 number-cricket matches
// decided entirely by the server.
//   • Create a match — no entry fee charged yet.
//   • When an opponent joins, both players pay the entry fee and the
//     match starts. If either cannot pay, nobody is charged.
//   • Each innings both players secretly submit 6 digits; matching
//     digits are wickets, otherwise the batter scores their digit.
//   • The winner receives both entry fees. A draw refunds both.
// Live Cricket PvP matches and official forum matches are listed below.
const TournamentDashboard: React.FC = () => {
  const { currentUser } = useOutletContext<{ currentUser: User | null }>();
  const [tournament, setTournament] = useState<TournamentState | null>(null);
  const [forumMatches, setForumMatches] = useState<any[]>([]);
  const [pvpMatches, setPvpMatches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const activeRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const state = await matchService.getTournamentState();
      if (activeRef.current) setTournament(state);
    } catch (err) {
      console.warn('Failed to fetch tournament state:', err);
    }
    try {
      const res = await fetch(`${API_BASE}/matches`);
      if (activeRef.current && res.ok) {
        const data = await res.json();
        setForumMatches((Array.isArray(data) ? data : []).filter((m: any) => m.kind !== 'tournament'));
      }
    } catch (err) {
      console.warn('Failed to fetch matches:', err);
    }
    try {
      const res = await fetch(`${API_BASE}/cricket-multiplayer`);
      if (activeRef.current && res.ok) {
        const data = await res.json();
        setPvpMatches(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.warn('Failed to fetch PvP matches:', err);
    }
    if (activeRef.current) setLoading(false);
  }, []);

  useEffect(() => {
    activeRef.current = true;
    refresh();
    const interval = setInterval(refresh, 5000);
    return () => {
      activeRef.current = false;
      clearInterval(interval);
    };
  }, [refresh]);

  const runAction = async (key: string, action: () => Promise<any>) => {
    setBusy(key);
    setMessage('');
    try {
      const data = await action();
      if (data?.message) setMessage(data.message);
    } catch (err: any) {
      setMessage(err.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy('');
      refresh();
    }
  };

  const handleCreateForumMatch = async () => {
    const topicId = prompt('Enter the Forum Topic ID for this match:');
    if (!topicId) return;
    const teamA = prompt('Enter Team A Name:');
    const teamB = prompt('Enter Team B Name:');
    if (teamA && teamB) {
      await runAction('forum', async () => {
        await matchService.createMatch(topicId, teamA, teamB);
        return { message: 'Official forum match created.' };
      });
    }
  };

  const entryFee = tournament?.entryFeeGolden ?? 10;
  const prize = tournament?.prizeGolden ?? 20;
  const balance = tournament?.balanceGolden ?? currentUser?.goldenCoins ?? 0;
  const myMatches = tournament?.myMatches || [];
  const activeMatch = myMatches.find((m: any) => ['WAITING', 'STARTING', 'LIVE'].includes(m.status));
  const recentMatches = myMatches
    .filter((m: any) => ['COMPLETED', 'REFUNDED'].includes(m.status))
    .slice(0, 3);
  const openMatches = tournament?.openMatches || [];
  const isAdmin = (currentUser as any)?.role === 'admin';

  return (
    <div className="min-h-screen bg-transparent text-[#0f172a] font-sans antialiased pb-24 sm:pb-32 overflow-x-hidden">
      <header className="pt-10 pb-6 px-3 sm:px-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md relative overflow-hidden">
        <div className="max-w-5xl mx-auto flex justify-between items-center gap-3 relative z-10">
          <div>
            <span className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-[0.3em] block mb-1">Official Game</span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">🏏 Cricket Tournament</h1>
          </div>
          {isAdmin && (
            <button
              onClick={handleCreateForumMatch}
              className="shrink-0 px-4 py-2 bg-[#2563eb] hover:bg-blue-700 rounded-xl text-white font-bold text-sm uppercase tracking-wider transition-all shadow-lg min-h-[44px]"
            >
              + Forum Match
            </button>
          )}
        </div>
        <div className="absolute top-0 right-0 w-64 h-64 bg-blue-600/10 rounded-full blur-[80px] pointer-events-none" />
      </header>

      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-6">
        {/* Entry / prize / balance — always visible before paying */}
        <section className="bg-gradient-to-br from-[#2563eb] to-[#1e3a8a] rounded-3xl p-4 sm:p-6 text-white shadow-lg">
          <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center">
            <div className="bg-white/10 rounded-2xl px-2 py-3 border border-white/20">
              <p className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-blue-100">Entry fee</p>
              <p className="text-lg sm:text-2xl font-black mt-1">{entryFee} 🪙</p>
            </div>
            <div className="bg-white/10 rounded-2xl px-2 py-3 border border-white/20">
              <p className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-blue-100">Winner receives</p>
              <p className="text-lg sm:text-2xl font-black mt-1">{prize} 🪙</p>
            </div>
            <div className="bg-white/10 rounded-2xl px-2 py-3 border border-white/20">
              <p className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-blue-100">Your balance</p>
              <p className="text-lg sm:text-2xl font-black mt-1">{balance} 🪙</p>
            </div>
          </div>
          <p className="text-sm font-medium text-blue-50 mt-4 leading-relaxed">
            Create a match for free — <strong>no entry fee charged yet</strong>. When an opponent joins,
            both players pay {entryFee} golden coins and the match starts. Each innings, both players
            secretly submit 6 digits (1, 2, 3, 4, 6): matching digits are a wicket, otherwise the batter
            scores their digit. The server decides the result. Winner receives {prize} golden coins;
            a draw refunds both entry fees.
            {tournament ? ` Matches left today: ${tournament.remainingToday}/${tournament.dailyLimit}.` : ''}
          </p>
          {!activeMatch && (
            <button
              onClick={() => runAction('create', () => matchService.createTournamentMatch())}
              disabled={busy === 'create' || loading}
              className="mt-4 w-full min-h-[52px] py-3.5 bg-white text-[#1e3a8a] hover:bg-blue-50 disabled:opacity-60 rounded-2xl font-black uppercase tracking-wider text-sm shadow"
            >
              {busy === 'create' ? 'Creating…' : 'Create Match — No Fee Yet'}
            </button>
          )}
          {message && (
            <p className="mt-3 text-sm font-bold bg-white/15 border border-white/25 rounded-2xl px-4 py-3 text-center">
              {message}
            </p>
          )}
        </section>

        {loading && !tournament ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-10 h-10 border-4 border-[#2563eb] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            {/* My active match */}
            {activeMatch && (
              <section className="space-y-3">
                <h2 className="text-sm font-black text-blue-700 uppercase tracking-[0.2em]">Your Match</h2>
                <MatchScoreboard matchData={activeMatch} currentUserId={currentUser?.id} />
                {activeMatch.status === 'WAITING' && (
                  <div className="bg-white rounded-3xl border border-[#cfe0f5] p-4 sm:p-5 text-center shadow-sm">
                    <p className="text-slate-700 font-bold text-sm sm:text-base">
                      ⏳ Waiting for an opponent to join. No entry fee charged yet — you pay {entryFee} 🪙
                      only when the match starts.
                    </p>
                    <button
                      onClick={() => runAction('cancel', () => matchService.cancelTournamentMatch(activeMatch.id))}
                      disabled={busy === 'cancel'}
                      className="mt-3 w-full sm:w-auto min-h-[48px] px-6 py-3 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-2xl font-black text-slate-700 uppercase tracking-wider text-sm border border-[#cfe0f5]"
                    >
                      {busy === 'cancel' ? 'Cancelling…' : 'Cancel Match'}
                    </button>
                  </div>
                )}
                {activeMatch.status === 'LIVE' && (
                  <MatchGameControls matchData={activeMatch} currentUser={currentUser} onChanged={refresh} />
                )}
              </section>
            )}

            {/* Open matches to join */}
            {!activeMatch && (
              <section className="space-y-3">
                <h2 className="text-sm font-black text-blue-700 uppercase tracking-[0.2em]">Open Matches</h2>
                {openMatches.length === 0 ? (
                  <div className="text-center py-10 bg-white rounded-3xl border border-[#cfe0f5] px-4">
                    <span className="text-5xl block mb-3">🏏</span>
                    <h3 className="text-lg font-black text-slate-900 mb-1">No open matches right now</h3>
                    <p className="text-slate-500 text-sm font-medium">
                      Create a match above — no entry fee is charged until an opponent joins.
                    </p>
                  </div>
                ) : (
                  openMatches.map((m: any) => (
                    <div key={m.id} className="bg-white rounded-3xl border border-[#cfe0f5] p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-black text-slate-900 truncate">{m.player1?.name || 'Player'} is waiting for an opponent</p>
                        <p className="text-sm text-slate-500 font-bold mt-1">
                          Entry fee: {m.entryFeeGolden ?? entryFee} 🪙 · Winner receives: {m.prizeGolden ?? prize} 🪙 · Your balance: {balance} 🪙
                        </p>
                      </div>
                      <button
                        onClick={() => runAction(`join-${m.id}`, () => matchService.joinTournamentMatch(m.id))}
                        disabled={busy === `join-${m.id}`}
                        className="shrink-0 min-h-[52px] px-6 py-3.5 bg-[#2563eb] hover:bg-blue-700 disabled:opacity-60 rounded-2xl font-black text-white uppercase tracking-wider text-sm shadow"
                      >
                        {busy === `join-${m.id}` ? 'Joining…' : `Join & Pay ${m.entryFeeGolden ?? entryFee} 🪙`}
                      </button>
                    </div>
                  ))
                )}
              </section>
            )}

            {/* Recent results */}
            {recentMatches.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-black text-blue-700 uppercase tracking-[0.2em]">Your Recent Results</h2>
                {recentMatches.map((m: any) => (
                  <MatchScoreboard key={m.id} matchData={m} currentUserId={currentUser?.id} />
                ))}
              </section>
            )}
          </>
        )}

        {/* Live Cricket PvP */}
        {pvpMatches.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-black text-emerald-600 uppercase tracking-[0.2em] flex items-center gap-2">
              <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
              Live Now — Cricket PvP
            </h2>
            {pvpMatches.map((m: any) => (
              <a key={m.id} href="/cricket-multiplayer" className="block bg-white rounded-3xl border border-emerald-500/30 p-4 sm:p-5 shadow-sm hover:border-emerald-500/60 transition-colors">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-slate-900 font-bold truncate">
                      {m.player1?.name || 'Player 1'} <span className="text-slate-500">vs</span> {m.player2?.name || 'Waiting for opponent…'}
                    </p>
                    <p className="text-sm text-slate-500 font-bold mt-1">
                      {m.player1 ? `${m.player1.runs ?? 0}/${m.player1.wickets ?? 0}` : '—'}
                      {' — '}
                      {m.player2 ? `${m.player2.runs ?? 0}/${m.player2.wickets ?? 0}` : '—'}
                      {m.innings ? ` • Innings ${m.innings}` : ''}
                    </p>
                  </div>
                  <span className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-wider ${m.status === 'active' ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-700'}`}>
                    {m.status === 'active' ? '🔴 Live' : 'Waiting'}
                  </span>
                </div>
                <p className="text-xs font-bold text-emerald-600 uppercase tracking-widest mt-3">Open in Cricket PvP →</p>
              </a>
            ))}
          </section>
        )}

        {/* Official forum matches */}
        {forumMatches.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-black text-blue-700 uppercase tracking-[0.2em]">Official Forum Matches</h2>
            {forumMatches.map((match: any) => (
              <div key={match.id} className="relative">
                <MatchScoreboard matchData={match} currentUserId={currentUser?.id} />
                {match.topicId && (
                  <div className="mt-2 text-right">
                    <a href={`/forum/topic/${match.topicId}`} className="inline-block px-4 py-2 min-h-[44px] bg-slate-100 hover:bg-slate-200 text-sm font-bold text-slate-900 uppercase tracking-wider rounded-xl transition-colors border border-[#cfe0f5]">
                      Go to Topic ➜
                    </a>
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
      </main>
    </div>
  );
};

export default TournamentDashboard;
