// Magic Mystery Castle — Home strip (approved demo): appears inside the
// Home Profile Card ONLY after a ticket exists (never before), icons +
// numbers with NO visible text labels, 48px tall, tap opens the game page.
// Waiting states show the 🚌 timer only — the hidden target never leaks.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchMmcStatus, fmtCountdown, msUntil, type MmcStatus } from '../services/mmc';

const MmcHomeStrip: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<MmcStatus | null>(null);
  const offsetRef = useRef(0);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const status = await fetchMmcStatus();
      offsetRef.current = new Date(status.serverNow).getTime() - Date.now();
      setData(status);
    } catch { /* strip stays hidden on any load failure */ }
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, 15000);
    const onFocus = () => load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    const ticker = setInterval(() => setTick((v) => v + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(ticker);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  const session = data?.session;
  // Only post-ticket, never when closed/expired or still ticket-less.
  // Game finished (COMPLETED) or past the 20:00 close: strip hides —
  // the reward itself arrives by notification, no bar left on Home.
  if (!data || !data.open || !session) return null;
  const status = String(session.status || '').toUpperCase();
  if (status === 'WAITING_FOR_TICKET' || status === 'EXPIRED' || status === 'COMPLETED' || !session.ticketBoughtAt) return null;

  const now = Date.now() + offsetRef.current;
  const closeMs = msUntil(data.closesAt, now);
  if (closeMs <= 0) return null; // 20:00 passed, even before the next poll
  const percent = Math.max(0, Math.min(100, Number(session.overallPercent) || 0));
  const req = session.target?.requirements;
  const prog = session.progress || { ap: 0, shout: 0, onlineMin: 0 };

  const num: React.CSSProperties = { fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', flexShrink: 0 };
  const icon: React.CSSProperties = { fontSize: 17, lineHeight: 1 };

  let middle: React.ReactNode = null;
  let barPercent = percent;
  if (status === 'WAITING_FOR_KEY') {
    middle = (
      <>
        <span style={icon}>🔑</span>
        <span style={num}>⏳ {fmtCountdown(closeMs)}</span>
      </>
    );
    barPercent = 100;
  } else if (status === 'ON_BUS_15M' || status === 'TICKET_WAITING_15M') {
    // Waiting: bus + stage timer only, no target figures.
    const readyAt = status === 'ON_BUS_15M' ? session.busReadyAt : session.ticketReadyAt;
    middle = (
      <>
        <span style={icon}>🚌</span>
        <span style={num}>⏳ {fmtCountdown(msUntil(readyAt, now))}</span>
      </>
    );
    barPercent = status === 'ON_BUS_15M' ? 100 : 0;
  } else if (req) {
    // Target active: icon + fraction per requirement, then close countdown.
    middle = (
      <>
        {req.ap > 0 && <span style={num}>⚡ {Math.min(prog.ap, req.ap)}/{req.ap}</span>}
        {req.shout > 0 && <span style={num}>📣 {Math.min(prog.shout, req.shout)}/{req.shout}</span>}
        {req.onlineMin > 0 && <span style={num}>🕐 {Math.min(Math.round(prog.onlineMin), req.onlineMin)}/{req.onlineMin}m</span>}
        <span style={num}>⏳ {fmtCountdown(closeMs)}</span>
      </>
    );
  } else {
    middle = <span style={num}>⏳ {fmtCountdown(closeMs)}</span>;
  }

  return (
    <>
    <style>{`
      @media (max-width: 480px) {
        .mmc-home-strip { gap: 7px !important; padding: 0 10px !important; font-size: 12px !important; }
        .mmc-home-strip .mmc-strip-middle { gap: 7px !important; }
        .mmc-home-strip .mmc-strip-castle { font-size: 17px !important; }
      }
    `}</style>
    <div
      className="mmc-home-strip"
      role="button"
      tabIndex={0}
      aria-label="Magic Mystery Castle"
      onClick={(e) => { e.stopPropagation(); navigate('/magic-mystery-castle'); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          navigate('/magic-mystery-castle');
        }
      }}
      style={{
        height: 48,
        margin: '0 12px 12px',
        borderRadius: 13,
        background: 'linear-gradient(120deg,#16296b 0%,#1e3a8a 55%,#2563eb 100%)',
        border: '1px solid rgba(147,197,253,.45)',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 14px',
        fontSize: 13.5,
        cursor: 'pointer',
        overflow: 'hidden',
        position: 'relative',
        boxSizing: 'border-box',
      }}
    >
      <span className="mmc-strip-castle" style={{ ...icon, fontSize: 20, flexShrink: 0 }}>🏰</span>
      <span className="mmc-strip-middle" style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, overflow: 'hidden' }}>
        {middle}
      </span>
      <span aria-hidden style={{ fontSize: 15, opacity: 0.85, flexShrink: 0 }}>›</span>
      {/* Slim progress bar along the bottom edge */}
      <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: 'rgba(255,255,255,.18)' }}>
        <span style={{ display: 'block', height: '100%', width: `${barPercent}%`, background: '#fbbf24', borderRadius: 999, transition: 'width .6s ease' }} />
      </span>
    </div>
    </>
  );
};

export default MmcHomeStrip;
