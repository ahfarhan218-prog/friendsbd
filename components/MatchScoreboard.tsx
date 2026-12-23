import React from 'react';

// Scoreboard for tournament matches (player1/player2 + entry/prize)
// and legacy official forum matches (team names).
export const MatchScoreboard: React.FC<{ matchData: any; currentUserId?: string }> = ({ matchData, currentUserId }) => {
  const isTournament = matchData.kind === 'tournament';
  const nameA = isTournament ? (matchData.player1?.name || 'Player 1') : (matchData.battingTeam || 'Team A');
  const nameB = isTournament
    ? (matchData.player2?.name || 'Waiting for opponent…')
    : (matchData.bowlingTeam || 'Team B');
  const scoreA = isTournament
    ? (matchData.scores?.player1 || { runs: 0, wickets: 0 })
    : (matchData.scores?.[nameA] || { runs: 0, wickets: 0 });
  const scoreB = isTournament
    ? (matchData.scores?.player2 || { runs: 0, wickets: 0 })
    : (matchData.scores?.[nameB] || { runs: 0, wickets: 0 });
  const latestLog = matchData.logs?.length ? matchData.logs[matchData.logs.length - 1] : null;
  const winnerName = matchData.winnerId
    ? (matchData.winnerId === matchData.player1?.id ? nameA : nameB)
    : null;
  const youWon = !!currentUserId && matchData.winnerId === currentUserId;

  const statusLabel = matchData.status === 'WAITING' ? 'Waiting for opponent'
    : matchData.status === 'STARTING' ? 'Starting…'
    : matchData.status === 'LIVE' ? '🔴 Live'
    : matchData.status === 'COMPLETED' ? 'Completed'
    : matchData.status === 'REFUNDED' ? 'Refunded'
    : matchData.status === 'CANCELLED' ? 'Cancelled'
    : matchData.status;

  return (
    <div className="bg-white text-slate-900 rounded-3xl p-4 sm:p-5 shadow-sm border border-[#cfe0f5] relative overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#cfe0f5] pb-3 mb-3">
        <span className="text-xs sm:text-sm font-black text-slate-600 uppercase tracking-widest">
          {statusLabel}{isTournament && matchData.status === 'LIVE' ? ` · Innings ${matchData.innings || 1}` : ''}
        </span>
        {isTournament && (
          <span className="text-xs sm:text-sm font-black text-blue-700 bg-blue-50 border border-[#cfe0f5] rounded-full px-3 py-1">
            Entry {matchData.entryFeeGolden ?? 10} 🪙 · Prize {matchData.prizeGolden ?? 20} 🪙
          </span>
        )}
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center text-center">
        <div className="min-w-0">
          <h3 className="text-sm font-black text-slate-700 truncate">{nameA}{currentUserId && matchData.player1?.id === currentUserId ? ' (You)' : ''}</h3>
          <div className="text-2xl sm:text-3xl font-black mt-1">{scoreA.runs}/{scoreA.wickets}</div>
          <div className="text-xs text-slate-500 font-bold uppercase tracking-widest">Runs / Wickets</div>
        </div>
        <div className="text-sm font-black text-slate-400 italic">VS</div>
        <div className="min-w-0">
          <h3 className="text-sm font-black text-slate-700 truncate">{nameB}{currentUserId && matchData.player2?.id === currentUserId ? ' (You)' : ''}</h3>
          <div className="text-2xl sm:text-3xl font-black mt-1">{scoreB.runs}/{scoreB.wickets}</div>
          <div className="text-xs text-slate-500 font-bold uppercase tracking-widest">Runs / Wickets</div>
        </div>
      </div>

      {isTournament && matchData.status === 'COMPLETED' && (
        <p className={`mt-4 text-center text-sm font-black rounded-2xl px-4 py-3 ${youWon ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-blue-50 text-slate-700 border border-[#cfe0f5]'}`}>
          {winnerName
            ? `🏆 ${winnerName} won${matchData.resultReason === 'forfeit' ? ' by forfeit' : ''} and received ${matchData.prizeGolden ?? 20} 🪙 golden coins.`
            : `🤝 Match drawn. Both entry fees (${matchData.entryFeeGolden ?? 10} 🪙) were refunded.`}
        </p>
      )}
      {isTournament && matchData.status === 'REFUNDED' && (
        <p className="mt-4 text-center text-sm font-black rounded-2xl px-4 py-3 bg-amber-50 text-amber-800 border border-amber-200">
          No moves were submitted in time. Both entry fees ({matchData.entryFeeGolden ?? 10} 🪙) were refunded.
        </p>
      )}
      {isTournament && (matchData.paidBy?.length > 0) && matchData.status === 'LIVE' && (
        <p className="mt-3 text-center text-xs font-bold text-slate-500 uppercase tracking-widest">
          Both players paid {matchData.entryFeeGolden ?? 10} 🪙 · Winner receives {matchData.prizeGolden ?? 20} 🪙
        </p>
      )}
      {latestLog && (
        <p className="mt-3 text-sm text-slate-600 bg-[#f0f7ff] px-3 py-2 rounded-xl border border-[#cfe0f5] text-center font-medium">
          {latestLog.message}
        </p>
      )}
    </div>
  );
};
