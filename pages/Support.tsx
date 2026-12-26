import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { API_BASE, getAuthHeaders } from '../services/mongoService';

// Real Support (2026-12-23): FAQ + support tickets (category, subject,
// message, screenshot) + My Tickets thread, with the AI assistant kept
// as quick help. Tickets go to the server (POST /api/support/tickets);
// staff replies arrive with a notification + inbox popup.
const CATEGORIES = ['Account', 'Reward', 'Payment', 'Game', 'Report', 'Other'];

const FAQ: { q: string; a: string }[] = [
  { q: 'How do I earn rewards?', a: 'Stay online (hourly reward every 60 minutes today, up to 12 per day), shout, post in the forum, grab coins and Color Balls, and play games like Magic Mystery Castle and District Conquest BD. Your Profile shows your full Reward History.' },
  { q: 'Where can I spend my points?', a: 'Open the Shop and Converter from Apps Center. AP buys shop items and shout boosts, Plusses buy Color/Golden Balls, coins buy templates, gifts and clan items, and RP buys Elite and verified ticks.' },
  { q: 'I did not receive a reward. What should I do?', a: 'Check Profile → All Reward History first — every reward is recorded there with date and time. If it is still missing, open a Reward ticket below with the game name and approximate time.' },
  { q: 'How do deposits work?', a: 'Send payment by bKash/Nagad/Rocket from the Wallet page and submit the transaction details. An admin verifies and approves it; you get a notification when it is done.' },
  { q: 'How do I delete my account?', a: 'Go to Settings → Danger Zone and send a Delete Request. You cannot delete directly — an admin reviews the request and deletes the account only if it is accepted. You can also deactivate for 7 or 15 days.' },
  { q: 'I forgot my password or cannot log in.', a: 'Use the forgot-password option on the login page. If your account is banned or deactivated, the login screen shows the reason and the date you can return.' },
  { q: 'How do I report a user or a post?', a: 'Use the report option on the shout, post or profile, or open a Report ticket below with the username and what happened. Staff review every report.' },
];

type Ticket = any;

const statusStyle = (s: string) =>
  s === 'open' ? 'bg-amber-100 text-amber-700' : s === 'answered' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600';
