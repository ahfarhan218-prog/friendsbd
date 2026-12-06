import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { getSocket } from '../services/socketService';

// FIX-02: read the session safely. The old code ran
// JSON.parse(localStorage.getItem('user_session') || 'null') on EVERY
// render at the top of the component — one corrupt session value threw
// during render, and with no error boundary on this route the whole app
// went blank white. A bad session now falls back to null (logged-out
// behaviour) instead of crashing the page.
function readSession(): any | null {
  try {
    const raw = localStorage.getItem('user_session');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// React error #31 hardening (2nd crash after PR #46): the page renders
// player names / scores straight from match objects, and a match's `name`
// comes from client-supplied POST bodies (`/create` and `/join` accepted
// any JSON `name` with no type check) — a non-string name stored in a
// match was then rendered raw, and React throws "Objects are not valid as
// a React child". Every rendered player field is coerced to its scalar
// here, so no match payload — however malformed — can crash the render.
// (Server now also coerces `name` at write time; this is the render-side
// belt so already-stored bad matches can't crash the page either.)
const playerName = (p: any): string =>
  (typeof p?.name === 'string' && p.name ? p.name : 'Player');
const num = (v: any): number =>
  (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const CricketMultiplayer: React.FC = () => {
  const navigate = useNavigate();
  const [session, setSession] = useState<any | null>(() => readSession());
  const [matches, setMatches] = useState<any[]>([]);
  const [activeMatch, setActiveMatch] = useState<any>(null);
  const [digit, setDigit] = useState('');
  const [msg, setMsg] = useState('');
  // FIX-02: the list used to fail silently (empty catch, no loading or
  // error state), so a dead API looked identical to "no matches".
  const [loadingMatches, setLoadingMatches] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadMatches = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/cricket-multiplayer`);
      if (!r.ok) throw new Error(`Match list failed (HTTP ${r.status})`);
      const data = await r.json();
      // Guard: a non-array payload (e.g. an error object) used to crash
      // the .map() below and blank the page.
      setMatches(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e?.message || 'Could not load matches.');
    } finally {
      setLoadingMatches(false);
    }
  }, []);

  useEffect(() => { loadMatches(); }, [loadMatches]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    socket.on('cricket:created', loadMatches);
    socket.on('cricket:started', (data: any) => { loadMatches(); setActiveMatch(data.match); });
    socket.on('cricket:update', (data: any) => { setActiveMatch(data.match); });
    socket.on('cricket:ended', (data: any) => { setMsg(`🏆 ${data.winner?.name || 'Player'} won!`); setTimeout(() => { setActiveMatch(null); loadMatches(); }, 3000); });
    return () => { socket.off('cricket:created', loadMatches); socket.off('cricket:started'); socket.off('cricket:update'); socket.off('cricket:ended'); };
  }, [loadMatches]);

  const createMatch = async () => {
    try {
      const r = await fetch(`${API_BASE}/cricket-multiplayer/create`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ name: session?.name || 'Player' })
      });
      const d = await r.json();
      if (r.ok) { setMsg('✅ Match created! Waiting for opponent...'); loadMatches(); }
      else setMsg('❌ ' + (d.error || 'Failed'));
    } catch (e: any) { setMsg(e.message); }
  };

  const joinMatch = async (matchId: string) => {
    try {
      const r = await fetch(`${API_BASE}/cricket-multiplayer/${matchId}/join`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ name: session?.name || 'Player' })
      });
      const d = await r.json();
      if (r.ok) { setActiveMatch(d.match); const socket = getSocket(); if (socket) socket.emit('cricket:join', matchId); setMsg('✅ Joined match!'); }
      else setMsg('❌ ' + (d.error || 'Failed'));
    } catch (e: any) { setMsg(e.message); }
  };

  const playDigit = async () => {
    if (!digit || !activeMatch) return;
    const d = parseInt(digit);
    if (isNaN(d) || d < 0 || d > 9) { setMsg('Enter a digit 0-9'); return; }
    setMsg('');
    try {
      const r = await fetch(`${API_BASE}/cricket-multiplayer/${activeMatch.id}/play`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ digit: d })
      });
      const data = await r.json();
      if (r.ok) { setActiveMatch(data.match); if (data.match.status === 'completed') setMsg(`🏆 Match over!`); }
      else setMsg('❌ ' + (data.error || 'Failed'));
    } catch (e: any) { setMsg(e.message); }
    setDigit('');
  };

  // FIX: guard the batting-player lookup. activeMatch starts as null (no
  // match joined yet) and stays null until one is created/joined or a
  // socket event delivers one — but the old ternary read
  // activeMatch.player2 in its else branch whenever currentBatting was
  // not 1, so the page crashed on FIRST RENDER ("Cannot read properties
  // of null (reading 'player2')") for anyone with no active match. The
  // {activeMatch ? ...} guard below only protects the JSX, not this line.
  const battingPlayer = activeMatch
    ? (activeMatch.currentBatting === 1 ? activeMatch.player1 : activeMatch.player2)
    : null;
  const isMyTurn = battingPlayer?.id === session?.id;

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 mb-2">🏏 Cricket Multiplayer</h1>
        <p className="text-sm text-slate-500 mb-6">Play 1v1 cricket in real-time</p>
        {msg && <div className="text-sm text-center mb-4 font-bold text-slate-700 bg-blue-500/10 p-3 rounded-xl border border-blue-500/20">{msg}</div>}

        {activeMatch ? (
          <div className="space-y-4">
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-5">
              <div className="flex justify-between items-center mb-4">
                <div className="text-center">
                  <p className="text-xs text-slate-500">{playerName(activeMatch.player1)}</p>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900">{num(activeMatch.player1?.runs)}/{num(activeMatch.player1?.wickets)}</p>
                  <p className="text-xs text-slate-500">({num(activeMatch.player1?.balls)} balls)</p>
                </div>
                <span className="text-slate-500 font-bold">vs</span>
                <div className="text-center">
                  <p className="text-xs text-slate-500">{activeMatch.player2 ? playerName(activeMatch.player2) : 'Waiting...'}</p>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900">{num(activeMatch.player2?.runs)}/{num(activeMatch.player2?.wickets)}</p>
                  <p className="text-xs text-slate-500">({num(activeMatch.player2?.balls)} balls)</p>
                </div>
              </div>
              {activeMatch.status === 'active' && (
                <div className="text-center">
                  <p className="text-sm text-slate-600 mb-2">Innings {num(activeMatch.innings)} • {num(activeMatch.target) > 0 ? `Target: ${num(activeMatch.target)}` : 'Batting'}</p>
                  {isMyTurn ? (
                    <div className="flex items-center justify-center gap-3">
                      <input className="bg-white border border-[#cfe0f5] rounded-xl p-2.5 text-slate-900 text-sm w-20 text-center" type="number" min="0" max="9" placeholder="0-9" value={digit} onChange={e => setDigit(e.target.value)} onKeyDown={e => e.key === 'Enter' && playDigit()} />
                      <button onClick={playDigit} className="bg-gradient-to-r from-emerald-700 to-teal-700 text-white font-bold px-6 py-2.5 rounded-xl text-sm">🏏 Play!</button>
                    </div>
                  ) : <p className="text-amber-700 font-bold">⏳ Waiting for opponent...</p>}
                </div>
              )}
            </div>
            <button onClick={() => { setActiveMatch(null); loadMatches(); }} className="text-sm text-slate-600 hover:text-slate-900">← Back to matches</button>
          </div>
        ) : (
          <>
            <button onClick={createMatch} className="w-full bg-gradient-to-r from-blue-600 to-blue-600 text-white font-bold py-3 rounded-2xl text-sm mb-6">🏏 Create Match</button>
            {loadingMatches ? (
              <div className="text-center py-16 text-slate-600">
                <p className="text-5xl mb-4 animate-pulse">🏏</p>
                <p className="font-bold">Loading matches…</p>
              </div>
            ) : loadError ? (
              <div className="text-center py-16 bg-white border border-red-200 rounded-2xl">
                <p className="text-5xl mb-4">⚠️</p>
                <p className="font-bold text-slate-900">Couldn&apos;t load matches</p>
                <p className="text-xs mt-2 text-slate-500">{loadError}</p>
                <button
                  onClick={() => { setLoadingMatches(true); setLoadError(null); loadMatches(); }}
                  className="mt-4 bg-[#2563eb] text-white font-bold px-5 py-2.5 rounded-xl text-sm"
                >
                  Try again
                </button>
              </div>
            ) : matches.length === 0 ? (
              <div className="text-center py-16 text-slate-600">
                <p className="text-5xl mb-4">🏏</p>
                <p className="font-bold">No active matches</p>
                <p className="text-xs mt-2">Create one or wait for others</p>
              </div>
            ) : (
              <div className="space-y-3">
                {matches.map(m => (
                  <div key={m.id} className="bg-white border border-[#cfe0f5] rounded-2xl p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-slate-900 font-bold">{playerName(m.player1)} <span className="text-slate-500">vs</span> {m.player2 ? playerName(m.player2) : 'Waiting...'}</p>
                        <p className="text-xs text-slate-500">{m.innings ? `Innings ${num(m.innings)}` : 'Not started'}</p>
                      </div>
                      {m.status === 'waiting' && session && m.player1?.id !== session.id && (
                        <button onClick={() => joinMatch(m.id)} className="bg-emerald-700 text-white font-bold px-4 py-2 rounded-xl text-sm">Join</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default CricketMultiplayer;
