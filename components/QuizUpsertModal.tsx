import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { isPremiumActive } from '../services/membership';

export interface Question {
  q: string;
  options: string[];
  correct: number;
  // ── Live Quiz: written questions ────────────────────────────────────────
  // kind 'mcq' (default) keeps the old shape. 'written' questions are
  // answered by typing: answerText is the host's correct answer, keywords
  // are extra accepted answers, timeLimit is seconds per question (15/30/60).
  kind?: 'mcq' | 'written';
  answerText?: string;
  keywords?: string[];
  timeLimit?: number;
}

export interface Quiz {
  id?: string;
  title: string;
  description: string;
  type: 'standard' | 'live';
  rewardAp: number;
  isPinned: boolean;
  isClosed: boolean;
  questions: Question[];
  creatorId: string;
  creatorName: string;
  creatorAvatar: string;
  timestamp: number;
  // ── RP Reward System (optional — older quizzes lack these) ─────────────
  category?: 'general' | 'sports' | 'entertainment' | 'other';
  difficulty?: 'easy' | 'normal' | 'hard';
  rpPool?: number;
  rpPoolSpent?: number;
  forumThreadId?: string;
  forumLink?: string;
  isDaily?: boolean;
  startsAt?: number;
  endsAt?: number;
  // ── Live Quiz: live-room state (server-managed) ─────────────────────────
  currentQuestion?: number; // index of the open live question (-1 = not started)
  startedAt?: number;
  averageRating?: number;
  ratingCount?: number;
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite-only quiz: only active Elite members may see or play it.
  eliteOnly?: boolean;
}

interface QuizUpsertModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (quiz: Omit<Quiz, 'id'> & { id?: string }) => Promise<void>;
  quizToEdit?: Quiz | null;
  currentUser: any;
  defaultType?: 'standard' | 'live';
}

