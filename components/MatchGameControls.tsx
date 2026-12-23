import React, { useState, useEffect } from 'react';
import { User } from '../types';
import { matchService } from '../services/matchService';

// Move controls for a live Cricket Tournament match. Both players
// secretly submit one 6-digit post per innings (digits 1, 2, 3, 4, 6);
// the server hides each post from the opponent until both are in, then
// resolves the innings itself. This component only sends the digits —
// role, score and winner all come back from the server.
export const MatchGameControls: React.FC<{
  matchData: any;
  currentUser: User | null;
  onChanged?: () => void;
}> = ({ matchData, currentUser, onChanged }) => {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const innings = matchData.innings || 1;
  const posts = matchData.posts?.[`innings${innings}`] || {};
  const isBatter = posts.batterId === currentUser?.id;
  const isBowler = posts.bowlerId === currentUser?.id;
  const isPlayer = isBatter || isBowler;
  const hasSubmitted = isBatter ? posts.batterSubmitted : posts.bowlerSubmitted;
  const opponentSubmitted = isBatter ? posts.bowlerSubmitted : posts.batterSubmitted;
  const deadline = matchData.moveDeadlineAt || null;
  const secondsLeft = deadline ? Math.max(0, Math.floor((deadline - now) / 1000)) : null;
  const deadlinePassed = secondsLeft !== null && secondsLeft <= 0;

  useEffect(() => { setDigits(['', '', '', '', '', '']); setMessage(''); }, [matchData.id, innings]);

  if (matchData.status !== 'LIVE') return null;

  if (!isPlayer) {
    return (
      <div className="bg-blue-50 rounded-2xl p-4 text-center border border-[#cfe0f5]">
        <p className="text-slate-600 text-sm font-bold">You are not a player in this match.</p>
      </div>
    );
  }

  const handleDigitChange = (index: number, value: string) => {
    if (!/^[12346]?$/.test(value)) return;
    const next = [...digits];
    next[index] = value;
    setDigits(next);
    if (value && index < 5) document.getElementById(`tournament-digit-${index + 1}`)?.focus();
  };

  const handleSubmit = async () => {
    const post = digits.join('');
    if (post.length !== 6) { setMessage('Enter exactly 6 digits (1, 2, 3, 4 or 6).'); return; }
    setSubmitting(true);
    setMessage('');
    try {
      const data = await matchService.submitTournamentMove(matchData.id, post);
      setMessage(data.message || 'Move submitted!');
      setDigits(['', '', '', '', '', '']);
      onChanged?.();
    } catch (err: any) {
      setMessage(err.message || 'Failed to submit move.');
      onChanged?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimTimeout = async () => {
    setSubmitting(true);
    setMessage('');
    try {
      await matchService.claimTournamentTimeout(matchData.id);
      onChanged?.();
    } catch (err: any) {
      setMessage(err.message || 'Could not settle the match yet.');
      onChanged?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#cfe0f5] shadow-sm">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div>
          <h3 className="text-slate-900 font-black text-base sm:text-lg">
            Innings {innings} — You are {isBatter ? 'batting 🏏' : 'bowling 🎯'}
          </h3>
          <p className="text-slate-500 text-sm font-medium">
            {isBatter
              ? 'Pick 6 digits. Matching the bowler\'s digit is a wicket; otherwise you score your digit.'
              : 'Pick 6 digits. Match the batter\'s digit to take a wicket.'}
          </p>
        </div>
        {secondsLeft !== null && (
          <div className={`shrink-0 text-lg sm:text-2xl font-black ${secondsLeft < 60 ? 'text-red-600 animate-pulse' : 'text-blue-700'}`}>
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </div>
        )}
      </div>
      <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-4">
        Paid: {matchData.entryFeeGolden ?? 10} 🪙 · Winner receives: {matchData.prizeGolden ?? 20} 🪙
        {opponentSubmitted ? ' · Opponent has submitted' : ' · Opponent has not submitted yet'}
      </p>

      {hasSubmitted ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-center">
          <p className="text-emerald-700 font-black mb-1">✅ Move submitted{posts.yourPost ? `: ${posts.yourPost}` : ''}</p>
          <p className="text-emerald-600 text-sm font-medium">
            Waiting for your opponent. Their digits stay hidden until both moves are in — then the server decides the score.
          </p>
        </div>
      ) : deadlinePassed ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-center">
          <p className="text-amber-800 font-black mb-2">The move deadline has passed.</p>
          <button
            onClick={handleClaimTimeout}
            disabled={submitting}
            className="w-full min-h-[48px] py-3 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 rounded-2xl font-black text-white uppercase tracking-wider text-sm"
          >
            {submitting ? 'Settling…' : 'Settle Match'}
          </button>
        </div>
      ) : (
        <>
          <div className="flex gap-2 mb-4 justify-center">
            {digits.map((digit, i) => (
              <input
                key={i}
                id={`tournament-digit-${i}`}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                onChange={(e) => handleDigitChange(i, e.target.value)}
                aria-label={`Digit ${i + 1}`}
                className="w-11 h-14 sm:w-12 bg-slate-50 border-2 border-slate-300 rounded-xl text-center text-xl font-black text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            ))}
          </div>
          <button
            onClick={handleSubmit}
            disabled={submitting || digits.join('').length !== 6}
            className="w-full min-h-[48px] py-3 bg-[#2563eb] hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 rounded-2xl font-black text-white uppercase tracking-wider text-sm"
          >
            {submitting ? 'Submitting…' : 'Submit Move'}
          </button>
          <p className="text-xs text-slate-500 font-medium text-center mt-2">
            Your digits are secret until both players submit. A submitted move cannot be changed.
          </p>
        </>
      )}
      {message && (
        <p className="mt-3 text-sm font-bold text-slate-700 bg-blue-50 border border-[#cfe0f5] rounded-2xl px-4 py-3 text-center">
          {message}
        </p>
      )}
    </div>
  );
};
