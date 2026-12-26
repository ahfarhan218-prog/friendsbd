import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

// Groups with real member chat (Apps partial fixes, Group B): the server
// lists public groups + your own, strips the members list for
// non-members, and chat (GET/POST /groups/:id/messages) is member-only.
// The open chat polls every 5 seconds; every failure shows the server's
// own error instead of failing silently.
const Groups: React.FC = () => {
  const [groups, setGroups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const session = JSON.parse(localStorage.getItem('user_session') || 'null');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', isPublic: true });
  const [creating, setCreating] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);

  const [openGroup, setOpenGroup] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadGroups = useCallback(async () => {
    try {
      const r = await fetch(`${API_BASE}/groups`, { headers: getAuthHeaders() });
      if (r.ok) { setGroups(await r.json()); setError(''); }
      else { const e = await r.json().catch(() => ({})); setError(e.error || 'Could not load groups.'); }
    } catch (e: any) { setError(e.message || 'Could not load groups.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadGroups(); }, [loadGroups]);

  const loadMessages = useCallback(async (groupId: string, quiet = false) => {
    if (!quiet) setChatLoading(true);
    try {
      const r = await fetch(`${API_BASE}/groups/${groupId}/messages`, { headers: getAuthHeaders() });
      if (r.ok) { setMessages(await r.json()); setChatError(''); }
      else { const e = await r.json().catch(() => ({})); setChatError(e.error || 'Could not load messages.'); }
    } catch (e: any) { if (!quiet) setChatError(e.message || 'Could not load messages.'); }
    finally { if (!quiet) setChatLoading(false); }
  }, []);

  // Poll the open chat so new member messages appear without a reload.
  useEffect(() => {
    if (!openGroup) return;
    loadMessages(openGroup.id);
    const t = setInterval(() => loadMessages(openGroup.id, true), 5000);
    return () => clearInterval(t);
  }, [openGroup, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, openGroup]);

  const handleCreate = async () => {
    if (!form.name.trim() || !session || creating) return;
    setCreating(true);
    setError('');
    try {
      const r = await fetch(`${API_BASE}/groups`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ name: form.name.trim(), description: form.description, isPublic: form.isPublic }),
      });
      if (!r.ok) { const e = await r.json().catch(() => ({})); setError(e.error || 'Could not create the group.'); return; }
      setShowCreate(false);
      setForm({ name: '', description: '', isPublic: true });
      await loadGroups();
    } catch (e: any) { setError(e.message || 'Could not create the group.'); }
    finally { setCreating(false); }
  };

  const handleJoin = async (groupId: string) => {
    if (!session || joiningId) return;
    setJoiningId(groupId);
    setError('');
    try {
      const r = await fetch(`${API_BASE}/groups/${groupId}/join`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({}) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); setError(e.error || 'Could not join this group.'); return; }
      await loadGroups();
    } catch (e: any) { setError(e.message || 'Could not join this group.'); }
    finally { setJoiningId(null); }
  };

  const handleSend = async () => {
    const text = draft.trim();
    if (!openGroup || !text || sending) return;
    setSending(true);
    setChatError('');
    try {
      const r = await fetch(`${API_BASE}/groups/${openGroup.id}/messages`, {
        method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ text }),
      });
      if (!r.ok) { const e = await r.json().catch(() => ({})); setChatError(e.error || 'Message could not be sent.'); return; }
      const data = await r.json();
      if (data.message) setMessages(prev => [...prev, data.message]);
      setDraft('');
    } catch (e: any) { setChatError(e.message || 'Message could not be sent.'); }
    finally { setSending(false); }
  };

  const handleDeleteMessage = async (message: any) => {
    if (!openGroup || deletingId) return;
    if (!window.confirm('Delete this message?')) return;
    setDeletingId(message.id);
    setChatError('');
    try {
      const r = await fetch(`${API_BASE}/groups/${openGroup.id}/messages/${message.id}`, {
        method: 'DELETE', headers: getAuthHeaders(),
      });
      if (!r.ok) { const e = await r.json().catch(() => ({})); setChatError(e.error || 'Message could not be deleted.'); return; }
      setMessages(prev => prev.filter(m => m.id !== message.id));
    } catch (e: any) { setChatError(e.message || 'Message could not be deleted.'); }
    finally { setDeletingId(null); }
  };

  const isMember = (g: any) => g.isMember === true || g.members?.some((m: any) => m.userId === session?.id);
  const memberCount = (g: any) => g.memberCount ?? g.members?.length ?? 0;

  if (loading) return <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center overflow-x-hidden"><div className="w-10 h-10 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" /></div>;

  return (
    <div className="min-h-screen bg-[#f0f7ff] p-4 sm:p-6 overflow-x-hidden">
      <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-[#1e3a8a]">👥 Groups</h1>
            <p className="text-sm text-slate-500 mt-1">Create and join community groups, and chat with members</p>
          </div>
          <button onClick={() => setShowCreate(!showCreate)} className="pf-btn pf-btn-primary min-h-[44px]">{showCreate ? 'Cancel' : '+ Create Group'}</button>
        </div>

        {error && <div className="text-sm text-center mb-4 font-bold text-red-600">{error}</div>}

        {showCreate && (
          <div className="pf-card p-5 mb-6 space-y-3">
            <input className="pf-input w-full" placeholder="Group name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            <input className="pf-input w-full" placeholder="Description" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
            <label className="flex items-center justify-between gap-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-4 py-3 min-h-[44px] cursor-pointer">
              <span className="text-sm font-bold text-slate-700">
                {form.isPublic ? '🌐 Public group' : '🔒 Private group'}
                <span className="block text-xs font-medium text-slate-500">
                  {form.isPublic ? 'Anyone can find and join this group.' : 'Only members can see this group and its chat. Others cannot join.'}
                </span>
              </span>
              <input type="checkbox" checked={!form.isPublic} onChange={e => setForm({ ...form, isPublic: !e.target.checked })}
                className="w-5 h-5 accent-[#2563eb] shrink-0" aria-label="Private group" />
            </label>
            <button onClick={handleCreate} disabled={creating || !form.name.trim()} className="pf-btn pf-btn-primary w-full min-h-[44px] disabled:opacity-50">
              {creating ? 'Creating...' : 'Create Group'}
            </button>
          </div>
        )}

        {openGroup && (
          <div className="pf-card p-5 mb-6">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="min-w-0">
                <h2 className="text-lg font-black text-[#1e3a8a] truncate">💬 {openGroup.name}</h2>
                <p className="text-xs text-slate-500">Member chat · 👥 {memberCount(openGroup)} members{!openGroup.isPublic ? ' · 🔒 Private' : ''}</p>
              </div>
              <button onClick={() => { setOpenGroup(null); setMessages([]); setChatError(''); }} className="pf-btn pf-btn-ghost min-h-[44px] shrink-0">Close chat</button>
            </div>

            {chatError && <div className="text-sm font-bold text-red-600 mb-3">{chatError}</div>}

            <div className="max-h-[50vh] overflow-y-auto space-y-3 bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl p-3 sm:p-4">
              {chatLoading ? (
                <p className="text-sm text-slate-500 text-center py-6">Loading messages…</p>
              ) : messages.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">No messages yet. Say hello to the group!</p>
              ) : messages.map(m => {
                const mine = m.senderId === session?.id;
                const canDelete = mine || openGroup.ownerId === session?.id;
                return (
                  <div key={m.id} className={`flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                    <img src={m.senderAvatar} alt="" className="w-8 h-8 rounded-full object-cover border border-blue-500/30 shrink-0" />
                    <div className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 ${mine ? 'bg-[#2563eb] text-white' : 'bg-white border border-[#cfe0f5] text-slate-800'}`}>
                      <p className={`text-xs font-black ${mine ? 'text-blue-100' : 'text-[#1e3a8a]'}`}>{m.senderName || 'Member'}</p>
                      <div className="text-sm break-words bbcode-render"><BBCodeParser rawText={m.text} inverse={mine} /></div>
                      <p className={`text-[11px] mt-1 ${mine ? 'text-blue-100' : 'text-slate-400'}`}>
                        {m.createdAt ? new Date(m.createdAt).toLocaleString() : ''}
                        {canDelete && (
                          <button onClick={() => handleDeleteMessage(m)} disabled={deletingId === m.id}
                            className={`ml-2 font-bold underline disabled:opacity-50 ${mine ? 'text-white' : 'text-rose-600'}`}>
                            {deletingId === m.id ? 'Deleting…' : 'Delete'}
                          </button>
                        )}
                      </p>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <div className="flex gap-2 mt-3">
              <input className="pf-input flex-1 min-w-0" placeholder="Write a message to the group…" value={draft} maxLength={2000}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleSend(); }} />
              <button onClick={handleSend} disabled={sending || !draft.trim()} className="pf-btn pf-btn-primary min-h-[44px] shrink-0 disabled:opacity-50">
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </div>
        )}

        {groups.length === 0 ? (
          <div className="text-center py-10 sm:py-20 text-slate-600"><p className="text-5xl mb-4">👥</p><p className="font-bold">No groups yet</p></div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {groups.map(g => (
              <div key={g.id} className="pf-card p-5">
                <div className="flex items-start justify-between mb-3">
                  <h3 className="text-lg font-black text-[#1e3a8a]">{g.name}</h3>
                  {!g.isPublic && <span className="text-xs sm:text-sm text-amber-700 px-2 py-1 rounded-full bg-amber-500/10 shrink-0">🔒 Private</span>}
                </div>
                <p className="text-sm text-slate-600 mb-3 line-clamp-3">{g.description || 'No description'}</p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-slate-600">👥 {memberCount(g)} members</span>
                  {session && g.isPublic && !isMember(g) && (
                    <button onClick={() => handleJoin(g.id)} disabled={joiningId === g.id} className="pf-btn pf-btn-primary text-sm min-h-[44px] disabled:opacity-50">
                      {joiningId === g.id ? 'Joining…' : 'Join'}
                    </button>
                  )}
                  {isMember(g) && (
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-bold text-emerald-700">✅ Member</span>
                      <button onClick={() => setOpenGroup(g)} className="pf-btn pf-btn-primary text-sm min-h-[44px]">💬 Open chat</button>
                    </span>
                  )}
                </div>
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
  .pf-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.85rem; outline:none; transition:all .3s; }
  .pf-input:focus { border-color:#2563eb; }
  .pf-btn { padding:8px 20px; border-radius:12px; font-weight:700; font-size:0.75rem; border:none; cursor:pointer; transition:all .3s; }
  .pf-btn-primary { background:linear-gradient(135deg,#2563eb,#2563eb); color:#fff; }
  .pf-btn-primary:hover { transform:translateY(-1px); box-shadow:0 8px 25px rgba(37, 99, 235,0.3); }
  .pf-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
`;

export default Groups;
