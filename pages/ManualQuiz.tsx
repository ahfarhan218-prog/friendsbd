import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { useStaffPinAction, isStaffPinRequiredError } from '../components/StaffPinGate';
import { GameClosedCard, formatDhakaDateTime } from '../components/GameClosedCard';

// Manual Forum Quiz (2026-12-24): announcement board for forum-topic
// quizzes. Tabs All · Upcoming · Running · Closed, last quiz first,
// compact list cards in the site navy/blue palette. Final info (End
// Time / Time left / Participants) shows only after a
// quiz closes. Winner Selection is Admin / Staff-Host only — the
// server enforces it; this page only mirrors the flags it returns.
type Tab = 'all' | 'upcoming' | 'running' | 'closed';
interface Winner {
  position: number; userId: string; name: string; username?: string; avatar?: string;
  rpAmount: number; plussesAmount?: number; status?: string;
}
interface Quiz {
  id: string; serial: number; quizCode: string; topicId: string; topicTitle: string;
  topicLink: string; hostId: string; hostName: string; hostUsername?: string;
  hostAvatar?: string; hostRole?: string; quizType: 'live' | 'non-live';
  status: 'running' | 'upcoming' | 'closed' | 'cancelled'; startAt: number;
  rulesLink: string; rewardStatus: string; winners: Winner[];
  canManage: boolean; canSelectWinners: boolean; isAdmin: boolean;
  endAt?: number; closedAt?: number; participants?: number | null;
}
interface Participant { userId: string; name: string; username?: string; avatar?: string; replyCount: number; role?: string }

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'all', label: 'All', icon: '📋' },
  { id: 'upcoming', label: 'Upcoming', icon: '⏳' },
  { id: 'running', label: 'Running', icon: '🟢' },
  { id: 'closed', label: 'Closed', icon: '🔒' },
];

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, { headers: getAuthHeaders(), ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { code: data.code, status: res.status });
  return data;
}
const post = (path: string, body: any = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });

