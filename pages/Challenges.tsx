
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { API_BASE, mongoService, getAuthHeaders } from '../services/mongoService';
import { rpService, RpChallenge } from '../services/rpService';
import { triggerToast } from '../components/NotificationToast';

const Challenges: React.FC = () => {
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<any[]>([]);
  const [userId, setUserId] = useState<string | null>(null);

  // ── RP: Friend challenge ───────────────────────────────────────────────
  const [friends, setFriends] = useState<any[]>([]);
  const [quizzes, setQuizzes] = useState<any[]>([]);
  const [myChallenges, setMyChallenges] = useState<RpChallenge[]>([]);
  const [challengeFriend, setChallengeFriend] = useState('');
  const [challengeQuiz, setChallengeQuiz] = useState('');
  const [challengeMsg, setChallengeMsg] = useState('');
  const [sendingChallenge, setSendingChallenge] = useState(false);
  const [challengeDone, setChallengeDone] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    mongoService.getUsers().then(list => setFriends(list.filter(u => u.id !== userId))).catch(() => {});
    fetch(`${API_BASE}/quizzes`, { headers: getAuthHeaders() })
      .then(r => r.ok ? r.json() : [])
      .then(d => setQuizzes(Array.isArray(d) ? d : []))
      .catch(() => {});
    rpService.getMyChallenges().then(setMyChallenges).catch(() => {});
  }, [userId]);

  const sendChallenge = async () => {
    if (!challengeFriend || !challengeQuiz) return;
    setSendingChallenge(true);
    setChallengeDone(null);
    try {
      await rpService.createChallenge({ friendId: challengeFriend, quizId: challengeQuiz, message: challengeMsg.trim() || undefined });
      const friend = friends.find(f => f.id === challengeFriend);
      setChallengeDone(`⚔️ Challenge sent to @${friend?.username || challengeFriend}! Play together — both of you earn bonus RP.`);
      setChallengeFriend('');
      setChallengeQuiz('');
      setChallengeMsg('');
      rpService.getMyChallenges().then(setMyChallenges).catch(() => {});
    } catch (err: any) {
      triggerToast({
        id: 'challenge-fail-' + Date.now(), senderId: 'system', senderName: 'Challenges',
        senderAvatar: '', type: 'SYSTEM',
        message: `Challenge failed: ${err?.message || 'try again'}.`,
        timestamp: Date.now(), isRead: false,
      });
    } finally {
      setSendingChallenge(false);
    }
  };

  useEffect(() => {
    try {
      const sess = JSON.parse(localStorage.getItem('user_session') || '{}');
      if (sess.id) setUserId(sess.id);
    } catch (e) {}
  }, []);

  useEffect(() => {
    fetch(`${API_BASE}/challenges${userId ? `?userId=${userId}` : ''}`)
      .then(res => res.ok ? res.json() : [])
      .then(data => setTasks(data))
      .catch(() => {});
  }, [userId]);

  const handleClaim = async (id: number, reward: number) => {
    if (!userId) return;
    try {
      const res = await fetch(`${API_BASE}/challenges/${id}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ userId })
      });
      if (!res.ok) throw new Error('Claim failed');
      const data = await res.json().catch(() => ({}));
      const claimedTitle = tasks.find(t => t.id === id)?.title || 'a challenge';
      // WALLET AUDIT E9 (2026-12-10): the server returns
      // { granted: false } by design — completion is not verified
      // server-side and nothing is credited. The old code marked the
      // task claimed and notified "+N pts claimed" anyway. On a
      // granted:false response the task stays unclaimed and the user
      // gets an honest "not yet available" state, never a fake earn.
      if (data && data.granted === false) {
        triggerToast({
          id: 'challenge-pending-' + Date.now(), senderId: 'system', senderName: 'Challenges',
          senderAvatar: '', type: 'SYSTEM',
          message: `“${claimedTitle}” reward is not available yet — challenge rewards are still being wired up, so no points were credited.`,
          timestamp: Date.now(), isRead: false
        });
        return;
      }
      const grantedReward = typeof data?.reward === 'number' ? data.reward : reward;
      setTasks(prev => prev.map(t => t.id === id ? { ...t, claimed: true } : t));
      // The reward is now a real in-app notification too (previously
      // only a toast) — REWARD self-notification via the existing path.
      const session = JSON.parse(localStorage.getItem('user_session') || '{}');
      mongoService.addNotification(userId, {
        id: `reward_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        senderId: userId,
        senderName: session.name || 'You',
        senderAvatar: session.avatar || '',
        type: 'REWARD',
        message: `Claimed +${grantedReward} pts from ${claimedTitle}!`,
        link: '/challenges',
        timestamp: Date.now(),
        isRead: false
      });
      triggerToast({
        id: 'challenge-claim-' + Date.now(), senderId: 'system', senderName: 'Challenges',
        senderAvatar: '', type: 'REWARD',
        message: `Claimed +${grantedReward} pts from ${tasks.find(t => t.id === id)?.title}!`,
        timestamp: Date.now(), isRead: false
      });
    } catch (err) {
      console.error('Failed to claim challenge:', err);
    }
  };

  const setReminder = (task: any) => {
    navigate(`/reminders?title=${encodeURIComponent(task.title)}&desc=${encodeURIComponent(task.desc)}`);
  };

  return (
    <div className="min-h-screen bg-transparent font-inter overflow-x-hidden">
      <header className="bg-orange-600 text-white p-4 sm:p-6 pb-16 sm:pb-20 rounded-b-[2rem] sm:rounded-b-[3rem] flex items-center justify-between flex-wrap gap-2">
        <div className="flex flex-wrap items-center gap-4">
          <button onClick={() => navigate(-1)} className="p-2 bg-orange-500 rounded-full active:scale-90">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>
          </button>
          <h2 className="text-xl sm:text-2xl font-black">Daily Challenges</h2>
        </div>
        <div className="w-10 h-10 bg-blue-100 rounded-xl flex items-center justify-center text-xl">🔥</div>
      </header>

      <div className="px-5 -mt-6 space-y-4 pb-12 sm:pb-24">
        {/* ── RP: Challenge a friend to a quiz ─────────────────────── */}
        <div className="bg-white p-4 sm:p-6 rounded-[2rem] shadow-sm border border-[#cfe0f5] space-y-3">
          <h3 className="font-black text-slate-800 text-sm">⚔️ Challenge a Friend to a Quiz</h3>
          <p className="text-xs text-slate-500 font-medium">Pick a friend and a quiz — play together and both of you earn bonus RP.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={challengeFriend}
              onChange={e => setChallengeFriend(e.target.value)}
              className="w-full min-h-[44px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-[#2563eb]"
            >
              <option value="">— Choose a friend —</option>
              {friends.map(f => (
                <option key={f.id} value={f.id}>@{f.username || f.name}</option>
              ))}
            </select>
            <select
              value={challengeQuiz}
              onChange={e => setChallengeQuiz(e.target.value)}
              className="w-full min-h-[44px] bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-[#2563eb]"
            >
              <option value="">— Choose a quiz —</option>
              {quizzes.map(q => (
                <option key={q.id} value={q.id}>{q.title}</option>
              ))}
            </select>
          </div>
          <input
            value={challengeMsg}
            onChange={e => setChallengeMsg(e.target.value)}
            placeholder="Message (optional) — e.g. Beat my score!"
            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
          />
          <button
            onClick={sendChallenge}
            disabled={!challengeFriend || !challengeQuiz || sendingChallenge}
            className="w-full py-3 min-h-[44px] rounded-xl text-xs sm:text-sm font-black uppercase tracking-widest bg-[#2563eb] hover:bg-[#1d4ed8] text-white shadow-lg transition-all disabled:opacity-50"
          >
            {sendingChallenge ? 'Sending…' : '⚔️ Send Challenge'}
          </button>
          {challengeDone && <p className="text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{challengeDone}</p>}
        </div>

        {myChallenges.length > 0 && (
          <div className="bg-white p-4 sm:p-6 rounded-[2rem] shadow-sm border border-[#cfe0f5] space-y-2">
            <h3 className="font-black text-slate-800 text-sm">My Challenges</h3>
            {myChallenges.map(c => (
              <div key={c.id} className="flex flex-wrap items-center gap-2 p-3 bg-[#f0f7ff] rounded-xl border border-[#cfe0f5]">
                <span className="text-lg">⚔️</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    vs @{c.friendUsername || c.fromUsername || 'friend'} — {c.quizTitle || 'Quiz'}
                  </p>
                  {c.message && <p className="text-xs text-slate-500 truncate">“{c.message}”</p>}
                </div>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-black uppercase bg-blue-500/10 text-blue-700 border border-blue-500/20 shrink-0">
                  {c.status || 'pending'}
                </span>
              </div>
            ))}
          </div>
        )}

        {tasks.map((task) => (
          <motion.div 
            key={task.id} 
            initial={{ opacity: 0, y: 10 }} 
            animate={{ opacity: 1, y: 0 }}
            className={`bg-white p-4 sm:p-6 rounded-[2rem] shadow-sm border ${task.claimed ? 'border-emerald-100 opacity-70' : 'border-slate-100'}`}
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="font-black text-slate-800 text-sm">{task.title}</h3>
                <p className="text-xs sm:text-sm text-slate-400 font-bold uppercase tracking-widest">{task.desc}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button 
                  onClick={() => setReminder(task)}
                  className="w-8 h-8 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center text-sm shadow-sm hover:bg-indigo-100 transition-colors"
                  title="Set Reminder"
                >
                  ⏰
                </button>
                {/* WALLET AUDIT E9: the server returns granted:false and
                    credits nothing, so the reward is labelled pending —
                    never presented as already-earned points. */}
                <span className="text-sm font-black text-orange-600 bg-orange-50 px-3 py-1 rounded-full">⏳ {task.reward} pts · pending</span>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex justify-between items-center text-xs sm:text-sm font-black text-slate-400 uppercase">
                <span>Progress</span>
                <span>{task.progress}/{task.total}</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <motion.div 
                  initial={{ width: 0 }} 
                  animate={{ width: `${(task.progress / task.total) * 100}%` }}
                  className={`h-full ${task.progress >= task.total ? 'bg-emerald-500' : 'bg-orange-500'}`} 
                />
              </div>
            </div>

            <button 
              disabled={task.progress < task.total || task.claimed}
              onClick={() => handleClaim(task.id, task.reward)}
              className={`w-full mt-5 py-3 rounded-xl text-xs sm:text-sm font-black uppercase tracking-widest transition-all ${
                task.claimed ? 'bg-emerald-50 text-emerald-500' : 
                task.progress >= task.total ? 'bg-orange-600 text-white shadow-lg shadow-orange-100 active:scale-95' : 
                'bg-slate-50 text-slate-600'
              }`}
            >
              {task.claimed ? 'CLAIMED ✓' : task.progress >= task.total ? 'CLAIM REWARD' : 'IN PROGRESS...'}
            </button>
          </motion.div>
        ))}
      </div>
    </div>
  );
};

export default Challenges;

