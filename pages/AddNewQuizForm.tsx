import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { triggerToast } from '../components/NotificationToast';
import { apTransactionService } from '../services/apTransactionService';
import { API_BASE } from '../services/mongoService';

const AddNewQuizForm: React.FC = () => {
  const navigate = useNavigate();

  // Form Field States
  const [title, setTitle] = useState('');
  const [topicId, setTopicId] = useState('');
  const [host, setHost] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<'Open' | 'Closed'>('Open');
  const [isPinned, setIsPinned] = useState(false);
  const [quizType, setQuizType] = useState<'Standard' | 'Live'>('Standard');

  // ── RP Reward System fields ────────────────────────────────────────────
  const [category, setCategory] = useState<'general' | 'sports' | 'entertainment' | 'other'>('general');
  const [difficulty, setDifficulty] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [rpPool, setRpPool] = useState(220);
  const [forumThreadLink, setForumThreadLink] = useState('');
  const [isDaily, setIsDaily] = useState(false);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [templateName, setTemplateName] = useState('Standard 100/70/50');
  const [newTemplateName, setNewTemplateName] = useState('');

  const RP_TEMPLATES_KEY = 'rp_reward_templates';
  const BUILTIN_TEMPLATES: Record<string, { category: string; difficulty: string; rpPool: number }> = {
    'Standard 100/70/50': { category: 'general', difficulty: 'normal', rpPool: 220 },
    'Easy warm-up': { category: 'general', difficulty: 'easy', rpPool: 180 },
    'Hard championship': { category: 'general', difficulty: 'hard', rpPool: 400 },
  };
  const loadTemplates = (): Record<string, { category: string; difficulty: string; rpPool: number }> => {
    try {
      const saved = JSON.parse(localStorage.getItem(RP_TEMPLATES_KEY) || '{}');
      return { ...BUILTIN_TEMPLATES, ...saved };
    } catch { return BUILTIN_TEMPLATES; }
  };
  const [templates, setTemplates] = useState(loadTemplates);

  const applyTemplate = (name: string) => {
    const t = templates[name];
    if (!t) return;
    setTemplateName(name);
    setCategory(t.category as any);
    setDifficulty(t.difficulty as any);
    setRpPool(t.rpPool);
  };

  const saveCurrentAsTemplate = () => {
    const name = newTemplateName.trim();
    if (name.length < 3) return;
    const next = { ...templates, [name]: { category, difficulty, rpPool } };
    try { localStorage.setItem(RP_TEMPLATES_KEY, JSON.stringify(next)); } catch {}
    setTemplates(next);
    setTemplateName(name);
    setNewTemplateName('');
  };

  const difficultyMult = difficulty === 'easy' ? 1 : difficulty === 'normal' ? 1.5 : 2;
  const rpFor = (pos: number) => Math.min(Math.round((pos === 1 ? 100 : pos === 2 ? 70 : 50) * difficultyMult), 200);

  // UI Flow States
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [currentUserAvatar, setCurrentUserAvatar] = useState('');

  // Auto-populate Host/Username from localStorage user_session
  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) {
        const parsed = JSON.parse(sess);
        if (parsed.username) {
          setHost(parsed.username);
        } else if (parsed.name) {
          setHost(parsed.name.replace(/\s+/g, '').toLowerCase());
        }
        if (parsed.avatar) {
          setCurrentUserAvatar(parsed.avatar);
        }
      }
    } catch (e) {
      console.error('Error reading session for quiz form:', e);
    }
  }, []);

  // Form Validation Logic
  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    if (!title.trim()) {
      errors.title = 'Quiz title cannot be empty.';
    } else if (title.trim().length < 4) {
      errors.title = 'Title must be at least 4 characters.';
    }

    if (!topicId.trim()) {
      errors.topicId = 'Topic ID/Year is required (e.g. 1997 or general).';
    }

    if (!host.trim()) {
      errors.host = 'Host username is required.';
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationErrors({});

    if (!validateForm()) {
      triggerToast({
        id: 'validation-fail-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: 'Please resolve the highlighted validation errors.',
        timestamp: Date.now(),
        isRead: false
      } as any);
      return;
    }

    setIsSubmitting(true);

    try {
      const activeUid = JSON.parse(localStorage.getItem('user_session') || '{}').id || 'anonymous';

      // ── DATA MODEL SPECIFICATION ──
      const docData = {
        status,
        topic_id: topicId.trim(),
        title: title.trim(),
        created_by_username: host.trim(),
        created_by_uid: activeUid,
        short_description: description.trim(),
        is_pinned: isPinned,
        type: quizType,
        updated_at: Date.now(),

        // ── DASHBOARD SCHEMA BACKWARD COMPATIBILITY ──
        description: description.trim(),
        isPinned: isPinned,
        isClosed: status === 'Closed',
        rewardAp: 50,
        timestamp: Date.now(),
        creatorId: activeUid,
        creatorName: host.trim(),
        creatorAvatar: currentUserAvatar || 'https://picsum.photos/seed/quiz/200',
        // ── RP Reward System ──
        category,
        difficulty,
        rpPool: Math.max(0, Math.min(5000, rpPool || 0)),
        rpPoolSpent: 0,
        forumThreadId: forumThreadLink.trim() ? forumThreadLink.trim().split('/').filter(Boolean).pop() : undefined,
        forumLink: forumThreadLink.trim() || undefined,
        isDaily,
        startsAt: startsAt ? new Date(startsAt).getTime() : undefined,
        endsAt: endsAt ? new Date(endsAt).getTime() : undefined,
        questions: [
          {
            q: `Sample Question for ${title.trim()}`,
            options: ["Correct Answer Option", "Incorrect Option A", "Incorrect Option B", "Incorrect Option C"],
            correct: 0
          }
        ]
      };

      await fetch(`${API_BASE}/quizzes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(docData) });

      // Award AP for posting a quiz topic
      apTransactionService.adjustUserAP(activeUid, 'QUIZ_TOPIC_POSTED')
        .then(({ newBalance }) => {
          const saved = localStorage.getItem('user_session');
          if (saved) {
            const parsed = JSON.parse(saved);
            // FIX-06: newBalance is the canonical `ap` — sync both
            // fields, not balance_ap alone (see App.tsx).
            parsed.ap = newBalance;
            parsed.balance_ap = newBalance;
            localStorage.setItem('user_session', JSON.stringify(parsed));
            window.dispatchEvent(new Event('storage'));
          }
        })
        .catch(err => console.warn('Failed to award quiz topic AP:', err));

      triggerToast({
        id: 'quiz-add-success-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: currentUserAvatar || 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: '🎉 Quiz created successfully!',
        timestamp: Date.now(),
        isRead: false
      } as any);

      // Clear Form Fields
      setTitle('');
      setTopicId('');
      setDescription('');
      setIsPinned(false);
      
      // Redirect back to Quiz Deck
      setTimeout(() => {
        navigate('/quiz');
      }, 500);

    } catch (err: any) {
      console.error('Firestore save failed:', err);
      triggerToast({
        id: 'quiz-add-fail-' + Date.now(),
        senderId: 'system',
        senderName: 'System',
        senderAvatar: 'https://i.pravatar.cc/100?img=12',
        type: 'SYSTEM',
        message: 'Failed to write quiz to database. Try again.',
        timestamp: Date.now(),
        isRead: false
      } as any);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f0f7ff] text-[#0f172a] font-sans antialiased p-4 sm:p-6 flex flex-col justify-center items-center relative overflow-x-hidden">
      {/* Decorative Glow elements */}
      <div className="absolute top-10 left-10 w-64 h-64 bg-blue-500/5 rounded-full blur-[80px] pointer-events-none" />
      <div className="absolute bottom-10 right-10 w-64 h-64 bg-blue-500/5 rounded-full blur-[80px] pointer-events-none" />

      {/* Main Form Container */}
      <div className="bg-white rounded-3xl border border-[#cfe0f5] p-4 sm:p-8 max-w-lg w-full shadow-2xl mx-auto my-10 relative overflow-hidden">
        {/* Glow accent matching status */}
        <div className={`absolute top-0 inset-x-0 h-1 transition-all duration-300 ${
          status === 'Open' ? 'bg-green-500 shadow-[0_0_12px_rgba(34,197,94,0.4)]' : 'bg-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.4)]'
        }`} />

        <div className="text-center mb-6">
          <h2 className="text-xl font-black text-slate-900 flex flex-wrap items-center justify-center gap-2">
            🆕 Launch New Quiz
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 uppercase tracking-widest mt-1">
            Specify database tags & metadata details
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          
          {/* Title input */}
          <div className="space-y-1">
            <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Quiz Title</label>
            <input
              type="text"
              disabled={isSubmitting}
              value={title}
              onChange={e => {
                setTitle(e.target.value);
                if (validationErrors.title) {
                  setValidationErrors(prev => ({ ...prev, title: '' }));
                }
              }}
              placeholder="e.g. World Cup 2026 Finals"
              className={`bg-[#f0f7ff] border text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full transition-all duration-200 text-sm ${
                validationErrors.title ? 'border-rose-500/50 focus:border-rose-500' : 'border-[#cfe0f5]'
              }`}
            />
            {validationErrors.title && (
              <span className="text-xs sm:text-sm font-bold text-rose-600 px-2 block animate-pulse">
                ⚠️ {validationErrors.title}
              </span>
            )}
          </div>

          {/* Grid row for Topic ID & Host */}
          <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Topic ID */}
            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Topic ID</label>
              <input
                type="text"
                disabled={isSubmitting}
                value={topicId}
                onChange={e => {
                  setTopicId(e.target.value);
                  if (validationErrors.topicId) {
                    setValidationErrors(prev => ({ ...prev, topicId: '' }));
                  }
                }}
                placeholder="e.g. 1997 or general"
                className={`bg-[#f0f7ff] border text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full transition-all duration-200 text-sm ${
                  validationErrors.topicId ? 'border-rose-500/50 focus:border-rose-500' : 'border-[#cfe0f5]'
                }`}
              />
              {validationErrors.topicId && (
                <span className="text-xs sm:text-sm font-bold text-rose-600 px-2 block animate-pulse">
                  ⚠️ {validationErrors.topicId}
                </span>
              )}
            </div>

            {/* Host Username */}
            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Host Name</label>
              <input
                type="text"
                disabled={isSubmitting}
                value={host}
                onChange={e => {
                  setHost(e.target.value);
                  if (validationErrors.host) {
                    setValidationErrors(prev => ({ ...prev, host: '' }));
                  }
                }}
                placeholder="Host handle..."
                className={`bg-[#f0f7ff] border text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full transition-all duration-200 text-sm ${
                  validationErrors.host ? 'border-rose-500/50 focus:border-rose-500' : 'border-[#cfe0f5]'
                }`}
              />
              {validationErrors.host && (
                <span className="text-xs sm:text-sm font-bold text-rose-600 px-2 block animate-pulse">
                  ⚠️ {validationErrors.host}
                </span>
              )}
            </div>

          </div>

          {/* Description input */}
          <div className="space-y-1">
            <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Short Description</label>
            <textarea
              disabled={isSubmitting}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Provide a brief context or instructions for this quiz..."
              rows={3}
              className="bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full transition-all duration-200 text-sm resize-none"
            />
          </div>

          {/* ── RP Reward System ── */}
          <div className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-4 space-y-4">
            <p className="text-xs sm:text-sm font-black text-[#1e3a8a] uppercase tracking-widest">🏆 RP Reward Settings</p>

            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Reward Template</label>
              <select
                disabled={isSubmitting}
                value={templateName}
                onChange={e => applyTemplate(e.target.value)}
                className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm cursor-pointer"
              >
                {Object.keys(templates).map(t => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={newTemplateName}
                  onChange={e => setNewTemplateName(e.target.value)}
                  placeholder="Save current as template…"
                  className="flex-1 min-w-0 bg-white border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
                />
                <button
                  type="button"
                  onClick={saveCurrentAsTemplate}
                  disabled={newTemplateName.trim().length < 3}
                  className="px-4 py-2.5 bg-white border border-[#cfe0f5] text-[#2563eb] text-sm font-black rounded-xl hover:bg-blue-50 disabled:opacity-50 shrink-0"
                >
                  Save
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Category</label>
                <select
                  disabled={isSubmitting}
                  value={category}
                  onChange={e => setCategory(e.target.value as any)}
                  className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm cursor-pointer"
                >
                  <option value="general">📚 General Knowledge</option>
                  <option value="sports">⚽ Sports</option>
                  <option value="entertainment">🎬 Entertainment</option>
                  <option value="other">✨ Other</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Difficulty</label>
                <select
                  disabled={isSubmitting}
                  value={difficulty}
                  onChange={e => setDifficulty(e.target.value as any)}
                  className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm cursor-pointer"
                >
                  <option value="easy">😊 Easy (×1)</option>
                  <option value="normal">🙂 Normal (×1.5)</option>
                  <option value="hard">🔥 Hard (×2)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">RP Pool (budget, 0–5000)</label>
              <input
                type="number"
                min={0}
                max={5000}
                disabled={isSubmitting}
                value={rpPool}
                onChange={e => setRpPool(Number(e.target.value))}
                className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm"
              />
              <p className="text-xs text-slate-500 px-2">
                Prize preview: 🥇 1st {rpFor(1)} · 🥈 2nd {rpFor(2)} · 🥉 3rd {rpFor(3)} RP — no grant can exceed the pool.
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Forum Thread Link</label>
              <input
                type="text"
                disabled={isSubmitting}
                value={forumThreadLink}
                onChange={e => setForumThreadLink(e.target.value)}
                placeholder="#/forum/thread/… or full URL"
                className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm"
              />
            </div>

            <label className="flex items-center gap-2 px-2 cursor-pointer">
              <input type="checkbox" checked={isDaily} onChange={e => setIsDaily(e.target.checked)} disabled={isSubmitting} className="w-5 h-5 accent-[#2563eb]" />
              <span className="text-sm font-bold text-slate-700">📅 Daily quiz (today&apos;s fixed-prize quiz)</span>
            </label>

            {quizType === 'Live' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Starts At</label>
                  <input
                    type="datetime-local"
                    disabled={isSubmitting}
                    value={startsAt}
                    onChange={e => setStartsAt(e.target.value)}
                    className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Ends At</label>
                  <input
                    type="datetime-local"
                    disabled={isSubmitting}
                    value={endsAt}
                    onChange={e => setEndsAt(e.target.value)}
                    className="bg-white border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Status Selection with glowing accent */}
          <div className="space-y-1">
            <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Status Deck</label>
            <div className={`relative rounded-2xl transition-all duration-350 p-[1.5px] ${
              status === 'Open'
                ? 'bg-gradient-to-r from-green-500/20 via-green-500/50 to-green-500/20 shadow-[0_0_12px_rgba(34,197,94,0.15)]'
                : 'bg-gradient-to-r from-rose-500/20 via-rose-500/50 to-rose-500/20 shadow-[0_0_12px_rgba(244,63,94,0.15)]'
            }`}>
              <select
                disabled={isSubmitting}
                value={status}
                onChange={e => setStatus(e.target.value as 'Open' | 'Closed')}
                className="bg-[#f0f7ff] text-slate-900 border-none rounded-2xl p-3.5 w-full focus:outline-none text-sm cursor-pointer appearance-none"
              >
                <option value="Open" className="bg-white text-slate-900 font-semibold">🟢 Open (Available to play)</option>
                <option value="Closed" className="bg-white text-slate-900 font-semibold">🔴 Closed (Locked/Disabled)</option>
              </select>
              <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-sm text-slate-500 font-bold">
                ▼
              </div>
            </div>
          </div>

          {/* Grid row for Type & Pinned */}
          <div className="grid grid-cols-1 sm:grid-cols-1 sm:grid-cols-2 gap-4">
            
            {/* Quiz Type */}
            <div className="space-y-1">
              <label className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest px-2">Quiz Type</label>
              <select
                disabled={isSubmitting}
                value={quizType}
                onChange={e => setQuizType(e.target.value as 'Standard' | 'Live')}
                className="bg-[#f0f7ff] border border-[#cfe0f5] text-slate-900 focus:outline-none focus:border-[#2563eb] rounded-2xl p-3.5 w-full text-sm cursor-pointer"
              >
                <option value="Standard" className="bg-white text-slate-900 font-semibold">Standard</option>
                <option value="Live" className="bg-white text-slate-900 font-semibold">Live Tournament</option>
              </select>
            </div>

            {/* Pinned Switch */}
            <div className="flex flex-col justify-between p-3.5 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl text-left h-[68px]">
              <div className="flex items-center justify-between">
                <span className="text-xs sm:text-sm font-bold text-slate-500 uppercase tracking-widest">Pin Deck</span>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsPinned(!isPinned)}
                  className={`w-10 h-5.5 rounded-full relative transition-all ${
                    isPinned ? 'bg-amber-500' : 'bg-slate-200'
                  }`}
                >
                  <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-1 transition-all ${
                    isPinned ? 'left-5.5' : 'left-1'
                  }`} />
                </button>
              </div>
              <span className="text-sm font-bold text-slate-500 uppercase">Featured at top</span>
            </div>

          </div>

          {/* Submit Button */}
          <div className="pt-4">
            <button
              type="submit"
              disabled={isSubmitting}
              className={`bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] text-white font-black py-4 px-3 sm:px-6 rounded-2xl shadow-xl shadow-blue-600/20 hover:shadow-blue-600/30 w-full text-sm uppercase tracking-widest transition-all duration-150 flex flex-wrap items-center justify-center gap-2 ${
                isSubmitting ? 'opacity-80 cursor-not-allowed' : ''
              }`}
            >
              {isSubmitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-[#cfe0f5] border-t-white rounded-full animate-spin" />
                  Creating Quiz...
                </>
              ) : (
                'Launch Quiz Document'
              )}
            </button>
          </div>

        </form>

        {/* Back Link */}
        <div className="text-center mt-6">
          <button
            onClick={() => navigate('/quiz')}
            disabled={isSubmitting}
            className="text-sm font-bold text-slate-500 hover:text-blue-600 transition-colors inline-flex flex-wrap items-center gap-1 bg-transparent border-none cursor-pointer disabled:opacity-50"
          >
            ← Back to Quiz Menu
          </button>
        </div>

      </div>
    </div>
  );
};

export default AddNewQuizForm;

