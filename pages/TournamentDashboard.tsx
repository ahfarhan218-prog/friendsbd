import React, { useState, useEffect, useRef } from 'react';
import { API_BASE } from '../services/mongoService';
import { MatchState } from '../types';
import { MatchScoreboard } from '../components/MatchScoreboard';
import { MatchGameControls } from '../components/MatchGameControls';
import { matchService } from '../services/matchService';
import { useOutletContext } from 'react-router-dom';
import { User } from '../types';

const TournamentDashboard: React.FC = () => {
  const { currentUser } = useOutletContext<{ currentUser: User | null }>();
  const [matches, setMatches] = useState<MatchState[]>([]);
  const [loading, setLoading] = useState(true);
  // AUDIT-D: the page only read GET /api/matches (admin-created forum
  // tournament matches), so it showed "No Active Matches" even while a
  // real Cricket PvP match was live. Live PvP matches live in a
  // different source — GET /api/cricket-multiplayer, the same endpoint
  // the Cricket PvP page polls — so this page now polls both on the same
  // 5s loop and shows PvP matches as active matches. No fake matches:
  // only matches the server actually reports as waiting/active.
  const [pvpMatches, setPvpMatches] = useState<any[]>([]);
  const activeRef = useRef(true);

  useEffect(() => {
    const fetchMatches = async () => {
      try {
        const res = await fetch(`${API_BASE}/matches`);
        if (activeRef.current) {
          const data = await res.json();
          setMatches(data);
          setLoading(false);
        }
      } catch (err) {
        console.warn('Failed to fetch matches:', err);
        if (activeRef.current) setLoading(false);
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
    };

    fetchMatches();
    const interval = setInterval(fetchMatches, 5000);
    return () => {
      activeRef.current = false;
      clearInterval(interval);
    };
  }, []);

  const handleCreateMatch = async () => {
    const topicId = prompt('Enter the Forum Topic ID for this match:');
    if (!topicId) return;
    const teamA = prompt('Enter Team A Name:');
    const teamB = prompt('Enter Team B Name:');
    if (teamA && teamB) {
      await matchService.createMatch(topicId, teamA, teamB);
      alert('Match created successfully!');
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-[#0f172a] font-sans antialiased pb-4 sm:pb-32 overflow-x-hidden">
      <header className="pt-10 pb-6 px-3 sm:px-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md relative overflow-hidden">
        <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex justify-between items-center relative z-10">
          <div>
            <span className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-[0.3em] block mb-1">Official Game</span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">Forum Cricket Tournament</h1>
          </div>
          <button 
            onClick={handleCreateMatch}
            className="px-4 py-2 bg-[#2563eb] hover:bg-blue-700 rounded-xl text-white font-bold text-sm uppercase tracking-wider transition-all shadow-lg"
          >
            + New Match
          </button>
        </div>
        <div className="absolute top-0 right-0 w-64 h-64 bg-blue-600/10 rounded-full blur-[80px] pointer-events-none" />
      </header>

      <main className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto px-3 sm:px-6 py-4 sm:py-8">
        {loading ? (
          <div className="flex items-center justify-center py-10 sm:py-20">
            <div className="w-10 h-10 border-4 border-[#2563eb] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : matches.length === 0 && pvpMatches.length === 0 ? (
          <div className="text-center py-10 sm:py-20 bg-white rounded-3xl border border-[#cfe0f5]">
            <span className="text-5xl block mb-4">🏏</span>
            <h3 className="text-lg font-bold text-slate-900 mb-2">No Active Matches</h3>
            <p className="text-slate-500 text-sm">Create a new match to get started.</p>
          </div>
        ) : (
          <div className="grid gap-6">
            {/* AUDIT-D: live Cricket PvP matches, from the same
                /api/cricket-multiplayer source the PvP page uses. */}
            {pvpMatches.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-black text-emerald-600 uppercase tracking-[0.2em] flex flex-wrap items-center gap-2">
                  <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                  Live Now — Cricket PvP
                </h2>
                {pvpMatches.map((m: any) => (
                  <a key={m.id} href="/cricket-multiplayer" className="block bg-white rounded-3xl border border-emerald-500/30 p-5 shadow-sm hover:border-emerald-500/60 transition-colors">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-slate-900 font-bold">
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
              </div>
            )}
            {matches.map(match => (
              <div key={match.id} className="relative group">
                <div className="absolute -inset-1 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] rounded-[1.5rem] blur opacity-25 group-hover:opacity-50 transition duration-1000 group-hover:duration-200" />
                <div className="relative">
                  <MatchScoreboard matchData={match} />
                  <div className="mt-4">
                    <MatchGameControls matchData={match} currentUser={currentUser} />
                  </div>
                  <div className="absolute bottom-4 right-4 flex flex-wrap gap-2">
                    <a href={`/forum/topic/${match.topicId}`} className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-sm font-bold text-slate-900 uppercase tracking-wider rounded-lg transition-colors border border-[#cfe0f5]">
                      Go to Topic ➜
                    </a>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};

export default TournamentDashboard;

