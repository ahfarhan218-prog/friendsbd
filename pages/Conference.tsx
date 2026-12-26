import Avatar from '../components/Avatar';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ConferenceRoom, RoomMessage, User } from '../types';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { BBCodeParser } from '../components/BBCodeParser';
import { presenceState } from '../services/presence';

// Conference room — PAGE system, not chat (2026-12-14 rules):
// post cards + pinned on top + pagination; composer BELOW the pager,
// never sticky/frozen; BBCode toolbar on PC only (no shortcuts on
// mobile); member list at the bottom as a dropdown. Only the creator
// adds/removes members, renames, pins and deletes their conference;
// admin sees all and can edit/delete any post and delete a conference.
const PAGE_SIZE = 10;

const Conference: React.FC = () => {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const [room, setRoom] = useState<ConferenceRoom | null>(null);
  const [rooms, setRooms] = useState<ConferenceRoom[]>([]);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeUser, setActiveUser] = useState<User | null>(null);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [page, setPage] = useState(1);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [showRename, setShowRename] = useState(false);
  const [renameText, setRenameText] = useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    fetch(`${API_BASE}/users`, { headers: getAuthHeaders() })
      .then(res => res.ok ? res.json() : [])
      .then(data => setAllUsers(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const session = localStorage.getItem('user_session');
    let currentUser: User | null = null;
    if (session) {
      currentUser = JSON.parse(session);
      setActiveUser(currentUser);
    } else {
      navigate('/login');
      return;
    }
    const loadData = async () => {
      try {
        const roomRes = await fetch(`${API_BASE}/conference/rooms`, { headers: getAuthHeaders() });
        if (roomRes.ok) {
          const rooms = await roomRes.json();
          const found = (Array.isArray(rooms) ? rooms : []).find((r: ConferenceRoom) => r.id === roomId);
          if (!found) { navigate('/conference'); return; }
          setRooms(Array.isArray(rooms) ? rooms : []);
          setRoom(found);
        }
        const msgRes = await fetch(`${API_BASE}/conference/rooms/${roomId}/messages`, { headers: getAuthHeaders() });
        if (msgRes.ok) {
          const data = await msgRes.json();
          setMessages(Array.isArray(data) ? data : []);
        } else if (msgRes.status === 403) {
          navigate('/conference');
        }
      } catch (err) {
        console.error('Error loading conference data', err);
      }
    };
    loadData();
    const interval = setInterval(loadData, 5000);
    return () => clearInterval(interval);
  }, [roomId, navigate]);

  const totalPages = Math.max(1, Math.ceil(messages.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageMessages = messages.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pinnedMessages = messages.filter(m => m.isPinned);

  const wrapBBCode = (open: string, close: string) => {
    const el = composerRef.current;
    if (!el) { setInputText(t => t + open + close); return; }
    const start = el.selectionStart ?? inputText.length;
    const end = el.selectionEnd ?? inputText.length;
    const selected = inputText.slice(start, end) || 'text';
    setInputText(inputText.slice(0, start) + open + selected + close + inputText.slice(end));
    requestAnimationFrame(() => el.focus());
  };

  const handlePost = async () => {
    if (!inputText.trim() || !room || !activeUser) return;
    try {
      if (editingId) {
        const res = await fetch(`${API_BASE}/conference/messages/${editingId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ text: inputText })
        });
        if (res.ok) setMessages(ms => ms.map(m => m.id === editingId ? { ...m, text: inputText, isEdited: true } : m));
        setEditingId(null);
      } else {
        const res = await fetch(`${API_BASE}/conference/rooms/${roomId}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ text: inputText })
        });
        if (res.ok) {
          const newMessage = await res.json();
          setMessages(ms => {
            const next = [...ms, newMessage];
            setPage(Math.max(1, Math.ceil(next.length / PAGE_SIZE)));
            return next;
          });
        }
      }
    } catch (err) {
      console.error('Error posting', err);
    }
    setInputText('');
  };

  const handleDeleteMessage = async (id: string) => {
    if (!window.confirm('Delete this post?')) return;
    try {
      const res = await fetch(`${API_BASE}/conference/messages/${id}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (res.ok) setMessages(ms => ms.filter(m => m.id !== id));
    } catch (err) { console.error('Error deleting message', err); }
  };

  const handlePinMessage = async (id: string) => {
    const msg = messages.find(m => m.id === id);
    if (!msg) return;
    try {
      const res = await fetch(`${API_BASE}/conference/messages/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ isPinned: !msg.isPinned })
      });
      if (res.ok) setMessages(ms => ms.map(m => m.id === id ? { ...m, isPinned: !m.isPinned } : m));
    } catch (err) { console.error('Error pinning message', err); }
  };

  const handleReact = async (msgId: string, emoji: string) => {
    if (!activeUser) return;
    try {
      const res = await fetch(`${API_BASE}/conference/messages/${msgId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ reaction: emoji })
      });
      if (!res.ok) return;
      setMessages(ms => ms.map(m => {
        if (m.id !== msgId) return m;
        const reactions = { ...(m.reactions || {}) };
        if (reactions[activeUser.id] === emoji) delete reactions[activeUser.id];
        else reactions[activeUser.id] = emoji;
        return { ...m, reactions };
      }));
    } catch (err) { console.error('Error reacting', err); }
  };

  const handleAddMember = async (friendId: string) => {
    try {
      const res = await fetch(`${API_BASE}/conference/rooms/${roomId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ userId: friendId })
      });
      if (res.ok) {
        const updated = await res.json();
        setRoom(updated);
        const added = allUsers.find(u => u.id === friendId);
        triggerToast({
          id: 'member-added-' + Date.now(), senderId: 'system', senderName: 'System',
          senderAvatar: '', type: 'SYSTEM',
          message: `${added?.name || 'Member'} added to the conference.`,
          timestamp: Date.now(), isRead: false
        });
      }
    } catch (err) { console.error('Error adding member', err); }
  };

  const handleRemoveMember = async (memberId: string) => {
    const mUser = [...allUsers, activeUser].find(u => u?.id === memberId);
    if (!window.confirm(`Remove ${mUser?.name || 'this member'} from the conference?`)) return;
    try {
      const res = await fetch(`${API_BASE}/conference/rooms/${roomId}/remove`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ userId: memberId })
      });
      if (res.ok) setRoom(await res.json());
    } catch (err) { console.error('Error removing member', err); }
  };

  const handleRename = async () => {
    if (!renameText.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/conference/rooms/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ name: renameText.trim() })
      });
      if (res.ok) { setRoom(await res.json()); setShowRename(false); }
    } catch (err) { console.error('Error renaming', err); }
  };

  const handleDeleteRoom = async () => {
    if (!window.confirm('Delete this conference permanently?')) return;
    try {
      const res = await fetch(`${API_BASE}/conference/rooms/${roomId}`, { method: 'DELETE', headers: getAuthHeaders() });
      if (res.ok) navigate('/conference');
    } catch (err) { console.error('Error deleting room', err); }
  };

  if (!room || !activeUser) return (
    <div className="min-h-screen bg-[#f0f7ff] px-3 pt-3"><div className="max-w-3xl mx-auto space-y-3" aria-label="Loading conference">
      <div className="h-16 bg-white border border-[#cfe0f5] rounded-3xl animate-pulse" />
      {[1,2,3].map(i => <div key={i} className="h-28 bg-white border border-[#cfe0f5] rounded-3xl animate-pulse" />)}
    </div></div>
  );

  const isOwner = room.creatorId === activeUser.id;
  const isAdmin = activeUser.role === 'admin';
  const userById = (id: string) => [...allUsers, activeUser].find(u => u?.id === id);
  const onlineCount = room.members.filter(id => {
    const u: any = userById(id);
    return u && presenceState(u) === 'online';
  }).length;
  const addCandidates = allUsers.filter(u =>
    u.id && !room.members.includes(u.id) &&
    (!addSearch.trim() || (u.name || '').toLowerCase().includes(addSearch.trim().toLowerCase()) || (u.username || '').toLowerCase().includes(addSearch.trim().toLowerCase()))
  );

  const postCard = (m: RoomMessage, pinned = false) => {
    const isMe = m.senderId === activeUser.id;
    const canEdit = isMe || isAdmin;
    const canDelete = isMe || isOwner || isAdmin;
    const canPin = isOwner || isAdmin;
    return (
      <article key={(pinned ? 'pin-' : '') + m.id} className={`w-full bg-white rounded-2xl border p-3.5 sm:p-4 shadow-sm ${pinned ? 'border-amber-300 bg-amber-50/60' : 'border-[#cfe0f5]'}`}>
        <div className="flex items-start gap-3">
          <img src={m.senderAvatar || userById(m.senderId)?.avatar || ''} className="w-10 h-10 rounded-2xl border border-[#cfe0f5] shrink-0 object-cover" alt="" />
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="font-black text-[#1e3a8a] break-words">{m.senderName || 'Member'}{isMe ? ' (You)' : ''}</p>
              {pinned && <span className="text-[11px] font-black uppercase text-amber-600">📌 Pinned</span>}
              {m.isEdited && <span className="text-[11px] font-bold uppercase text-slate-400">Edited</span>}
            </div>
            <p className="text-xs font-bold text-slate-400">
              {new Date(m.timestamp).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}
            </p>
          </div>
        </div>
        <div className="mt-3 text-[15px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words w-full">
          <BBCodeParser rawText={m.text} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={() => handleReact(m.id, '👍')} className="px-2.5 py-1 rounded-full bg-blue-50 border border-[#cfe0f5] text-sm">👍 {Object.values(m.reactions || {}).filter(e => e === '👍').length || ''}</button>
          <button onClick={() => handleReact(m.id, '❤️')} className="px-2.5 py-1 rounded-full bg-blue-50 border border-[#cfe0f5] text-sm">❤️ {Object.values(m.reactions || {}).filter(e => e === '❤️').length || ''}</button>
          <span className="flex-1" />
          {canPin && (
            <button onClick={() => handlePinMessage(m.id)} className="text-xs font-black uppercase text-amber-600 px-2 py-1">{m.isPinned ? 'Unpin' : '📌 Pin'}</button>
          )}
          {canEdit && (
            <button onClick={() => { setInputText(m.text); setEditingId(m.id); composerRef.current?.focus(); composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }} className="text-xs font-black uppercase text-[#2563eb] px-2 py-1">Edit</button>
          )}
          {canDelete && (
            <button onClick={() => handleDeleteMessage(m.id)} className="text-xs font-black uppercase text-rose-600 px-2 py-1">Delete</button>
          )}
        </div>
      </article>
    );
  };

  const dayLabel = (ts: number) => {
    const d = new Date(ts), now = new Date();
    const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, now)) return 'Today';
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (same(d, y)) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  };
  let lastDay = '';

  return (
    <div className="min-h-screen bg-[#f0f7ff] font-inter text-slate-900">
    <div className="max-w-6xl mx-auto lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-4 lg:px-4 lg:pt-3">
      {/* PC conference list column (demo two-column); mobile uses list page */}
      <aside className="hidden lg:block">
        <div className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm overflow-hidden sticky top-3">
          <div className="px-4 py-3 bg-gradient-to-r from-[#1e3a8a] to-[#2563eb] text-white flex items-center justify-between">
            <span className="font-black">🛡️ Conference</span>
            <button onClick={() => navigate('/conference')} className="text-xs font-black bg-white text-[#1e3a8a] px-2.5 py-1.5 rounded-xl">All</button>
          </div>
          <div className="max-h-[calc(100vh-140px)] overflow-y-auto divide-y divide-blue-50">
            {rooms.map(rm => (
              <button key={rm.id} onClick={() => navigate(`/conference/${rm.id}`)}
                className={`w-full text-left px-3.5 py-3 flex items-center gap-2.5 ${rm.id === room.id ? 'bg-blue-50' : 'hover:bg-blue-50/60'}`}>
                <span className="flex -space-x-2 shrink-0">
                  {(rm.memberProfiles || []).slice(0, 2).map(pr => pr.avatar
                    ? <img key={pr.id} src={pr.avatar} alt="" className="w-8 h-8 rounded-full border-2 border-white object-cover bg-blue-50" />
                    : <span key={pr.id} className="w-8 h-8 rounded-full border-2 border-white bg-gradient-to-br from-[#2563eb] to-[#1e3a8a] text-white text-[11px] font-black flex items-center justify-center">{(pr.name || '?').charAt(0).toUpperCase()}</span>)}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-black text-sm text-[#1e3a8a] truncate">{rm.name}{rm.creatorId === activeUser.id ? ' 👑' : ''}</span>
                  <span className="block text-xs font-bold text-slate-500 truncate">{rm.lastMessage || 'No posts yet'}</span>
                </span>
                {(rm.unreadCount || 0) > 0 && rm.id !== room.id && <span className="shrink-0 min-w-5 h-5 px-1 rounded-full bg-[#2563eb] text-white text-[11px] font-black flex items-center justify-center">{rm.unreadCount}</span>}
              </button>
            ))}
          </div>
        </div>
      </aside>
      <div className="min-w-0">
      <header className="bg-white/90 backdrop-blur border-b lg:border border-[#cfe0f5] p-3 sm:p-4 lg:rounded-3xl">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/conference')} className="p-2 bg-blue-50 border border-[#cfe0f5] rounded-xl shrink-0" aria-label="Back">
            <svg className="w-5 h-5 text-[#2563eb]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg sm:text-xl font-black text-[#1e3a8a] break-words">{room.name}</h2>
            <p className="text-xs font-bold text-emerald-600">● {onlineCount} online · {room.members.length} members</p>
          </div>
          {(isOwner || isAdmin) && (
            <div className="relative shrink-0">
              <button onClick={() => setMenuOpen(o => !o)} className="w-10 h-10 bg-blue-50 border border-[#cfe0f5] rounded-xl text-xl font-black text-[#1e3a8a]" aria-label="Conference options">⋮</button>
              {menuOpen && (
                <div className="absolute right-0 top-12 z-50 w-56 bg-white border border-[#cfe0f5] rounded-2xl shadow-xl p-2">
                  {isOwner && <p className="px-3 pt-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">Creator</p>}
                  {isOwner && (
                    <>
                      <button onClick={() => { setRenameText(room.name); setShowRename(true); setMenuOpen(false); }} className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-blue-50 font-bold text-sm">✏️ Change name</button>
                      <button onClick={() => { setShowAdd(true); setMenuOpen(false); }} className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-blue-50 font-bold text-sm">➕ Add member</button>
                    </>
                  )}
                  {isAdmin && <p className="px-3 pt-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400">Admin</p>}
                  <button onClick={() => { setMenuOpen(false); handleDeleteRoom(); }} className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-rose-50 font-bold text-sm text-rose-600">🗑️ Delete conference</button>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="px-3 sm:px-4 lg:px-0 py-3 space-y-3 pb-24 w-full">
        {/* Member strip */}
        <div className="bg-white border border-[#cfe0f5] rounded-2xl px-3 py-2.5 flex items-center gap-2 overflow-x-auto shadow-sm">
          {room.members.slice(0, 12).map(mid => {
            const mu: any = userById(mid);
            const pr = presenceState(mu || {});
            return (
              <span key={mid} className="relative shrink-0" title={mu?.name || 'Member'}>
                {mu?.avatar
                  ? <img src={mu.avatar} alt="" className="w-9 h-9 rounded-full border border-[#cfe0f5] object-cover" />
                  : <span className="w-9 h-9 rounded-full bg-gradient-to-br from-[#2563eb] to-[#1e3a8a] text-white text-xs font-black flex items-center justify-center">{(mu?.name || '?').charAt(0).toUpperCase()}</span>}
                <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${pr === 'online' ? 'bg-emerald-400' : pr === 'idle' ? 'bg-amber-400' : 'bg-red-500'}`} />
                {mid === room.creatorId && <span className="absolute -top-2 -left-1 text-[11px]">👑</span>}
              </span>
            );
          })}
          <span className="text-xs font-black text-slate-500 shrink-0">{room.members.length} members · {onlineCount} online</span>
          {isOwner && <button onClick={() => setShowAdd(true)} className="ml-auto shrink-0 text-xs font-black text-[#2563eb] bg-blue-50 border border-[#cfe0f5] px-2.5 py-1.5 rounded-xl">➕ Add</button>}
        </div>
        {pinnedMessages.length > 0 && (
          <section className="space-y-3">
            {pinnedMessages.map(m => postCard(m, true))}
          </section>
        )}

        {messages.length === 0 ? (
          <div className="bg-white border border-dashed border-[#cfe0f5] rounded-3xl p-10 text-center">
            <div className="text-5xl mb-3">🛡️</div>
            <p className="font-black text-[#1e3a8a]">No posts yet</p>
            <p className="text-sm text-slate-500 mt-1">Write the first post below. BBCode works.</p>
          </div>
        ) : (
          <section className="space-y-3 w-full">
            {pageMessages.map(m => {
              const label = dayLabel(m.timestamp);
              const showDay = label !== lastDay; lastDay = label;
              return (
                <React.Fragment key={m.id}>
                  {showDay && <div className="flex justify-center"><span className="text-[11px] font-black text-slate-500 bg-white border border-[#cfe0f5] px-3 py-1 rounded-full">{label}</span></div>}
                  {postCard(m)}
                </React.Fragment>
              );
            })}
          </section>
        )}

        {/* Pager — normal flow, not sticky */}
        <nav className="flex items-center justify-center gap-2 pt-2" aria-label="Pages">
          <span className="text-sm font-bold text-slate-500 mr-1">Page {safePage}/{totalPages}</span>
          <button disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="px-3 py-2 rounded-full bg-white border border-[#cfe0f5] font-black text-sm disabled:opacity-40">‹ Prev</button>
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter(p => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
            .map(p => (
              <button key={p} onClick={() => setPage(p)} className={`w-9 h-9 rounded-full font-black text-sm ${p === safePage ? 'bg-[#2563eb] text-white' : 'bg-white border border-[#cfe0f5]'}`}>{p}</button>
            ))}
          <button disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} className="px-3 py-2 rounded-full bg-white border border-[#cfe0f5] font-black text-sm disabled:opacity-40">Next ›</button>
        </nav>

        {/* Composer — below the pager, not sticky/frozen */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl p-4 shadow-sm">
          {/* BBCode shortcuts: PC only, hidden on mobile */}
          <div className="hidden sm:flex flex-wrap gap-1.5 mb-3">
            {[
              ['B', '[b]', '[/b]'], ['I', '[i]', '[/i]'], ['U', '[u]', '[/u]'],
              ['Color', '[color=blue]', '[/color]'], ['Link', '[url=https://]', '[/url]'],
              ['Image', '[img]', '[/img]'], ['Quote', '[quote]', '[/quote]'], ['Big', '[big]', '[/big]'],
            ].map(([label, open, close]) => (
              <button key={label} onClick={() => wrapBBCode(open, close)} className="px-2.5 py-1 rounded-lg bg-blue-50 border border-[#cfe0f5] text-xs font-black text-[#1e3a8a] hover:bg-blue-100">{label}</button>
            ))}
          </div>
          <textarea
            ref={composerRef}
            value={inputText}
            onChange={e => setInputText(e.target.value)}
            placeholder={editingId ? 'Edit post... BBCode works' : 'Write a post... BBCode works'}
            rows={3}
            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl p-4 text-[15px] outline-none resize-y"
          />
          <div className="flex items-center justify-between gap-3 mt-3">
            <div className="flex items-center gap-1 min-w-0">
              {['😊','👍','❤️','🎉','🔥'].map(e => (
                <button key={e} onClick={() => setInputText(t => t + e)} className="w-8 h-8 rounded-lg bg-blue-50 border border-[#cfe0f5] text-base shrink-0" aria-label={`Insert ${e}`}>{e}</button>
              ))}
              <p className="text-xs font-bold text-slate-500 truncate ml-1 hidden sm:block">Posting as {activeUser.name}</p>
            </div>
            <div className="flex gap-2 shrink-0">
              {editingId && (
                <button onClick={() => { setEditingId(null); setInputText(''); }} className="px-4 py-2.5 rounded-full bg-blue-50 border border-[#cfe0f5] font-black text-sm text-slate-600">Cancel</button>
              )}
              <button onClick={handlePost} disabled={!inputText.trim()} className="px-6 py-2.5 rounded-full bg-[#2563eb] hover:bg-blue-700 disabled:opacity-50 text-white font-black text-sm">
                {editingId ? 'Save' : 'Post'}
              </button>
            </div>
          </div>
        </section>

        {/* Member list — bottom, dropdown */}
        <section className="bg-white border border-[#cfe0f5] rounded-3xl shadow-sm overflow-hidden">
          <button onClick={() => setShowMembers(o => !o)} className="w-full flex items-center justify-between px-4 sm:px-5 py-4">
            <span className="font-black text-[#1e3a8a]">Members ({room.members.length})</span>
            <span className="flex items-center gap-2 text-sm font-bold text-emerald-600">● {onlineCount} online <span className="text-slate-400">{showMembers ? '▴' : '▾'}</span></span>
          </button>
          {showMembers && (
            <div className="border-t border-[#cfe0f5] divide-y divide-blue-50">
              {room.members.map(mid => {
                const mUser: any = userById(mid);
                const presence = mUser ? presenceState(mUser) : 'offline'; const online = presence === 'online';
                return (
                  <div key={mid} className="flex items-center gap-3 px-4 sm:px-5 py-3">
                    <div className="relative shrink-0">
                      <img src={mUser?.avatar || ''} className="w-9 h-9 rounded-xl border border-[#cfe0f5] object-cover" alt="" />
                      <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${presence === 'online' ? 'bg-emerald-400' : presence === 'idle' ? 'bg-amber-400' : 'bg-red-500'}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-sm text-slate-900 break-words">{mUser?.name || 'Member'}{mid === activeUser.id ? ' (You)' : ''}</p>
                      <p className={`text-[11px] font-black uppercase ${mid === room.creatorId ? 'text-amber-600' : 'text-[#2563eb]'}`}>
                        {mid === room.creatorId ? '👑 Creator' : presence === 'idle' ? '🟡 Idle' : online ? 'Online' : 'Offline'}
                      </p>
                    </div>
                    {isOwner && mid !== room.creatorId && (
                      <button onClick={() => handleRemoveMember(mid)} className="shrink-0 w-8 h-8 rounded-lg bg-blue-50 border border-[#cfe0f5] text-slate-500 hover:text-rose-600 hover:bg-rose-50" aria-label="Remove member">✕</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
      </div>
    </div>

      {/* Add member modal (creator only) */}
      {showAdd && isOwner && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
          <div onClick={() => setShowAdd(false)} className="fixed inset-0 bg-[#0f2040]/60 backdrop-blur-sm" />
          <div className="relative bg-white border border-[#cfe0f5] w-full max-w-sm rounded-3xl p-6 shadow-xl max-h-[85vh] flex flex-col">
            <h3 className="text-lg font-black text-[#1e3a8a] mb-1">Add member</h3>
            <p className="text-xs font-bold text-slate-500 mb-4">Only you can add members. They join immediately — no invite or join step.</p>
            <input
              autoFocus
              value={addSearch}
              onChange={e => setAddSearch(e.target.value)}
              placeholder="Search member..."
              className="w-full bg-[#f0f7ff] border border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl px-4 py-3 text-sm font-bold outline-none mb-3"
            />
            <div className="overflow-y-auto space-y-2">
              {addCandidates.slice(0, 50).map(u => (
                <button key={u.id} onClick={() => handleAddMember(u.id)} className="w-full flex items-center gap-3 p-3 bg-blue-50/60 hover:bg-blue-50 rounded-2xl border border-[#cfe0f5] text-left">
                  <Avatar src={u.avatar} fallbackSrc={u.avatarThumb} gender={u.gender} name={u.name} className="w-9 h-9 rounded-xl border border-[#cfe0f5] object-cover" />
                  <span className="flex-1 min-w-0">
                    <span className="block font-black text-sm break-words">{u.name}</span>
                    <span className="block text-xs font-bold text-slate-500 break-words">@{u.username}</span>
                  </span>
                  <span className="font-black text-[#2563eb]">➕ Add</span>
                </button>
              ))}
              {addCandidates.length === 0 && <p className="text-sm font-bold text-slate-500 text-center py-4">No member found.</p>}
            </div>
            <button onClick={() => setShowAdd(false)} className="mt-4 w-full py-3 bg-blue-50 border border-[#cfe0f5] font-black text-sm rounded-2xl uppercase text-slate-600">Done</button>
          </div>
        </div>
      )}

      {/* Rename modal (creator only) */}
      {showRename && isOwner && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
          <div onClick={() => setShowRename(false)} className="fixed inset-0 bg-[#0f2040]/60 backdrop-blur-sm" />
          <div className="relative bg-white border border-[#cfe0f5] w-full max-w-sm rounded-3xl p-6 shadow-xl">
            <h3 className="text-lg font-black text-[#1e3a8a] mb-4">Change name</h3>
            <input
              autoFocus
              value={renameText}
              onChange={e => setRenameText(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleRename()}
              className="w-full bg-[#f0f7ff] border-2 border-[#cfe0f5] focus:border-[#2563eb] rounded-2xl p-4 text-sm font-bold outline-none mb-5"
            />
            <div className="flex gap-3">
              <button onClick={() => setShowRename(false)} className="flex-1 py-3 bg-blue-50 border border-[#cfe0f5] font-black text-sm rounded-2xl uppercase text-slate-600">Cancel</button>
              <button onClick={handleRename} disabled={!renameText.trim()} className="flex-1 py-3 bg-[#2563eb] disabled:opacity-50 text-white font-black text-sm rounded-2xl uppercase">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Conference;
