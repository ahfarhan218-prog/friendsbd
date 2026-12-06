import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { rpService } from '../services/rpService';
import { getSocket } from '../services/socketService';
import { triggerToast } from './NotificationToast';

// ── Home quiz card ───────────────────────────────────────────────────────────
// Sits below the shout composer on Home. Shows, in order of priority:
//  1. the live-now quiz (Join + countdown + real player count),
//  2. the next scheduled live quiz (start time + "Notify Me" bell),
//  3. today's daily quiz.
// Renders NOTHING when there is no live / upcoming / daily quiz — no fake
// quizzes, no invented players. Data comes from GET /quizzes/live-now.
interface HomeQuizCardProps {
  userId?: string;
}

interface LiveNowQuiz {
  id: string;
  title: string;
  creatorName?: string;
  category?: string;
  rpPool?: number;
  startsAt?: number;
  endsAt?: number;
  startedAt?: number;
  playerCount?: number;
  isDaily?: boolean;
}

const fmtCountdown = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

const fmtStartTime = (ts: number): string => {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch { return ''; }
};

const HomeQuizCard: React.FC<HomeQuizCardProps> = ({ userId }) => {
  const navigate = useNavigate();
  const [live, setLive] = useState<LiveNowQuiz[]>([]);
  const [upcoming, setUpcoming] = useState<LiveNowQuiz[]>([]);
  const [daily, setDaily] = useState<LiveNowQuiz | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reminded, setReminded] = useState(false);
  const [bellBusy, setBellBusy] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());

  const fetchData = async () => {
    try {
      const data: any = await rpService.getLiveNow();
      setLive(Array.isArray(data?.live) ? data.live : []);
      setUpcoming(Array.isArray(data?.upcoming) ? data.upcoming : []);
      setDaily(data?.daily || null);
      setLoaded(true);
    } catch {
      // Best-effort: keep the last good state; hide only when never loaded.
    }
  };

  useEffect(() => {
    fetchData();
    const poll = setInterval(fetchData, 30000);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const onStarted = () => fetchData();
    // Layout connects the socket in its own effect, which runs AFTER this
    // child's effect — so attach now and once more after connect.
    const attach = () => { const s = getSocket(); if (s) s.on('quiz:started', onStarted); };
    attach();
    const retry = setTimeout(attach, 2000);
    const socket = getSocket();
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      clearTimeout(retry);
      if (socket) socket.off('quiz:started', onStarted);
      const s2 = getSocket();
      if (s2) s2.off('quiz:started', onStarted);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nextQuiz = upcoming[0] || null;

  useEffect(() => {
    if (!nextQuiz?.id || !userId) { setReminded(false); return; }
    rpService.getReminder(nextQuiz.id)
      .then((r: any) => setReminded(!!r?.reminded))
      .catch(() => setReminded(false));
  }, [nextQuiz?.id, userId]);

  const toggleBell = async () => {
    if (!nextQuiz?.id) return;
    if (!userId) {
      triggerToast({
        id: 'quiz-bell-login-' + Date.now(),
        senderId: 'system', senderName: 'System', senderAvatar: '',
        type: 'SYSTEM', message: 'Log in to set a quiz reminder.',
        timestamp: Date.now(), isRead: false,
      } as any);
      return;
    }
    setBellBusy(true);
    try {
      if (reminded) {
        await rpService.clearReminder(nextQuiz.id);
        setReminded(false);
      } else {
        await rpService.setReminder(nextQuiz.id);
        setReminded(true);
        triggerToast({
          id: 'quiz-bell-ok-' + Date.now(),
          senderId: 'system', senderName: 'System', senderAvatar: '',
          type: 'SYSTEM', message: `🔔 We'll remind you when "${nextQuiz.title}" starts.`,
          timestamp: Date.now(), isRead: false,
        } as any);
      }
    } catch (e: any) {
      triggerToast({
        id: 'quiz-bell-fail-' + Date.now(),
        senderId: 'system', senderName: 'System', senderAvatar: '',
        type: 'SYSTEM', message: e?.message || 'Could not set the reminder.',
        timestamp: Date.now(), isRead: false,
      } as any);
    } finally {
      setBellBusy(false);
    }
  };

  if (!loaded) return null;
  const liveQuiz = live[0] || null;
  if (!liveQuiz && !nextQuiz && !daily) return null;

  return (
    <div className="w-full mb-3">
      {liveQuiz ? (
        <div className="bg-white border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center gap-3 shadow-sm shadow-blue-200/40">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-rose-600">🔴 Live quiz now</p>
            <h3 className="text-base font-black text-slate-900 truncate">{liveQuiz.title}</h3>
            <p className="text-sm text-slate-500 font-bold truncate">
              Host {liveQuiz.creatorName || 'FriendsBD'} · {liveQuiz.category || 'general'} · {liveQuiz.rpPool || 220} RP pool
              {typeof liveQuiz.playerCount === 'number' ? ` · 👥 ${liveQuiz.playerCount} playing` : ''}
              {liveQuiz.endsAt ? ` · Ends in ${fmtCountdown(liveQuiz.endsAt - nowMs)}` : ''}
            </p>
          </div>
          <button
            onClick={() => navigate('/quiz')}
            className="px-5 py-3 min-h-[44px] bg-rose-600 hover:bg-rose-500 text-white text-sm font-black rounded-xl transition-all shrink-0"
          >
            ▶ Join now
          </button>
        </div>
      ) : nextQuiz ? (
        <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 flex flex-wrap items-center gap-3 shadow-sm shadow-blue-200/40">
          <span className="text-2xl shrink-0">⚡</span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-blue-600">Upcoming live quiz</p>
            <h3 className="text-base font-black text-slate-900 truncate">{nextQuiz.title}</h3>
            <p className="text-sm text-slate-500 font-bold truncate">
              Host {nextQuiz.creatorName || 'FriendsBD'} · {nextQuiz.category || 'general'} · {nextQuiz.rpPool || 220} RP pool
              {nextQuiz.startsAt ? ` · Starts ${fmtStartTime(nextQuiz.startsAt)} (${fmtCountdown(nextQuiz.startsAt - nowMs)})` : ''}
            </p>
          </div>
          <button
            disabled={bellBusy}
            onClick={toggleBell}
            className={`px-4 py-3 min-h-[44px] text-sm font-black rounded-xl transition-all shrink-0 disabled:opacity-50 ${
              reminded ? 'bg-amber-500 text-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
            }`}
          >
            {reminded ? '🔔 Remind me ✓' : '🔔 Notify Me'}
          </button>
          <button
            onClick={() => navigate('/quiz')}
            className="px-5 py-3 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl transition-all shrink-0"
          >
            View quiz
          </button>
        </div>
      ) : daily ? (
        <div className="bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] rounded-2xl p-4 flex flex-wrap items-center gap-3 shadow-sm">
          <span className="text-2xl shrink-0">📅</span>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-blue-200">Daily Quiz — today&apos;s challenge</p>
            <h3 className="text-base font-black text-white truncate">{daily.title}</h3>
            <p className="text-sm text-blue-100 font-bold">Play today, streak grows every day you play.</p>
          </div>
          <button
            onClick={() => navigate('/quiz')}
            className="px-5 py-3 min-h-[44px] bg-white text-[#1e3a8a] text-sm font-black rounded-xl transition-all shrink-0"
          >
            ▶ Play Daily Quiz
          </button>
        </div>
      ) : null}
    </div>
  );
};

export default HomeQuizCard;