function toast(message: string) {
  triggerToast({ id: 'mq-' + Date.now(), senderId: 'system', senderName: 'Quiz', senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false } as any);
}
function fmtTime(ts?: number) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}
function countdown(target: number, now: number) {
  const diff = Math.max(0, target - now);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
}
function toLocalInput(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 py-1 border-b border-[#eef4fd] last:border-0">
    <span className="text-[11px] font-black uppercase tracking-wide text-slate-400">{label}</span>
    <span className="text-[13px] font-bold text-[#1e3a8a] text-right min-w-0 truncate">{children}</span>
  </div>
);

const ManualQuiz: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const initialTab = (['all', 'upcoming', 'running', 'closed'].includes(params.get('tab') || '')
    ? params.get('tab') : 'all') as Tab;
  const [tab, setTab] = useState<Tab>(initialTab);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ running: 0, upcoming: 0, closed: 0, all: 0 });
  const [viewer, setViewer] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState('');

  // Add / edit form
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Quiz | null>(null);
  const [topicId, setTopicId] = useState('');
  const [lookup, setLookup] = useState<any>(null);
  const [lookupError, setLookupError] = useState('');
  const [quizType, setQuizType] = useState<'live' | 'non-live'>('non-live');
  const [startLocal, setStartLocal] = useState(() => toLocalInput(Date.now() + 60 * 60000));
  const [endLocal, setEndLocal] = useState(() => toLocalInput(Date.now() + 3 * 60 * 60000));
  const [rulesLink, setRulesLink] = useState('/rules?tab=quiz');
  const [formBusy, setFormBusy] = useState(false);

  // Winner selection
  const [winnerQuiz, setWinnerQuiz] = useState<Quiz | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [picks, setPicks] = useState<Record<number, { userId: string; rp: string; plusses: string }>>({
    1: { userId: '', rp: '50', plusses: '0' },
    2: { userId: '', rp: '40', plusses: '0' },
    3: { userId: '', rp: '30', plusses: '0' },
  });
  const [winnerBusy, setWinnerBusy] = useState(false);
  const winnerParamHandled = useRef(false);
  const { runWithPin, pinModal } = useStaffPinAction();

  const load = useCallback(async (t: Tab, q: string) => {
    try {
      const data = await api(`/manual-quizzes?tab=${t}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      setQuizzes(Array.isArray(data.quizzes) ? data.quizzes : []);
      setCounts(data.counts || {});
      setViewer(data.viewer || null);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not load quizzes.');
    } finally { setLoaded(true); }
  }, []);

  useEffect(() => { load(tab, search); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(() => load(tab, search), 350);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setInterval(() => load(tab, search), 30000);
    return () => { clearInterval(tick); clearInterval(refresh); };
  }, [tab, search, load]);

  const pickTab = (t: Tab) => { setTab(t); setParams({ tab: t }, { replace: true }); };
  const isStaff = !!viewer?.isStaff;
  const latestSerial = useMemo(() => Math.max(0, ...quizzes.map(q => q.serial)), [quizzes]);

  const openAdd = () => {
    setEditing(null); setTopicId(''); setLookup(null); setLookupError('');
    setQuizType('non-live'); setRulesLink('/rules?tab=quiz');
    setStartLocal(toLocalInput(Date.now() + 60 * 60000));
    setEndLocal(toLocalInput(Date.now() + 3 * 60 * 60000));
    setShowForm(true);
  };
  const openEdit = (quiz: Quiz) => {
    setEditing(quiz); setTopicId(quiz.topicId);
    setLookup({ topic: { topicId: quiz.topicId, title: quiz.topicTitle, host: { name: quiz.hostName, role: quiz.hostRole } } });
    setLookupError(''); setQuizType(quiz.quizType);
    setRulesLink(quiz.rulesLink);
    setStartLocal(toLocalInput(quiz.startAt));
    setEndLocal(toLocalInput(Date.now() + 3 * 60 * 60000));
    setShowForm(true);
  };

  const doLookup = async (id: string) => {
    const clean = id.trim();
    if (!clean) { setLookup(null); return null; }
    try {
      const data = await api(`/manual-quizzes/topic-lookup/${encodeURIComponent(clean)}`);
      setLookup(data); setLookupError('');
      return data;
    } catch (e: any) {
      if (isStaffPinRequiredError(e)) throw e;
      setLookup(null); setLookupError(e?.message || 'Topic not found.');
      return null;
    }
  };

  const doSubmitForm = async () => {
    if (formBusy) return;
    const startAt = new Date(startLocal).getTime();
    const endAt = new Date(endLocal).getTime();
    if (!topicId.trim()) { toast('❌ Enter the forum Topic ID first.'); return; }
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) {
      toast('❌ End time must be after the start time.');
      return;
    }
    setFormBusy(true);
    try {
      // Auto-check the topic on submit too, so the button never sits
      // silently disabled waiting for a separate Find tap.
      if (!editing && String(lookup?.topic?.topicId ?? '') !== topicId.trim()) {
        const found = await doLookup(topicId);
        if (!found?.topic) { toast('❌ Topic not found. Check the Topic ID.'); return; }
        if (found.alreadyAdded) { toast('❌ This topic already has a quiz.'); return; }
      }
      const body = {
        topicId: topicId.trim(), quizType,
        startAt,
        endAt,
        rulesLink,
      };
      if (editing) {
        await api(`/manual-quizzes/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        toast('✅ Quiz updated.');
      } else {
        const data = await post('/manual-quizzes', body);
        toast(`✅ Quiz ${data.quiz?.quizCode || ''} added.`);
      }
      setShowForm(false);
      await load(tab, search);
    } catch (e: any) {
      if (isStaffPinRequiredError(e)) throw e;
      toast(`❌ ${e?.message || 'Could not save quiz.'}`);
    } finally { setFormBusy(false); }
  };
  const submitForm = () => runWithPin(doSubmitForm);

  const doAct = async (quiz: Quiz, path: string, body: any, okMessage: string) => {
    if (busyId) return;
    setBusyId(quiz.id);
    try {
      await post(`/manual-quizzes/${quiz.id}/${path}`, body);
      toast(okMessage);
      await load(tab, search);
    } catch (e: any) {
      if (isStaffPinRequiredError(e)) throw e;
      toast(`❌ ${e?.message || 'Action failed.'}`);
    } finally { setBusyId(''); }
  };
  const act = (quiz: Quiz, path: string, body: any, okMessage: string) =>
    runWithPin(() => doAct(quiz, path, body, okMessage));

  const doCancelQuiz = async (quiz: Quiz) => {
    setBusyId(quiz.id);
    try {
      await api(`/manual-quizzes/${quiz.id}`, { method: 'PATCH', body: JSON.stringify({ cancel: true }) });
      toast('✅ Quiz cancelled.');
      await load(tab, search);
    } catch (e: any) {
      if (isStaffPinRequiredError(e)) throw e;
      toast(`❌ ${e?.message || 'Cancel failed.'}`);
    } finally { setBusyId(''); }
  };
  const cancelQuiz = (quiz: Quiz) => {
    if (!window.confirm(`Cancel ${quiz.quizCode} "${quiz.topicTitle}"?`)) return;
    runWithPin(() => doCancelQuiz(quiz));
  };

  const doOpenWinners = useCallback(async (quiz: Quiz) => {
    setWinnerQuiz(quiz); setParticipants([]);
    try {
      const data = await api(`/manual-quizzes/${quiz.id}/winner-selection`);
      setParticipants(Array.isArray(data.participants) ? data.participants : []);
      if (data.quiz) setWinnerQuiz(data.quiz);
    } catch (e: any) {
      setWinnerQuiz(null);
      if (isStaffPinRequiredError(e)) throw e;
      toast(`❌ ${e?.message || 'Winner Selection could not open.'}`);
    }
  }, []);
  const openWinners = useCallback((quiz: Quiz) => runWithPin(() => doOpenWinners(quiz)), [runWithPin, doOpenWinners]);

  // Deep link from the topic page: /manual-quiz?tab=closed&winners=<id>
  useEffect(() => {
    const id = params.get('winners');
    if (!id || winnerParamHandled.current || !loaded) return;
    const quiz = quizzes.find(q => q.id === id);
    if (quiz && quiz.canSelectWinners) {
      winnerParamHandled.current = true;
      openWinners(quiz);
    }
  }, [params, quizzes, loaded, openWinners]);

  const doSubmitWinners = async () => {
    if (!winnerQuiz || winnerBusy) return;
    const winners = [1, 2, 3]
      .filter(pos => picks[pos].userId)
      .map(pos => ({
        position: pos, userId: picks[pos].userId,
        rpAmount: Number(picks[pos].rp) || 0,
        plussesAmount: Number(picks[pos].plusses) || 0,
      }));
    if (!winners.length) { toast('❌ Select at least the 1st winner.'); return; }
    setWinnerBusy(true);
    try {
      await post(`/manual-quizzes/${winnerQuiz.id}/reward-request`, { winners });
      toast('🏆 Reward request sent — status Pending. Admin approval will give the RP.');
      setWinnerQuiz(null);
      await load(tab, search);
    } catch (e: any) {
      if (isStaffPinRequiredError(e)) throw e;
      toast(`❌ ${e?.message || 'Reward request failed.'}`);
    } finally { setWinnerBusy(false); }
  };
  const submitWinners = () => runWithPin(doSubmitWinners);

  const statusPill = (quiz: Quiz) => {
    if (quiz.status === 'running') return <span className="px-2 py-0.5 rounded-full bg-[#2563eb] text-white text-[11px] font-black">🟢 Running</span>;
    if (quiz.status === 'upcoming') return <span className="px-2 py-0.5 rounded-full bg-[#dbeafe] text-[#1e3a8a] text-[11px] font-black">⏳ Upcoming</span>;
    return <span className="px-2 py-0.5 rounded-full bg-white border border-[#cfe0f5] text-slate-500 text-[11px] font-black">🔒 Closed</span>;
  };
  const rewardPill = (quiz: Quiz) => {
    if (quiz.status !== 'closed' || !quiz.rewardStatus || quiz.rewardStatus === 'none') return null;
    const map: Record<string, string> = {
      pending: '⏳ Reward Pending', given: '✅ Reward Given', done: '🏁 Done', rejected: '↩️ Reward Rejected',
    };
    return <span className="px-2 py-0.5 rounded-full bg-[#eff6ff] border border-dashed border-[#93b8ec] text-[#1e3a8a] text-[11px] font-black">{map[quiz.rewardStatus] || quiz.rewardStatus}</span>;
  };

  const formBody = (
    <div className="space-y-3">
      <div>
        <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Topic ID</label>
        <div className="flex gap-2 mt-1">
          <input
            value={topicId} disabled={!!editing}
            onChange={e => { setTopicId(e.target.value); setLookup(null); setLookupError(''); }}
            onBlur={e => { if (e.target.value.trim()) runWithPin(async () => { await doLookup(e.target.value); }); }}
            placeholder="Forum Topic ID"
            className="flex-1 min-w-0 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none focus:border-[#2563eb] disabled:opacity-60"
          />
          {!editing && (
            <button type="button" onClick={() => runWithPin(async () => { await doLookup(topicId); })} className="shrink-0 px-4 rounded-xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white text-sm font-black shadow-md shadow-blue-200 ring-1 ring-blue-300/60 transition hover:brightness-110 active:scale-95">🔎 Find</button>
          )}
        </div>
        {lookupError && <p className="text-xs font-bold text-red-600 mt-1">{lookupError}</p>}
        {lookup?.alreadyAdded && <p className="text-xs font-bold text-red-600 mt-1">This topic already has a quiz (Q-{String(lookup.alreadyAdded.serial).padStart(3, '0')}).</p>}
      </div>
      <div>
        <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Topic Title (auto)</label>
        <input readOnly value={lookup?.topic?.title || ''} placeholder="Topic ID dile auto asbe"
          className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2.5 text-sm font-bold text-slate-600 outline-none" />
      </div>
      <div>
        <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Host (auto — topic creator)</label>
        <input readOnly value={lookup?.topic?.host ? `${lookup.topic.host.name} (${lookup.topic.host.role})` : ''} placeholder="Auto"
          className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2.5 text-sm font-bold text-slate-600 outline-none" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Quiz Type</label>
          <select value={quizType} onChange={e => setQuizType(e.target.value as any)}
            className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none">
            <option value="non-live">Non-Live</option>
            <option value="live">Live</option>
          </select>
        </div>
        <div>
          <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Start Date &amp; Time</label>
          <input type="datetime-local" value={startLocal} onChange={e => setStartLocal(e.target.value)}
            className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none" />
        </div>
        <div>
          <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">End Date &amp; Time</label>
          <input type="datetime-local" value={endLocal} onChange={e => setEndLocal(e.target.value)}
            className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none" />
        </div>
      </div>
      <div>
        <label className="text-[11px] font-black uppercase tracking-wide text-slate-400">Rules Link</label>
        <input value={rulesLink} onChange={e => setRulesLink(e.target.value)}
          className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-[#f0f7ff] px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none" />
      </div>
      <p className="text-xs font-medium text-slate-500">
        🔔 Host push 10 minutes before · all members push 5 minutes before · Running push at start.
      </p>
      <div className="sticky bottom-0 -mx-5 px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-[#e3eefb]">
        {!editing && !lookup?.topic && (
          <p className="text-center text-[11px] font-bold text-slate-400 pb-2">Enter a Topic ID and tap Add Quiz — title and host are checked automatically.</p>
        )}
        <button type="button" disabled={formBusy}
          onClick={submitForm} aria-label={editing ? 'Save quiz changes' : 'Add Quiz'}
          className="group relative w-full min-h-[54px] overflow-hidden rounded-2xl bg-gradient-to-r from-[#1e3a8a] via-[#2563eb] to-[#0ea5e9] text-white font-black text-base shadow-lg shadow-blue-300/70 ring-1 ring-blue-400/50 transition duration-200 hover:shadow-xl hover:shadow-blue-300 hover:brightness-110 active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100">
          <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-white/15" aria-hidden="true" />
          <span className="relative flex items-center justify-center gap-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-lg leading-none text-[#2563eb] shadow-inner transition group-hover:rotate-90" aria-hidden="true">{editing ? '💾' : '+'}</span>
            {formBusy ? 'Saving…' : editing ? 'Save Changes' : 'Add Quiz'}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f0f7ff] px-3 sm:px-6 py-4 pb-28 sm:pb-10">
      <div className="max-w-[1232px] mx-auto space-y-3">
        {/* Compact navy header */}
        <div className="rounded-3xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white px-4 sm:px-6 py-4 shadow-lg shadow-blue-200/60">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[180px]">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-blue-200">FriendsBD · Forum Quiz</p>
              <h1 className="text-xl sm:text-2xl font-black leading-tight">🧠 Quiz Announcement</h1>
              <p className="text-xs sm:text-sm text-blue-100 font-medium">Manual quiz in forum topics — reply in the topic to play.</p>
            </div>
            <div className="flex gap-2 text-center">
              {TABS.slice(0, 3).map(t => (
                <div key={t.id} className="bg-white/15 rounded-2xl px-3 py-2 min-w-[64px]">
                  <div className="text-lg font-black leading-none">{counts[t.id] || 0}</div>
                  <div className="text-[10px] font-black uppercase tracking-wide text-blue-100">{t.label}</div>
                </div>
              ))}
            </div>
            {isStaff && (
              <button type="button" onClick={openAdd} aria-label="Add Quiz"
                className="group relative overflow-hidden rounded-2xl bg-gradient-to-r from-white via-[#dbeafe] to-white px-4 py-2.5 text-sm font-black text-[#1e3a8a] shadow-lg shadow-blue-950/25 ring-1 ring-white/80 transition duration-200 hover:-translate-y-0.5 hover:shadow-xl active:translate-y-0 active:scale-95">
                <span className="flex items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-[#1e3a8a] to-[#2563eb] text-base leading-none text-white shadow transition group-hover:rotate-90" aria-hidden="true">+</span>
                  Add Quiz
                </span>
              </button>
            )}
          </div>
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search quiz title, Topic ID, host, Q-001…"
            className="w-full mt-3 rounded-xl bg-white px-3 py-2.5 text-sm font-bold text-[#1e3a8a] placeholder:text-slate-400 outline-none"
          />
        </div>

        {/* Tabs: All · Upcoming · Running · Closed */}
        <div className="flex gap-1.5 bg-white border border-[#cfe0f5] rounded-2xl p-1.5 overflow-x-auto">
          {TABS.map(t => (
            <button key={t.id} onClick={() => pickTab(t.id)}
              className={`flex-1 whitespace-nowrap px-3 py-2 rounded-xl text-sm font-black transition ${tab === t.id ? 'bg-[#2563eb] text-white shadow' : 'text-[#1e3a8a] hover:bg-[#eff6ff]'}`}>
              {t.icon} {t.label} <span className="opacity-70">({counts[t.id] || 0})</span>
            </button>
          ))}
        </div>

        {error && <div className="bg-white border border-red-200 text-red-600 font-bold text-sm rounded-2xl px-4 py-3">{error}</div>}
        {!loaded && <div className="bg-white border border-[#cfe0f5] rounded-2xl px-4 py-8 text-center font-black text-slate-400 animate-pulse">Loading quizzes…</div>}
        {loaded && quizzes.length === 0 && (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl px-4 py-10 text-center">
            <div className="text-4xl">🧠</div>
            <p className="font-black text-[#1e3a8a] mt-2">No {tab === 'all' ? '' : tab} quiz yet</p>
            <p className="text-sm text-slate-500 font-medium">Staff will announce the next forum quiz here.</p>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {quizzes.map(quiz => {
            const needsStaffControls = quiz.canManage || quiz.canSelectWinners || (quiz.isAdmin && quiz.rewardStatus === 'pending');
            if (quiz.status !== 'running' && !needsStaffControls) {
              const winnerText = quiz.winners.length
                ? [...quiz.winners].sort((a, b) => a.position - b.position).map(w => `${ordinal(w.position)} ${w.name} (${w.rpAmount} RP${w.plussesAmount ? ` + ${w.plussesAmount} Plusses` : ''})`).join(' · ')
                : '';
              return (
                <GameClosedCard
                  key={quiz.id}
                  icon="🧠"
                  name={quiz.topicTitle}
                  pill={quiz.status}
                  tone={quiz.status === 'upcoming' ? 'waiting' : 'closed'}
                  meta={<>{quiz.quizCode} · Host {quiz.hostName} · {quiz.quizType === 'live' ? 'Live' : 'Non-Live'}<br />{quiz.status === 'upcoming'
                    ? <>Starts {formatDhakaDateTime(quiz.startAt)}</>
                    : quiz.status === 'closed'
                      ? <>{winnerText || `Ended ${fmtTime(quiz.endAt)} · Participants ${quiz.participants ?? '—'}`}</>
                      : <>This quiz was cancelled.</>}</>}
                  countdownLabel={quiz.status === 'upcoming' ? 'Starts in' : undefined}
                  countdown={quiz.status === 'upcoming' ? countdown(quiz.startAt, now) : undefined}
                  actionLabel={quiz.status === 'closed' ? 'View Results' : 'Open Topic'}
                  actionTo={quiz.topicLink}
                />
              );
            }
            return (
            <article key={quiz.id} className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-sm">
              <div className="flex items-start gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-full bg-[#1e3a8a] text-white text-[11px] font-black">{quiz.quizCode}</span>
                {quiz.serial === latestSerial && tab === 'all' && (
                  <span className="px-2 py-0.5 rounded-full bg-[#2563eb] text-white text-[11px] font-black">Latest</span>
                )}
                {statusPill(quiz)}
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${quiz.quizType === 'live' ? 'bg-[#1e3a8a] text-white' : 'bg-[#dbeafe] text-[#1e3a8a]'}`}>
                  {quiz.quizType === 'live' ? '🔴 Live' : 'Non-Live'}
                </span>
                {rewardPill(quiz)}
              </div>
              <button onClick={() => navigate(quiz.topicLink)} className="block text-left mt-2 font-black text-[#1e3a8a] leading-snug hover:text-[#2563eb]">
                {quiz.topicTitle}
              </button>

              <div className="mt-2">
                <Row label="Topic ID">{quiz.topicId}</Row>
                <Row label="Host">
                  <Link
                    to={`/profile/${encodeURIComponent(quiz.hostUsername || quiz.hostId)}`}
                    className="inline-flex items-center gap-1.5 font-black text-[#1e3a8a] hover:text-[#2563eb] hover:underline"
                    aria-label={`View ${quiz.hostName}'s profile`}
                  >
                    {quiz.hostAvatar && <img src={quiz.hostAvatar} alt="" className="w-5 h-5 rounded-full object-cover" />}
                    {quiz.hostName}
                    {quiz.hostRole && quiz.hostRole !== 'user' && (
                      <span className="px-1.5 py-0.5 rounded bg-[#dbeafe] text-[10px] font-black uppercase">{quiz.hostRole}</span>
                    )}
                  </Link>
                </Row>
                <Row label="Quiz Type">{quiz.quizType === 'live' ? 'Live' : 'Non-Live'}</Row>
                <Row label="Start Time">{fmtTime(quiz.startAt)}</Row>
                {quiz.status === 'upcoming' && (
                  <Row label="Starts In"><span className="tabular-nums">{countdown(quiz.startAt, now)}</span></Row>
                )}
                {quiz.status === 'running' && (
                  <Row label="Status">🟢 Running — reply in the topic now</Row>
                )}
                {quiz.status === 'closed' && (
                  <>
                    <Row label="End Time">{fmtTime(quiz.endAt)}</Row>
                    <Row label="Time Left"><span className="tabular-nums">00:00:00</span></Row>
                    <Row label="Participants">{quiz.participants ?? '—'}</Row>
                  </>
                )}
              </div>

              {quiz.status === 'closed' && quiz.winners.length > 0 && (
                <div className="mt-3 bg-[#eff6ff] border border-[#cfe0f5] rounded-2xl px-3 py-2 space-y-1">
                  {[...quiz.winners].sort((a, b) => a.position - b.position).map(w => (
                    <div key={w.position} className="flex items-center gap-2 text-sm font-bold text-[#1e3a8a]">
                      <span>{w.position === 1 ? '🥇' : w.position === 2 ? '🥈' : '🥉'}</span>
                      <span className="flex-1 min-w-0 truncate">{ordinal(w.position)} — {w.name}</span>
                      <span>{w.rpAmount} RP{w.plussesAmount ? ` + ${w.plussesAmount} Plusses` : ''}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-2 mt-3">
                <button onClick={() => navigate(quiz.topicLink)} className="px-3 py-2 rounded-xl bg-[#2563eb] text-white text-sm font-black">
                  💬 Open Topic
                </button>
                <Link to={quiz.rulesLink} className="px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-[#1e3a8a] text-sm font-black">
                  📜 Rules
                </Link>
                {quiz.canManage && quiz.status === 'upcoming' && (
                  <>
                    <button onClick={() => openEdit(quiz)} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-[#1e3a8a] text-sm font-black">✏️ Edit</button>
                    <button disabled={busyId === quiz.id} onClick={() => cancelQuiz(quiz)} className="px-3 py-2 rounded-xl bg-white border border-red-200 text-red-600 text-sm font-black disabled:opacity-50">Cancel</button>
                  </>
                )}
                {quiz.canManage && quiz.status !== 'closed' && (
                  <button disabled={busyId === quiz.id}
                    onClick={() => window.confirm(`Close ${quiz.quizCode} now? The forum topic will lock.`) && act(quiz, 'close', {}, '🔒 Quiz closed — topic locked. Winner Selection is open.')}
                    className="px-3 py-2 rounded-xl bg-[#1e3a8a] text-white text-sm font-black disabled:opacity-50">
                    🔒 Close Quiz
                  </button>
                )}
                {quiz.canSelectWinners && (quiz.rewardStatus === 'none' || quiz.rewardStatus === 'rejected') && (
                  <button onClick={() => openWinners(quiz)} className="px-3 py-2 rounded-xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white text-sm font-black">
                    🏆 Winner Selection
                  </button>
                )}
                {quiz.isAdmin && quiz.rewardStatus === 'pending' && (
                  <>
                    <button disabled={busyId === quiz.id} onClick={() => act(quiz, 'reward-approve', {}, '✅ Reward Given — RP credited.')}
                      className="px-3 py-2 rounded-xl bg-[#2563eb] text-white text-sm font-black disabled:opacity-50">✅ Approve Reward</button>
                    <button disabled={busyId === quiz.id} onClick={() => act(quiz, 'reward-reject', {}, '↩️ Reward request rejected.')}
                      className="px-3 py-2 rounded-xl bg-white border border-red-200 text-red-600 text-sm font-black disabled:opacity-50">Reject</button>
                  </>
                )}
                {quiz.canSelectWinners && quiz.rewardStatus === 'given' && (
                  <button disabled={busyId === quiz.id} onClick={() => act(quiz, 'publish', {}, '🏁 Result published — Done.')}
                    className="px-3 py-2 rounded-xl bg-[#1e3a8a] text-white text-sm font-black disabled:opacity-50">📣 Publish Result</button>
                )}
              </div>
            </article>
            );
          })}
        </div>
      </div>

      {/* Add / Edit modal (Staff PIN gated) */}
      {showForm && (
        <div className="fixed inset-0 z-[120] bg-[#1e3a8a]/50 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onClick={() => setShowForm(false)}>
          <div className="bg-white rounded-3xl w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-5 pb-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-black text-[#1e3a8a] text-lg">{editing ? `✏️ Edit ${editing.quizCode}` : '➕ Add Quiz'}</h2>
              <button onClick={() => setShowForm(false)} className="w-9 h-9 rounded-xl bg-[#eff6ff] text-[#1e3a8a] font-black">✕</button>
            </div>
            {formBody}
          </div>
        </div>
      )}

      {/* Winner Selection modal */}
      {winnerQuiz && (
        <div className="fixed inset-0 z-[120] bg-[#1e3a8a]/50 flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onClick={() => setWinnerQuiz(null)}>
          <div className="bg-white rounded-3xl w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-5 pb-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-black text-[#1e3a8a] text-lg">🏆 Winner Selection</h2>
              <button onClick={() => setWinnerQuiz(null)} className="w-9 h-9 rounded-xl bg-[#eff6ff] text-[#1e3a8a] font-black">✕</button>
            </div>
            <p className="text-sm font-bold text-slate-500">{winnerQuiz.quizCode} · {winnerQuiz.topicTitle}</p>
            <p className="text-xs font-medium text-slate-500 mb-3">
              Participants: {participants.length} · Request korle status Pending hobe, Admin approve korle RP Given hobe.
            </p>
              <div className="space-y-3">
                {[1, 2, 3].map(pos => (
                  <div key={pos} className="bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-3">
                    <div className="font-black text-[#1e3a8a] text-sm mb-2">{pos === 1 ? '🥇' : pos === 2 ? '🥈' : '🥉'} {ordinal(pos)} Winner</div>
                    <select
                      value={picks[pos].userId}
                      onChange={e => setPicks(p => ({ ...p, [pos]: { ...p[pos], userId: e.target.value } }))}
                      className="w-full rounded-xl border border-[#cfe0f5] bg-white px-3 py-2.5 text-sm font-bold text-[#1e3a8a] outline-none"
                    >
                      <option value="">Select participant…</option>
                      {participants.map(p => (
                        <option key={p.userId} value={p.userId}>{p.name} ({p.replyCount} replies)</option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2 mt-2">
                      <label className="text-[11px] font-black uppercase text-slate-400">
                        RP
                        <input type="number" min={1} value={picks[pos].rp}
                          onChange={e => setPicks(p => ({ ...p, [pos]: { ...p[pos], rp: e.target.value } }))}
                          className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2 text-sm font-bold text-[#1e3a8a] outline-none" />
                      </label>
                      <label className="text-[11px] font-black uppercase text-slate-400">
                        Plusses (optional)
                        <input type="number" min={0} value={picks[pos].plusses}
                          onChange={e => setPicks(p => ({ ...p, [pos]: { ...p[pos], plusses: e.target.value } }))}
                          className="w-full mt-1 rounded-xl border border-[#cfe0f5] bg-white px-3 py-2 text-sm font-bold text-[#1e3a8a] outline-none" />
                      </label>
                    </div>
                  </div>
                ))}
                {participants.length === 0 && (
                  <p className="text-sm font-bold text-slate-500">No participants replied in this topic yet.</p>
                )}
                <div className="sticky bottom-0 -mx-5 px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-white/95 backdrop-blur border-t border-[#e3eefb]">
                <button disabled={winnerBusy} onClick={submitWinners}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white font-black text-sm disabled:opacity-50">
                  {winnerBusy ? 'Sending…' : '📩 Send Reward Request (Pending)'}
                </button>
                </div>
              </div>
          </div>
        </div>
      )}
      {pinModal}
    </div>
  );
};

export default ManualQuiz;
