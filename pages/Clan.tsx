import React, { useState, useEffect } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { clanApi, sfErr } from '../services/siteFeatures';
import { triggerToast } from '../components/NotificationToast';

const toastMsg = (message: string) => triggerToast({ id: 'clan-' + Date.now(), senderId: 'system', senderName: 'Clans', senderAvatar: '', type: 'SYSTEM', message, timestamp: Date.now(), isRead: false } as any);

const Clan: React.FC = () => {
  const [clans, setClans] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: '', tag: '', description: '' });

  const loadClans = async () => {
    try { const r = await fetch(`${API_BASE}/clan`); if (r.ok) setClans(await r.json()); } catch (e) { console.warn(e); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadClans(); }, []);

  const handleCreate = async () => {
    if (!form.name || !form.tag || !session) return;
    try {
      // 47 site features: contract path POST /api/clan/create — 500 golden,
      // charged server-side. The legacy free /clan POST is not used.
      await clanApi.create(form.name, form.tag, form.description);
      toastMsg('⚔️ Clan created!');
      setShowCreate(false); setForm({ name: '', tag: '', description: '' }); loadClans();
    } catch (e: any) {
      toastMsg(sfErr(e));
    }
  };

  // ── 47 site features: clan upgrade (1000 golden / level, max level 3,
  // each level +10 member slots) — leader only. ──
  const [upgradeBusy, setUpgradeBusy] = useState<string | null>(null);
  const handleUpgrade = async (clanId: string) => {
    setUpgradeBusy(clanId);
    try {
      const res = await clanApi.upgrade(clanId);
      toastMsg(`⬆️ Clan upgraded to level ${res?.level ?? ''}! +10 member slots.`);
      loadClans();
    } catch (e: any) {
      toastMsg(sfErr(e));
    } finally {
      setUpgradeBusy(null);
    }
  };

  const isLeader = (c: any) => c.leaderId === session?.id || c.leaderName === session?.name;

  const handleJoin = async (clanId: string) => {
    if (!session) return;
    try { await fetch(`${API_BASE}/clan/${clanId}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ userId: session.id, userName: session.name }) }); loadClans(); } catch (e) { console.warn(e); }
  };

  const handleLeave = async (clanId: string) => {
    if (!session) return;
    try { await fetch(`${API_BASE}/clan/${clanId}/leave`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, body: JSON.stringify({ userId: session.id }) }); loadClans(); } catch (e) { console.warn(e); }
  };

  const isMember = (c: any) => c.members?.some((m: any) => m.userId === session?.id);

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">⚔️ Clans</h1>
            <p className="text-sm text-slate-500 mt-1">Join or create a clan</p>
          </div>
          <button onClick={() => setShowCreate(!showCreate)} className="pf-btn pf-btn-primary">{showCreate ? 'Cancel' : '+ Create Clan'}</button>
        </div>

        {showCreate && (
          <div className="pf-card p-5 mb-6 space-y-3">
            <input className="pf-input w-full" placeholder="Clan name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            <input className="pf-input w-full" placeholder="Tag (e.g. FBD)" maxLength={5} value={form.tag} onChange={e => setForm({ ...form, tag: e.target.value })} />
            <input className="pf-input w-full" placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">⚠️ Creating a clan costs 500 🪙 golden — charged by the server when you create.</p>
            <button onClick={handleCreate} className="pf-btn pf-btn-primary w-full">Create Clan · 500 🪙</button>
          </div>
        )}

        {clans.length === 0 ? (
          <div className="text-center py-10 sm:py-20 text-slate-600">
            <p className="text-5xl mb-4">⚔️</p>
            <p className="font-bold">No clans yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-1 sm:grid-cols-2 gap-4">
            {clans.map(c => (
              <div key={c.id} className="pf-card p-5">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <h3 className="text-lg font-black text-[#1e3a8a]">{c.name}</h3>
                    <span className="text-xs sm:text-sm font-bold text-blue-600 px-2 py-1 rounded-full bg-blue-500/10">[{c.tag}]</span>
                  </div>
                  <span className="text-sm text-slate-600">Lv.{c.level}</span>
                </div>
                <p className="text-sm text-slate-600 mb-3 line-clamp-3">{c.description || 'No description'}</p>
                <div className="flex items-center justify-between text-sm text-slate-600 mb-3">
                  <span>👥 {c.members?.length || 0} members</span>
                  <span>👑 {c.leaderName}</span>
                </div>
                {/* RP: clan RP total + trophies — rendered only when the clan object has them. */}
                {(typeof c.rpTotal === 'number' || typeof c.totalRp === 'number' || Array.isArray(c.trophies)) && (
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    {(typeof c.rpTotal === 'number' || typeof c.totalRp === 'number') && (
                      <span className="px-3 py-1.5 rounded-xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
                        🏆 {c.rpTotal ?? c.totalRp} RP
                      </span>
                    )}
                    {Array.isArray(c.trophies) && c.trophies.map((t: any, i: number) => (
                      <span key={i} className="px-2.5 py-1 rounded-full text-xs font-black bg-amber-500/10 text-amber-700 border border-amber-500/20">
                        🏆 {typeof t === 'string' ? t : (t.name || t.title || 'Trophy')}
                      </span>
                    ))}
                  </div>
                )}
                {session && (
                  isMember(c)
                    ? <button onClick={() => handleLeave(c.id)} className="pf-btn pf-btn-ghost w-full">Leave Clan</button>
                    : <button onClick={() => handleJoin(c.id)} className="pf-btn pf-btn-primary w-full">Join Clan</button>
                )}
                {/* Clan upgrade (47 site features) — leader only, max level 3. */}
                {session && isLeader(c) && (c.level || 1) < 3 && (
                  <button onClick={() => handleUpgrade(c.id)} disabled={upgradeBusy === c.id}
                    className="pf-btn w-full mt-2 bg-amber-500 text-white disabled:opacity-50" title="Upgrade — 1000 golden, +10 member slots">
                    {upgradeBusy === c.id ? 'Upgrading…' : `⬆️ Upgrade to Lv.${(c.level || 1) + 1} · 1000 🪙`}
                  </button>
                )}
                {session && isLeader(c) && (c.level || 1) >= 3 && (
                  <p className="text-xs font-bold text-center text-amber-700 mt-2">👑 Max level reached</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <style>{pfStyles}</style>
    </div>
  );
};

const pfStyles = `
  .pf-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; transition:all .3s; }
  .pf-card:hover { border-color:rgba(37, 99, 235,0.15); }
  .pf-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; }
  .pf-input:focus { border-color:#2563eb; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
`;

export default Clan;

