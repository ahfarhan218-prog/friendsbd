import React, { useState, useEffect, useMemo } from 'react';
import { COMMENTARY_MATRIX } from '../utils/commentary';
import { GameClosedPage } from '../components/GameClosedCard';

// Cricket2 — honest LOCAL host tool (Apps partial fixes, Group D).
// This is a device-only score/BBCode helper for the match host: state
// lives in this browser's localStorage under a PER-USER key, it is not
// saved on the server, not shared with other members, and not synced
// between devices. Defaults are blank — no sample teams/names — and the
// generated BBCode carries no third-party branding.

interface MatchSetup {
  matchNo: string;
  venue: string;
  homeTeam: string;
  homeCaptain: string;
  homeOwner: string;
  awayTeam: string;
  awayCaptain: string;
  awayOwner: string;
  battingFirst: string;
  bowlingFirst: string;
  team1Batters: string[];
  team1Bowlers: string[];
  team2Batters: string[];
  team2Bowlers: string[];
  backupPlayer: string;
  backupPlayer2: string;
}

interface GameState {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  balls: number;
  target: number | null;
  firstInningsRuns: number | null;
  firstInningsWickets: number | null;
  batterName: string;
  batterRuns: number;
  bowlerName: string;
  bowlerRuns: number;
  bowlerBalls: number;
  bbcode: string;
  latestCommentary: string;
  finished: boolean;
  result: string;
}

// Six listed batters per innings — the innings is all out at 6 wickets.
const MAX_WICKETS = 6;
const blankSix = () => ['', '', '', '', '', ''];

const BLANK_SETUP: MatchSetup = {
  matchNo: '', venue: '', homeTeam: '', homeCaptain: '', homeOwner: '',
  awayTeam: '', awayCaptain: '', awayOwner: '',
  battingFirst: '', bowlingFirst: '',
  team1Batters: blankSix(), team1Bowlers: blankSix(),
  team2Batters: blankSix(), team2Bowlers: blankSix(),
  backupPlayer: '', backupPlayer2: '',
};

const BLANK_GAME: GameState = {
  innings: 1, runs: 0, wickets: 0, balls: 0, target: null,
  firstInningsRuns: null, firstInningsWickets: null,
  batterName: '', batterRuns: 0, bowlerName: '', bowlerRuns: 0, bowlerBalls: 0,
  bbcode: '', latestCommentary: '', finished: false, result: '',
};

