
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const MAX_OVERS = 10;
const MAX_WICKETS = 10;

type TeamScore = { runs: number; wickets: number; overs: number; balls: number };
type FeedItem = { runs: number | string; text: string; over: string };

const BATTERS: Record<string, string> = {
  team1: 'S. Hasan',
  team2: 'T. Iqbal',
};
const BOWLERS: Record<string, string> = {
  team1: 'M. Rahman',
  team2: 'R. Hossain',
};

const CricketMatch: React.FC = () => {
  const navigate = useNavigate();
  // AUDIT-D: this page used to keep score for ONE team only. Dhaka's
  // score lived in state, but Sylhet had no score at all — just a
  // hard-coded "Wait.." badge — and the commentary header was a static
  // "Updating..." label. There was no socket/poller to fix: the second
  // innings was never implemented. It is now: a full two-innings
  // simulation (10 overs a side) with a live commentary feed, so both
  // teams' scores render and update.
  const [team1, setTeam1] = useState<TeamScore>({ runs: 89, wickets: 5, overs: 5, balls: 0 });
  const [team2, setTeam2] = useState<TeamScore>({ runs: 0, wickets: 0, overs: 0, balls: 0 });
  const [innings, setInnings] = useState<1 | 2>(1);
  const [target, setTarget] = useState<number | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [isLive, setIsLive] = useState(true);
  const [lastUpdate, setLastUpdate] = useState<string>('');
  const [feed, setFeed] = useState<FeedItem[]>([
    { runs: 4, text: 'FOUR! S. Hasan pulls it away beautifully into the deep square leg boundary.', over: 'Over 5.2 • Ball 2' },
    { runs: 1, text: 'Single to mid-on, comfortably keeping the strike for the next ball.', over: 'Over 5.1 • Ball 1' },
  ]);

  const battingTeam = innings === 1 ? team1 : team2;
  const battingName = innings === 1 ? 'Dhaka Tigers' : 'Sylhet Strikers';

  // Simulate Live Match updates — one ball every 4 seconds.
  useEffect(() => {
    if (!isLive || result) return;

    const interval = setInterval(() => {
      const isWicket = Math.random() > 0.95;
      const runs = isWicket ? 0 : Math.floor(Math.random() * 5); // 0-4 runs

      const applyBall = (prev: TeamScore): TeamScore => {
        let newBalls = prev.balls + 1;
        let newOvers = prev.overs;
        if (newBalls >= 6) { newBalls = 0; newOvers += 1; }
        return {
          runs: prev.runs + runs,
          wickets: prev.wickets + (isWicket ? 1 : 0),
          overs: newOvers,
          balls: newBalls,
        };
      };

      // The label uses the CURRENT over/ball before this ball is bowled.
      const overLabel = `Over ${battingTeam.overs}.${battingTeam.balls + 1} • Ball ${battingTeam.balls + 1}`;
      const text = isWicket
        ? `WICKET! ${BATTERS[innings === 1 ? 'team1' : 'team2']} departs — a big breakthrough.`
        : runs === 4
          ? `FOUR! ${BATTERS[innings === 1 ? 'team1' : 'team2']} finds the boundary with a crisp shot.`
          : runs === 0
            ? 'Dot ball — good pressure from the bowler.'
            : `${runs} run${runs > 1 ? 's' : ''} — worked away into the gap.`;
      setFeed(prev => [{ runs: isWicket ? 'W' : runs, text, over: overLabel }, ...prev].slice(0, 4));
      setLastUpdate(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

      if (innings === 1) {
        const next = applyBall(team1);
        setTeam1(next);
        const inningsOver = next.wickets >= MAX_WICKETS || next.overs >= MAX_OVERS;
        if (inningsOver) {
          const t = next.runs + 1;
          setTarget(t);
          setInnings(2);
          setFeed(prev => [{ runs: '—', text: `Innings break — Dhaka Tigers post ${next.runs}/${next.wickets}. Sylhet Strikers need ${t} to win.`, over: 'Innings break' }, ...prev].slice(0, 4));
        }
      } else {
        const next = applyBall(team2);
        setTeam2(next);
        if (target !== null && next.runs >= target) {
          setResult(`Sylhet Strikers win by ${MAX_WICKETS - next.wickets} wickets`);
        } else if (next.wickets >= MAX_WICKETS || next.overs >= MAX_OVERS) {
          setResult(
            next.runs === (target !== null ? target - 1 : -1)
              ? 'Match tied!'
              : `Dhaka Tigers win by ${(target ?? 0) - 1 - next.runs} runs`
          );
        }
      }
    }, 4000); // Update every 4 seconds

    return () => clearInterval(interval);
  }, [isLive, result, innings, team1, team2, target, battingTeam]);

  return (
    <div className="min-h-screen bg-transparent pb-32 overflow-x-hidden">
      <header className="relative bg-[#f0f7ff]/80 backdrop-blur-xl border-b border-[#cfe0f5] p-4 sm:p-6 pt-12 pb-24 rounded-b-[4rem] shadow-xl overflow-hidden shrink-0">
         <div className="absolute top-0 left-0 p-32 bg-indigo-600/10 rounded-full blur-3xl -ml-16 -mt-16 pointer-events-none" />
         <div className="absolute bottom-0 right-0 p-24 bg-emerald-500/10 rounded-full blur-2xl -mr-16 pointer-events-none" />
         
          <div className="relative z-10 flex items-center justify-between flex-wrap gap-3">
           <div className="flex flex-wrap items-center gap-4">
             <button onClick={() => navigate(-1)} className="p-3 bg-blue-50 rounded-2xl active:scale-90 border border-[#cfe0f5] hover:bg-blue-100 transition-colors">
                <svg className="w-6 h-6 text-slate-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
             </button>
             <div>
               <h2 className="text-2xl font-black italic tracking-tighter uppercase text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-400 drop-shadow-[0_0_10px_rgba(52,211,153,0.3)]">Live Match</h2>
               <p className="text-sm font-black uppercase tracking-widest text-slate-400">Dhaka Tigers vs Sylhet</p>
             </div>
           </div>
           <div className="flex flex-wrap items-center gap-2 bg-rose-600/80 backdrop-blur-md px-4 py-1.5 rounded-full text-sm font-black uppercase tracking-widest border border-rose-400/50 shadow-[0_0_15px_rgba(225,29,72,0.5)] animate-pulse">
              <span className="w-2 h-2 bg-white rounded-full shadow-[0_0_10px_rgba(37, 99, 235,0.8)]"></span>
              Live
           </div>
         </div>
      </header>

      <div className="px-5 -mt-16 flex flex-col gap-6 mb-24 relative z-10 max-w-lg mx-auto">
        {/* Dynamic Match Score Card */}
        <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 shadow-2xl border border-[#cfe0f5] relative overflow-hidden">
           <div className="absolute -top-10 -right-10 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
           <div className="absolute -bottom-10 -left-10 w-48 h-48 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
           
           <div className="flex justify-between items-center mb-10 relative z-10">
              <div className="flex flex-col items-center">
                 <div className="relative group">
                    <img src="https://picsum.photos/seed/p1/100" className="w-16 h-16 rounded-[1.5rem] shadow-[0_0_20px_rgba(37, 99, 235,0.1)] border-2 border-slate-300 group-hover:scale-110 transition-transform" alt="" />
                    <span className="absolute -bottom-1 -right-1 w-4 h-4 bg-emerald-500 border-2 border-[#ffffff] rounded-full shadow-[0_0_10px_rgba(16,185,129,0.5)]"></span>
                 </div>
                 <p className="text-xs sm:text-sm font-black text-slate-900 mt-3 uppercase tracking-tighter drop-shadow-md">DHAKA TIGERS</p>
                 <span className="text-sm font-black text-slate-900 mt-2">{team1.runs}/{team1.wickets}</span>
                 <span className="text-xs text-slate-500 font-bold mt-1">({team1.overs}.{team1.balls} ov)</span>
                 {innings === 1 && !result ? (
                   <span className="text-sm bg-emerald-900/40 text-emerald-600 px-3 py-1 rounded-full font-black mt-2 uppercase border border-emerald-500/30">Batting</span>
                 ) : (
                   <span className="text-sm text-slate-500 font-black mt-2 uppercase tracking-widest border border-[#cfe0f5] px-3 py-1 rounded-full bg-blue-50">{result ? 'Innings over' : 'Bowling'}</span>
                 )}
              </div>

              <div className="text-center px-4">
                 <div className="bg-[#f0f7ff]/90 px-3 sm:px-6 py-4 rounded-[2rem] shadow-inner border border-[#cfe0f5] mb-3 relative overflow-hidden">
                    <div className="absolute inset-0 bg-gradient-to-b from-white/5 to-transparent pointer-events-none" />
                    <p className="text-xs sm:text-sm uppercase font-black tracking-[0.3em] text-slate-500 mb-1">SCORE</p>
                    <p className="text-4xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-white to-slate-300 transition-all drop-shadow-[0_0_10px_rgba(37, 99, 235,0.2)]">
                      {battingTeam.runs}<span className="text-slate-600 mx-1 text-2xl font-light">/</span><span className="text-rose-600">{battingTeam.wickets}</span>
                    </p>
                    <p className="text-xs font-black text-slate-500 uppercase tracking-widest mt-1">{battingName} batting</p>
                 </div>
                 <p className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-widest bg-indigo-900/20 py-1.5 rounded-full border border-indigo-500/20">
                    OVERS {battingTeam.overs}.{battingTeam.balls}
                 </p>
                 {target !== null && (
                   <p className="text-xs sm:text-sm font-black text-amber-600 uppercase tracking-widest mt-2">
                     {result ? result : innings === 2 ? `Need ${target - team2.runs} off ${(MAX_OVERS - team2.overs) * 6 - team2.balls} balls` : `Target ${target}`}
                   </p>
                 )}
              </div>

              <div className="flex flex-col items-center">
                 <div className="relative group">
                    <img src="https://picsum.photos/seed/p2/100" className="w-16 h-16 rounded-[1.5rem] shadow-[0_0_20px_rgba(0,0,0,0.5)] border-2 border-[#cfe0f5] group-hover:scale-110 transition-transform" alt="" />
                 </div>
                 <p className="text-xs sm:text-sm font-black text-slate-900 mt-3 uppercase tracking-tighter drop-shadow-md">SYLHET STRIKERS</p>
                 {/* AUDIT-D: Sylhet used to be a hard-coded "Wait.." badge
                     with no score at all. It now renders its live score
                     once its innings starts; before that it honestly says
                     "Yet to bat" instead of a stuck "Wait..". */}
                 <span className="text-sm font-black text-slate-900 mt-2">{team2.runs}/{team2.wickets}</span>
                 <span className="text-xs text-slate-500 font-bold mt-1">({team2.overs}.{team2.balls} ov)</span>
                 {innings === 2 && !result ? (
                   <span className="text-sm bg-emerald-900/40 text-emerald-600 px-3 py-1 rounded-full font-black mt-2 uppercase border border-emerald-500/30">Batting</span>
                 ) : result ? (
                   <span className="text-sm text-slate-500 font-black mt-2 uppercase tracking-widest border border-[#cfe0f5] px-3 py-1 rounded-full bg-blue-50">Innings over</span>
                 ) : (
                   <span className="text-sm text-slate-500 font-black mt-2 uppercase tracking-widest border border-[#cfe0f5] px-3 py-1 rounded-full bg-blue-50">Yet to bat</span>
                 )}
              </div>
           </div>

           {result && (
             <p className="text-center text-sm font-black text-emerald-600 uppercase tracking-widest bg-emerald-900/20 py-2 rounded-full border border-emerald-500/30 mb-6 relative z-10">🏆 {result}</p>
           )}

           <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 relative z-10">
             <div className="bg-[#f0f7ff]/60 p-5 rounded-[2rem] border border-[#cfe0f5] shadow-inner hover:border-emerald-500/30 transition-colors">
                <p className="text-sm font-black text-slate-500 uppercase tracking-[0.2em] mb-1">Current Batter</p>
                <p className="text-sm font-black text-slate-900 italic tracking-tight">{BATTERS[innings === 1 ? 'team1' : 'team2']} <span className="text-emerald-600">({battingName})</span></p>
             </div>
             <div className="bg-[#f0f7ff]/60 p-5 rounded-[2rem] border border-[#cfe0f5] shadow-inner hover:border-indigo-500/30 transition-colors">
                <p className="text-sm font-black text-slate-500 uppercase tracking-[0.2em] mb-1">Current Bowler</p>
                <p className="text-sm font-black text-slate-900 italic tracking-tight">{BOWLERS[innings === 1 ? 'team2' : 'team1']} <span className="text-blue-600">({innings === 1 ? 'Sylhet Strikers' : 'Dhaka Tigers'})</span></p>
             </div>
           </div>
        </div>

        {/* Live Match Feed Simulation */}
        <div className="bg-white/80 backdrop-blur-xl rounded-[3rem] p-4 sm:p-8 shadow-xl border border-[#cfe0f5]">
           <div className="flex items-center justify-between mb-8">
              <h3 className="text-xs sm:text-sm font-black text-blue-600 uppercase tracking-[0.2em] flex flex-wrap items-center gap-3">
                <span className="text-xl">📢</span> Live Commentary
              </h3>
              {/* AUDIT-D: the old badge was the static text "Updating..."
                  that never changed. It now shows the time of the last
                  ball, so it visibly moves every 4 seconds while live. */}
              <span className="text-sm font-black text-slate-400 bg-blue-50 px-3 py-1.5 rounded-full border border-[#cfe0f5] uppercase tracking-widest">
                {result ? 'Match over' : lastUpdate ? `Live • ${lastUpdate}` : 'Live'}
              </span>
           </div>

           <div className="space-y-4">
              {feed.map((item, i) => (
                <div key={`${item.over}-${i}`} className={`flex flex-wrap gap-4 items-start p-4 rounded-[2rem] border shadow-inner group transition-all ${i === 0 ? 'bg-indigo-900/20 border-indigo-500/30 hover:bg-indigo-900/30' : 'bg-[#f0f7ff]/60 border-[#cfe0f5] hover:bg-blue-50'}`}>
                   <div className={`w-10 h-10 shrink-0 rounded-2xl flex items-center justify-center text-white text-xs sm:text-sm font-black shadow-[0_0_15px_rgba(99,102,241,0.4)] border group-hover:scale-110 transition-transform ${i === 0 ? 'bg-gradient-to-br from-indigo-500 to-blue-600 border-indigo-400' : 'bg-slate-100 !text-slate-600 border-slate-300'}`}>{item.runs}</div>
                   <div>
                      <p className={`text-sm font-bold leading-relaxed ${i === 0 ? 'text-slate-700' : 'text-slate-400 group-hover:text-slate-600 transition-colors'}`}>{item.text}</p>
                      <p className={`text-sm mt-2 uppercase font-black tracking-widest ${i === 0 ? 'text-blue-700 opacity-80' : 'text-slate-500'}`}>{item.over}</p>
                   </div>
                </div>
              ))}
           </div>
        </div>

        {/* Refresh / Join Button */}
        <button 
          onClick={() => navigate('/chat')}
          className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-black py-5 rounded-[2rem] shadow-[0_0_20px_rgba(16,185,129,0.3)] flex flex-wrap items-center justify-center gap-3 transition-all hover:shadow-[0_0_30px_rgba(16,185,129,0.5)] active:scale-95 uppercase tracking-[0.2em] text-xs sm:text-sm border border-emerald-400/50"
        >
           <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"/></svg>
           Join Live Match Chat
        </button>

        <p className="text-center text-sm text-slate-500 font-black uppercase tracking-[0.2em] mt-4 flex flex-wrap items-center justify-center gap-2">
          <span>Data Stream: <span className="text-emerald-600 drop-shadow-[0_0_5px_rgba(52,211,153,0.5)]">Optimized</span></span>
          <span className="w-1 h-1 bg-slate-600 rounded-full"></span>
          <span>Latency: <span className="text-emerald-600 drop-shadow-[0_0_5px_rgba(52,211,153,0.5)]">24ms</span></span>
        </p>
      </div>
    </div>
  );
};

export default CricketMatch;

