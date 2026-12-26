import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import Avatar from './Avatar';
import VerifiedTick from './VerifiedTick';
import { connectSocket } from '../services/socketService';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { ensureKeyPair, encryptMessage, getStoredPublicKeyJwk } from '../utils/e2eEncryption';
import {
  ArrivalGroup,
  NEW_MESSAGE_ARRIVAL_EVENT,
  arrivalDedupeKey,
  arrivalTimeLabel,
  getActiveInboxConvId,
  groupArrival,
  normalizeArrival,
  shouldShowArrivalToast,
} from '../utils/newMessageArrival';

// Modern new-message arrival toast (2026-12-26, approved demo).
// Replaces the old amber circular popup completely: grouped clean
// cards, quick reply, View/Dismiss, navy Chatgirl/Support variant.
// Dismiss/auto-hide never marks a message read.
interface Props { userId: string; unreadCount: number; }

const AUTO_HIDE_MS = 8000;

const NewMessageArrivalToast: React.FC<Props> = ({ userId, unreadCount }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [groups, setGroups] = useState<ArrivalGroup[]>([]);
  const [replyOpenKey, setReplyOpenKey] = useState<string | null>(null);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [replyBusyKey, setReplyBusyKey] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<Record<string, string>>({});
  const [pausedKeys, setPausedKeys] = useState<Set<string>>(new Set());
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem('inbox_popup_muted') === '1'; } catch { return false; }
  });
  const seenRef = useRef<string[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const audioRef = useRef<AudioContext | null>(null);
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const dismiss = useCallback((key: string) => {
    const timer = timersRef.current.get(key);
    if (timer) clearTimeout(timer);
    timersRef.current.delete(key);
    setGroups((prev) => prev.filter((g) => g.key !== key));
    setReplyOpenKey((prev) => (prev === key ? null : prev));
  }, []);

  const scheduleHide = useCallback((key: string) => {
    const old = timersRef.current.get(key);
    if (old) clearTimeout(old);
    timersRef.current.set(key, setTimeout(() => dismiss(key), AUTO_HIDE_MS));
  }, [dismiss]);

  const setPaused = useCallback((key: string, paused: boolean) => {
    setPausedKeys((prev) => {
      const next = new Set(prev);
      if (paused) next.add(key); else next.delete(key);
      return next;
    });
    if (paused) {
      const timer = timersRef.current.get(key);
      if (timer) clearTimeout(timer);
      timersRef.current.delete(key);
    } else {
      scheduleHide(key);
    }
  }, [scheduleHide]);

  const beep = useCallback(() => {
    if (mutedRef.current) return;
    try {
      const prefs = JSON.parse(localStorage.getItem(`settings_prefs_${userId}`) || '{}');
      if (prefs.soundEffects === false) return;
    } catch { /* default on */ }
    try { navigator.vibrate?.(25); } catch { /* best effort */ }
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      if (!audioRef.current) audioRef.current = new Ctx();
      const ctx = audioRef.current;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (ctx.state !== 'running') return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.18);
    } catch { /* sound is best-effort */ }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let socket: any = null;
    try { socket = connectSocket(userId); } catch { return; }
    if (!socket) return;
    const onMsg = (data: any) => {
      const arrival = normalizeArrival(data, userId);
      if (!arrival) return;
      const dedupeKey = arrivalDedupeKey(arrival);
      if (seenRef.current.includes(dedupeKey)) return;
      seenRef.current = [...seenRef.current.slice(-199), dedupeKey];

      // Layout badge pulse + Inbox row highlight/unread bump listen here.
      window.dispatchEvent(new CustomEvent(NEW_MESSAGE_ARRIVAL_EVENT, { detail: arrival }));

      if (!shouldShowArrivalToast(arrival, pathnameRef.current, getActiveInboxConvId())) return;
      beep();
      setGroups((prev) => {
        const next = groupArrival(prev, arrival, 3);
        const key = next[0].key;
        if (!pausedKeys.has(key) && replyOpenKey !== key) scheduleHide(key);
        return next;
      });
    };
    socket.on('inbox:message', onMsg);
    return () => { socket.off('inbox:message', onMsg); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, beep, scheduleHide]);

  useEffect(() => () => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current.clear();
  }, []);

  const openGroup = (group: ArrivalGroup) => {
    dismiss(group.key);
    if (group.actionLink) { navigate(group.actionLink); return; }
    navigate(`/inbox?userId=${encodeURIComponent(group.senderId)}&conv=${encodeURIComponent(group.convId)}&ts=${Date.now()}`);
  };

  const sendQuickReply = async (group: ArrivalGroup) => {
    const text = (replyText[group.key] || '').trim();
    if (!text || replyBusyKey) return;
    setReplyBusyKey(group.key);
    setReplyError((prev) => ({ ...prev, [group.key]: '' }));
    try {
      if (group.systemKind === 'support' && group.ticketId) {
        const res = await fetch(`${API_BASE}/support/tickets/${encodeURIComponent(group.ticketId)}/reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({ message: text }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send reply. Please try again.');
      } else {
        // Same E2E path as the Inbox composer: encrypt when the
        // recipient published a key, never silently downgrade.
        let ciphertext = text;
        let encrypted = false;
        const myPubKey = getStoredPublicKeyJwk() || await ensureKeyPair().catch(() => null);
        if (!group.isSystem) {
          const recipient = await mongoService.getUser(group.senderId).catch(() => null);
          const recipientPubKey = (recipient as any)?.e2ePublicKey;
          if (recipientPubKey && myPubKey) {
            ciphertext = await encryptMessage(text, recipientPubKey);
            encrypted = true;
          }
        }
        const msgId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        if (encrypted) {
          try { localStorage.setItem(`msg_display_${userId}_${msgId}`, text); } catch { /* ignore */ }
        }
        const res = await fetch(`${API_BASE}/messages/conv/${encodeURIComponent(group.convId)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({
            id: msgId,
            senderPublicKey: myPubKey,
            text: ciphertext,
            time: new Date().toLocaleTimeString([], { hour12: true, hour: '2-digit', minute: '2-digit' }),
            timestamp: Date.now(),
            isEncrypted: encrypted,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send reply. Please try again.');
        if (!group.isSystem) {
          const me = (() => { try { return JSON.parse(localStorage.getItem('user_session') || 'null'); } catch { return null; } })();
          void mongoService.sendMessageNotification(
            group.senderId, userId, me?.name || 'Member', me?.avatar || '', text, group.convId,
          );
        }
      }
      setReplyText((prev) => ({ ...prev, [group.key]: '' }));
      dismiss(group.key);
    } catch (err: any) {
      setReplyError((prev) => ({ ...prev, [group.key]: err?.message || 'Could not send reply. Please try again.' }));
    } finally {
      setReplyBusyKey(null);
    }
  };

  if (!groups.length) return null;

  return (
    <div
      className="fixed z-[120] left-3 right-3 top-[76px] sm:left-auto sm:right-5 sm:top-auto sm:bottom-5 sm:w-[380px] flex flex-col gap-2 pointer-events-none"
      aria-live="polite"
      aria-label="New messages"
    >
      <AnimatePresence initial={false}>
        {groups.map((group) => {
          const system = !!group.isSystem;
          const replyOpen = replyOpenKey === group.key;
          const paused = pausedKeys.has(group.key) || replyOpen;
          return (
            <motion.article
              key={group.key}
              layout
              initial={{ opacity: 0, y: -14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.22 }}
              onMouseEnter={() => setPaused(group.key, true)}
              onMouseLeave={() => { if (!replyOpen) setPaused(group.key, false); }}
              onFocus={() => setPaused(group.key, true)}
              onBlur={() => { if (!replyOpen) setPaused(group.key, false); }}
              className={`pointer-events-auto relative overflow-hidden rounded-[20px] border shadow-[0_18px_45px_rgba(30,58,138,0.22)] ${
                system ? 'bg-[#1e3a8a] border-[#1e3a8a] text-white' : 'bg-white border-[#cfe0f5] text-slate-900'
              }`}
            >
              <div className="p-3.5 pb-3">
                <div className="flex items-start gap-3">
                  <div className="relative shrink-0">
                    {group.systemKind === 'support' ? (
                      <span className="w-11 h-11 rounded-full bg-white/15 border border-white/25 flex items-center justify-center text-xl" aria-hidden="true">🎧</span>
                    ) : (
                      <Avatar src={group.senderAvatar} name={group.senderName} className="w-11 h-11 rounded-full object-cover border border-blue-200" />
                    )}
                    {group.senderPresence !== 'offline' && (
                      <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 ${system ? 'border-[#1e3a8a]' : 'border-white'} ${group.senderPresence === 'idle' ? 'bg-amber-400' : 'bg-emerald-500'}`} />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h3 className="truncate text-[14.5px] font-black">{group.senderName}</h3>
                      <VerifiedTick tick={group.senderTick} size={15} />
                      {system && <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide">System</span>}
                      <span className={`ml-auto shrink-0 text-[11px] font-bold ${system ? 'text-blue-200' : 'text-slate-400'}`}>{arrivalTimeLabel(group.timestamp)}</span>
                    </div>
                    <p className={`mt-0.5 line-clamp-2 text-[13px] font-semibold leading-snug ${system ? 'text-blue-50' : 'text-slate-600'}`}>
                      {group.count > 1 ? `${group.count} new messages · ` : ''}{group.preview}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${system ? 'bg-white text-[#1e3a8a]' : 'bg-[#2563eb] text-white'}`}>
                        {Math.max(unreadCount, group.count)} unread
                      </span>
                      <button
                        type="button"
                        aria-label={muted ? 'Unmute message sound' : 'Mute message sound'}
                        onClick={() => {
                          const next = !muted;
                          setMuted(next);
                          try { localStorage.setItem('inbox_popup_muted', next ? '1' : '0'); } catch { /* ignore */ }
                        }}
                        className={`ml-auto w-8 h-8 rounded-full flex items-center justify-center text-sm ${system ? 'bg-white/10 hover:bg-white/20' : 'bg-blue-50 hover:bg-blue-100'}`}
                      >{muted ? '🔇' : '🔊'}</button>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss message notification"
                    onClick={() => dismiss(group.key)}
                    className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-sm font-black ${system ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-blue-50 hover:bg-rose-50 text-slate-500 hover:text-rose-600'}`}
                  >✕</button>
                </div>

                {replyOpen ? (
                  <div className="mt-3">
                    <div className={`flex items-center gap-2 rounded-2xl border p-1.5 ${system ? 'bg-white border-white' : 'bg-[#f7fbff] border-[#d9e6f7]'}`}>
                      <input
                        autoFocus
                        value={replyText[group.key] || ''}
                        onChange={(e) => setReplyText((prev) => ({ ...prev, [group.key]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void sendQuickReply(group); } }}
                        placeholder={`Reply to ${group.senderName}…`}
                        aria-label={`Quick reply to ${group.senderName}`}
                        className="flex-1 min-w-0 bg-transparent px-2.5 text-sm font-semibold text-slate-900 outline-none placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        disabled={!(replyText[group.key] || '').trim() || replyBusyKey === group.key}
                        onClick={() => void sendQuickReply(group)}
                        className="h-10 shrink-0 rounded-xl bg-[#2563eb] px-4 text-sm font-black text-white disabled:opacity-50"
                      >{replyBusyKey === group.key ? 'Sending…' : 'Send'}</button>
                    </div>
                    {replyError[group.key] && <p className={`mt-2 text-xs font-black ${system ? 'text-rose-200' : 'text-rose-600'}`}>{replyError[group.key]}</p>}
                  </div>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => { setReplyOpenKey(group.key); setPaused(group.key, true); }}
                      className={`h-10 rounded-xl text-sm font-black ${system ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-blue-50 hover:bg-blue-100 text-[#1e3a8a]'}`}
                    >↩ Reply</button>
                    <button
                      type="button"
                      onClick={() => openGroup(group)}
                      className="h-10 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-sm font-black text-white"
                    >View</button>
                  </div>
                )}
              </div>
              <div className={`absolute bottom-0 left-0 h-[3px] ${system ? 'bg-blue-300/70' : 'bg-[#2563eb]/35'}`}
                style={{
                  width: '100%',
                  transformOrigin: 'left',
                  animation: `fbd-arrival-progress ${AUTO_HIDE_MS}ms linear forwards`,
                  animationPlayState: paused ? 'paused' : 'running',
                }}
                key={group.updatedAt}
              />
              <style>{`@keyframes fbd-arrival-progress { from { transform: scaleX(1); } to { transform: scaleX(0); } }`}</style>
            </motion.article>
          );
        })}
      </AnimatePresence>
    </div>
  );
};

export default NewMessageArrivalToast;