const Cricket2: React.FC = () => {
  const [phase, setPhase] = useState<'setup' | 'playing'>('setup');
  const [setup, setSetup] = useState<MatchSetup>(BLANK_SETUP);
  const [gameState, setGameState] = useState<GameState>(BLANK_GAME);

  // Per-user storage key: two members sharing one browser never see each
  // other's half-finished match. The old shared 'cricket2_state' key is
  // deliberately not migrated (it held sample/shared state).
  const storageKey = useMemo(() => {
    try {
      const id = JSON.parse(localStorage.getItem('user_session') || '{}').id;
      return `cricket2_state_${id || 'guest'}`;
    } catch {
      return 'cricket2_state_guest';
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.setup) setSetup({ ...BLANK_SETUP, ...parsed.setup });
        if (parsed.gameState) setGameState({ ...BLANK_GAME, ...parsed.gameState });
        if (parsed.phase === 'playing' || parsed.phase === 'setup') setPhase(parsed.phase);
      } catch (e) {}
    }
  }, [storageKey]);

  const saveState = (newState: Partial<{ setup: MatchSetup; gameState: GameState; phase: string }>) => {
    const combined = { setup, gameState, phase, ...newState };
    try { localStorage.setItem(storageKey, JSON.stringify(combined)); } catch (e) {}
  };

  const newMatch = () => {
    if (!window.confirm('Start a new match? This clears the current setup and score saved on this device.')) return;
    setSetup(BLANK_SETUP);
    setGameState(BLANK_GAME);
    setPhase('setup');
    try {
      localStorage.setItem(storageKey, JSON.stringify({ setup: BLANK_SETUP, gameState: BLANK_GAME, phase: 'setup' }));
    } catch (e) {}
  };

  const startMatch = () => {
    if (gameState.balls > 0 && !window.confirm('Restart the match from 0/0 with this setup?')) return;
    const fresh: GameState = {
      ...BLANK_GAME,
      batterName: setup.team1Batters[0] || '',
      bowlerName: setup.team1Bowlers[0] || '',
    };
    setGameState(fresh);
    setPhase('playing');
    saveState({ phase: 'playing', gameState: fresh });
  };

  const handleSetupChange = (key: keyof MatchSetup, value: string) => {
    const newSetup = { ...setup, [key]: value };
    setSetup(newSetup);
    saveState({ setup: newSetup });
  };

  const handleArrayChange = (arrayKey: keyof MatchSetup, index: number, value: string) => {
    const arr = [...(setup[arrayKey] as string[])];
    arr[index] = value;
    const newSetup = { ...setup, [arrayKey]: arr };
    setSetup(newSetup);
    saveState({ setup: newSetup });
  };

  // Every in-match edit (batter/bowler name, BBCode text) persists too.
  const updateGame = (patch: Partial<GameState>) => {
    const next = { ...gameState, ...patch };
    setGameState(next);
    saveState({ gameState: next });
  };

  const getCommentary = (runs: number, isOut: boolean) => {
    const matrix = isOut ? COMMENTARY_MATRIX.out : COMMENTARY_MATRIX.notOut;
    const buckets = Object.keys(matrix).map(Number).sort((a, b) => a - b);
    let selectedBucket = 0;
    for (const b of buckets) {
      if (runs >= b) selectedBucket = b;
    }
    const comments = matrix[selectedBucket.toString() as keyof typeof matrix];
    if (!comments || comments.length === 0) return 'দুর্দান্ত খেলা চলছে!';
    return comments[Math.floor(Math.random() * comments.length)];
  };

  const formatOvers = (totalBalls: number) => `${Math.floor(totalBalls / 6)}.${totalBalls % 6}`;

  const battingTeamOf = (state: GameState) =>
    (state.innings === 1 ? setup.battingFirst : setup.bowlingFirst) || (state.innings === 1 ? 'Batting team' : 'Chasing team');

  const generateBBCode = (runsGained: number | 'W' | '-', state: GameState, comment: string) => {
    const battingTeam = battingTeamOf(state);
    const oversStr = formatOvers(state.balls);
    const crr = state.balls > 0 ? ((state.runs / state.balls) * 6).toFixed(2) : '0.00';
    const title = [setup.matchNo ? `M-${setup.matchNo}` : '', setup.homeTeam && setup.awayTeam ? `${setup.homeTeam} vs ${setup.awayTeam}` : '']
      .filter(Boolean).join(' | ') || 'Match';
    const targetLine = state.innings === 2 && state.target
      ? `\nTarget: ${state.target} (need ${Math.max(0, state.target - state.runs)} more)`
      : '';
    const resultLine = state.finished && state.result ? `\n[clr=green]${state.result}[/clr]` : '';
    return `[b][big][center][clr=dodgerblue]${title}[/clr]
${state.innings === 1 ? '1st Innings' : '2nd Innings'}${setup.venue ? ` | ${setup.venue}` : ''}
[/center][/big]
[b][center][big][clr=red]${battingTeam}: ${state.runs} / ${state.wickets}[/clr][/big]
Overs: ${oversStr}${targetLine}${resultLine}
[br/][ CRR: ${crr} RPO ]
[ref][/center]
Batter: [/b]${state.batterName ? `@${state.batterName}@` : '-'}[b]
Bowler: [/b]${state.bowlerName ? `@${state.bowlerName}@` : '-'}[b]
Post: [clr=red][big]${runsGained}[/big][/clr] Balls[/b]
Commentary: [clr=F39C12]${comment}[/clr]`;
  };

  const allOut = gameState.wickets >= MAX_WICKETS;
  const targetReached = gameState.innings === 2 && gameState.target !== null && gameState.runs >= gameState.target;
  const scoringLocked = gameState.finished || allOut || targetReached;

  const scoreBall = (runsGained: number, isWicket: boolean) => {
    if (scoringLocked) return;
    // Wickets guard: never beyond the six listed batters.
    if (isWicket && gameState.wickets >= MAX_WICKETS) return;
    const newRuns = gameState.runs + runsGained;
    const newWickets = Math.min(MAX_WICKETS, gameState.wickets + (isWicket ? 1 : 0));
    const newBatterRuns = gameState.batterRuns + runsGained;
    const comment = getCommentary(newBatterRuns, isWicket);
    const next: GameState = {
      ...gameState,
      runs: newRuns,
      wickets: newWickets,
      balls: gameState.balls + 1,
      batterRuns: isWicket ? 0 : newBatterRuns,
      bowlerRuns: gameState.bowlerRuns + runsGained,
      bowlerBalls: gameState.bowlerBalls + 1,
      latestCommentary: comment,
    };
    // Chasing side reaches the target, or is bowled out: match over.
    if (next.innings === 2 && next.target !== null && newRuns >= next.target) {
      next.finished = true;
      next.result = `${battingTeamOf(next)} won by ${MAX_WICKETS - newWickets} wicket${MAX_WICKETS - newWickets === 1 ? '' : 's'}`;
    } else if (next.innings === 2 && newWickets >= MAX_WICKETS && next.target !== null) {
      next.finished = true;
      next.result = newRuns === next.target - 1
        ? 'Match tied'
        : `${setup.battingFirst || 'Batting-first team'} won by ${next.target - 1 - newRuns} run${next.target - 1 - newRuns === 1 ? '' : 's'}`;
    }
    next.bbcode = generateBBCode(isWicket ? 'W' : runsGained, next, comment);
    setGameState(next);
    saveState({ gameState: next });
  };

  // End of 1st innings: set the target and swap to the second-innings
  // batters/bowlers. End of 2nd innings: close the match with a result.
  const endInnings = () => {
    if (gameState.finished) return;
    if (gameState.innings === 1) {
      if (!window.confirm(`End the 1st innings at ${gameState.runs}/${gameState.wickets}? Target will be ${gameState.runs + 1}.`)) return;
      const next: GameState = {
        ...BLANK_GAME,
        innings: 2,
        target: gameState.runs + 1,
        firstInningsRuns: gameState.runs,
        firstInningsWickets: gameState.wickets,
        batterName: setup.team2Batters[0] || '',
        bowlerName: setup.team2Bowlers[0] || '',
        latestCommentary: `Innings break — target ${gameState.runs + 1}.`,
      };
      next.bbcode = generateBBCode('-', next, next.latestCommentary);
      setGameState(next);
      saveState({ gameState: next });
    } else {
      if (!window.confirm('End the match now and show the result?')) return;
      const target = gameState.target || 0;
      const result = gameState.runs >= target
        ? `${battingTeamOf(gameState)} won by ${MAX_WICKETS - gameState.wickets} wickets`
        : gameState.runs === target - 1
          ? 'Match tied'
          : `${setup.battingFirst || 'Batting-first team'} won by ${target - 1 - gameState.runs} runs`;
      const next: GameState = { ...gameState, finished: true, result };
      next.bbcode = generateBBCode('-', next, gameState.latestCommentary || result);
      setGameState(next);
      saveState({ gameState: next });
    }
  };

  const copyBBCode = async () => {
    try {
      await navigator.clipboard.writeText(gameState.bbcode);
      alert('BBCode Copied!');
    } catch (e) {
      alert('Copy failed — select the BBCode text and copy it manually.');
    }
  };

  if (phase === 'playing' && gameState.finished) {
    return (
      <GameClosedPage
        icon="🏏"
        name="Cricket 2"
        pill="Completed"
        tone="completed"
        meta={<>
          <span className="block font-black text-[#15803d]">🏆 {gameState.result || 'Match completed'}</span>
          <span className="mt-1 block">{battingTeamOf(gameState)}: {gameState.runs}/{gameState.wickets} · Overs {formatOvers(gameState.balls)}{gameState.target ? ` · Target ${gameState.target}` : ''}</span>
        </>}
        actionLabel="Copy Result & New Match"
        onAction={async () => { await copyBBCode(); newMatch(); }}
        actionSolid
      >
        <textarea
          readOnly
          value={gameState.bbcode}
          aria-label="Final BBCode result"
          className="mt-3 max-h-40 w-full resize-y rounded-xl border border-[#d7e5fb] bg-white/80 p-3 font-mono text-xs leading-relaxed text-[#1e3a8a] outline-none"
        />
      </GameClosedPage>
    );
  }

  return (
    <div className="min-h-screen bg-transparent p-5 md:p-8 font-sans pb-4 sm:pb-32 max-w-5xl mx-auto px-4 sm:px-6 overflow-x-hidden">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 pb-6 border-b border-[#cfe0f5] gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 m-0 tracking-tight flex flex-wrap items-center gap-3 drop-shadow-md">
            <span className="text-4xl">🏏</span>
            <span className="text-[#1e3a8a]">Match Controller v2</span>
          </h1>
          <p className="text-sm text-slate-500 mt-2 font-medium uppercase tracking-widest">
            {phase === 'setup' ? 'Setup Match Information' : 'Live Match Dashboard & BBCode Generator'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {phase === 'playing' && (
            <button
              onClick={() => { setPhase('setup'); saveState({ phase: 'setup' }); }}
              className="bg-white/80 backdrop-blur-md border border-[#cfe0f5] px-5 py-2.5 min-h-[44px] rounded-xl text-slate-900 font-bold cursor-pointer hover:bg-blue-100 transition-colors shadow-lg active:scale-95 flex items-center gap-2"
            >
              <span>⚙️</span> Edit Setup
            </button>
          )}
          <button
            onClick={newMatch}
            className="bg-white/80 backdrop-blur-md border border-rose-200 px-5 py-2.5 min-h-[44px] rounded-xl text-rose-700 font-bold cursor-pointer hover:bg-rose-50 transition-colors shadow-lg active:scale-95 flex items-center gap-2"
          >
            <span>🆕</span> New Match
          </button>
        </div>
      </div>

      <p className="mb-8 bg-amber-50 border border-amber-200 text-amber-800 text-sm font-semibold rounded-2xl px-4 py-3">
        📱 Device-only host tool — this match is saved only in this browser on this device, for your account.
        It is not saved on the server, not shared with other members, and will not appear on another device.
        Copy the BBCode to post the score where your match is played.
      </p>

      {phase === 'setup' && (
        <div className="setup-phase animate-in fade-in zoom-in-95 duration-300">
          <div className="bg-[#f0f7ff]/80 backdrop-blur-xl border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 md:p-8 mb-8 shadow-2xl relative overflow-hidden">
            <h3 className="text-sm font-black text-emerald-700 tracking-[0.15em] uppercase mb-6 flex items-center gap-2 relative z-10">
              <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></span>
              Match Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 relative z-10">
              <InputBox label="Match No." val={setup.matchNo} onChange={v => handleSetupChange('matchNo', v)} placeholder="e.g. 1" />
              <InputBox label="Venue" val={setup.venue} onChange={v => handleSetupChange('venue', v)} placeholder="Venue name" />
              <InputBox label="Home Team" val={setup.homeTeam} onChange={v => handleSetupChange('homeTeam', v)} placeholder="Home team name" />
              <InputBox label="Away Team" val={setup.awayTeam} onChange={v => handleSetupChange('awayTeam', v)} placeholder="Away team name" />
              <InputBox label="Home Captain" val={setup.homeCaptain} onChange={v => handleSetupChange('homeCaptain', v)} placeholder="Captain name" />
              <InputBox label="Away Captain" val={setup.awayCaptain} onChange={v => handleSetupChange('awayCaptain', v)} placeholder="Captain name" />
              <InputBox label="Home Owner" val={setup.homeOwner} onChange={v => handleSetupChange('homeOwner', v)} placeholder="Owner name" />
              <InputBox label="Away Owner" val={setup.awayOwner} onChange={v => handleSetupChange('awayOwner', v)} placeholder="Owner name" />
              <InputBox label="1st Innings Bat" val={setup.battingFirst} onChange={v => handleSetupChange('battingFirst', v)} placeholder="Team batting first" />
              <InputBox label="1st Innings Bowl" val={setup.bowlingFirst} onChange={v => handleSetupChange('bowlingFirst', v)} placeholder="Team bowling first" />
            </div>
          </div>

          <div className="flex flex-col md:flex-row gap-6">
            <TeamTable title="First Innings Batters" data={setup.team1Batters} onChange={(i, v) => handleArrayChange('team1Batters', i, v)} color="text-sky-700" borderColor="border-sky-500/30" />
            <TeamTable title="First Innings Bowlers" data={setup.team1Bowlers} onChange={(i, v) => handleArrayChange('team1Bowlers', i, v)} color="text-blue-600" borderColor="border-[#cfe0f5]"
              backupValue={setup.backupPlayer} onBackupChange={v => handleSetupChange('backupPlayer', v)} />
          </div>
          <div className="flex flex-col md:flex-row gap-6 mt-6">
            <TeamTable title="Second Innings Batters" data={setup.team2Batters} onChange={(i, v) => handleArrayChange('team2Batters', i, v)} color="text-sky-700" borderColor="border-sky-500/30" />
            <TeamTable title="Second Innings Bowlers" data={setup.team2Bowlers} onChange={(i, v) => handleArrayChange('team2Bowlers', i, v)} color="text-blue-600" borderColor="border-[#cfe0f5]"
              backupValue={setup.backupPlayer2} onBackupChange={v => handleSetupChange('backupPlayer2', v)} />
          </div>

          <div className="mt-10 flex justify-center">
            <button
              onClick={startMatch}
              className="bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] border border-blue-400/50 px-10 py-4 min-h-[44px] rounded-2xl text-white font-black text-lg cursor-pointer shadow-lg hover:scale-105 active:scale-95 transition-all flex items-center gap-3 uppercase tracking-widest"
            >
              <span className="text-2xl">🚀</span> Start Match
            </button>
          </div>
        </div>
      )}

      {phase === 'playing' && (
        <div className="playing-phase grid grid-cols-1 lg:grid-cols-[1fr_400px] gap-4 sm:gap-8 animate-in fade-in slide-in-from-bottom-8 duration-500">
          <div className="flex flex-col gap-6">
            <div className="bg-[#f0f7ff]/90 backdrop-blur-xl border border-[#cfe0f5] rounded-[2.5rem] p-4 sm:p-8 text-center shadow-2xl relative overflow-hidden">
              <p className="text-xs sm:text-sm uppercase font-black tracking-[0.3em] text-slate-500 mb-2">
                {gameState.innings === 1 ? '1ST INNINGS' : '2ND INNINGS'} · {battingTeamOf(gameState)}
              </p>
              <h2 className="text-6xl md:text-7xl font-black text-slate-900 m-0 mb-4">
                {gameState.runs} <span className="text-slate-600 text-5xl font-light mx-2">/</span> <span className="text-rose-700">{gameState.wickets}</span>
              </h2>
              <div className="inline-block bg-slate-100/80 px-3 sm:px-6 py-2 rounded-full border border-[#cfe0f5] shadow-inner">
                <span className="text-sm text-slate-500 font-bold uppercase tracking-widest mr-2">Overs</span>
                <span className="text-lg text-slate-900 font-black">{formatOvers(gameState.balls)}</span>
              </div>
              {gameState.innings === 2 && gameState.target !== null && (
                <p className="mt-3 text-sm font-black text-[#1e3a8a]">
                  Target {gameState.target}
                  {gameState.firstInningsRuns !== null && ` (1st innings ${gameState.firstInningsRuns}/${gameState.firstInningsWickets})`}
                  {!gameState.finished && ` · need ${Math.max(0, gameState.target - gameState.runs)} more`}
                </p>
              )}
              {allOut && !gameState.finished && (
                <p className="mt-3 text-sm font-black text-rose-700">All out ({MAX_WICKETS} wickets) — tap End Innings.</p>
              )}
              {gameState.finished && gameState.result && (
                <p className="mt-3 text-base font-black text-emerald-700">🏆 {gameState.result}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-white/80 backdrop-blur-md border border-[#cfe0f5] rounded-2xl p-5 shadow-lg">
                <div className="text-sm text-sky-700 font-black uppercase tracking-widest mb-3">🏏 Current Batter</div>
                <input
                  value={gameState.batterName}
                  onChange={e => updateGame({ batterName: e.target.value })}
                  className="w-full bg-[#f0f7ff]/60 border border-[#cfe0f5] rounded-xl px-4 py-3 text-slate-900 font-bold outline-none focus:border-blue-500/50 mb-3 shadow-inner"
                  placeholder="Batter Name"
                />
                <div className="text-sm text-slate-500 font-medium bg-slate-100/50 py-2 px-3 rounded-lg border border-[#cfe0f5]/50">
                  Batter Runs: <strong className="text-slate-900 text-lg ml-2">{gameState.batterRuns}</strong>
                </div>
              </div>
              <div className="bg-white/80 backdrop-blur-md border border-[#cfe0f5] rounded-2xl p-5 shadow-lg">
                <div className="text-sm text-blue-600 font-black uppercase tracking-widest mb-3">🎯 Current Bowler</div>
                <input
                  value={gameState.bowlerName}
                  onChange={e => updateGame({ bowlerName: e.target.value })}
                  className="w-full bg-[#f0f7ff]/60 border border-[#cfe0f5] rounded-xl px-4 py-3 text-slate-900 font-bold outline-none focus:border-blue-500/50 mb-3 shadow-inner"
                  placeholder="Bowler Name"
                />
                <div className="text-sm text-slate-500 font-medium bg-slate-100/50 py-2 px-3 rounded-lg border border-[#cfe0f5]/50">
                  Overs Bowled: <strong className="text-slate-900 text-lg ml-2">{formatOvers(gameState.bowlerBalls)}</strong>
                </div>
              </div>
            </div>

            <div className="bg-white/80 backdrop-blur-xl border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 shadow-xl">
              <h3 className="text-sm font-black text-slate-500 uppercase tracking-[0.2em] mb-4">Log Action</h3>
              <div className="grid grid-cols-3 xl:grid-cols-6 gap-3">
                {[0, 1, 2, 3, 4, 6].map(run => (
                  <button
                    key={run}
                    onClick={() => scoreBall(run, false)}
                    disabled={scoringLocked}
                    className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-4 min-h-[44px] text-slate-900 text-2xl font-black cursor-pointer hover:bg-slate-100 transition-all active:scale-95 shadow-inner disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {run}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  onClick={() => scoreBall(0, true)}
                  disabled={scoringLocked}
                  className="w-full bg-rose-50 border border-rose-300 rounded-xl py-4 min-h-[44px] text-rose-700 text-xl font-black cursor-pointer hover:bg-rose-600 hover:text-white transition-all active:scale-95 shadow-inner uppercase tracking-widest disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Wicket ({gameState.wickets}/{MAX_WICKETS})
                </button>
                <button
                  onClick={endInnings}
                  disabled={gameState.finished}
                  className="w-full bg-[#2563eb] border border-blue-400 rounded-xl py-4 min-h-[44px] text-white text-base font-black cursor-pointer hover:bg-[#1e3a8a] transition-all active:scale-95 shadow-inner uppercase tracking-widest disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {gameState.innings === 1 ? 'End Innings → Target' : 'End Match'}
                </button>
              </div>
            </div>
          </div>

          <div className="h-full">
            <div className="bg-white/90 backdrop-blur-xl border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-6 h-full flex flex-col shadow-2xl relative overflow-hidden">
              <div className="flex justify-between items-center mb-4 relative z-10">
                <h3 className="text-sm font-black text-emerald-700 uppercase tracking-widest m-0">📋 BBCode Output</h3>
                <button
                  onClick={copyBBCode}
                  className="bg-emerald-50 text-emerald-700 border border-emerald-300 px-4 py-2 min-h-[44px] rounded-lg font-bold text-sm cursor-pointer hover:bg-emerald-600 hover:text-white transition-all active:scale-95 uppercase tracking-wider"
                >
                  Copy
                </button>
              </div>
              <textarea
                value={gameState.bbcode}
                onChange={e => updateGame({ bbcode: e.target.value })}
                placeholder="Score a ball and the BBCode will appear here. You can edit it before copying — edits are saved on this device."
                className="flex-1 bg-[#f0f7ff] border border-[#cfe0f5]/80 rounded-xl p-4 text-sky-700 text-sm font-mono resize-none outline-none focus:border-blue-500/50 shadow-inner relative z-10 w-full min-h-[180px] sm:min-h-[300px] leading-relaxed"
              />
              {gameState.latestCommentary && (
                <div className="mt-4 p-4 bg-amber-50 border border-amber-300 rounded-xl text-sm text-amber-800 italic font-medium shadow-inner relative z-10 leading-relaxed">
                  <span className="not-italic mr-2">💬</span> {gameState.latestCommentary}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const InputBox: React.FC<{ label: string; val: string; onChange: (v: string) => void; placeholder?: string }> = ({ label, val, onChange, placeholder }) => (
  <div className="flex flex-col gap-2">
    <label className="text-sm font-bold text-slate-500 uppercase tracking-wider pl-1">{label}</label>
    <input
      type="text"
      value={val}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value)}
      className="bg-[#f0f7ff]/80 border border-[#cfe0f5] rounded-xl px-4 py-3 text-slate-900 text-sm font-semibold outline-none focus:border-blue-500/50 shadow-inner w-full"
    />
  </div>
);

const TeamTable: React.FC<{
  title: string; data: string[]; onChange: (i: number, v: string) => void;
  color: string; borderColor: string;
  backupValue?: string; onBackupChange?: (v: string) => void;
}> = ({ title, data, onChange, color, borderColor, backupValue, onBackupChange }) => (
  <div className="flex-1 bg-white/80 backdrop-blur-md border border-[#cfe0f5] rounded-2xl overflow-hidden shadow-xl">
    <div className={`px-5 py-4 bg-[#f0f7ff] border-b ${borderColor} text-sm font-black ${color} uppercase tracking-widest`}>
      {title}
    </div>
    <div className="p-5 space-y-3">
      {data.map((player, i) => (
        <div key={i} className="flex items-center gap-3">
          <span className="w-6 text-sm text-slate-500 font-black flex items-center justify-center shrink-0">{i + 1}</span>
          <input
            type="text"
            value={player}
            onChange={e => onChange(i, e.target.value)}
            placeholder={`Player ${i + 1}`}
            className="flex-1 bg-[#f0f7ff]/60 border border-[#cfe0f5] rounded-lg px-3 py-2.5 text-slate-900 text-sm font-semibold outline-none focus:border-slate-400 shadow-inner"
          />
        </div>
      ))}
      {onBackupChange && (
        <div className="flex items-center gap-3 mt-5 pt-5 border-t border-[#cfe0f5]/50">
          <span className="w-6 text-sm text-amber-500 font-black flex items-center justify-center shrink-0">B</span>
          <input
            type="text"
            value={backupValue || ''}
            onChange={e => onBackupChange(e.target.value)}
            placeholder="Backup Player"
            className="flex-1 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2.5 text-slate-900 text-sm font-semibold outline-none focus:border-amber-500/60 shadow-inner"
          />
        </div>
      )}
    </div>
  </div>
);

export default Cricket2;