const fmtTime = (ts: number) => new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, { headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const Support: React.FC<{ guest?: boolean }> = ({ guest = false }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Deep-link / prefill (2026-12-26): /support?tab=new&category=Game&
  // subject=...&message=... fills the form only — never auto-sends.
  // /support?tab=mine&ticket=<id> opens that ticket directly.
  const initialTab = guest ? 'faq'
    : (['faq', 'new', 'mine', 'ai'].includes(searchParams.get('tab') || '')
      ? (searchParams.get('tab') as 'faq' | 'new' | 'mine' | 'ai') : 'faq');
  const [tab, setTab] = useState<'faq' | 'new' | 'mine' | 'ai'>(initialTab);
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  // New ticket form
  const [category, setCategory] = useState(
    CATEGORIES.includes(searchParams.get('category') || '') ? (searchParams.get('category') as string) : 'Other');
  const [subject, setSubject] = useState((searchParams.get('subject') || '').slice(0, 120));
  const [message, setMessage] = useState((searchParams.get('message') || '').slice(0, 2000));
  const [shotUrl, setShotUrl] = useState('');
  const [shotBusy, setShotBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [formMsg, setFormMsg] = useState('');

  // My tickets
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketsLoaded, setTicketsLoaded] = useState(false);
  const [active, setActive] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const [replyShotUrl, setReplyShotUrl] = useState('');
  const [replyShotBusy, setReplyShotBusy] = useState(false);
  const [replyBusy, setReplyBusy] = useState(false);
  const [listMsg, setListMsg] = useState('');

  // AI quick help (existing assistant, retained)
  const [aiMessages, setAiMessages] = useState<{ role: 'user' | 'ai'; text: string }[]>([
    { role: 'ai', text: 'Hello! I am your FriendsBD assistant. How can I help you today?' },
  ]);
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const aiScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { aiScrollRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [aiMessages]);

  const loadTickets = useCallback(async () => {
    try {
      const d = await api('/support/tickets');
      setTickets(d.tickets || []);
      setListMsg('');
    } catch (e: any) { setListMsg(e.message || 'Could not load tickets'); }
    setTicketsLoaded(true);
  }, []);
  useEffect(() => { if (tab === 'mine' && !guest) loadTickets(); }, [tab, loadTickets, guest]);
  const deepTicketId = searchParams.get('ticket');
  useEffect(() => {
    if (guest || !deepTicketId || active) return;
    const found = tickets.find((t) => t.id === deepTicketId);
    if (found) openTicket(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickets, deepTicketId, guest]);

  // Screenshot is optional: an upload failure keeps the typed form and
  // the member can still Send without a screenshot.
  const uploadShot = async (file: File, kind: 'new' | 'reply' = 'new') => {
    const setBusy = kind === 'new' ? setShotBusy : setReplyShotBusy;
    const setUrl = kind === 'new' ? setShotUrl : setReplyShotUrl;
    const setErr = kind === 'new' ? setFormMsg : setListMsg;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await fetch(`${API_BASE}/upload`, { method: 'POST', headers: getAuthHeaders(), body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.data?.url) throw new Error(d.message || 'Upload failed');
      setUrl(d.data.url);
    } catch (e: any) {
      setErr(`${e.message || 'Upload failed'} — you can still send without a screenshot.`);
    }
    setBusy(false);
  };

  const submitTicket = async () => {
    setSending(true); setFormMsg('');
    try {
      const d = await api('/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ category, subject, message, attachmentUrl: shotUrl || undefined }),
      });
      setSubject(''); setMessage(''); setShotUrl('');
      setFormMsg('✅ Ticket sent. Staff will reply here — you will get a notification.');
      // Land on My Tickets with the new ticket open so it is obvious
      // the ticket really went through.
      if (d.ticket) {
        setTickets((prev) => [d.ticket, ...prev.filter((t) => t.id !== d.ticket.id)]);
        setActive(d.ticket);
      }
      setTicketsLoaded(false);
      setTab('mine');
    } catch (e: any) { setFormMsg(e.message || 'Could not send ticket'); }
    setSending(false);
  };

  const openTicket = async (t: Ticket) => {
    setActive(t);
    try {
      const d = await api(`/support/tickets/${t.id}`);
      setActive(d.ticket);
      setTickets((prev) => prev.map((x) => (x.id === t.id ? d.ticket : x)));
    } catch { /* list copy stays visible */ }
  };

  const sendReply = async () => {
    if (!active || !reply.trim()) return;
    setReplyBusy(true); setListMsg('');
    try {
      const d = await api(`/support/tickets/${active.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: reply, attachmentUrl: replyShotUrl || undefined }),
      });
      setActive(d.ticket);
      setTickets((prev) => prev.map((x) => (x.id === active.id ? d.ticket : x)));
      setReply(''); setReplyShotUrl('');
    } catch (e: any) { setListMsg(e.message || 'Could not send reply'); }
    setReplyBusy(false);
  };

  const closeTicket = async () => {
    if (!active) return;
    try {
      await api(`/support/tickets/${active.id}/close`, { method: 'PATCH' });
      const closed = { ...active, status: 'closed' };
      setActive(closed);
      setTickets((prev) => prev.map((x) => (x.id === active.id ? closed : x)));
    } catch (e: any) { setListMsg(e.message || 'Could not close ticket'); }
  };

  const sendAi = async () => {
    if (!aiInput.trim() || aiLoading) return;
    const userMsg = aiInput;
    setAiInput('');
    setAiMessages((prev) => [...prev, { role: 'user', text: userMsg }]);
    setAiLoading(true);
    try {
      const res = await fetch(`${API_BASE}/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ message: userMsg }),
      });
      const data = await res.json();
      setAiMessages((prev) => [...prev, { role: 'ai', text: data.text || "I'm sorry, I couldn't process that. Please try again." }]);
    } catch {
      setAiMessages((prev) => [...prev, { role: 'ai', text: 'Error connecting to service. Please try again later.' }]);
    } finally { setAiLoading(false); }
  };

  const tabs = guest
    ? [{ id: 'faq' as const, label: '❓ Account Help & FAQ' }]
    : [
      { id: 'faq' as const, label: '❓ FAQ' },
      { id: 'new' as const, label: '✉️ New Ticket' },
      { id: 'mine' as const, label: `🎫 My Tickets${tickets.some((t) => t.unreadForUser) ? ' 🔴' : ''}` },
      { id: 'ai' as const, label: '🤖 AI Help' },
    ];

  return (
    <div className="w-full max-w-3xl mx-auto px-3 sm:px-6 pb-24 bg-[#f0f7ff] min-h-[calc(100vh-120px)]">
      <header className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#1d4ed8] text-white p-4 sm:p-6 rounded-b-[2rem] flex items-center gap-3 -mx-3 sm:mx-0">
        <button onClick={() => navigate(-1)} className="p-2 bg-white/20 rounded-full shrink-0" aria-label="Back">
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
        </button>
        <div>
          <h2 className="text-xl font-black">Help & Support</h2>
          <p className="text-xs sm:text-sm text-blue-100">FAQ, tickets and quick AI help</p>
        </div>
      </header>

      <div className="flex gap-2 mt-4 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-wide ${tab === t.id ? 'bg-[#2563eb] text-white shadow' : 'bg-white text-slate-600 border border-[#cfe0f5]'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'faq' && (
        <div className="mt-4 space-y-2">
          {FAQ.map((f, i) => (
            <div key={i} className="bg-white border border-[#cfe0f5] rounded-2xl overflow-hidden">
              <button onClick={() => setOpenFaq(openFaq === i ? null : i)} className="w-full text-left px-4 py-3.5 flex items-center gap-2 min-h-[48px]">
                <span className="flex-1 text-sm font-black text-[#1e3a8a]">{f.q}</span>
                <span className="text-slate-400">{openFaq === i ? '▾' : '›'}</span>
              </button>
              {openFaq === i && <p className="px-4 pb-4 text-sm text-slate-600 leading-relaxed">{f.a}</p>}
            </div>
          ))}
          {guest ? (
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 text-center space-y-3">
              <p className="text-sm font-bold text-slate-600">Banned account? Log in with your email and password — the login screen will offer a ban appeal form. Deactivated account? The login screen shows the date you can return. Support tickets need a logged-in account.</p>
              <Link to="/login" className="inline-flex min-h-[44px] items-center justify-center px-6 rounded-2xl bg-[#2563eb] text-white font-black text-sm shadow">Go to Login</Link>
            </div>
          ) : (
            <button onClick={() => setTab('new')} className="w-full py-3.5 rounded-2xl bg-[#2563eb] text-white font-black text-sm shadow">Still need help? Open a ticket</button>
          )}
        </div>
      )}

      {tab === 'new' && (
        <div className="mt-4 bg-white border border-[#cfe0f5] rounded-2xl p-4 sm:p-5 space-y-3">
          <label className="block text-xs font-black uppercase tracking-widest text-slate-500">Category</label>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button key={c} onClick={() => setCategory(c)}
                className={`px-3 py-2 rounded-full text-xs font-black min-h-[40px] ${category === c ? 'bg-[#2563eb] text-white' : 'bg-[#f0f7ff] text-slate-600 border border-[#cfe0f5]'}`}>{c}</button>
            ))}
          </div>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder="Subject"
            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-blue-500" />
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} maxLength={2000} placeholder="Describe your issue..."
            className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-blue-500" />
          <div className="flex flex-wrap items-center gap-3">
            <label className="px-4 py-2.5 rounded-xl bg-white border border-[#cfe0f5] text-xs font-black text-[#2563eb] cursor-pointer min-h-[44px] flex items-center">
              {shotBusy ? 'Uploading…' : shotUrl ? '✅ Screenshot added' : '📷 Add screenshot (optional)'}
              <input type="file" accept="image/*" className="hidden" disabled={shotBusy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadShot(f); }} />
            </label>
            {shotUrl && <img src={shotUrl} alt="Screenshot" className="h-14 rounded-xl border border-[#cfe0f5]" />}
            {shotUrl && (
              <button type="button" onClick={() => setShotUrl('')}
                className="px-3 py-2 rounded-xl bg-white border border-rose-200 text-rose-600 text-xs font-black min-h-[44px]">Remove</button>
            )}
          </div>
          {formMsg && <p className="text-sm font-bold text-slate-600">{formMsg}</p>}
          <button onClick={submitTicket} disabled={sending || subject.trim().length < 3 || message.trim().length < 5}
            className="w-full py-3.5 rounded-2xl bg-[#2563eb] text-white font-black text-sm shadow disabled:opacity-50">
            {sending ? 'Sending…' : 'Send Ticket'}
          </button>
          <p className="text-xs text-slate-400 text-center">Maximum 5 tickets per day. Staff replies appear in My Tickets.</p>
        </div>
      )}

      {tab === 'mine' && (
        <div className="mt-4 space-y-3">
          {listMsg && <p className="text-sm font-bold text-red-600">{listMsg}</p>}
          {!active && (
            <>
              {!ticketsLoaded && (
                <div className="space-y-3" role="status" aria-label="Loading tickets">
                  {[0, 1, 2].map((i) => (
                    <div key={i} data-loading-skeleton="true" className="bg-white border border-[#cfe0f5] rounded-2xl p-4 space-y-2.5">
                      <span className="block h-3.5 w-1/3 animate-pulse rounded bg-slate-200" />
                      <span className="block h-4 w-2/3 animate-pulse rounded bg-slate-200" />
                      <span className="block h-3 w-1/2 animate-pulse rounded bg-slate-200" />
                    </div>
                  ))}
                </div>
              )}
              {ticketsLoaded && tickets.length === 0 && (
                <div className="bg-white border border-[#cfe0f5] rounded-2xl py-12 text-center text-sm font-bold text-slate-500">No tickets yet.</div>
              )}
              {tickets.map((t) => (
                <button key={t.id} onClick={() => openTicket(t)} className="w-full text-left bg-white border border-[#cfe0f5] rounded-2xl p-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-black uppercase tracking-wide bg-[#f0f7ff] text-[#2563eb] px-2 py-0.5 rounded-full">{t.category}</span>
                    <span className={`text-[11px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full ${statusStyle(t.status)}`}>{t.status}</span>
                    {t.unreadForUser && <span className="text-[11px] font-black text-rose-600">● New reply</span>}
                    <span className="ml-auto text-xs text-slate-400">{fmtTime(t.updatedAt)}</span>
                  </div>
                  <p className="mt-1.5 text-sm font-black text-[#1e3a8a] truncate">{t.subject}</p>
                  <p className="text-xs text-slate-500 truncate">{t.messages?.[t.messages.length - 1]?.text || ''}</p>
                </button>
              ))}
            </>
          )}
          {active && (
            <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4">
              <button onClick={() => setActive(null)} className="text-xs font-black text-[#2563eb] mb-2">‹ All tickets</button>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-black uppercase bg-[#f0f7ff] text-[#2563eb] px-2 py-0.5 rounded-full">{active.category}</span>
                <span className={`text-[11px] font-black uppercase px-2 py-0.5 rounded-full ${statusStyle(active.status)}`}>{active.status}</span>
              </div>
              <h3 className="mt-1 text-base font-black text-[#1e3a8a]">{active.subject}</h3>
              <div className="mt-3 space-y-3">
                {(active.messages || []).map((m: any) => (
                  <div key={m.id} className={`flex ${m.senderRole === 'staff' ? 'justify-start' : 'justify-end'}`}>
                    <div className={`max-w-[85%] p-3 rounded-2xl text-sm ${m.senderRole === 'staff' ? 'bg-[#f0f7ff] text-slate-700 border border-[#cfe0f5] rounded-bl-none' : 'bg-[#2563eb] text-white rounded-br-none'}`}>
                      <p className="text-[11px] font-black opacity-70">{m.senderRole === 'staff' ? `🛡️ ${m.senderName || 'Support'}` : 'You'} · {fmtTime(m.timestamp)}</p>
                      <div className="break-words bbcode-render"><BBCodeParser rawText={m.text} inverse={m.senderRole !== 'staff'} /></div>
                      {m.attachmentUrl && <img src={m.attachmentUrl} alt="Attachment" className="mt-2 max-h-48 rounded-xl" />}
                    </div>
                  </div>
                ))}
              </div>
              {active.status !== 'closed' ? (
                <div className="mt-4 space-y-2">
                  <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={2000} placeholder="Write a reply..."
                    className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-2xl px-4 py-3 text-sm outline-none focus:border-blue-500" />
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="px-4 py-2.5 rounded-xl bg-white border border-[#cfe0f5] text-xs font-black text-[#2563eb] cursor-pointer min-h-[44px] flex items-center">
                      {replyShotBusy ? 'Uploading…' : replyShotUrl ? '✅ Screenshot added' : '📷 Add screenshot (optional)'}
                      <input type="file" accept="image/*" className="hidden" disabled={replyShotBusy}
                        onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadShot(f, 'reply'); }} />
                    </label>
                    {replyShotUrl && <img src={replyShotUrl} alt="Screenshot" className="h-14 rounded-xl border border-[#cfe0f5]" />}
                    {replyShotUrl && (
                      <button type="button" onClick={() => setReplyShotUrl('')}
                        className="px-3 py-2 rounded-xl bg-white border border-rose-200 text-rose-600 text-xs font-black min-h-[44px]">Remove</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={sendReply} disabled={replyBusy || !reply.trim()} className="flex-1 py-3 rounded-xl bg-[#2563eb] text-white font-black text-sm disabled:opacity-50">{replyBusy ? 'Sending…' : 'Send Reply'}</button>
                    <button onClick={closeTicket} className="px-4 py-3 rounded-xl bg-white border border-[#cfe0f5] text-slate-600 font-black text-sm">Close Ticket</button>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-center text-sm font-bold text-slate-500">This ticket is closed.</p>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="mt-4 bg-white border border-[#cfe0f5] rounded-2xl overflow-hidden flex flex-col h-[60vh]">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {aiMessages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] p-3.5 rounded-3xl text-sm ${m.role === 'user' ? 'bg-[#2563eb] text-white rounded-br-none' : 'bg-[#f0f7ff] text-slate-700 border border-[#cfe0f5] rounded-bl-none'} bbcode-render`}><BBCodeParser rawText={m.text} inverse={m.role === 'user'} /></div>
              </div>
            ))}
            {aiLoading && <p className="text-sm text-slate-400 font-bold">Assistant is typing…</p>}
            <div ref={aiScrollRef} />
          </div>
          <div className="p-3 border-t border-[#cfe0f5] flex gap-2">
            <input value={aiInput} onChange={(e) => setAiInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendAi()}
              placeholder="Type your message..." className="flex-1 bg-[#f0f7ff] rounded-2xl px-4 py-3 text-sm outline-none" />
            <button onClick={sendAi} disabled={aiLoading} className="bg-[#2563eb] text-white px-4 rounded-2xl font-black text-sm disabled:opacity-50">Send</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Support;
