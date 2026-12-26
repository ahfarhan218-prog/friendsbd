
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { eventsApi, sfErr } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';
import { GameClosedCard, GameClosedPage, formatCountdownMs, formatDhakaDateTime } from '../components/GameClosedCard';

const toastMsg = (message: string) => triggerToast({ id: 'event-' + Date.now(), senderId: 'system', senderName: 'Tournaments', senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false } as any);

type Match = {
  id: string;
  team1: string;
  team2: string;
  winner?: string;
};

type BracketData = {
  round1: Match[];
  round2: Match[];
  round3: Match[];
};

const Tournament: React.FC = () => {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'overview' | 'schedule' | 'standings' | 'bracket'>('bracket');

  // FIX-15: the tournament is real data now, not a hard-coded poster.
  // The Season 1 event is seeded server-side (server/starterSeed.js) and
  // registration goes through the existing events API
  // (POST /api/events/:id/register). The bracket below is the Season 1
  // draw; Overview / Schedule / Standings all read live server data.
  const session = (() => { try { return JSON.parse(localStorage.getItem('user_session') || 'null'); } catch { return null; } })();
  const [event, setEvent] = useState<any | null>(null);
  const [matches, setMatches] = useState<any[]>([]);
  // AUDIT-D: live Cricket PvP matches, from the same
  // /api/cricket-multiplayer source the PvP page polls — so a live PvP
  // match shows as active here instead of the schedule looking empty.
  const [livePvp, setLivePvp] = useState<any[]>([]);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [registering, setRegistering] = useState(false);
  const [regMsg, setRegMsg] = useState('');

  // ── 47 site features: contract tournament entry + event ticket ──
  const [entrants, setEntrants] = useState<any[]>([]);
  const [hasTicket, setHasTicket] = useState(false);
  const [entered, setEntered] = useState(false);
  const [enterBusy, setEnterBusy] = useState(false);
  const [ticketBusy, setTicketBusy] = useState(false);
  const [eventLoaded, setEventLoaded] = useState(false);
  const [eventLoadFailed, setEventLoadFailed] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!event?.id) return;
    eventsApi.entrants(String(event.id)).then(list => {
      setEntrants(Array.isArray(list) ? list : []);
      if (session?.id) setEntered((Array.isArray(list) ? list : []).some((e: any) => (e.userId || e.id) === session.id));
    }).catch(() => {});
    eventsApi.myTicket(String(event.id)).then(t => setHasTicket(!!t)).catch(() => {});
  }, [event?.id]);

  const handleEnter = async () => {
    if (!event?.id) return;
    setEnterBusy(true);
    try {
      await eventsApi.enter(String(event.id));
      setEntered(true);
      toastMsg('🏆 You entered the tournament! Entry fee charged by the server.');
      const list = await eventsApi.entrants(String(event.id)).catch(() => null);
      if (Array.isArray(list)) setEntrants(list);
    } catch (e: any) {
      toastMsg(sfErr(e));
    } finally {
      setEnterBusy(false);
    }
  };

  const handleTicket = async () => {
    if (!event?.id) return;
    setTicketBusy(true);
    try {
      await eventsApi.ticket(String(event.id));
      setHasTicket(true);
      toastMsg('🎟️ Ticket booked!');
    } catch (e: any) {
      toastMsg(sfErr(e));
    } finally {
      setTicketBusy(false);
    }
  };

  const loadTournament = async () => {
    try {
      const r = await fetch(`${API_BASE}/events`);
      if (r.ok) {
        const events = await r.json();
        const tourneys = (Array.isArray(events) ? events : []).filter((e: any) => e.type === 'tournament');
        // Prefer an upcoming/ongoing tournament, earliest first.
        tourneys.sort((a: any, b: any) => (a.date || 0) - (b.date || 0));
        setEvent(tourneys.find((e: any) => e.status !== 'completed') || tourneys[0] || null);
        setEventLoadFailed(false);
      } else {
        setEventLoadFailed(true);
      }
    } catch (e) { console.warn(e); setEventLoadFailed(true); }
    setEventLoaded(true);
    try {
      const r = await fetch(`${API_BASE}/matches`);
      if (r.ok) setMatches(await r.json());
    } catch (e) { console.warn(e); }
    try {
      const r = await fetch(`${API_BASE}/cricket-multiplayer`);
      if (r.ok) {
        const data = await r.json();
        setLivePvp(Array.isArray(data) ? data : []);
      }
    } catch (e) { console.warn(e); }
    try {
      const r = await fetch(`${API_BASE}/users`);
      if (r.ok) setAllUsers(await r.json());
    } catch (e) { console.warn(e); }
  };

  useEffect(() => { loadTournament(); }, []);

  const isRegistered = !!event && !!session && (event.participants || []).includes(session.id);
  const registeredNames = (event?.participants || []).map((id: string) => {
    const u = allUsers.find((x: any) => x.id === id);
    return u ? (u.name || u.username || id) : id;
  });

  const handleRegister = async () => {
    if (!event || !session) return;
    setRegistering(true);
    setRegMsg('');
    try {
      const r = await fetch(`${API_BASE}/events/${event.id}/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: '{}',
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { setRegMsg('✅ You are registered for ' + event.title + '!'); loadTournament(); }
      else setRegMsg('❌ ' + (d.error || 'Registration failed.'));
    } catch (e: any) { setRegMsg('❌ ' + e.message); }
    finally { setRegistering(false); }
  };

  // Initial Bracket State
  const [bracket, setBracket] = useState<BracketData>({
    round1: [
      { id: 'r1m1', team1: 'Warriors XI', team2: 'Thunder Kings' },
      { id: 'r1m2', team1: 'Royal Strikers', team2: 'Phoenix Blasters' },
      { id: 'r1m3', team1: 'Dhaka Dynamites', team2: 'Sylhet Strikers' },
      { id: 'r1m4', team1: 'Comilla Victorians', team2: 'Khulna Tigers' },
    ],
    round2: [
      { id: 'r2m1', team1: 'TBD', team2: 'TBD' },
      { id: 'r2m2', team1: 'TBD', team2: 'TBD' },
    ],
    round3: [
      { id: 'r3m1', team1: 'TBD', team2: 'TBD' },
    ],
  });

  const handleSelectWinner = (roundKey: keyof BracketData, matchIndex: number, team: string) => {
    if (team === 'TBD') return;

    const newBracket = { ...bracket };
    newBracket[roundKey][matchIndex].winner = team;

    // Advance to next round logic
    if (roundKey === 'round1') {
      const nextMatchIdx = Math.floor(matchIndex / 2);
      const isTeam1 = matchIndex % 2 === 0;
      if (isTeam1) {
        newBracket.round2[nextMatchIdx].team1 = team;
      } else {
        newBracket.round2[nextMatchIdx].team2 = team;
      }
      // Reset winner of next round if it was previously set
      newBracket.round2[nextMatchIdx].winner = undefined;
      newBracket.round3[0].winner = undefined;
      newBracket.round3[0].team1 = 'TBD';
      newBracket.round3[0].team2 = 'TBD';
    } else if (roundKey === 'round2') {
      const isTeam1 = matchIndex === 0;
      if (isTeam1) {
        newBracket.round3[0].team1 = team;
      } else {
        newBracket.round3[0].team2 = team;
      }
      newBracket.round3[0].winner = undefined;
    }

    setBracket(newBracket);
  };

  const renderMatch = (roundKey: keyof BracketData, match: Match, index: number, isFinal: boolean = false) => (
    <div key={match.id} className="relative py-3 sm:py-6 z-10">
      <div className={`rounded-2xl shadow-lg border overflow-hidden w-44 transition-all duration-300 ${isFinal ? 'bg-amber-50 border-amber-300' : 'bg-[#f0f7ff]/90 border-[#cfe0f5] backdrop-blur-sm'}`}>
        <div 
          onClick={() => handleSelectWinner(roundKey, index, match.team1)}
          className={`px-4 py-3 text-xs sm:text-sm font-black border-b border-[#cfe0f5] flex justify-between items-center transition-all cursor-pointer h-12 ${
            match.winner === match.team1 
            ? 'bg-gradient-to-r from-emerald-700 to-teal-700 text-white shadow-inner border-b-transparent' 
            : match.team1 === 'TBD' ? 'bg-white/50 text-slate-500' : 'text-slate-700 hover:bg-blue-50 hover:text-slate-900'
          }`}
        >
          <span className="truncate pr-2">{match.team1}</span>
          {match.winner === match.team1 && <span className="drop-shadow-md">✔️</span>}
        </div>
        <div 
          onClick={() => handleSelectWinner(roundKey, index, match.team2)}
          className={`px-4 py-3 text-xs sm:text-sm font-black flex justify-between items-center transition-all cursor-pointer h-12 ${
            match.winner === match.team2 
            ? 'bg-gradient-to-r from-emerald-700 to-teal-700 text-white shadow-inner' 
            : match.team2 === 'TBD' ? 'bg-white/50 text-slate-500' : 'text-slate-700 hover:bg-blue-50 hover:text-slate-900'
          }`}
        >
          <span className="truncate pr-2">{match.team2}</span>
          {match.winner === match.team2 && <span className="drop-shadow-md">✔️</span>}
        </div>
      </div>
      
      {/* Connectors for Non-Final rounds */}
      {!isFinal && (
        <div className={`absolute -right-8 top-1/2 -translate-y-1/2 w-8 border-t-2 ${match.winner ? 'border-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]' : 'border-[#cfe0f5]'}`}></div>
      )}
    </div>
  );

  const eventStartMs = event?.date ? new Date(event.date).getTime() : 0;
  if (eventLoaded && !eventLoadFailed && (!event || event.status === 'completed')) {
    return (
      <GameClosedPage
        icon="🏏"
        name="Cricket Tournament"
        pill={event ? 'Completed' : 'Closed'}
        tone={event ? 'completed' : 'closed'}
        meta={event
          ? <>{event.title || 'Tournament'}<br />This tournament is completed.{eventStartMs ? ` Match time was ${formatDhakaDateTime(eventStartMs)}.` : ''}</>
          : <>No cricket tournament is scheduled right now. Staff will announce the next tournament here.</>}
        actionLabel="Back to Apps"
        actionTo="/apps"
      />
    );
  }

  return (
    <div className="min-h-screen bg-transparent pb-4 sm:pb-32 overflow-x-hidden">
      <header className="relative bg-[#f0f7ff]/80 backdrop-blur-xl border-b border-[#cfe0f5] p-4 sm:p-6 pt-6 pb-16 sm:pt-12 sm:pb-24 rounded-b-[4rem] shadow-xl overflow-hidden shrink-0">
        <div className="absolute top-0 left-0 p-32 bg-blue-600/10 rounded-full blur-3xl -ml-16 -mt-16 pointer-events-none" />
        <div className="absolute bottom-0 right-0 p-24 bg-blue-500/10 rounded-full blur-2xl -mr-16 pointer-events-none" />
        
            <div className="relative z-10 flex items-center justify-between flex-wrap gap-3">
           <div className="flex flex-wrap items-center gap-4">
             <button onClick={() => navigate(-1)} className="p-3 bg-blue-50 rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-100 transition-colors">
                <svg className="w-6 h-6 text-slate-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
             </button>
             <div>
               <h2 className="text-xl sm:text-2xl font-black italic tracking-tighter uppercase text-[#1e3a8a]">Tournaments</h2>
               <p className="text-sm font-black uppercase tracking-widest text-slate-500">Competitive Arena</p>
             </div>
           </div>
           <div className="text-3xl drop-shadow-[0_0_15px_rgba(37, 99, 235,0.4)]">🏆</div>
        </div>
      </header>

      <div className="px-5 -mt-6 flex flex-col gap-6 mb-6 sm:mb-24 relative z-10 max-w-lg mx-auto">
        {event?.status === 'upcoming' && eventStartMs > now && (
          <GameClosedCard
            icon="🏏"
            name={event.title || 'Cricket Tournament'}
            pill="Upcoming"
            tone="waiting"
            meta={<>Starts {formatDhakaDateTime(eventStartMs)}<br />{(event.participants || []).length}{event.maxParticipants ? ` / ${event.maxParticipants}` : ''} teams registered</>}
            countdownLabel="Starts in"
            countdown={formatCountdownMs(eventStartMs - now)}
            actionLabel="Register / View Entry"
            onAction={() => setTab('overview')}
          />
        )}
        {/* Promo Card */}
        <div className="bg-gradient-to-br from-blue-700 to-blue-800 rounded-[3rem] p-4 sm:p-8 shadow-[0_0_30px_rgba(37, 99, 235,0.3)] text-center relative overflow-hidden border border-blue-500/30">
           <div className="absolute top-4 right-1/2 translate-x-1/2 flex flex-wrap items-center gap-2 bg-red-600/80 backdrop-blur-md px-4 py-1.5 rounded-full text-sm font-black uppercase tracking-widest border border-red-400/50 shadow-[0_0_15px_rgba(220,38,38,0.5)]">
              <span className="w-2 h-2 bg-white rounded-full animate-pulse shadow-[0_0_10px_rgba(37, 99, 235,0.8)]"></span>
              {event ? `Starts ${new Date(event.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Season 1'}
           </div>
           <div className="absolute -left-10 -bottom-10 w-40 h-40 bg-blue-100 rounded-full blur-2xl pointer-events-none" />
           <div className="absolute -right-10 -top-10 w-40 h-40 bg-blue-100 rounded-full blur-2xl pointer-events-none" />
           
           <div className="mt-6 relative z-10">
              <h3 className="text-xl sm:text-2xl font-black mb-2 flex flex-col items-center justify-center gap-2 uppercase italic leading-tight text-white drop-shadow-md">
                 <span>🏏 {event ? event.title : 'Super Over League'}</span>
                 <span className="text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.5)] text-lg">SEASON 1</span>
              </h3>
              <p className="text-xs sm:text-sm text-blue-100 font-medium leading-relaxed max-w-[240px] mx-auto mt-4 px-4 bg-black/20 rounded-2xl py-3 border border-[#cfe0f5] backdrop-blur-sm">
                 {/* Wallet audit E23: no prize-pool text — entry fees
                     accumulate server-side but no payout exists, so no
                     prize is promised here either. */}
                 {event ? (event.description || 'Tap on a team to advance them through the bracket. Experience the journey to glory!') : 'Tap on a team to advance them through the bracket. Experience the journey to glory!'}
              </p>
              {event && (
                <p className="text-xs sm:text-sm text-blue-100 font-bold mt-3">
                  👥 {(event.participants || []).length}{event.maxParticipants ? ` / ${event.maxParticipants}` : ''} teams registered
                  {event.date ? ` · 🗓️ ${new Date(event.date).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} BDT` : ''}
                </p>
              )}
           </div>
        </div>

        {/* Tabs */}
        <div className="bg-white/80 backdrop-blur-xl p-2 rounded-[2rem] shadow-xl border border-[#cfe0f5] grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 sm:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 gap-2">
           {(['overview', 'schedule', 'standings', 'bracket'] as const).map((t) => (
             <button
               key={t}
               onClick={() => setTab(t)}
               className={`py-3 rounded-[1.5rem] text-sm font-black transition-all uppercase tracking-widest ${
                 tab === t 
                    ? 'bg-gradient-to-r from-blue-600 to-blue-600 text-white shadow-[0_0_15px_rgba(37, 99, 235,0.4)] border border-blue-500/50' 
                    : 'text-slate-500 hover:bg-blue-50 hover:text-slate-700'
               }`}
             >
               {t}
             </button>
           ))}
        </div>

        {/* Bracket Content */}
        {tab === 'bracket' && (
          <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-6 pt-10 shadow-xl border border-[#cfe0f5] overflow-x-auto no-scrollbar relative min-h-[320px] sm:min-h-[600px]">
             <div className="flex flex-wrap items-center gap-3 text-blue-600 font-black text-xs sm:text-sm uppercase tracking-[0.2em] mb-12 bg-blue-50 w-fit px-5 py-2 rounded-full border border-blue-500/20 shadow-[0_0_15px_rgba(37, 99, 235,0.15)]">
                <span className="text-xl">📊</span> Knockout Stage
             </div>

             <div className="flex flex-wrap gap-12 min-w-[700px] py-4 relative">
                {/* Round 1: Quarter Finals */}
                <div className="flex flex-col justify-between gap-4 relative">
                   <p className="text-sm font-black text-blue-600 uppercase tracking-[0.2em] text-center mb-6 bg-white py-2 rounded-full border border-blue-500/20 shadow-inner">Quarter Finals</p>
                   <div className="flex flex-col gap-4 sm:gap-8">
                    {bracket.round1.map((m, i) => (
                      <div key={m.id} className="relative">
                        {renderMatch('round1', m, i)}
                        {/* Bracket tree lines */}
                        {i % 2 === 0 ? (
                          <div className="absolute -right-8 top-1/2 w-8 h-12 border-r-2 border-t-2 border-[#cfe0f5] rounded-tr-xl"></div>
                        ) : (
                          <div className="absolute -right-8 bottom-1/2 w-8 h-12 border-r-2 border-b-2 border-[#cfe0f5] rounded-br-xl"></div>
                        )}
                      </div>
                    ))}
                   </div>
                </div>

                {/* Round 2: Semi Finals */}
                <div className="flex flex-col justify-around relative">
                   <p className="text-sm font-black text-blue-600 uppercase tracking-[0.2em] text-center mb-6 bg-white py-2 rounded-full border border-blue-500/20 shadow-inner">Semi Finals</p>
                   <div className="flex flex-col justify-around h-full gap-24">
                    {bracket.round2.map((m, i) => (
                      <div key={m.id} className="relative">
                        <div className="absolute -left-4 top-1/2 -translate-y-1/2 w-4 border-t-2 border-[#cfe0f5]"></div>
                        {renderMatch('round2', m, i)}
                        {/* Bracket tree lines */}
                        {i === 0 ? (
                          <div className="absolute -right-8 top-1/2 w-8 h-24 border-r-2 border-t-2 border-[#cfe0f5] rounded-tr-2xl"></div>
                        ) : (
                          <div className="absolute -right-8 bottom-1/2 w-8 h-24 border-r-2 border-b-2 border-[#cfe0f5] rounded-br-2xl"></div>
                        )}
                      </div>
                    ))}
                   </div>
                </div>

                {/* Round 3: Finals */}
                <div className="flex flex-col justify-center relative">
                   <p className="text-sm font-black text-amber-700 uppercase tracking-[0.2em] text-center mb-6 bg-amber-50 py-2 rounded-full border border-amber-300 shadow-[0_0_15px_rgba(245,158,11,0.2)]">Grand Finale</p>
                   <div className="flex flex-col justify-center h-full">
                    {bracket.round3.map((m, i) => (
                      <div key={m.id} className="relative">
                        <div className="absolute -left-4 top-1/2 -translate-y-1/2 w-4 border-t-2 border-[#cfe0f5]"></div>
                        
                        {/* Winner Spotlight Decoration */}
                        {m.winner && (
                          <div className="absolute -top-24 left-1/2 -translate-x-1/2 flex flex-col items-center animate-bounce z-20">
                             <div className="w-16 h-16 bg-gradient-to-br from-amber-300 to-amber-600 rounded-full flex items-center justify-center text-4xl shadow-[0_0_30px_rgba(245,158,11,0.6)] border-4 border-[#ffffff]">🏆</div>
                             <span className="text-sm font-black text-amber-700 uppercase mt-3 tracking-[0.2em] bg-white px-4 py-1.5 rounded-full border border-amber-300 shadow-lg">Season Champion</span>
                          </div>
                        )}
                        
                        {renderMatch('round3', m, i, true)}
                        
                        {/* Winner label inside match card if applicable */}
                        {m.winner && (
                          <div className="absolute -bottom-12 left-0 right-0 text-center">
                             <p className="text-xs sm:text-sm font-black text-amber-700 uppercase tracking-widest drop-shadow-md">{m.winner} Wins!</p>
                          </div>
                        )}
                      </div>
                    ))}
                   </div>
                </div>
             </div>
             
             <div className="mt-20 p-4 sm:p-6 bg-white rounded-[2rem] border border-[#cfe0f5] flex flex-wrap items-center gap-5 shadow-inner">
               <div className="w-12 h-12 shrink-0 rounded-2xl bg-blue-100 border border-[#cfe0f5] flex items-center justify-center text-2xl ">💡</div>
               <p className="text-xs sm:text-sm text-slate-500 font-medium leading-relaxed italic pr-2">
                 Click on a participating team to declare them the winner of their current match. 
                 The bracket will automatically update and advance the winner to the next round.
               </p>
             </div>
          </div>
        )}

        {/* Other Tabs content */}
        {tab === 'schedule' && (
          <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 shadow-xl border border-[#cfe0f5] space-y-3 sm:space-y-6">
             <div className="flex flex-wrap items-center gap-3 text-blue-600 font-black text-xs sm:text-sm uppercase tracking-[0.2em] mb-6 bg-blue-50 w-fit px-5 py-2 rounded-full border border-blue-500/20 shadow-[0_0_15px_rgba(37, 99, 235,0.15)]">
                <span className="text-xl">📅</span> Full Schedule
             </div>
             {/* FIX-15: real matches from GET /matches (admin-created from the
                 Tournament Dashboard). The old tab showed three fake
                 "TBD vs TBD" rows with invented dates. */}
             {/* AUDIT-D: live Cricket PvP matches from the same
                 /api/cricket-multiplayer source the PvP page uses. */}
             {livePvp.length > 0 && (
               <div className="space-y-3">
                 <p className="text-sm font-black text-emerald-600 uppercase tracking-widest flex flex-wrap items-center gap-2">
                   <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" /> Live Now — Cricket PvP
                 </p>
                 {livePvp.map((m: any) => (
                   <div key={m.id} onClick={() => navigate('/cricket-multiplayer')} className="bg-[#f0f7ff]/80 p-5 rounded-[2rem] border border-emerald-500/30 shadow-inner flex items-center justify-between group hover:border-emerald-500/60 transition-colors cursor-pointer">
                     <div>
                       <p className="text-sm font-black text-emerald-600 uppercase tracking-widest mb-1">{m.status === 'active' ? '🔴 LIVE' : 'WAITING'}</p>
                       <p className="text-sm font-black text-slate-900 italic tracking-tight">{m.player1?.name || 'Player 1'} vs {m.player2?.name || 'Waiting for opponent…'}</p>
                       <p className="text-sm text-slate-500 font-bold mt-2 uppercase tracking-widest">
                         {m.player1 ? `${m.player1.runs ?? 0}/${m.player1.wickets ?? 0}` : '—'} — {m.player2 ? `${m.player2.runs ?? 0}/${m.player2.wickets ?? 0}` : '—'}
                         {m.innings ? ` • Innings ${m.innings}` : ''}
                       </p>
                     </div>
                     <div className="bg-emerald-600 px-4 py-2 rounded-2xl text-sm font-black text-white uppercase tracking-[0.2em] shadow-sm shrink-0">Open →</div>
                   </div>
                 ))}
               </div>
             )}
             {matches.length === 0 && livePvp.length === 0 ? (
               <div className="text-center py-6 sm:py-10">
                 <p className="text-4xl mb-3">📅</p>
                 <p className="text-sm font-black text-slate-900">No matches scheduled yet</p>
                 <p className="text-sm text-slate-500 font-medium mt-1">Matches appear here once an admin creates them from the Tournament Dashboard.</p>
               </div>
             ) : (
               matches.slice(0, 10).map((m: any) => (
                 <div key={m.id} className="bg-[#f0f7ff]/80 p-5 rounded-[2rem] border border-[#cfe0f5] shadow-inner flex items-center justify-between group hover:border-blue-500/50 transition-colors">
                   <div>
                     <p className="text-sm font-black text-blue-600 uppercase tracking-widest mb-1">{m.status || 'WAITING'}</p>
                     <p className="text-sm font-black text-slate-900 italic tracking-tight">{m.battingTeam || m.batting_team_id || 'TBD'} vs {m.bowlingTeam || m.bowling_team_id || 'TBD'}</p>
                     <p className="text-sm text-slate-500 font-bold mt-2 uppercase tracking-widest flex flex-wrap items-center gap-1">
                        <span className="w-1.5 h-1.5 bg-slate-500 rounded-full inline-block"></span> {m.createdAt ? new Date(m.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'FriendsBD Arena'}
                     </p>
                   </div>
                   <div className="bg-blue-50 px-4 py-2 rounded-2xl text-sm font-black text-blue-700 border border-blue-500/20 uppercase tracking-[0.2em] shadow-sm">{m.status === 'LIVE' ? '🔴 Live' : m.status === 'COMPLETED' ? 'Done' : 'Upcoming'}</div>
                 </div>
               ))
             )}
          </div>
        )}

        {tab === 'overview' && (
          <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 shadow-xl border border-[#cfe0f5]">
             <div className="space-y-3 sm:space-y-6">
                <div className="flex flex-wrap items-center gap-4 mb-4 bg-[#f0f7ff]/80 p-5 rounded-[2rem] border border-[#cfe0f5]">
                   <div className="w-14 h-14 rounded-[1.5rem] bg-amber-500/10 border border-amber-500/30 text-amber-700 flex items-center justify-center text-3xl shadow-[0_0_20px_rgba(245,158,11,0.2)]">💰</div>
                   <div>
                      <h4 className="text-sm font-black text-slate-500 uppercase tracking-widest mb-1">Prize Pool</h4>
                      <p className="text-xl font-black text-amber-700 italic tracking-tighter">{event?.prize || '50,000 Coins'}</p>
                   </div>
                </div>
                <div className="p-4 sm:p-6 bg-blue-50 rounded-[2rem] border border-[#cfe0f5] shadow-inner">
                   <h5 className="text-xs sm:text-sm font-black text-blue-600 uppercase mb-4 tracking-[0.2em] flex flex-wrap items-center gap-3">
                     <span className="text-xl">📜</span> Rules & Format
                   </h5>
                   <ul className="space-y-4 pl-1">
                      <li className="text-xs sm:text-sm font-medium text-slate-600 flex flex-wrap items-center gap-4">
                         <div className="w-6 h-6 rounded-full bg-blue-100 border border-[#cfe0f5] flex items-center justify-center text-xs sm:text-sm text-blue-700 ">1</div>
                         Single elimination knockout format
                      </li>
                      <li className="text-xs sm:text-sm font-medium text-slate-600 flex flex-wrap items-center gap-4">
                         <div className="w-6 h-6 rounded-full bg-blue-100 border border-[#cfe0f5] flex items-center justify-center text-xs sm:text-sm text-blue-700 ">2</div>
                         6 Over Super matches (Virtual)
                      </li>
                      <li className="text-xs sm:text-sm font-medium text-slate-600 flex flex-wrap items-center gap-4">
                         <div className="w-6 h-6 rounded-full bg-blue-100 border border-[#cfe0f5] flex items-center justify-center text-xs sm:text-sm text-blue-700 ">3</div>
                         Grand Finals on Sunday, Jan 28
                      </li>
                   </ul>
                </div>
                {/* FIX-15: real registration through the events API — the old
                    button had no onClick at all, so nobody could join. */}
                {regMsg && <p className="text-sm font-bold text-center text-slate-700 bg-white/80 rounded-2xl py-2 px-3">{regMsg}</p>}
                {event ? (
                  isRegistered ? (
                    <button disabled className="w-full bg-emerald-600 text-white font-black py-5 rounded-[2rem] shadow-[0_0_20px_rgba(16,185,129,0.3)] uppercase text-xs sm:text-sm tracking-[0.2em] border border-emerald-400/30">
                       ✅ You're Registered — See You On Match Day
                    </button>
                  ) : (
                    <button onClick={handleRegister} disabled={registering} className="w-full bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white font-black py-5 rounded-[2rem] shadow-[0_0_20px_rgba(37,99,235,0.3)] uppercase text-xs sm:text-sm tracking-[0.2em] hover:shadow-[0_0_30px_rgba(37,99,235,0.5)] transition-all border border-blue-400/30 disabled:opacity-60">
                       {registering ? 'Registering…' : 'Register My Team'}
                    </button>
                  )
                ) : (
                  <p className="text-sm font-bold text-center text-slate-500 bg-white/80 rounded-2xl py-3 px-3">No tournament is scheduled right now — check back soon.</p>
                )}

                {/* 47 site features: contract tournament entry + ticket.
                    Entry fee defaults to 50 golden, ticket to 50 golden;
                    both are charged server-side. Wallet audit E23: the
                    prize-pool display is REMOVED — entry fees accumulate
                    in Event.prizePool server-side but no winner-selection
                    or payout endpoint exists, so showing a pool promises
                    a prize that is never distributed. */}
                {event && (
                  <div className="bg-white/90 backdrop-blur-xl rounded-[2rem] p-5 shadow-lg border border-[#cfe0f5] space-y-3 mt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-700">
                      <span>🎟️ Entry fee: <span className="text-blue-600">{event.entryFeeGolden ?? 50} 🪙 golden</span></span>
                      <span>👥 {entrants.length} entered</span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <button onClick={handleEnter} disabled={enterBusy || entered}
                        className="flex-1 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white font-black py-3.5 rounded-2xl uppercase text-xs sm:text-sm tracking-widest disabled:opacity-60 min-h-[44px]">
                        {entered ? '✅ Entered' : enterBusy ? 'Entering…' : `Enter Tournament · ${event.entryFeeGolden ?? 50} 🪙`}
                      </button>
                      <button onClick={handleTicket} disabled={ticketBusy || hasTicket}
                        className="flex-1 bg-amber-500 text-white font-black py-3.5 rounded-2xl uppercase text-xs sm:text-sm tracking-widest hover:bg-amber-600 disabled:opacity-60 min-h-[44px]">
                        {hasTicket ? '🎟️ Ticket Booked' : ticketBusy ? 'Booking…' : `Get Ticket · ${event.ticketPriceGolden ?? 50} 🪙`}
                      </button>
                    </div>
                  </div>
                )}
             </div>
          </div>
        )}

        {tab === 'standings' && (
           <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 shadow-xl border border-[#cfe0f5]">
              <div className="flex items-center justify-between mb-4 sm:mb-8 px-2">
                 <h4 className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-[0.2em] flex flex-wrap items-center gap-3">
                    <span className="text-xl">🏆</span> Team Rankings
                 </h4>
                 <span className="text-sm font-black text-slate-600 bg-blue-100 px-4 py-1.5 rounded-full uppercase tracking-widest border border-[#cfe0f5] backdrop-blur-md flex flex-wrap items-center gap-1">
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]"></span>
                    Live
                 </span>
              </div>
              <div className="space-y-4">
                 {/* FIX-15: real registered teams from the tournament event.
                     The old tab showed four invented teams with invented
                     win/loss records. */}
                 {registeredNames.length === 0 ? (
                   <div className="text-center py-6 sm:py-10">
                     <p className="text-4xl mb-3">🏆</p>
                     <p className="text-sm font-black text-slate-900">No teams registered yet</p>
                     <p className="text-sm text-slate-500 font-medium mt-1">Be the first — register from the Overview tab.</p>
                   </div>
                 ) : (
                   registeredNames.map((name: string, idx: number) => (
                     <div key={idx} className="flex items-center justify-between p-5 bg-[#f0f7ff]/80 rounded-[2rem] border border-[#cfe0f5] shadow-inner hover:border-blue-500/30 transition-colors group">
                        <div className="flex flex-wrap items-center gap-4">
                           <div className={`w-10 h-10 rounded-2xl flex items-center justify-center text-xs sm:text-sm font-black shadow-lg ${
                              idx === 0 ? 'bg-gradient-to-br from-amber-400 to-orange-500 border border-amber-300 text-slate-900 shadow-[0_0_15px_rgba(245,158,11,0.4)]'
                              : 'bg-blue-100 border border-[#cfe0f5] text-slate-500'
                           }`}>
                             #{idx + 1}
                           </div>
                           <div>
                              <p className="text-sm font-black text-slate-900 italic tracking-tighter group-hover:text-blue-700 transition-colors">{name}</p>
                              <p className="text-sm text-slate-500 font-bold uppercase tracking-widest mt-1">Registered{isRegistered && session && (event.participants || [])[idx] === session.id ? ' • You' : ''}</p>
                           </div>
                        </div>
                        <div className="bg-blue-50 px-4 py-2 rounded-xl border border-[#cfe0f5] flex flex-col items-center">
                           <span className="text-[12px] font-black text-blue-700">IN</span>
                           <span className="text-[7px] font-black text-slate-500 uppercase tracking-widest">DRAW</span>
                        </div>
                     </div>
                   ))
                 )}
              </div>
           </div>
        )}
      </div>
    </div>
  );
};

export default Tournament;

