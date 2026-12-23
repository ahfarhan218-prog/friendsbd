import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { getSocket } from '../services/socketService';
import { unlockAchievement } from '../utils/achievements';
import { triggerToast } from '../components/NotificationToast';
import ModernQuizCard from '../components/ModernQuizCard';
import QuizUpsertModal, { Quiz, Question } from '../components/QuizUpsertModal';
import LiveAnswersPanel from '../components/LiveAnswersPanel';
import { apTransactionService } from '../services/apTransactionService';
import { rpService } from '../services/rpService';
import { quizApi, sfErr } from '../services/siteFeatures';
import RpGiveRewardModal from '../components/RpGiveRewardModal';
import RpWinnersSection from '../components/RpWinnersSection';

const ModernQuizDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [completions, setCompletions] = useState<Record<string, { score: number; timestamp: number }>>({});
  const [loading, setLoading] = useState(true);
  // FIX-01: the deck used to stay on skeletons forever when the quiz list
  // failed or timed out. loadError surfaces that instead, with a retry.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'standard' | 'live' | 'completed' | 'pinned'>('all');

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(6);
  const [pageJumpInput, setPageJumpInput] = useState('');

  const [upsertModalOpen, setUpsertModalOpen] = useState(false);
  const [selectedQuizForEdit, setSelectedQuizForEdit] = useState<Quiz | null>(null);
  const [defaultModalType, setDefaultModalType] = useState<'standard' | 'live'>('standard');

  const [activePlayingQuiz, setActivePlayingQuiz] = useState<Quiz | null>(null);
  const [currentQuestionStep, setCurrentQuestionStep] = useState(0);
  const [quizScore, setQuizScore] = useState(0);
  // One recorded answer: an MCQ option index and/or a typed written answer,
  // plus how long the player took on the question (anti-cheat timing).
  const [selectedAnswers, setSelectedAnswers] = useState<{ optionIndex?: number; text?: string; ms?: number }[]>([]);
  const [quizFinished, setQuizFinished] = useState(false);
  const [isSubmittingScore, setIsSubmittingScore] = useState(false);

  // ── Live Quiz: written answers + live room ─────────────────────────────
  const [writtenDraft, setWrittenDraft] = useState('');
  const [questionStartedAt, setQuestionStartedAt] = useState(Date.now());
  const [timedOut, setTimedOut] = useState(false);
  const [liveQuestion, setLiveQuestion] = useState<{ questionIndex: number; question: Question; deadlineMs: number | null; totalQuestions: number } | null>(null);
  const [liveLeaders, setLiveLeaders] = useState<{ rank: number; userId: string; username: string; score: number }[]>([]);
  const [liveAnswered, setLiveAnswered] = useState(0);
  const [reminders, setReminders] = useState<Record<string, boolean>>({});
  const [bellBusy, setBellBusy] = useState<string | null>(null);
  const [hostAnswersQuiz, setHostAnswersQuiz] = useState<Quiz | null>(null);
  const [roomBusy, setRoomBusy] = useState<string | null>(null);

  // ── Quiz lifelines (50 points each, once per quiz PER TYPE,
  // server-enforced): fifty removes 2 wrong options on an MCQ; time
  // adds +30s to the CURRENT written question's countdown (written is
  // the only kind with a deadline — the server rejects time on MCQ
  // before charging). Using one type never blocks the other. ──
  const [hiddenOptions, setHiddenOptions] = useState<number[]>([]);
  const [lifelineUsed, setLifelineUsed] = useState<{ fifty?: boolean; time?: boolean }>({});
  const [extraSeconds, setExtraSeconds] = useState<{ questionIndex: number; seconds: number } | null>(null);
  const [lifelineBusy, setLifelineBusy] = useState(false);
  const [lifelineMsg, setLifelineMsg] = useState('');
  const timeoutFiredRef = useRef(-1);

  const useLifeline = async (type: 'fifty' | 'time') => {
    if (!activePlayingQuiz?.id || lifelineBusy || lifelineUsed[type]) return;
    const questionIndex = currentQuestionStep;
    setLifelineBusy(true);
    setLifelineMsg('');
    try {
      const res = await quizApi.lifeline(String(activePlayingQuiz.id), type, questionIndex);
      setLifelineUsed(prev => ({ ...prev, [type]: true }));
      if (type === 'fifty') {
        const removed: number[] = Array.isArray(res?.data?.removedOptions) ? res.data.removedOptions
          : Array.isArray(res?.data) ? res.data
          : Array.isArray(res?.data?.removed) ? res.data.removed
          : Array.isArray(res?.removed) ? res.removed : [];
        setHiddenOptions(removed.map(Number).filter(n => !Number.isNaN(n)));
        setLifelineMsg('🪄 50/50 used — two wrong answers removed.');
      } else {
        const secs = Number(res?.data?.extraSeconds) || 30;
        setExtraSeconds({ questionIndex, seconds: secs });
        setTimedOut(false);
        timeoutFiredRef.current = -1;
        setLifelineMsg(`⏱️ +${secs}s added to this question.`);
      }
    } catch (e: any) {
      setLifelineMsg(sfErr(e));
    } finally {
      setLifelineBusy(false);
    }
  };

  // ── RP Reward System ───────────────────────────────────────────────────
  const [dailyQuiz, setDailyQuiz] = useState<any | null>(null);
  const [rewardQuiz, setRewardQuiz] = useState<Quiz | null>(null);
  // 1-second tick for the live-room countdowns.
  const [nowMs, setNowMs] = useState(Date.now());
  // Host star rating after playing (1–5, POST /quizzes/:id/rate).
  const [myRating, setMyRating] = useState(0);
  const [ratingSent, setRatingSent] = useState(false);

  // Load the session user: the old code never called setCurrentUser, so
  // isStaff was always false and staff buttons never rendered.
  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) setCurrentUser(JSON.parse(sess));
    } catch (e) { console.error(e); }
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Live room socket: join the quiz room while playing a live quiz, follow
  // the host's question pushes, and watch the live leaderboard.
  useEffect(() => {
    const quiz = activePlayingQuiz;
    if (!quiz || quiz.type !== 'live' || !quiz.id) return;
    const socket = getSocket();
    if (!socket) return;
    socket.emit('quiz:join', quiz.id);
    const onQuestion = (data: any) => {
      if (!data || typeof data.questionIndex !== 'number' || !data.question) return;
      setLiveQuestion(data);
      setCurrentQuestionStep(data.questionIndex);
      setWrittenDraft('');
      setTimedOut(false);
      setQuestionStartedAt(Date.now());
    };
    const onLeaders = (data: any) => {
      if (data && Array.isArray(data.leaders)) setLiveLeaders(data.leaders);
    };
    const onRoomEnded = (data: any) => {
      if (data && data.quizId === quiz.id) setQuizFinished(true);
    };
    const onStarted = () => setReloadKey(k => k + 1);
    socket.on('quiz:question', onQuestion);
    socket.on('quiz:leaderboard', onLeaders);
    socket.on('quiz:room-ended', onRoomEnded);
    socket.on('quiz:started', onStarted);
    return () => {
      socket.off('quiz:question', onQuestion);
      socket.off('quiz:leaderboard', onLeaders);
      socket.off('quiz:room-ended', onRoomEnded);
      socket.off('quiz:started', onStarted);
      socket.emit('quiz:leave', quiz.id);
    };
  }, [activePlayingQuiz?.id, activePlayingQuiz?.type]);

  // "Notify Me" bell state for the scheduled rooms in the strip.
  useEffect(() => {
    if (!currentUser?.id) return;
    const rooms = quizzes.filter(q => q.type === 'live' && !q.isClosed && q.startsAt && q.startsAt > Date.now());
    rooms.forEach(room => {
      if (!room.id || reminders[room.id] !== undefined) return;
      rpService.getReminder(room.id)
        .then((r: any) => setReminders(prev => ({ ...prev, [room.id!]: !!r?.reminded })))
        .catch(() => {});
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizzes, currentUser?.id]);

  // Keep the playing quiz's live state (currentQuestion) fresh from the
  // 10s deck poll — the host's Start/Next shows up without rejoining.
  useEffect(() => {
    if (!activePlayingQuiz?.id) return;
    const fresh = quizzes.find(q => q.id === activePlayingQuiz.id);
    if (fresh && fresh.currentQuestion !== activePlayingQuiz.currentQuestion) {
      setActivePlayingQuiz(prev => (prev ? { ...prev, currentQuestion: fresh.currentQuestion } : prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizzes]);

  // FIX-01: the old effect used a module-level-style `activeRef` that the
  // cleanup set to false and nothing ever set back to true — so the effect
  // re-run triggered when `currentUser` loaded (the second run, the one
  // that actually fetches with a user id) returned early without ever
  // calling setQuizzes/setLoading, leaving the skeleton cards on screen
  // forever. Replaced with a per-run `cancelled` flag, an 8s timeout, HTTP
  // status + shape checks, and a real error state with retry. The
  // submissions fetch is best-effort: a failure there must not blank the
  // deck (the old code threw the whole load away on any fetch failure).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    const fetchData = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const [quizzesRes, subsRes] = await Promise.all([
          fetch(`${API_BASE}/quizzes`, { headers: getAuthHeaders(), signal: controller.signal }),
          currentUser?.id
            ? fetch(`${API_BASE}/quizzes/submissions/${currentUser.id}`, { headers: getAuthHeaders(), signal: controller.signal })
            : Promise.resolve(null)
        ]);

        if (cancelled) return;

        if (!quizzesRes.ok) {
          throw new Error(`Quiz list failed (HTTP ${quizzesRes.status})`);
        }
        const quizzesData = await quizzesRes.json();
        if (!Array.isArray(quizzesData)) {
          throw new Error('Quiz list returned an unexpected response.');
        }
        const list: Quiz[] = quizzesData.map((q: any) => ({ id: q.id, ...q }));
        list.sort((a, b) => {
          if (a.isPinned && !b.isPinned) return -1;
          if (!a.isPinned && b.isPinned) return 1;
          return (b.timestamp || 0) - (a.timestamp || 0);
        });
        setQuizzes(list);

        // RP: today's daily quiz — best-effort, never blocks the deck.
        rpService.getDailyQuiz()
          .then((d: any) => { if (!cancelled) setDailyQuiz(d?.quiz || d || null); })
          .catch(() => { if (!cancelled) setDailyQuiz(null); });

        if (subsRes && subsRes.ok) {
          const subsData = await subsRes.json();
          if (Array.isArray(subsData)) {
            const records: Record<string, { score: number; timestamp: number }> = {};
            subsData.forEach((s: any) => {
              if (s.quizId) {
                records[s.quizId] = { score: s.score, timestamp: s.timestamp };
              }
            });
            setCompletions(records);
          }
        }

        setLoadError(null);
      } catch (err: any) {
        if (cancelled) return;
        console.error('Failed to fetch quizzes:', err);
        setLoadError(
          err?.name === 'AbortError'
            ? 'The quiz list took too long to load. Check your connection and try again.'
            : 'Could not load the quiz deck. Please try again.'
        );
      } finally {
        clearTimeout(timer);
        if (!cancelled) setLoading(false);
      }
    };

    fetchData();
    const interval = setInterval(fetchData, 10000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [currentUser?.id, reloadKey]);

  const isStaff = currentUser?.role === 'admin' || currentUser?.role === 'moderator';

  // RP: the quiz host (creator) + admin/mod may give rewards.
  const canGiveRewardFor = (quiz: Quiz) =>
    isStaff || (currentUser?.id && quiz.creatorId === currentUser.id);

  // RP: live-room countdown — "Starts in 04:12" / "Ends in 12:30" / "Ended".
  const liveCountdown = (quiz: Quiz): string | null => {
    if (quiz.type !== 'live') return null;
    const start = typeof quiz.startsAt === 'number' ? quiz.startsAt : null;
    const end = typeof quiz.endsAt === 'number' ? quiz.endsAt : null;
    const fmt = (ms: number) => {
      const s = Math.max(0, Math.floor(ms / 1000));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    };
    if (start && nowMs < start) return `Starts in ${fmt(start - nowMs)}`;
    if (end && nowMs < end) return `Ends in ${fmt(end - nowMs)}`;
    if (end && nowMs >= end) return 'Ended';
    return null;
  };

  // RP: host star rating after playing.
  const submitRating = async (stars: number) => {
    if (!activePlayingQuiz?.id || ratingSent) return;
    setMyRating(stars);
    try {
      await rpService.rateQuiz(activePlayingQuiz.id, stars);
      setRatingSent(true);
    } catch (e) {
      console.warn('Rating failed:', e);
    }
  };

  const handleTogglePin = async (quiz: Quiz) => {
    if (!quiz.id) return;
    try {
      const res = await fetch(`${API_BASE}/quizzes/${quiz.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ isPinned: !quiz.isPinned })
      });
      // Only trust the server: a failed PATCH must not flip local state
      // (same silent-failure class as the close bug — see handleToggleStatus).
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const b: any = await res.json(); msg = b?.error || msg; } catch { /* keep default */ }
        throw new Error(msg);
      }
      setQuizzes(prev => prev.map(q => q.id === quiz.id ? { ...q, isPinned: !q.isPinned } : q));
      triggerToast({
        id: 'pin-ok-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `Quiz "${quiz.title}" ${!quiz.isPinned ? 'pinned to top 📌' : 'unpinned'}`,
        timestamp: Date.now(),
        isRead: false
      } as any);
    } catch (e: any) {
      console.error(e);
      toastSystem(`Could not ${quiz.isPinned ? 'unpin' : 'pin'} "${quiz.title}": ${e?.message || 'request failed'} — try again.`);
    }
  };

  const handleToggleStatus = async (quiz: Quiz) => {
    if (!quiz.id) return;
    const nextClosedState = !quiz.isClosed;
    try {
      const res = await fetch(`${API_BASE}/quizzes/${quiz.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ isClosed: nextClosedState })
      });
      // BUG (live test 2026-12-06): the old code flipped local state and
      // toasted success WITHOUT checking res.ok — a failed PATCH showed
      // "Closed" + Active Modules 2→1 locally, then the 10s poll refetched
      // the server truth (still Open) and the close "didn't stick" until
      // a second close's PATCH happened to succeed. Only flip local state
      // (and toast success) after the server confirms the write; on
      // failure say so and leave the deck exactly as it was.
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const b: any = await res.json(); msg = b?.error || msg; } catch { /* keep default */ }
        throw new Error(msg);
      }
      setQuizzes(prev => prev.map(q => q.id === quiz.id ? { ...q, isClosed: nextClosedState } : q));
      triggerToast({
        id: 'status-ok-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `Quiz deck is now ${nextClosedState ? 'closed 🔴' : 'open 🟢'}`,
        timestamp: Date.now(),
        isRead: false
      } as any);
    } catch (e: any) {
      console.error(e);
      toastSystem(`Could not ${nextClosedState ? 'close' : 'reopen'} "${quiz.title}": ${e?.message || 'request failed'}. It is still ${quiz.isClosed ? 'closed' : 'open'} — try again.`);
    }
  };

  const handleDeleteQuiz = async (quiz: Quiz) => {
    if (!quiz.id) return;
    if (!window.confirm(`Are you sure you want to delete "${quiz.title}"?`)) return;
    try {
      const res = await fetch(`${API_BASE}/quizzes/${quiz.id}`, { method: 'DELETE', headers: getAuthHeaders() });
      // Only trust the server: don't drop the card locally when the DELETE failed.
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const b: any = await res.json(); msg = b?.error || msg; } catch { /* keep default */ }
        throw new Error(msg);
      }
      setQuizzes(prev => prev.filter(q => q.id !== quiz.id));
      
      if (quiz.authorId) {
        // Deduct AP from the quiz author: self-adjust when the author is the
        // deleter, target-adjust (admin/mod only) otherwise.
        const deduct = quiz.authorId === currentUser?.id
          ? apTransactionService.adjustUserAP(quiz.authorId, 'QUIZ_TOPIC_DELETED')
          : apTransactionService.adjustTargetUserAP(quiz.authorId, 'QUIZ_TOPIC_DELETED');
        deduct.catch(e => console.warn('Failed to deduct AP on quiz delete:', e));
      }

      triggerToast({
        id: 'delete-ok-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: 'Quiz deleted successfully.',
        timestamp: Date.now(),
        isRead: false
      } as any);
    } catch (e: any) {
      console.error(e);
      toastSystem(`Could not delete "${quiz.title}": ${e?.message || 'request failed'} — try again.`);
    }
  };

  // Throws on a non-OK response so the upsert modal shows the real server
  // error instead of closing as if the quiz was saved (same silent-failure
  // class as the close bug — the old code never checked res.ok).
  const handleSaveQuiz = async (payload: Omit<Quiz, 'id'> & { id?: string }) => {
    const checkOk = async (res: Response) => {
      if (res.ok) return;
      let msg = `Quiz save failed (HTTP ${res.status})`;
      try { const b: any = await res.json(); msg = b?.error || msg; } catch { /* keep default */ }
      throw new Error(msg);
    };
    try {
      if (payload.id) {
        const { id, ...rest } = payload;
        const res = await fetch(`${API_BASE}/quizzes/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(rest)
        });
        await checkOk(res);
        triggerToast({
          id: 'upsert-ok-' + Date.now(),
          senderId: 'system',
          senderName: 'System',
          senderAvatar: 'https://i.pravatar.cc/100?img=12',
          type: 'SYSTEM',
          message: 'Quiz configuration updated!',
          timestamp: Date.now(),
          isRead: false
        } as any);
      } else {
        const newQuiz = { ...payload, id: `quiz_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`, timestamp: Date.now() };
        const res = await fetch(`${API_BASE}/quizzes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(newQuiz)
        });
        await checkOk(res);
        triggerToast({
          id: 'upsert-add-' + Date.now(),
          senderId: 'system',
          senderName: 'System',
          senderAvatar: 'https://i.pravatar.cc/100?img=12',
          type: 'SYSTEM',
          message: 'New Quiz launched successfully!',
          timestamp: Date.now(),
          isRead: false
        } as any);
      }
    } catch (err: any) {
      console.error(err);
      throw new Error(err?.message || 'Could not save quiz parameters.');
    }
  };

  const openCreateModal = (type: 'standard' | 'live') => {
    setSelectedQuizForEdit(null);
    setDefaultModalType(type);
    setUpsertModalOpen(true);
  };

  const openEditModal = (quiz: Quiz) => {
    setSelectedQuizForEdit(quiz);
    setUpsertModalOpen(true);
  };

  const startPlayingQuiz = (quiz: Quiz) => {
    // FIX-01: a quiz with no questions would crash the player modal
    // (questions.length on undefined). Refuse it with a message instead.
    if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) {
      triggerToast({
        id: 'quiz-noq-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: `Quiz "${quiz.title}" has no questions yet.`,
        timestamp: Date.now(),
        isRead: false
      } as any);
      return;
    }
    setActivePlayingQuiz(quiz);
    // Live rooms resume at the host's open question; standard quizzes start at Q1.
    setCurrentQuestionStep(Math.max(0, quiz.currentQuestion ?? 0));
    setQuizScore(0);
    setSelectedAnswers([]);
    setQuizFinished(false);
    setIsSubmittingScore(false);
    setMyRating(0);
    setRatingSent(false);
    setWrittenDraft('');
    setTimedOut(false);
    setLiveQuestion(null);
    setLiveLeaders([]);
    setLiveAnswered(0);
    setQuestionStartedAt(Date.now());
    timeoutFiredRef.current = -1;
    setHiddenOptions([]);
    setLifelineUsed({});
    setExtraSeconds(null);
    setLifelineMsg('');
  };

  // Sync the session AP copy from server-returned absolute balances
  // (FIX-06: never += onto a possibly-stale local base).
  const syncSessionAp = (result: any) => {
    if (!result || typeof result.newBalanceAp !== 'number') return;
    try {
      const sess = localStorage.getItem('user_session');
      if (!sess) return;
      const parsed = JSON.parse(sess);
      parsed.ap = result.newBalanceAp;
      parsed.balance_ap = result.newBalanceAp;
      if (typeof result.newTotalAp === 'number') parsed.totalAp = result.newTotalAp;
      localStorage.setItem('user_session', JSON.stringify(parsed));
      window.dispatchEvent(new Event('storage'));
    } catch { /* best-effort */ }
  };
  // NOTE (merge): the branch's old selectAnswer (local accumulate +
  // setHiddenOptions([])) is intentionally NOT kept here — main's
  // selectAnswer below (via recordAnswer) handles live + standard
  // quizzes, and it clears hiddenOptions on each pick, so the 50/50
  // state still resets per question.

  const toastSystem = (message: string) => {
    triggerToast({
      id: 'quiz-msg-' + Date.now(),
      senderId: 'system',
      senderName: 'System',
      senderAvatar: 'https://i.pravatar.cc/100?img=12',
      type: 'SYSTEM',
      message,
      timestamp: Date.now(),
      isRead: false
    } as any);
  };

  // Record one answer. Standard quizzes accumulate locally and submit all
  // at the end (POST /submissions); live quizzes submit each answer to the
  // open question immediately (POST /:id/live-answer, server-graded, and
  // the live leaderboard updates for the whole room).
  const recordAnswer = async (answer: { optionIndex?: number; text?: string }) => {
    const quiz = activePlayingQuiz;
    if (!quiz) return;
    // An answer is already in flight (live POST or final submit) — ignore
    // extra taps instead of double-submitting.
    if (isSubmittingScore) return;
    const step = currentQuestionStep;
    const q = quiz.questions[step];
    if (!q) return;
    const ms = Date.now() - questionStartedAt;
    const rec = { ...answer, ms };

    if (quiz.type === 'live') {
      setIsSubmittingScore(true);
      try {
        const res: any = await rpService.submitLiveAnswer(quiz.id!, {
          questionIndex: step,
          optionIndex: rec.optionIndex,
          text: rec.text,
          ms: rec.ms,
        });
        setQuizScore(res?.score ?? 0);
        setLiveAnswered(n => n + 1);
        setWrittenDraft('');
        setTimedOut(false);
        if (res?.completed) {
          setQuizFinished(true);
          if (res?.perfect) {
            unlockAchievement('quiz_master');
            syncSessionAp(res);
          }
        }
      } catch (e: any) {
        toastSystem(e?.message || 'Could not post your answer.');
      } finally {
        setIsSubmittingScore(false);
      }
      return;
    }

    // Standard quiz: accumulate, advance, or submit at the end.
    const answers = [...selectedAnswers, rec];
    setSelectedAnswers(answers);
    setWrittenDraft('');
    setTimedOut(false);
    if (step < quiz.questions.length - 1) {
      setCurrentQuestionStep(step + 1);
      setQuestionStartedAt(Date.now());
    } else {
      // BUG (live test 2026-12-06): the old code set quizFinished FIRST
      // and submitted after, so the results panel rendered immediately
      // with the initial quizScore of 0 — "Final Score 0/2… You got 2
      // answers wrong" while "Submitting…" spun — then corrected to 2/2.
      // Wait for the server-scored result before showing results at all;
      // on failure stay on the question screen with a toast, never a
      // false 0/N.
      const ok = await submitAnswers(quiz, answers);
      if (ok) setQuizFinished(true);
    }
  };

  // Answers are recorded as chosen option indexes / typed text and scored
  // SERVER-SIDE: the client never receives correct answers (GET /quizzes
  // strips them), so no score is computed here. The final score comes back
  // from the submission response.
  const selectAnswer = (optionIndex: number) => {
    if (!activePlayingQuiz) return;
    // 47 features: a picked answer clears any 50/50 hidden options, so
    // the next question starts with all options visible again.
    setHiddenOptions([]);
    recordAnswer({ optionIndex });
  };

  // Post a written answer (typed text). Empty drafts are refused here —
  // the only blank answers are timer time-outs, which record as wrong.
  const submitWrittenAnswer = () => {
    if (!activePlayingQuiz) return;
    const text = writtenDraft.trim();
    if (!text) {
      toastSystem('Type your answer first.');
      return;
    }
    recordAnswer({ text });
  };

  const submitAnswers = async (quiz: Quiz, answers: { optionIndex?: number; text?: string; ms?: number }[]) => {
    if (!currentUser?.id || !quiz.id) return false;
    setIsSubmittingScore(true);
    try {
      if (completions[quiz.id]) {
        setQuizScore(completions[quiz.id].score || 0);
        toastSystem('Reward already claimed for this quiz.');
        return true;
      }

      const subRes = await fetch(`${API_BASE}/quizzes/submissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          quizId: quiz.id,
          answers
        })
      });

      if (!subRes.ok) {
        const err = await subRes.json();
        throw new Error(err.error || 'Failed to submit');
      }
      const result = await subRes.json();
      // Server-scored result (a client score is never trusted).
      setQuizScore(result.score || 0);

      if (result.perfect) {
        // The reward AP was already granted atomically server-side; the
        // client no longer credits itself.
        unlockAchievement('quiz_master');

        // FIX-06: sync the session copy from the server-returned
        // balances (absolute values, not a local += on a possibly
        // stale base — the old code added rewardAp to the frozen
        // session ap, which drifted from the server).
        syncSessionAp(result);
      }

      setCompletions(prev => ({
        ...prev,
        [quiz.id!]: { score: result.score || 0, timestamp: Date.now() }
      }));
      return true;
    } catch (err: any) {
      console.error('Quiz submission failed:', err);
      toastSystem(err?.message || 'Could not submit your answers — please try again.');
      return false;
    } finally {
      setIsSubmittingScore(false);
    }
  };

  // Written-question countdown: when the time runs out, a standard quiz
  // records a blank (wrong) answer and moves on; a live room shows
  // "Time's up" until the host pushes the next question.
  useEffect(() => {
    if (!activePlayingQuiz || quizFinished) return;
    const q = activePlayingQuiz.questions[currentQuestionStep];
    if (!q || (q.kind || 'mcq') !== 'written') return;
    const extraMs = extraSeconds && extraSeconds.questionIndex === currentQuestionStep ? extraSeconds.seconds * 1000 : 0;
    const deadline = (liveQuestion && liveQuestion.questionIndex === currentQuestionStep && liveQuestion.deadlineMs
      ? liveQuestion.deadlineMs
      : questionStartedAt + (q.timeLimit || 30) * 1000) + extraMs;
    if (nowMs < deadline || timeoutFiredRef.current === currentQuestionStep) return;
    timeoutFiredRef.current = currentQuestionStep;
    if (activePlayingQuiz.type === 'live') {
      setTimedOut(true);
    } else {
      recordAnswer({ text: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowMs, activePlayingQuiz, currentQuestionStep, quizFinished, liveQuestion, extraSeconds]);

  // ── Live room host controls ─────────────────────────────────────────────
  const canManageRoom = (quiz: Quiz) =>
    isStaff || (currentUser?.id && quiz.creatorId === currentUser.id);

  const handleToggleReminder = async (quiz: Quiz) => {
    if (!quiz.id || !currentUser?.id) return;
    setBellBusy(quiz.id);
    try {
      if (reminders[quiz.id]) {
        await rpService.clearReminder(quiz.id);
        setReminders(prev => ({ ...prev, [quiz.id!]: false }));
      } else {
        await rpService.setReminder(quiz.id);
        setReminders(prev => ({ ...prev, [quiz.id!]: true }));
        toastSystem(`🔔 We'll remind you when "${quiz.title}" starts.`);
      }
    } catch (e: any) {
      toastSystem(e?.message || 'Could not set the reminder.');
    } finally {
      setBellBusy(null);
    }
  };

  const handleStartRoom = async (quiz: Quiz) => {
    if (!quiz.id) return;
    setRoomBusy(`start-${quiz.id}`);
    try {
      await rpService.startQuiz(quiz.id);
      setReloadKey(k => k + 1);
      toastSystem(`🔴 "${quiz.title}" is live now!`);
    } catch (e: any) {
      toastSystem(e?.message || 'Could not start the quiz.');
    } finally {
      setRoomBusy(null);
    }
  };

  const handleNextQuestion = async (quiz: Quiz) => {
    if (!quiz.id) return;
    setRoomBusy(`next-${quiz.id}`);
    try {
      await rpService.nextQuizQuestion(quiz.id);
      setReloadKey(k => k + 1);
    } catch (e: any) {
      toastSystem(e?.message || 'Could not advance the quiz.');
    } finally {
      setRoomBusy(null);
    }
  };

  const filteredQuizzes = quizzes.filter(q => {
    const matchesSearch = 
      q.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (q.creatorName || '').toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;
    if (activeTab === 'standard') return q.type === 'standard';
    if (activeTab === 'live') return q.type === 'live';
    if (activeTab === 'completed') return !!(q.id && completions[q.id]);
    if (activeTab === 'pinned') return q.isPinned;
    return true;
  });

  const totalItems = filteredQuizzes.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const paginatedQuizzes = filteredQuizzes.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page);
      setPageJumpInput('');
    }
  };

  const handlePageJump = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseInt(pageJumpInput, 10);
    if (!isNaN(val) && val >= 1 && val <= totalPages) {
      setCurrentPage(val);
    }
  };

  const activeQuizzesCount = quizzes.filter(q => !q.isClosed).length;
  const completedCount = Object.keys(completions).length;
  const totalApEarned = Object.keys(completions).reduce((sum, quizId) => {
    const matchedQuiz = quizzes.find(q => q.id === quizId);
    return sum + (matchedQuiz?.rewardAp || 50);
  }, 0);
  const liveArenaCount = quizzes.filter(q => q.type === 'live' && !q.isClosed).length;
  // RP: live rooms with a schedule (countdown strip above the deck).
  const liveRooms = quizzes.filter(q => q.type === 'live' && !q.isClosed && (q.startsAt || q.endsAt));
  const dailyQuizInDeck = dailyQuiz?.id ? quizzes.find(q => q.id === dailyQuiz.id) : null;

  // ── Live Quiz: current playing question (derived for the modal) ─────────
  const playingQ = activePlayingQuiz ? activePlayingQuiz.questions[currentQuestionStep] : null;
  const playingKind = (playingQ?.kind || 'mcq') as 'mcq' | 'written';
  const playingExtraSeconds = extraSeconds && extraSeconds.questionIndex === currentQuestionStep ? extraSeconds.seconds : 0;
  const playingDeadline = activePlayingQuiz && playingKind === 'written'
    ? (liveQuestion && liveQuestion.questionIndex === currentQuestionStep && liveQuestion.deadlineMs
        ? liveQuestion.deadlineMs
        : questionStartedAt + (playingQ?.timeLimit || 30) * 1000) + playingExtraSeconds * 1000
    : null;
  const playingSecondsLeft = playingDeadline !== null ? Math.max(0, Math.ceil((playingDeadline - nowMs) / 1000)) : null;
  const liveWaiting = !!activePlayingQuiz && activePlayingQuiz.type === 'live' && (activePlayingQuiz.currentQuestion ?? -1) < 0 && !liveQuestion;
  const answeredCount = activePlayingQuiz?.type === 'live' ? liveAnswered : selectedAnswers.length;

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] font-sans antialiased pb-4 sm:pb-24 relative overflow-x-hidden">
      <div className="absolute top-0 right-0 w-full max-w-[400px] h-[400px] bg-blue-600/5 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-20 left-10 w-[300px] h-[300px] bg-blue-600/5 rounded-full blur-[100px] pointer-events-none" />

      <header className="p-4 sm:p-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md">
        <div className="max-w-full max-w-7xl mx-auto px-4 sm:px-6 mx-auto flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={() => navigate(-1)}
              className="p-3 text-slate-500 hover:text-[#1e3a8a] bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all"
            >
              <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] tracking-tight">
                Executive Quiz Deck
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Participate in community trivia events, complete modules, and claim active points.
              </p>
            </div>
          </div>

          {isStaff && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => navigate('/quiz/new')}
                className="px-5 py-3 text-sm font-bold bg-white hover:bg-slate-100 text-amber-600 hover:text-amber-700 border border-amber-500/20 hover:border-amber-500/40 rounded-2xl shadow-lg transition-all flex flex-wrap items-center gap-1.5"
              >
                <span>📋</span> Classic Form
              </button>
              <button
                onClick={() => openCreateModal('standard')}
                className="px-5 py-3 text-sm font-bold bg-white hover:bg-slate-100 text-blue-600 hover:text-blue-700 border border-blue-500/20 hover:border-blue-500/40 rounded-2xl shadow-lg transition-all flex flex-wrap items-center gap-1.5"
              >
                <span>➕</span> Standard Quiz
              </button>
              <button
                onClick={() => openCreateModal('live')}
                className="px-5 py-3 text-sm font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-2xl shadow-lg shadow-rose-600/20 hover:shadow-rose-600/30 transition-all flex flex-wrap items-center gap-1.5 relative overflow-hidden group"
              >
                <span className="absolute inset-0 bg-blue-100 opacity-0 group-hover:opacity-100 transition-opacity" />
                <span>⚡</span> Launch LIVE Arena
              </button>
            </div>
          )}
        </div>
      </header>

      <section className="p-4 sm:p-6 max-w-full max-w-7xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 lg:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {[
            { label: 'Active Modules', value: activeQuizzesCount, icon: '📂', color: 'text-blue-600', bg: 'from-blue-500/10 to-transparent' },
            { label: 'My Completions', value: completedCount, icon: '🏆', color: 'text-emerald-600', bg: 'from-emerald-500/10 to-transparent' },
            { label: 'Total AP Claimed', value: `${totalApEarned} AP`, icon: '⚡', color: 'text-amber-600', bg: 'from-amber-500/10 to-transparent' },
            { label: 'Active Live Arenas', value: liveArenaCount, icon: '🔥', color: 'text-rose-600', bg: 'from-rose-500/10 to-transparent' },
          ].map((stat, i) => (
            <div
              key={i}
              className={`bg-white border border-[#cfe0f5] p-5 rounded-[2rem] bg-gradient-to-r ${stat.bg} flex items-center justify-between shadow-sm`}
            >
              <div className="text-left space-y-1">
                <span className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest">{stat.label}</span>
                <h3 className={`text-xl font-black font-mono ${stat.color}`}>{stat.value}</h3>
              </div>
              <span className="text-2xl p-3 bg-[#f0f7ff]/40 border border-[#cfe0f5]/50 rounded-2xl">{stat.icon}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="px-3 sm:px-6 max-w-full max-w-7xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="bg-white border border-[#cfe0f5] rounded-[2rem] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-md">
          <div className="flex bg-[#f0f7ff] p-1.5 rounded-2xl border border-[#cfe0f5] overflow-x-auto">
            {[
              { id: 'all', label: 'All Decks', emoji: '🌌' },
              { id: 'standard', label: 'Standard', emoji: '📘' },
              { id: 'live', label: 'Live Arenas', emoji: '⚡' },
              { id: 'completed', label: 'Completed', emoji: '✅' },
              { id: 'pinned', label: 'Pinned', emoji: '📌' },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => { setActiveTab(tab.id as any); setCurrentPage(1); }}
                className={`flex flex-wrap items-center gap-1.5 px-4.5 py-2 text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-900 border border-[#cfe0f5] shadow-sm'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>{tab.emoji}</span>
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 md:max-w-xs">
            <input
              type="text"
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              placeholder="Search by title or host..."
              className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl py-3 pl-10 pr-4 text-sm text-slate-900 placeholder-slate-500 focus:border-[#2563eb] outline-none transition-all"
            />
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 text-sm">🔍</span>
          </div>
        </div>
      </section>

      <main className="p-4 sm:p-6 max-w-full max-w-7xl mx-auto px-4 sm:px-6 mx-auto">
        {/* ── RP: Daily quiz + live rooms ─────────────────────────────── */}
        {dailyQuiz && (
          <div className="mb-6 bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] rounded-[2rem] p-5 text-white flex flex-wrap items-center gap-4 shadow-lg">
            <span className="text-3xl">📅</span>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-black uppercase tracking-widest text-blue-200">Daily Quiz — today&apos;s challenge</p>
              <h3 className="text-base font-black truncate">{dailyQuiz.title || 'Daily Quiz'}</h3>
              <p className="text-sm text-blue-100">Fixed prize — play today, streak grows every day you play.</p>
            </div>
            <button
              onClick={() => { const q = dailyQuizInDeck || dailyQuiz; if (q?.questions) startPlayingQuiz(q as Quiz); else navigate('/quiz'); }}
              className="px-5 py-3 min-h-[44px] bg-white text-[#1e3a8a] text-sm font-black rounded-2xl shadow transition-all"
            >
              ▶ Play Daily Quiz
            </button>
          </div>
        )}
        {liveRooms.length > 0 && (
          <div className="mb-6 space-y-3">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest px-1">⚡ Live Rooms — countdown</h3>
            {liveRooms.map(room => {
              const cd = liveCountdown(room);
              const joinable = !room.endsAt || nowMs < room.endsAt;
              const notStarted = room.startsAt ? nowMs < room.startsAt : false;
              const started = !notStarted && joinable;
              const isHost = canManageRoom(room);
              const bellOn = !!(room.id && reminders[room.id]);
              return (
                <div key={room.id} className="bg-white border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center gap-3">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-black text-slate-900 truncate">{room.title} {room.eliteOnly ? <span className="text-xs font-black px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 align-middle">👑 Elite</span> : null}</p>
                    <p className="text-xs text-slate-500 font-bold">{cd || 'Live now'} · Prize pool {room.rpPool || 220} RP</p>
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-600 text-sm font-black font-mono shrink-0">{cd || 'LIVE'}</span>
                  {notStarted && (
                    <button
                      disabled={bellBusy === room.id}
                      onClick={() => handleToggleReminder(room)}
                      className={`px-4 py-2.5 min-h-[44px] text-sm font-black rounded-xl transition-all disabled:opacity-50 shrink-0 ${
                        bellOn ? 'bg-amber-500 text-white' : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                      }`}
                    >
                      {bellOn ? '🔔 Remind me ✓' : '🔔 Notify Me'}
                    </button>
                  )}
                  {isHost && notStarted && (
                    <button
                      disabled={roomBusy === `start-${room.id}`}
                      onClick={() => handleStartRoom(room)}
                      className="px-5 py-2.5 min-h-[44px] bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-black rounded-xl transition-all shrink-0"
                    >
                      ▶ Start now
                    </button>
                  )}
                  {isHost && started && (
                    <>
                      <button
                        disabled={roomBusy === `next-${room.id}`}
                        onClick={() => handleNextQuestion(room)}
                        className="px-5 py-2.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-sm font-black rounded-xl transition-all shrink-0"
                      >
                        Next ▶
                      </button>
                      <button
                        onClick={() => setHostAnswersQuiz(room)}
                        className="px-5 py-2.5 min-h-[44px] bg-white hover:bg-blue-50 border border-[#cfe0f5] text-blue-700 text-sm font-black rounded-xl transition-all shrink-0"
                      >
                        📥 Live answers
                      </button>
                    </>
                  )}
                  <button
                    disabled={!joinable || notStarted}
                    onClick={() => startPlayingQuiz(room)}
                    className="px-5 py-2.5 min-h-[44px] bg-rose-600 hover:bg-rose-500 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-black rounded-xl transition-all"
                  >
                    {notStarted ? 'Not started yet' : joinable ? 'Join Live Room' : 'Room ended'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {/* FIX-01: a failed/timed-out load shows a real error + retry instead
            of endless skeletons; an empty deck shows a clear "no quiz yet"
            state instead of a blank grid. */}
        {!loading && loadError && quizzes.length === 0 ? (
          <div className="py-10 sm:py-20 bg-white border border-red-200 rounded-[2.5rem] text-center space-y-3">
            <span className="text-4xl block">⚠️</span>
            <h3 className="text-base font-black text-slate-900">Couldn&apos;t load the quiz deck</h3>
            <p className="text-sm text-slate-500 max-w-xs mx-auto">{loadError}</p>
            <button
              onClick={() => setReloadKey(k => k + 1)}
              className="mt-2 px-6 py-3 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-bold rounded-2xl shadow-lg transition-all"
            >
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-1 sm:grid-cols-2 gap-4 lg:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 gap-6">
            {[1, 2, 3].map(i => (
              <div key={i} className="bg-white border border-[#cfe0f5] rounded-3xl p-5 min-h-[180px] sm:min-h-[260px] animate-pulse space-y-4">
                <div className="flex justify-between items-center">
                  <div className="w-16 h-4 bg-slate-100 rounded-md" />
                  <div className="w-8 h-4 bg-slate-100 rounded-md" />
                </div>
                <div className="w-3/4 h-5 bg-slate-100 rounded-md" />
                <div className="w-full h-8 bg-slate-100 rounded-md" />
                <div className="flex justify-between pt-4 border-t border-[#cfe0f5]/50">
                  <div className="w-20 h-4 bg-slate-100 rounded-md" />
                  <div className="w-16 h-8 bg-slate-100 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        ) : paginatedQuizzes.length === 0 ? (
          <div className="py-10 sm:py-20 bg-white/40 border border-[#cfe0f5]/50 rounded-[2.5rem] text-center space-y-3">
            <span className="text-4xl block">🔍</span>
            <h3 className="text-base font-black text-slate-900">
              {quizzes.length === 0 ? 'No quizzes yet' : 'No Quiz Modules Found'}
            </h3>
            <p className="text-sm text-slate-500 max-w-xs mx-auto">
              {quizzes.length === 0
                ? 'There are no quizzes in the deck yet. Check back soon — new quizzes appear here as soon as staff publish one.'
                : "We couldn't find any quizzes matching your filter or query. Try a different search or tab."}
            </p>
            {loadError && (
              <p className="text-sm text-amber-600 max-w-xs mx-auto">
                Note: the last refresh failed ({loadError}{' '}
                <button onClick={() => setReloadKey(k => k + 1)} className="font-bold underline">Retry</button>)
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-1 sm:grid-cols-2 gap-4 lg:grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 gap-6">
            <AnimatePresence mode="popLayout">
              {paginatedQuizzes.map(quiz => (
                <ModernQuizCard
                  key={quiz.id}
                  quiz={quiz}
                  isStaff={isStaff}
                  isCompleted={!!(quiz.id && completions[quiz.id])}
                  onPlay={startPlayingQuiz}
                  onEdit={openEditModal}
                  onTogglePin={handleTogglePin}
                  onToggleStatus={handleToggleStatus}
                  onDelete={handleDeleteQuiz}
                  onGiveReward={setRewardQuiz}
                  canGiveReward={canGiveRewardFor(quiz)}
                />
              ))}
            </AnimatePresence>
          </div>
        )}
      </main>

      {totalPages > 1 && (
        <footer className="mt-4 sm:mt-8 px-3 sm:px-6 max-w-full max-w-7xl mx-auto px-4 sm:px-6 mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-1.5 bg-white border border-[#cfe0f5] p-1.5 rounded-2xl">
            <button
              disabled={currentPage === 1}
              onClick={() => handlePageChange(currentPage - 1)}
              className="p-2 text-slate-500 hover:text-slate-900 disabled:text-slate-600 disabled:bg-transparent bg-[#f0f7ff]/40 hover:bg-slate-100 border border-[#cfe0f5] rounded-xl transition-all disabled:pointer-events-none"
            >
              ◀
            </button>
            {Array.from({ length: totalPages }).map((_, i) => {
              const pNum = i + 1;
              return (
                <button
                  key={pNum}
                  onClick={() => handlePageChange(pNum)}
                  className={`w-9 h-9 text-sm font-bold rounded-xl transition-all ${
                    currentPage === pNum
                      ? 'bg-[#2563eb] text-white'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-blue-50'
                  }`}
                >
                  {pNum}
                </button>
              );
            })}
            <button
              disabled={currentPage === totalPages}
              onClick={() => handlePageChange(currentPage + 1)}
              className="p-2 text-slate-500 hover:text-slate-900 disabled:text-slate-600 disabled:bg-transparent bg-[#f0f7ff]/40 hover:bg-slate-100 border border-[#cfe0f5] rounded-xl transition-all disabled:pointer-events-none"
            >
              ▶
            </button>
          </div>
          <form onSubmit={handlePageJump} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-slate-500">Go to page:</span>
            <input
              type="number"
              min={1}
              max={totalPages}
              value={pageJumpInput}
              onChange={e => setPageJumpInput(e.target.value)}
              placeholder={currentPage.toString()}
              className="w-16 bg-white border border-[#cfe0f5] focus:border-[#2563eb] text-center text-sm text-slate-900 rounded-xl py-2 outline-none transition-all font-mono font-bold"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-blue-600/10 hover:bg-[#2563eb] text-blue-600 hover:text-white border border-blue-500/20 rounded-xl text-sm font-bold transition-all"
            >
              Jump
            </button>
          </form>
        </footer>
      )}

      <AnimatePresence>
        {activePlayingQuiz && (
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 30 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 30 }}
              className="popup-panel w-full max-w-xl bg-white border border-[#cfe0f5] rounded-[2.5rem] p-4 sm:p-6 shadow-2xl relative"
            >
              <div className="absolute top-0 left-0 w-32 h-32 bg-blue-500/5 rounded-full blur-[80px]" />
              <div className="absolute bottom-0 right-0 w-32 h-32 bg-blue-500/5 rounded-full blur-[80px]" />

              {!quizFinished ? (
                <div className="space-y-3 sm:space-y-6">
                  <div className="flex items-center justify-between border-b border-[#cfe0f5] pb-4">
                    <span className="text-xs sm:text-sm font-black font-mono uppercase tracking-widest px-3 py-1 bg-blue-500/10 text-blue-600 border border-blue-500/20 rounded-full">
                      Question {currentQuestionStep + 1} of {activePlayingQuiz.questions.length}
                    </span>
                    <span className="text-xs sm:text-sm font-black text-slate-500 font-mono">
                      Answered: {answeredCount} of {activePlayingQuiz.questions.length}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#f0f7ff] rounded-full overflow-hidden">
                    <motion.div
                      className="h-full bg-gradient-to-r from-[#2563eb] to-[#1d4ed8]"
                      initial={{ width: 0 }}
                      animate={{ width: `${((currentQuestionStep) / activePlayingQuiz.questions.length) * 100}%` }}
                      transition={{ duration: 0.3 }}
                    />
                  </div>
                  <h3 className="text-base font-black text-slate-900 leading-tight mt-4">
                    {playingQ?.q}
                  </h3>
                  {liveWaiting ? (
                    <div className="py-5 sm:py-10 text-center space-y-2">
                      <span className="text-4xl block">⏳</span>
                      <p className="text-sm font-black text-slate-900">Waiting for the host to start…</p>
                      <p className="text-sm text-slate-500">The first question appears here the moment the host opens it.</p>
                    </div>
                  ) : playingKind === 'written' ? (
                    <div className="space-y-3 pt-2">
                      {playingSecondsLeft !== null && (
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-[#f0f7ff] rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${playingSecondsLeft <= 10 ? 'bg-rose-500' : 'bg-[#2563eb]'}`}
                              style={{ width: `${Math.min(100, (playingSecondsLeft / ((playingQ?.timeLimit || 30) + playingExtraSeconds)) * 100)}%` }}
                            />
                          </div>
                          <span className={`text-sm font-black font-mono shrink-0 ${playingSecondsLeft <= 10 ? 'text-rose-600' : 'text-slate-500'}`}>
                            ⏱ {playingSecondsLeft}s
                          </span>
                        </div>
                      )}
                      {/* Written lifeline row: +30s only (50/50 needs options). */}
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => useLifeline('time')} disabled={lifelineBusy || !!lifelineUsed.time}
                          className="flex-1 min-h-[44px] px-3 rounded-2xl bg-teal-600 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50">
                          {lifelineUsed.time ? '⏱️ +30s Used' : '⏱️ +30s · 50 pts'}
                        </button>
                      </div>
                      {lifelineMsg && <p className="text-xs font-bold text-blue-700">{lifelineMsg}</p>}
                      {timedOut ? (
                        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-center">
                          <p className="text-sm font-black text-amber-700">⏰ Time&apos;s up!</p>
                          <p className="text-sm text-amber-600">Waiting for the next question…</p>
                        </div>
                      ) : (
                        <>
                          <textarea
                            value={writtenDraft}
                            onChange={e => setWrittenDraft(e.target.value)}
                            rows={3}
                            placeholder="Type your answer here…"
                            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-4 text-sm text-slate-900 outline-none focus:border-[#2563eb] resize-none"
                          />
                          <button
                            onClick={submitWrittenAnswer}
                            disabled={isSubmittingScore || !writtenDraft.trim()}
                            className="w-full py-3.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white font-bold rounded-2xl text-sm transition-all"
                          >
                            {isSubmittingScore ? 'Posting…' : '📤 Post Answer'}
                          </button>
                          <p className="text-xs text-slate-500 text-center">Spelling close enough counts — the server checks your answer.</p>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 pt-2">
                      {playingQ?.options.map((opt, oIdx) => (
                        hiddenOptions.includes(oIdx) ? null : (
                        <button
                          key={oIdx}
                          onClick={() => selectAnswer(oIdx)}
                          disabled={isSubmittingScore}
                          className="w-full text-left p-4 bg-[#f0f7ff] hover:bg-white border border-[#cfe0f5] hover:border-blue-500/50 rounded-2xl text-sm font-bold text-slate-700 hover:text-slate-900 transition-all flex justify-between items-center group shadow-sm"
                        >
                          <span>{opt}</span>
                          <span className="w-5 h-5 rounded-lg border-2 border-[#cfe0f5] group-hover:border-blue-500 group-hover:bg-blue-500/10 flex items-center justify-center font-mono text-sm text-slate-500 group-hover:text-blue-600 font-bold transition-all">
                            {String.fromCharCode(65 + oIdx)}
                          </span>
                        </button>
                        )
                      ))}
                      {/* MCQ lifeline row: 50/50 only (+30s is written-only). */}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button onClick={() => useLifeline('fifty')} disabled={lifelineBusy || !!lifelineUsed.fifty}
                          className="flex-1 min-h-[44px] px-3 rounded-2xl bg-purple-600 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50">
                          {lifelineUsed.fifty ? '🪄 50/50 Used' : '🪄 50/50 · 50 pts'}
                        </button>
                      </div>
                      {lifelineMsg && <p className="text-xs font-bold text-blue-700">{lifelineMsg}</p>}
                    </div>
                  )}
                  {activePlayingQuiz.type === 'live' && liveLeaders.length > 0 && (
                    <div className="pt-2">
                      <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-2">🏆 Live leaderboard</p>
                      <div className="space-y-1.5">
                        {liveLeaders.slice(0, 5).map(l => (
                          <div
                            key={l.userId}
                            className={`flex items-center justify-between px-3 py-2 rounded-xl text-sm font-bold ${
                              l.userId === currentUser?.id ? 'bg-blue-600/10 text-blue-700' : 'bg-[#f0f7ff] text-slate-700'
                            }`}
                          >
                            <span>#{l.rank} @{l.username || 'unknown'}</span>
                            <span className="font-mono">{l.score}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="pt-2 flex justify-end">
                    <button
                      onClick={() => setActivePlayingQuiz(null)}
                      className="px-4 py-2 text-slate-500 hover:text-rose-600 text-sm font-bold transition-all"
                    >
                      Quit Quiz
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center py-3 space-y-3 sm:py-6 sm:space-y-6">
                  <span className="text-5xl block animate-bounce">🏆</span>
                  <div className="space-y-2">
                    <h3 className="text-xl font-black text-slate-900">Arena Finished!</h3>
                    <p className="text-sm text-slate-600">
                      You successfully completed "{activePlayingQuiz.title}".
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4 max-w-sm mx-auto">
                    <div className="bg-[#f0f7ff] border border-[#cfe0f5] p-4 rounded-2xl text-center space-y-1">
                      <span className="text-xs sm:text-sm text-slate-500 uppercase tracking-wider font-extrabold">Final Score</span>
                      <h4 className="text-lg font-black text-slate-900 font-mono">
                        {quizScore} / {activePlayingQuiz.questions.length}
                      </h4>
                    </div>
                    <div className="bg-[#f0f7ff] border border-[#cfe0f5] p-4 rounded-2xl text-center space-y-1">
                      <span className="text-xs sm:text-sm text-slate-500 uppercase tracking-wider font-extrabold">Points Earned</span>
                      <h4 className="text-lg font-black text-blue-600 font-mono">
                        {quizScore === activePlayingQuiz.questions.length ? `+${activePlayingQuiz.rewardAp || 50} AP` : '0 AP'}
                      </h4>
                    </div>
                  </div>
                  <div className="p-4 bg-[#f0f7ff]/50 rounded-2xl text-sm max-w-md mx-auto text-slate-600 leading-relaxed">
                    {quizScore === activePlayingQuiz.questions.length ? (
                      <span className="text-green-600 font-semibold">
                        🎉 Perfect score! Reward claimed and successfully added to your Active Points (AP) log.
                      </span>
                    ) : (
                      <span>
                        ⚠️ You got {activePlayingQuiz.questions.length - quizScore} answers wrong. A perfect score of {activePlayingQuiz.questions.length}/{activePlayingQuiz.questions.length} is required to claim the AP reward. Better luck next time!
                      </span>
                    )}
                  </div>

                  {/* RP: rate the host (1–5 stars) after playing */}
                  <div className="max-w-md mx-auto">
                    <p className="text-sm font-black text-slate-900 mb-2">⭐ Rate the host</p>
                    <div className="flex items-center justify-center gap-1">
                      {[1, 2, 3, 4, 5].map(star => (
                        <button
                          key={star}
                          onClick={() => submitRating(star)}
                          disabled={ratingSent}
                          className="w-11 h-11 min-w-11 aspect-square text-2xl transition-all hover:scale-110 disabled:opacity-60"
                          aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                        >
                          {star <= myRating ? '⭐' : '☆'}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {ratingSent ? 'Thanks for rating!' : activePlayingQuiz.averageRating ? `Average: ${Number(activePlayingQuiz.averageRating).toFixed(1)} ★ (${activePlayingQuiz.ratingCount || 0} ratings)` : 'Tap a star to rate this quiz host.'}
                    </p>
                  </div>

                  {/* RP: winners for this quiz */}
                  <div className="max-w-md mx-auto text-left">
                    <RpWinnersSection quizId={activePlayingQuiz.id || ''} quizTitle={activePlayingQuiz.title} />
                  </div>

                  {canGiveRewardFor(activePlayingQuiz) && (
                    <button
                      onClick={() => setRewardQuiz(activePlayingQuiz)}
                      className="w-full max-w-md mx-auto bg-gradient-to-r from-[#2563eb] to-[#1e3a8a] text-white font-bold py-3.5 rounded-2xl shadow-lg text-sm transition-all"
                    >
                      🎁 Give Reward for this quiz
                    </button>
                  )}
                  <div className="flex flex-col gap-2 pt-4">
                    <button
                      onClick={() => setActivePlayingQuiz(null)}
                      disabled={isSubmittingScore}
                      className="w-full bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-bold py-3.5 rounded-2xl shadow-lg shadow-blue-600/20 hover:shadow-blue-600/30 text-sm transition-all flex flex-wrap items-center justify-center gap-2"
                    >
                      {isSubmittingScore ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
                          Submitting...
                        </>
                      ) : (
                        'Return to Deck'
                      )}
                    </button>
                    {quizScore < activePlayingQuiz.questions.length && activePlayingQuiz.type !== 'live' && (
                      <button
                        onClick={() => startPlayingQuiz(activePlayingQuiz)}
                        className="w-full bg-[#f0f7ff] hover:bg-white text-slate-600 hover:text-slate-900 font-bold py-3.5 rounded-2xl border border-[#cfe0f5] hover:border-blue-500/50 text-sm transition-all"
                      >
                        Try Again
                      </button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <QuizUpsertModal
        isOpen={upsertModalOpen}
        onClose={() => setUpsertModalOpen(false)}
        onSave={handleSaveQuiz}
        quizToEdit={selectedQuizForEdit}
        currentUser={currentUser}
        defaultType={defaultModalType}
      />

      {/* RP: Give Reward modal */}
      {rewardQuiz && currentUser && (
        <RpGiveRewardModal
          quiz={rewardQuiz as any}
          currentUser={currentUser}
          onClose={() => setRewardQuiz(null)}
          onSubmitted={() => setReloadKey(k => k + 1)}
        />
      )}

      {/* Live Quiz: host's live-answers panel */}
      {hostAnswersQuiz && (
        <LiveAnswersPanel
          quizId={hostAnswersQuiz.id || ''}
          quizTitle={hostAnswersQuiz.title}
          totalQuestions={hostAnswersQuiz.questions.length}
          onClose={() => setHostAnswersQuiz(null)}
        />
      )}
    </div>
  );
};

export default ModernQuizDashboard;