const QuizUpsertModal: React.FC<QuizUpsertModalProps> = ({
  isOpen,
  onClose,
  onSave,
  quizToEdit,
  currentUser,
  defaultType = 'standard'
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'standard' | 'live'>(defaultType);
  const [rewardAp, setRewardAp] = useState(50);
  const [isPinned, setIsPinned] = useState(false);
  // ── RP Reward System ────────────────────────────────────────────────────
  // BUG (live test 2026-12-06): the modal never asked for — and never
  // sent — category/difficulty/rpPool, so every quiz created from the
  // deck's "➕ Standard Quiz" panel fell back to the server default
  // difficulty 'normal' (×1.5: 1st 150 · 2nd 105 · 3rd 75) even when the
  // host wanted Easy. These fields are persisted with the quiz, so the
  // deck card, the play screen and Give Reward all price from the same
  // difficulty (server: rp.computeQuizRp, utils/rp.js).
  const [category, setCategory] = useState<'general' | 'sports' | 'entertainment' | 'other'>('general');
  const [difficulty, setDifficulty] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [rpPool, setRpPool] = useState(220);
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite-only quiz: only active Elite members (or an admin) may create
  // one — the server 403s anything else. An Elite quiz is forced to
  // difficulty 'hard' with a pool of at least 440 (1st 200 / 2nd 140 /
  // 3rd 100 RP) by the server; the form mirrors that here.
  const [eliteOnly, setEliteOnly] = useState(false);
  const canMakeElite = isPremiumActive(currentUser) || currentUser?.role === 'admin';
  const effDifficulty = eliteOnly ? 'hard' : difficulty;
  const difficultyMult = effDifficulty === 'easy' ? 1 : effDifficulty === 'normal' ? 1.5 : 2;
  const rpFor = (pos: number) => Math.min(Math.round((pos === 1 ? 100 : pos === 2 ? 70 : 50) * difficultyMult), 200);
  const [questions, setQuestions] = useState<Question[]>([
    { q: '', options: ['', '', '', ''], correct: 0, kind: 'mcq', timeLimit: 30 }
  ]);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sync state if editing a quiz — normalize older questions (no kind yet
  // means MCQ) so the editor always works with the full shape.
  useEffect(() => {
    if (quizToEdit) {
      setTitle(quizToEdit.title);
      setDescription(quizToEdit.description);
      setType(quizToEdit.type);
      setRewardAp(quizToEdit.rewardAp || 50);
      setIsPinned(!!quizToEdit.isPinned);
      setCategory(quizToEdit.category || 'general');
      setDifficulty(quizToEdit.difficulty || 'normal');
      setRpPool(typeof quizToEdit.rpPool === 'number' ? quizToEdit.rpPool : 220);
      setEliteOnly(!!quizToEdit.eliteOnly);
      setQuestions(quizToEdit.questions && quizToEdit.questions.length > 0
        ? JSON.parse(JSON.stringify(quizToEdit.questions)).map((q: Question) => ({
            ...q,
            kind: q.kind === 'written' ? 'written' : 'mcq',
            options: Array.isArray(q.options) ? q.options : [],
            keywords: Array.isArray(q.keywords) ? q.keywords : [],
            timeLimit: [15, 30, 60].includes(Number(q.timeLimit)) ? Number(q.timeLimit) : 30,
          }))
        : [{ q: '', options: ['', '', '', ''], correct: 0, kind: 'mcq', timeLimit: 30 }]
      );
    } else {
      setTitle('');
      setDescription('');
      setType(defaultType);
      setRewardAp(50);
      setIsPinned(false);
      setCategory('general');
      setDifficulty('normal');
      setRpPool(220);
      setEliteOnly(false);
      setQuestions([{ q: '', options: ['', '', '', ''], correct: 0, kind: 'mcq', timeLimit: 30 }]);
    }
    setErrorMsg('');
  }, [quizToEdit, isOpen, defaultType]);

  if (!isOpen) return null;

  const handleAddQuestion = () => {
    setQuestions([
      ...questions,
      { q: '', options: ['', '', '', ''], correct: 0, kind: 'mcq', timeLimit: 30 }
    ]);
  };

  const handleRemoveQuestion = (qIndex: number) => {
    if (questions.length === 1) {
      setErrorMsg('A quiz must have at least one question.');
      return;
    }
    setQuestions(questions.filter((_, idx) => idx !== qIndex));
  };

  const handleQuestionChange = (qIndex: number, text: string) => {
    const updated = [...questions];
    updated[qIndex].q = text;
    setQuestions(updated);
  };

  const handleOptionChange = (qIndex: number, optIndex: number, text: string) => {
    const updated = [...questions];
    updated[qIndex].options[optIndex] = text;
    setQuestions(updated);
  };

  const handleCorrectChange = (qIndex: number, optIndex: number) => {
    const updated = [...questions];
    updated[qIndex].correct = optIndex;
    setQuestions(updated);
  };

  // Live Quiz: switch a question between MCQ and Written. Switching to
  // Written keeps the options in state (harmless — the server ignores them
  // for written questions); switching back restores 4 empty options if the
  // list was cleared.
  const handleKindChange = (qIndex: number, kind: 'mcq' | 'written') => {
    const updated = [...questions];
    const q = { ...updated[qIndex], kind };
    if (kind === 'written') {
      q.answerText = q.answerText || '';
      q.keywords = q.keywords || [];
      q.timeLimit = [15, 30, 60].includes(Number(q.timeLimit)) ? Number(q.timeLimit) : 30;
    } else if (!q.options || q.options.length === 0) {
      q.options = ['', '', '', ''];
      q.correct = 0;
    }
    updated[qIndex] = q;
    setQuestions(updated);
  };

  const handleAnswerTextChange = (qIndex: number, text: string) => {
    const updated = [...questions];
    updated[qIndex].answerText = text;
    setQuestions(updated);
  };

  const handleKeywordsChange = (qIndex: number, text: string) => {
    const updated = [...questions];
    updated[qIndex].keywords = text.split(',').map(k => k.trim()).filter(Boolean);
    setQuestions(updated);
  };

  const handleTimeLimitChange = (qIndex: number, seconds: number) => {
    const updated = [...questions];
    updated[qIndex].timeLimit = seconds;
    setQuestions(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!title.trim()) {
      setErrorMsg('Quiz title is required.');
      return;
    }

    // Validate questions
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.q.trim()) {
        setErrorMsg(`Question ${i + 1} text is empty.`);
        return;
      }
      if (q.kind === 'written') {
        const hasAnswer = (q.answerText || '').trim().length > 0;
        const hasKeywords = (q.keywords || []).some(k => k.trim().length > 0);
        if (!hasAnswer && !hasKeywords) {
          setErrorMsg(`Question ${i + 1} (written) needs a correct answer or keywords.`);
          return;
        }
        continue;
      }
      for (let j = 0; j < q.options.length; j++) {
        if (!q.options[j].trim()) {
          setErrorMsg(`Option ${j + 1} for Question ${i + 1} is empty.`);
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      const payload: Omit<Quiz, 'id'> & { id?: string } = {
        title: title.trim(),
        description: description.trim(),
        type,
        rewardAp: Number(rewardAp) || 50,
        isPinned,
        isClosed: quizToEdit ? quizToEdit.isClosed : false,
        // RP Reward System — persisted so prizes price from this difficulty.
        category,
        difficulty: eliteOnly ? 'hard' : difficulty,
        rpPool: eliteOnly
          ? Math.max(440, Math.min(5000, Number(rpPool) || 0))
          : Math.max(0, Math.min(5000, Number(rpPool) || 0)),
        eliteOnly,
        questions: questions.map(q => q.kind === 'written' ? ({
          q: q.q.trim(),
          kind: 'written' as const,
          options: [],
          correct: -1,
          answerText: (q.answerText || '').trim(),
          keywords: (q.keywords || []).map(k => k.trim()).filter(Boolean),
          timeLimit: [15, 30, 60].includes(Number(q.timeLimit)) ? Number(q.timeLimit) : 30,
        }) : ({
          q: q.q.trim(),
          kind: 'mcq' as const,
          options: q.options.map(opt => opt.trim()),
          correct: q.correct,
          timeLimit: 30,
        })),
        creatorId: quizToEdit ? quizToEdit.creatorId : (currentUser?.id || 'system'),
        creatorName: quizToEdit ? quizToEdit.creatorName : (currentUser?.username || currentUser?.name || 'admin'),
        creatorAvatar: quizToEdit ? quizToEdit.creatorAvatar : (currentUser?.avatar || 'https://picsum.photos/seed/quiz/200'),
        timestamp: quizToEdit ? quizToEdit.timestamp : Date.now()
      };

      if (quizToEdit?.id) {
        payload.id = quizToEdit.id;
      }

      await onSave(payload);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save quiz.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-[#0f2040]/70 backdrop-blur-md overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="relative w-full max-w-full max-w-3xl mx-auto px-4 sm:px-6 bg-white border border-[#cfe0f5] rounded-[2.5rem] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        >
          {/* Decorative glows */}
          <div className="absolute top-0 left-1/4 w-48 h-48 bg-indigo-500/10 rounded-full blur-[80px] pointer-events-none" />
          <div className="absolute bottom-0 right-1/4 w-48 h-48 bg-blue-500/10 rounded-full blur-[80px] pointer-events-none" />

          {/* Modal Header */}
          <div className="p-4 sm:p-6 border-b border-[#cfe0f5] flex items-center justify-between bg-blue-200">
            <div>
              <h3 className="text-xl font-black text-slate-900 flex flex-wrap items-center gap-2">
                {quizToEdit ? '✏️ Edit Quiz' : '➕ Create New Quiz'}
                <span className={`text-xs sm:text-sm font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full ${
                  type === 'live'
                    ? 'bg-rose-500/10 text-rose-600 border border-rose-500/20'
                    : 'bg-indigo-500/10 text-blue-600 border border-indigo-500/20'
                }`}>
                  {type === 'live' ? 'LIVE QUIZ' : 'STANDARD'}
                </span>
              </h3>
              <p className="text-sm text-slate-400 mt-1">
                Configure rewards, details, and dynamic questions.
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-2.5 text-slate-400 hover:text-slate-900 bg-slate-100/50 hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all"
            >
              <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Form Content */}
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 sm:space-y-6">
            {errorMsg && (
              <div className="p-4 bg-rose-500/10 border border-rose-500/20 text-rose-600 rounded-2xl text-sm font-bold text-center">
                ⚠️ {errorMsg}
              </div>
            )}

            {/* Basic Info Grid */}
            <div className="grid grid-cols-1 md:grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Quiz Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Enter cricket, gaming or history topic..."
                  className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">AP Reward Points</label>
                <input
                  type="number"
                  min={5}
                  max={500}
                  required
                  value={rewardAp}
                  onChange={e => setRewardAp(Number(e.target.value))}
                  placeholder="e.g. 50"
                  className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                />
              </div>

              <div className="col-span-1 md:col-span-2 space-y-1.5">
                <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Short Description</label>
                <textarea
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={2}
                  placeholder="Briefly state rules, topic, and details..."
                  className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all resize-none"
                />
              </div>

              {/* Toggles */}
              <div className="flex items-center justify-between p-4 bg-blue-200 border border-[#cfe0f5] rounded-2xl">
                <div className="text-left">
                  <h4 className="text-sm font-bold text-slate-900">📌 Pin to Top</h4>
                  <p className="text-xs sm:text-sm text-slate-400">Featured quiz prioritised in search deck.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPinned(!isPinned)}
                  className={`w-12 h-6 rounded-full relative transition-all ${
                    isPinned ? 'bg-amber-500' : 'bg-slate-200'
                  }`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white absolute top-1 transition-all ${
                    isPinned ? 'left-7' : 'left-1'
                  }`} />
                </button>
              </div>

              <div className="flex items-center justify-between p-4 bg-blue-200 border border-[#cfe0f5] rounded-2xl">
                <div className="text-left">
                  <h4 className="text-sm font-bold text-slate-900">⚡ Launch Type</h4>
                  <p className="text-xs sm:text-sm text-slate-400">Live tournaments trigger glows & notifications.</p>
                </div>
                <div className="flex bg-[#f0f7ff] border border-[#cfe0f5] p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setType('standard')}
                    className={`px-3 py-1 text-xs sm:text-sm font-bold rounded-lg transition-all ${
                      type === 'standard'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Std
                  </button>
                  <button
                    type="button"
                    onClick={() => setType('live')}
                    className={`px-3 py-1 text-xs sm:text-sm font-bold rounded-lg transition-all ${
                      type === 'live'
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-400'
                    }`}
                  >
                    Live
                  </button>
                </div>
              </div>
            </div>

            {/* ── RP Reward Settings ─────────────────────────────────────── */}
            <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-4 space-y-4">
              <p className="text-xs sm:text-sm font-black text-[#1e3a8a] uppercase tracking-widest">🏆 RP Reward Settings</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Category</label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value as any)}
                    className="w-full bg-white border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all cursor-pointer"
                  >
                    <option value="general">📚 General Knowledge</option>
                    <option value="sports">⚽ Sports</option>
                    <option value="entertainment">🎬 Entertainment</option>
                    <option value="other">✨ Other</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Difficulty</label>
                  <select
                    value={difficulty}
                    disabled={eliteOnly}
                    onChange={e => setDifficulty(e.target.value as any)}
                    className="w-full bg-white border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all cursor-pointer disabled:opacity-50"
                  >
                    <option value="easy">😊 Easy (×1)</option>
                    <option value="normal">🙂 Normal (×1.5)</option>
                    <option value="hard">🔥 Hard (×2)</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">RP Pool (budget, 0–5000)</label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={rpPool}
                  onChange={e => setRpPool(Number(e.target.value))}
                  className="w-full bg-white border border-[#cfe0f5] rounded-2xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                />
                <p className="text-xs text-slate-500 px-1">
                  Prize preview: 🥇 1st {rpFor(1)} · 🥈 2nd {rpFor(2)} · 🥉 3rd {rpFor(3)} RP — no grant can exceed the pool.
                </p>
              </div>
              {/* Elite-only quiz (Phase 4): Elite members only, 1st 200 / 2nd 140 / 3rd 100 RP */}
              {canMakeElite && (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 cursor-pointer">
                    <input type="checkbox" checked={eliteOnly} onChange={e => setEliteOnly(e.target.checked)} className="w-4 h-4 accent-amber-500" />
                    <span className="text-sm font-black text-amber-800">👑 Elite-only quiz</span>
                  </label>
                  <p className="text-xs text-slate-500 px-1">
                    {eliteOnly
                      ? 'Only active Elite members can see or play this quiz. Difficulty is forced to Hard (×2) and the pool to at least 440 RP — 1st 200 · 2nd 140 · 3rd 100 RP.'
                      : 'Tick to make this quiz Elite-only — bigger RP prizes, Elite players only.'}
                  </p>
                </div>
              )}
            </div>

            {/* Questions Header */}
            <div className="border-t border-[#cfe0f5] pt-6 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-black text-slate-900">📝 Quiz Questions ({questions.length})</h4>
                <p className="text-xs sm:text-sm text-slate-400">Compose questions, option arrays, and mark correct indices.</p>
              </div>
              <button
                type="button"
                onClick={handleAddQuestion}
                className="flex flex-wrap items-center gap-1.5 text-sm font-bold px-4 py-2 bg-indigo-600/10 hover:bg-indigo-600 text-indigo-400 hover:text-white border border-indigo-500/20 rounded-xl transition-all"
              >
                <span>➕</span> Add Question
              </button>
            </div>

            {/* Dynamic Questions List */}
            <div className="space-y-3 sm:space-y-6">
              {questions.map((q, qIdx) => (
                <div
                  key={qIdx}
                  className="p-5 bg-blue-200 border border-[#cfe0f5] rounded-3xl relative space-y-4"
                >
                  {/* Remove button */}
                  {questions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveQuestion(qIdx)}
                      className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-rose-600 bg-slate-100/80 hover:bg-rose-500/10 border border-[#cfe0f5] hover:border-rose-500/20 rounded-xl transition-all"
                      title="Remove question"
                    >
                      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-xs sm:text-sm font-black text-blue-600">
                      {qIdx + 1}
                    </span>
                    <span className="text-xs sm:text-sm font-black text-slate-400 uppercase tracking-widest">Question Details</span>
                    {/* Live Quiz: MCQ vs Written toggle */}
                    <div className="ml-auto flex bg-[#f0f7ff] border border-[#cfe0f5] p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => handleKindChange(qIdx, 'mcq')}
                        className={`px-3 py-1.5 min-h-[32px] text-xs sm:text-sm font-bold rounded-lg transition-all ${
                          q.kind !== 'written' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        🔘 MCQ
                      </button>
                      <button
                        type="button"
                        onClick={() => handleKindChange(qIdx, 'written')}
                        className={`px-3 py-1.5 min-h-[32px] text-xs sm:text-sm font-bold rounded-lg transition-all ${
                          q.kind === 'written' ? 'bg-emerald-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        ✍️ Written
                      </button>
                    </div>
                  </div>

                  {/* Question Text */}
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      required
                      value={q.q}
                      onChange={e => handleQuestionChange(qIdx, e.target.value)}
                      placeholder="Write the question text..."
                      className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                    />
                  </div>

                  {q.kind === 'written' ? (
                    /* Written question: correct answer + keywords + time limit.
                       Players type their answer; the server grades it. */
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Correct answer (players type this)</label>
                        <input
                          type="text"
                          value={q.answerText || ''}
                          onChange={e => handleAnswerTextChange(qIdx, e.target.value)}
                          placeholder="e.g. Dhaka"
                          className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Also accept (keywords, comma-separated)</label>
                        <input
                          type="text"
                          value={(q.keywords || []).join(', ')}
                          onChange={e => handleKeywordsChange(qIdx, e.target.value)}
                          placeholder="e.g. dhaka, capital of bangladesh"
                          className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-3 px-4 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                        />
                        <p className="text-xs sm:text-sm text-slate-400 px-1">Matching ignores case and extra spaces; a keyword must appear as a whole word.</p>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest px-1">Time per answer</label>
                        <div className="flex gap-2">
                          {[15, 30, 60].map(sec => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => handleTimeLimitChange(qIdx, sec)}
                              className={`flex-1 py-2.5 min-h-[44px] text-sm font-black rounded-xl border transition-all ${
                                (q.timeLimit || 30) === sec
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-[#f0f7ff] text-slate-500 border-[#cfe0f5]'
                              }`}
                            >
                              {sec}s
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                  /* Options List */
                  <div className="grid grid-cols-1 md:grid-cols-1 sm:grid-cols-2 gap-4 gap-3">
                    {q.options.map((opt, optIdx) => (
                      <div key={optIdx} className="flex flex-wrap items-center gap-2">
                        {/* Radio select for correct answer */}
                        <button
                          type="button"
                          onClick={() => handleCorrectChange(qIdx, optIdx)}
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
                            q.correct === optIdx
                              ? 'bg-green-500/10 border-green-500 text-green-600 shadow-[0_0_12px_rgba(34,197,94,0.2)]'
                              : 'bg-[#f0f7ff] border-[#cfe0f5] text-slate-500 hover:border-[#cfe0f5]'
                          }`}
                          title="Mark as correct option"
                        >
                          {q.correct === optIdx ? '✓' : String.fromCharCode(65 + optIdx)}
                        </button>
                        <input
                          type="text"
                          required
                          value={opt}
                          onChange={e => handleOptionChange(qIdx, optIdx, e.target.value)}
                          placeholder={`Option ${optIdx + 1}...`}
                          className="flex-1 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl py-2 px-3.5 focus:border-indigo-500 text-sm text-slate-900 outline-none transition-all"
                        />
                      </div>
                    ))}
                  </div>
                  )}
                </div>
              ))}
            </div>
          </form>

          {/* Modal Footer */}
          <div className="p-4 sm:p-6 border-t border-[#cfe0f5] bg-blue-200 flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-3 text-sm font-bold text-slate-400 hover:text-slate-900 bg-slate-100/40 hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all"
            >
              Cancel
            </button>
            <button
              onClick={handleSubmit}
              disabled={isSubmitting}
              className="px-3 sm:px-6 py-3 text-sm font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl shadow-lg shadow-indigo-600/20 transition-all flex flex-wrap items-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Quiz Configuration'
              )}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default QuizUpsertModal;

