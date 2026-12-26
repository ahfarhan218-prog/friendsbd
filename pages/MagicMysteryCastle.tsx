// Magic Mystery Castle (MMC) — daily game page (10:00–20:00 Asia/Dhaka).
// Journey: Ticket → Bus wait → hidden Target → Castle bus → Key → Chest.
// Server-authoritative: GET /mmc/status drives everything, actions POST then
// refetch. Timers tick locally from the serverNow offset. The existing
// /castle Mystery Castle door game is a separate game and stays untouched.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Avatar from '../components/Avatar';
import {
  fetchMmcStatus, mmcAction, fmtCountdown, fmtMinutes, msUntil, formatReward,
  type MmcStatus,
} from '../services/mmc';
import { GameClosedPage, formatDhakaDateTime } from '../components/GameClosedCard';

const NAVY = '#1e3a8a';
const BLUE = '#2563eb';
const BORDER = '#cfe0f5';

const DIFFICULTY: Record<string, { color: string; bg: string; ring: string }> = {
  easy: { color: '#15803d', bg: '#dcfce7', ring: '#22c55e' },
  medium: { color: '#1d4ed8', bg: '#dbeafe', ring: '#2563eb' },
  hard: { color: '#7e22ce', bg: '#f3e8ff', ring: '#a855f7' },
  extreme: { color: '#b45309', bg: '#fef3c7', ring: '#f59e0b' },
};

const STATUS_LABEL: Record<string, string> = {
  WAITING_FOR_TICKET: '🎟️ No Ticket Yet',
  TICKET_WAITING_15M: '🚌 Bus Coming',
  TARGET_ACTIVE: '🎯 Target Active',
  ON_BUS_15M: '🚌 On The Bus',
  WAITING_FOR_KEY: '🔑 Waiting For Key',
  COMPLETED: '🎁 Reward Claimed',
  EXPIRED: '⌛ Expired',
};

const STEPS = [
  { icon: '🎟️', label: 'Ticket' },
  { icon: '🚌', label: 'Bus' },
  { icon: '🎯', label: 'Target' },
  { icon: '🏰', label: 'Castle' },
  { icon: '🔑', label: 'Key' },
  { icon: '🎁', label: 'Chest' },
];

function stepIndex(status: string, hasSession: boolean, revealed: boolean): number {
  if (!hasSession || status === 'WAITING_FOR_TICKET') return 0;
  if (status === 'TICKET_WAITING_15M') return 1;
  if (status === 'TARGET_ACTIVE') return revealed ? 2 : 1;
  if (status === 'ON_BUS_15M') return 3;
  if (status === 'WAITING_FOR_KEY') return 4;
  if (status === 'COMPLETED') return 5;
  return 0;
}

const Ring: React.FC<{ percent: number; color: string; size?: number; children: React.ReactNode }> = ({ percent, color, size = 84, children }) => {
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e3eefc" strokeWidth={8} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={8}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (c * p) / 100}
          style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        {children}
      </div>
    </div>
  );
};

const MagicMysteryCastle: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<MmcStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [confirmResend, setConfirmResend] = useState(false);
  const [confirmBuy, setConfirmBuy] = useState(false);
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem('mmc_sound') !== 'off'; } catch { return true; }
  });
  const offsetRef = useRef(0);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const status = await fetchMmcStatus();
      offsetRef.current = new Date(status.serverNow).getTime() - Date.now();
      setData(status);
      setLoadError('');
    } catch (e: any) {
      setLoadError(e?.message || 'Could not load Magic Mystery Castle.');
    }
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

  const act = async (action: Parameters<typeof mmcAction>[0], body?: Record<string, any>) => {
    if (busy) return;
    setBusy(action);
    setNotice(null);
    try {
      const result = await mmcAction(action, body);
      if (result?.message) setNotice({ ok: true, text: result.message });
      if (action === 'unlock-reward') setKeyInput('');
      setConfirmResend(false);
      setConfirmBuy(false);
      await load();
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Something went wrong. Please try again.' });
      await load();
    } finally {
      setBusy('');
    }
  };

  const toggleSound = () => {
    setSoundOn((v) => {
      try { localStorage.setItem('mmc_sound', v ? 'off' : 'on'); } catch { /* ignore */ }
      return !v;
    });
  };

  const session = data?.session || null;
  const status = String(session?.status || 'WAITING_FOR_TICKET').toUpperCase();
  const now = Date.now() + offsetRef.current;
  const open = !!data?.open;
  const closeMs = msUntil(data?.closesAt, now);
  const opensMs = msUntil(data?.opensAt, now);
  const warning = data?.warning
    ? (typeof data.warning === 'string' ? data.warning : 'Time is short — the castle closes at 8:00 PM and the bus waits take 15 minutes each. Your journey may not finish today.')
    : '';
  const target = session?.target || null;
  const revealed = !!session?.targetRevealedAt && !!target;
  const diff = DIFFICULTY[String(target?.difficulty || '').toLowerCase()] || DIFFICULTY.medium;
  const percent = Math.max(0, Math.min(100, Number(session?.overallPercent) || 0));
  const ticketReadyMs = msUntil(session?.ticketReadyAt, now);
  const busReadyMs = msUntil(session?.busReadyAt, now);
  const lockMs = msUntil(session?.unlockLockedUntil, now);
  const winners = Array.isArray(data?.winnersToday) ? data!.winnersToday : [];
  const currentStep = stepIndex(status, !!session, revealed);

  const reqRows = useMemo(() => {
    if (!target) return [];
    const prog = session?.progress || { ap: 0, shout: 0, onlineMin: 0 };
    const rows = [
      { key: 'ap', icon: '⚡', label: 'AP', have: Math.floor(prog.ap || 0), need: target.requirements.ap || 0, fmt: (v: number) => String(v) },
      { key: 'shout', icon: '📣', label: 'Shouts', have: Math.floor(prog.shout || 0), need: target.requirements.shout || 0, fmt: (v: number) => String(v) },
      { key: 'online', icon: '🕐', label: 'Online', have: Math.floor(prog.onlineMin || 0), need: target.requirements.onlineMin || 0, fmt: fmtMinutes },
    ];
    return rows.filter((r) => r.need > 0).map((r) => ({
      ...r,
      have: Math.min(r.have, r.need),
      pct: r.need ? Math.min(100, Math.round((Math.min(r.have, r.need) / r.need) * 100)) : 100,
    }));
  }, [target, session]);

  const btn: React.CSSProperties = {
    minHeight: 48, width: '100%', borderRadius: 14, border: 'none', cursor: 'pointer',
    background: `linear-gradient(120deg,${NAVY},${BLUE})`, color: '#fff',
    fontSize: 15, fontWeight: 900, padding: '12px 16px',
    boxShadow: '0 8px 20px rgba(37,99,235,.28)',
  };
  const btnDisabled: React.CSSProperties = { ...btn, background: '#cbd5e1', color: '#64748b', boxShadow: 'none', cursor: 'not-allowed' };
  const card: React.CSSProperties = {
    background: '#fff', border: `1px solid ${BORDER}`, borderRadius: 20, padding: 18,
    boxShadow: '0 8px 24px rgba(37,99,235,.08)',
  };

  const stageTimer = (label: string, ms: number) => (
    <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
      <div style={{ fontSize: 40, fontWeight: 900, color: NAVY, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
        {fmtCountdown(ms)}
      </div>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: '#64748b', marginTop: 4 }}>{label}</div>
    </div>
  );

  if (data && (status === 'COMPLETED' || status === 'EXPIRED' || !open)) {
    const opensAtMs = data.opensAt ? new Date(data.opensAt).getTime() : 0;
    const nextJourneyAt = opensAtMs ? (now < opensAtMs ? opensAtMs : opensAtMs + 24 * 60 * 60 * 1000) : 0;
    const nextMs = nextJourneyAt ? Math.max(0, nextJourneyAt - now) : opensMs;
    if (status === 'COMPLETED') {
      let playerName = 'Member';
      try {
        const saved = JSON.parse(localStorage.getItem('user_session') || 'null');
        playerName = saved?.name || saved?.username || playerName;
      } catch { /* keep fallback */ }
      const reward = formatReward(session?.reward) || 'your reward';
      return (
        <GameClosedPage
          icon="🏰"
          name="Magic Mystery Castle"
          pill="Completed"
          tone="completed"
          meta={<>
            <span className="block text-[15px] font-black text-[#16294f]">🎉 Congratulations, {playerName}!</span>
            <span className="mt-1 block font-black text-[#15803d]">🏆 Today's Target Completed</span>
            <span className="mt-1 block">You have completed today's Magic Mystery Castle journey and claimed your reward: {reward}.</span>
            <span className="mt-1 block">Come back tomorrow at 10:00 AM BDT for a new target.</span>
          </>}
          countdownLabel="Next journey in"
          countdown={fmtCountdown(nextMs)}
          actionLabel="🏠 Back to Home"
          actionTo="/"
          actionSolid
        />
      );
    }
    if (status === 'EXPIRED') {
      return (
        <GameClosedPage
          icon="🏰"
          name="Magic Mystery Castle"
          pill="Expired"
          tone="waiting"
          meta={<>Daily 10:00 AM – 8:00 PM BDT<br />Today's journey expired unfinished. Next journey: {nextJourneyAt ? formatDhakaDateTime(nextJourneyAt) : 'Tomorrow, 10:00 AM BDT'}</>}
          countdownLabel="Next journey in"
          countdown={fmtCountdown(nextMs)}
          actionLabel="Back to Apps"
          actionTo="/apps"
        />
      );
    }
    return (
      <GameClosedPage
        icon="🏰"
        name="Magic Mystery Castle"
        pill="Closed"
        meta={<>Daily 10:00 AM – 8:00 PM BDT<br />Next opening: {nextJourneyAt ? formatDhakaDateTime(nextJourneyAt) : 'Tomorrow, 10:00 AM BDT'}</>}
        countdownLabel="Opens in"
        countdown={fmtCountdown(nextMs)}
        actionLabel="Back to Apps"
        actionTo="/apps"
      />
    );
  }

  let actionArea: React.ReactNode = null;
  if (data && !open && status !== 'COMPLETED') {
    actionArea = (
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 44 }}>🌙</div>
        <h3 style={{ margin: '8px 0 4px', color: NAVY, fontWeight: 900, fontSize: 18 }}>The Castle Is Closed</h3>
        <p style={{ margin: 0, color: '#64748b', fontSize: 13.5, fontWeight: 600, lineHeight: 1.55 }}>
          Magic Mystery Castle opens every day at 10:00 AM and closes at 8:00 PM.
          {opensMs > 0 && <> Next opening in <b style={{ color: NAVY }}>{fmtCountdown(opensMs)}</b>.</>}
        </p>
        {status === 'EXPIRED' && (
          <p style={{ margin: '10px 0 0', color: '#b45309', fontSize: 13, fontWeight: 800 }}>
            ⌛ Today's journey expired unfinished. Try again tomorrow!
          </p>
        )}
      </div>
    );
  } else if (!session || status === 'WAITING_FOR_TICKET') {
    actionArea = (
      <div>
        <p style={{ margin: '0 0 14px', color: '#475569', fontSize: 14, fontWeight: 600, lineHeight: 1.6 }}>
          Buy a ticket, ride the magic bus, complete your secret target, then find the
          key holder to unlock the treasure chest before 8:00 PM!
        </p>
        {warning && (
          <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', borderRadius: 14, padding: '11px 14px', fontSize: 13, fontWeight: 700, lineHeight: 1.55, marginBottom: 12 }}>
            ⚠️ {warning}
          </div>
        )}
        {warning && confirmBuy ? (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button style={{ ...btn, flex: '1 1 160px', width: 'auto' }} disabled={!!busy} onClick={() => act('buy-ticket')}>
              {busy === 'buy-ticket' ? 'Buying…' : '🎟️ Buy Anyway'}
            </button>
            <button
              style={{ minHeight: 48, flex: '1 1 120px', borderRadius: 14, border: `1.5px solid ${BORDER}`, background: '#fff', color: NAVY, fontWeight: 900, fontSize: 15, cursor: 'pointer' }}
              onClick={() => setConfirmBuy(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button style={busy ? btnDisabled : btn} disabled={!!busy}
            onClick={() => (warning ? setConfirmBuy(true) : act('buy-ticket'))}>
            {busy === 'buy-ticket' ? 'Buying…' : '🎟️ Buy Ticket'}
          </button>
        )}
      </div>
    );
  } else if (status === 'TICKET_WAITING_15M' || (status === 'TARGET_ACTIVE' && !revealed)) {
    const ready = ticketReadyMs <= 0;
    actionArea = (
      <div>
        {!ready && stageTimer('Your magic bus is on its way… your secret target stays hidden until it arrives.', ticketReadyMs)}
        {ready && (
          <p style={{ margin: '0 0 14px', textAlign: 'center', color: '#475569', fontSize: 14, fontWeight: 700 }}>
            🚌 The bus has arrived! Reveal your secret target to start.
          </p>
        )}
        <button style={!ready || busy ? btnDisabled : btn} disabled={!ready || !!busy} onClick={() => act('reveal-target')}>
          {busy === 'reveal-target' ? 'Revealing…' : ready ? '🎯 Reveal My Target' : `🎯 Reveal in ${fmtCountdown(ticketReadyMs)}`}
        </button>
      </div>
    );
  } else if (status === 'TARGET_ACTIVE') {
    const done = percent >= 100;
    actionArea = (
      <div>
        <p style={{ margin: '0 0 14px', textAlign: 'center', color: '#475569', fontSize: 13.5, fontWeight: 700, lineHeight: 1.55 }}>
          {done
            ? '🎉 Target complete! Board the castle bus to reach the treasure.'
            : 'Complete your target, then board the bus to the castle. Progress counts only after your target was revealed.'}
        </p>
        <button style={!done || busy ? btnDisabled : btn} disabled={!done || !!busy} onClick={() => act('board-bus')}>
          {busy === 'board-bus' ? 'Boarding…' : done ? '🚌 Board The Castle Bus' : `🚌 Board Bus at 100% (${Math.round(percent)}%)`}
        </button>
      </div>
    );
  } else if (status === 'ON_BUS_15M') {
    const arrived = busReadyMs <= 0;
    actionArea = (
      <div>
        {!arrived && stageTimer('Riding to the castle… enjoy the magic view!', busReadyMs)}
        {arrived && (
          <p style={{ margin: '0 0 14px', textAlign: 'center', color: '#475569', fontSize: 14, fontWeight: 700 }}>
            🏰 You reached the castle! Generate the chest key — it will be sent to a random online member.
          </p>
        )}
        <button style={!arrived || busy ? btnDisabled : btn} disabled={!arrived || !!busy} onClick={() => act('generate-key')}>
          {busy === 'generate-key' ? 'Generating…' : arrived ? '🔑 Generate Key' : `🔑 Key in ${fmtCountdown(busReadyMs)}`}
        </button>
      </div>
    );
  } else if (status === 'WAITING_FOR_KEY') {
    const holder = session?.keyHolder;
    actionArea = !holder ? (
      <div>
        <p style={{ margin: '0 0 14px', textAlign: 'center', color: '#475569', fontSize: 14, fontWeight: 700, lineHeight: 1.55 }}>
          🏰 You are at the castle! Generate the chest key — it will be sent to a random online member, never to you.
        </p>
        <button style={busy ? btnDisabled : btn} disabled={!!busy} onClick={() => act('generate-key')}>
          {busy === 'generate-key' ? 'Generating…' : '🔑 Generate Key'}
        </button>
      </div>
    ) : (
      <div>
        <button
          onClick={() => holder.id && navigate(`/profile/${holder.id}`)}
          style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 56, textAlign: 'left', background: '#f0f7ff', border: `1.5px solid ${BORDER}`, borderRadius: 16, padding: '10px 14px', cursor: 'pointer' }}
        >
          <Avatar src={holder.avatar} name={holder.name} gender={holder.gender} className="object-cover" style={{ width: 44, height: 44, borderRadius: 12, flexShrink: 0 }} />
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 11, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '.07em', color: BLUE }}>🔑 Key Holder</span>
            <span style={{ display: 'block', fontSize: 15, fontWeight: 900, color: NAVY, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {holder.name} <span style={{ color: '#64748b', fontWeight: 700 }}>@{holder.username}</span>
            </span>
          </span>
          <span aria-hidden style={{ marginLeft: 'auto', color: BLUE, fontWeight: 900 }}>›</span>
        </button>
        <p style={{ margin: '12px 0', color: '#475569', fontSize: 13.5, fontWeight: 600, lineHeight: 1.55 }}>
          Ask <b>@{holder.username}</b> for the 6-digit key from their inbox, then unlock the chest.
          They earn a helper bonus when you succeed!
        </p>
        {lockMs > 0 && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 14, padding: '11px 14px', fontSize: 13, fontWeight: 800, marginBottom: 12 }}>
            🔒 Too many wrong tries. Unlock is locked for {fmtCountdown(lockMs)}.
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6-digit key"
            aria-label="6-digit key"
            style={{
              flex: '1 1 150px', minHeight: 52, borderRadius: 14, border: `1.5px solid ${BORDER}`,
              padding: '0 16px', fontSize: 20, fontWeight: 900, letterSpacing: '.35em',
              textAlign: 'center', color: NAVY, outline: 'none', boxSizing: 'border-box',
            }}
          />
          <button
            style={{ ...(keyInput.length !== 6 || lockMs > 0 || busy ? btnDisabled : btn), flex: '1 1 150px', width: 'auto', minHeight: 52 }}
            disabled={keyInput.length !== 6 || lockMs > 0 || !!busy}
            onClick={() => act('unlock-reward', { key: keyInput })}
          >
            {busy === 'unlock-reward' ? 'Unlocking…' : '🎁 Unlock Chest'}
          </button>
        </div>
        <button
          onClick={() => setConfirmResend(true)}
          disabled={!!busy}
          style={{ marginTop: 12, width: '100%', minHeight: 48, borderRadius: 14, border: '1.5px solid #fcd34d', background: '#fffbeb', color: '#92400e', fontWeight: 900, fontSize: 14, cursor: busy ? 'not-allowed' : 'pointer' }}
        >
          🔁 Resend Key to Another Member (−20 Plusses)
          {session && session.resendCount > 0 ? ` · resent ${session.resendCount}×` : ''}
        </button>
      </div>
    );
  } else if (status === 'COMPLETED') {
    const reward = formatReward(session?.reward);
    const helper = formatReward(session?.helperBonus);
    actionArea = (
      <div style={{ textAlign: 'center', position: 'relative', overflow: 'hidden', padding: '6px 0' }}>
        <div aria-hidden className="mmc-confetti">
          {['🎉', '✨', '🪙', '⭐', '🎊', '✨', '🪙', '🎉', '⭐', '🎊', '✨', '🪙'].map((e, i) => (
            <span key={i} style={{ left: `${(i * 83) % 96}%`, animationDelay: `${(i % 6) * 0.35}s` }}>{e}</span>
          ))}
        </div>
        <div style={{ fontSize: 56, lineHeight: 1.1 }}>🎁</div>
        <h3 style={{ margin: '6px 0 4px', color: NAVY, fontWeight: 900, fontSize: 20 }}>Chest Unlocked!</h3>
        {reward && <p style={{ margin: '4px 0', fontSize: 16, fontWeight: 900, color: '#b45309' }}>{reward}</p>}
        {helper && (
          <p style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 700, color: '#64748b' }}>
            🔑 Your key holder earned: {helper}
          </p>
        )}
        <p style={{ margin: '10px 0 0', fontSize: 13, fontWeight: 600, color: '#64748b' }}>
          Come back tomorrow at 10:00 AM for a new journey!
        </p>
      </div>
    );
  } else if (status === 'EXPIRED') {
    actionArea = (
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 44 }}>⌛</div>
        <h3 style={{ margin: '8px 0 4px', color: NAVY, fontWeight: 900, fontSize: 18 }}>Journey Expired</h3>
        <p style={{ margin: 0, color: '#64748b', fontSize: 13.5, fontWeight: 600, lineHeight: 1.55 }}>
          The castle closed at 8:00 PM before the chest was unlocked. A new journey starts tomorrow at 10:00 AM.
        </p>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f0f7ff', padding: '16px 14px 96px', boxSizing: 'border-box' }}>
      <style>{`
        @keyframes mmc-float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
        @keyframes mmc-bus { 0%,100% { transform: translateX(0); } 50% { transform: translateX(10px); } }
        @keyframes mmc-fall { 0% { transform: translateY(-14px) rotate(0deg); opacity: 0; } 15% { opacity: 1; } 100% { transform: translateY(150px) rotate(300deg); opacity: 0; } }
        .mmc-confetti { position: absolute; inset: 0; pointer-events: none; }
        .mmc-confetti span { position: absolute; top: 0; font-size: 17px; animation: mmc-fall 2.6s ease-in infinite; }
        @media (max-width: 430px) { .mmc-step-label { font-size: 9.5px !important; } }
      `}</style>
      <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Hero */}
        <header style={{
          borderRadius: 24, overflow: 'hidden', color: '#fff', position: 'relative',
          background: 'linear-gradient(135deg,#0b1e52 0%,#1e3a8a 48%,#2563eb 100%)',
          boxShadow: '0 14px 34px rgba(30,58,138,.30)', padding: '20px 18px 18px',
        }}>
          <div aria-hidden style={{ position: 'absolute', right: -18, top: -26, fontSize: 128, opacity: 0.16, lineHeight: 1 }}>🏰</div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, position: 'relative' }}>
            <button onClick={() => navigate('/apps')} aria-label="Back to Apps Center"
              style={{ width: 44, height: 44, borderRadius: '50%', border: '1px solid rgba(255,255,255,.35)', background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 18, fontWeight: 900, cursor: 'pointer', flexShrink: 0 }}>
              ←
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 11, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '.18em', color: '#93c5fd' }}>
                Daily Game · 10 AM – 8 PM
              </p>
              <h1 style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 900, lineHeight: 1.15 }}>🏰 Magic Mystery Castle</h1>
            </div>
            <button onClick={toggleSound} aria-label={soundOn ? 'Sound on' : 'Sound off'} title={soundOn ? 'Sound on' : 'Sound off'}
              style={{ width: 44, height: 44, borderRadius: '50%', border: '1px solid rgba(255,255,255,.35)', background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 19, cursor: 'pointer', flexShrink: 0 }}>
              {soundOn ? '🔊' : '🔇'}
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 16, position: 'relative', flexWrap: 'wrap' }}>
            <span aria-hidden style={{ fontSize: 52, lineHeight: 1, animation: 'mmc-float 3s ease-in-out infinite' }}>🏰</span>
            <span aria-hidden style={{ fontSize: 36, lineHeight: 1, animation: 'mmc-bus 2.4s ease-in-out infinite' }}>🚌</span>
            <div style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 7 }}>
              <span style={{
                background: open ? 'rgba(34,197,94,.22)' : 'rgba(148,163,184,.30)',
                border: `1px solid ${open ? '#4ade80' : '#94a3b8'}`, color: '#fff',
                borderRadius: 999, padding: '5px 12px', fontSize: 12, fontWeight: 900, whiteSpace: 'nowrap',
              }}>
                {data ? (STATUS_LABEL[status] || status) : 'Loading…'}
              </span>
              {data && open && closeMs > 0 && (
                <span style={{ fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  ⏳ Closes in {fmtCountdown(closeMs)}
                </span>
              )}
              {data && !open && opensMs > 0 && (
                <span style={{ fontSize: 13, fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  ⏳ Opens in {fmtCountdown(opensMs)}
                </span>
              )}
            </div>
          </div>

          {/* Journey stepper */}
          <div style={{ display: 'flex', marginTop: 18, position: 'relative' }}>
            {STEPS.map((step, i) => {
              const done = status === 'COMPLETED' ? true : i < currentStep;
              const active = status !== 'COMPLETED' && i === currentStep;
              return (
                <div key={step.label} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, position: 'relative', minWidth: 0 }}>
                  {i > 0 && (
                    <span aria-hidden style={{ position: 'absolute', top: 19, right: '50%', width: '100%', height: 3, borderRadius: 999, background: done || active ? '#fbbf24' : 'rgba(255,255,255,.25)' }} />
                  )}
                  <span style={{
                    width: 38, height: 38, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 18, position: 'relative', zIndex: 1, boxSizing: 'border-box',
                    background: done ? '#fbbf24' : active ? '#fff' : 'rgba(255,255,255,.16)',
                    border: active ? '3px solid #fbbf24' : '2px solid rgba(255,255,255,.35)',
                  }}>
                    {done ? '✓' : step.icon}
                  </span>
                  <span className="mmc-step-label" style={{ fontSize: 11, fontWeight: 800, color: done || active ? '#fff' : '#bfdbfe', whiteSpace: 'nowrap' }}>
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        </header>

        {notice && (
          <div role="status" style={{
            borderRadius: 16, padding: '13px 16px', fontSize: 14, fontWeight: 800, lineHeight: 1.5,
            background: notice.ok ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${notice.ok ? '#86efac' : '#fecaca'}`,
            color: notice.ok ? '#15803d' : '#b91c1c',
          }}>
            {notice.ok ? '✅ ' : '⚠️ '}{notice.text}
          </div>
        )}

        {!data && !loadError && (
          <div style={{ ...card, textAlign: 'center', color: NAVY, fontWeight: 900, padding: 36 }}>🏰 Loading the castle…</div>
        )}
        {!data && loadError && (
          <div style={{ ...card, textAlign: 'center' }}>
            <p style={{ margin: '0 0 14px', color: '#b91c1c', fontWeight: 800, fontSize: 14 }}>{loadError}</p>
            <button style={{ ...btn, width: 'auto', padding: '12px 28px' }} onClick={load}>Try Again</button>
          </div>
        )}

        {data && (
          <>
            {/* Target progress (only once revealed — never before) */}
            {revealed && target && status !== 'COMPLETED' && (
              <section style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  <Ring percent={percent} color={diff.ring}>
                    <span style={{ fontSize: 19, fontWeight: 900, color: NAVY, lineHeight: 1 }}>{Math.round(percent)}%</span>
                    <span style={{ fontSize: 9.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.06em', color: '#94a3b8' }}>Done</span>
                  </Ring>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <h2 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: NAVY }}>🎯 Your Secret Target</h2>
                      <span style={{ background: diff.bg, color: diff.color, border: `1px solid ${diff.ring}`, borderRadius: 999, padding: '2px 10px', fontSize: 11.5, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '.05em' }}>
                        {target.difficulty}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
                      {reqRows.map((row) => (
                        <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <Ring percent={row.pct} color={row.pct >= 100 ? '#22c55e' : diff.ring} size={52}>
                            <span style={{ fontSize: 16, lineHeight: 1 }}>{row.pct >= 100 ? '✅' : row.icon}</span>
                          </Ring>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, fontWeight: 800, color: '#334155' }}>
                              <span>{row.label}</span>
                              <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                {row.fmt(row.have)}/{row.fmt(row.need)} · {row.pct}%
                              </span>
                            </div>
                            <div style={{ height: 9, borderRadius: 999, background: '#e3eefc', marginTop: 5, overflow: 'hidden' }}>
                              <div style={{ height: '100%', width: `${row.pct}%`, borderRadius: 999, background: row.pct >= 100 ? '#22c55e' : diff.ring, transition: 'width .6s ease' }} />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}

            <section style={card}>{actionArea}</section>

            {/* How it works */}
            <section style={card}>
              <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 900, color: NAVY }}>🗺️ How It Works</h2>
              <ol style={{ margin: 0, paddingLeft: 20, color: '#475569', fontSize: 13.5, fontWeight: 600, lineHeight: 1.75 }}>
                <li>🎟️ Buy a ticket — the magic bus takes 15 minutes to arrive.</li>
                <li>🎯 Reveal your secret target and complete it (AP, shouts, online time).</li>
                <li>🚌 Board the castle bus — another 15-minute ride.</li>
                <li>🔑 Generate the key. It goes to a random online member, never to you.</li>
                <li>🎁 Ask the key holder, enter the 6-digit key and unlock the chest before 8:00 PM!</li>
              </ol>
            </section>

            {/* Winners today */}
            <section style={card}>
              <h2 style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 900, color: NAVY }}>🏆 Winners Today</h2>
              {winners.length === 0 ? (
                <p style={{ margin: 0, color: '#64748b', fontSize: 13.5, fontWeight: 600 }}>
                  No one has unlocked the chest yet today. Be the first! 🏰
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {winners.map((w: any, i: number) => {
                    const user = w.user || w;
                    const reward = formatReward(w.reward);
                    return (
                      <button
                        key={user.id || i}
                        onClick={() => user.id && navigate(`/profile/${user.id}`)}
                        style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 52, textAlign: 'left', background: '#f8fbff', border: `1px solid ${BORDER}`, borderRadius: 14, padding: '8px 12px', cursor: 'pointer', width: '100%', boxSizing: 'border-box' }}
                      >
                        <span style={{ fontWeight: 900, color: '#b45309', width: 26, textAlign: 'center', flexShrink: 0 }}>
                          {i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}
                        </span>
                        <Avatar src={user.avatar} name={user.name} gender={user.gender} className="object-cover" style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0 }} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontWeight: 900, color: NAVY, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {user.name || 'Member'} {user.username ? <span style={{ color: '#64748b', fontWeight: 700 }}>@{user.username}</span> : null}
                          </span>
                          {reward && <span style={{ display: 'block', fontSize: 12, fontWeight: 800, color: '#b45309', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>🎁 {reward}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Resend confirm modal */}
      {confirmResend && (
        <div
          role="dialog" aria-modal="true" aria-label="Resend key"
          onClick={() => setConfirmResend(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(11,30,82,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 18, zIndex: 80 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 22, padding: 22, maxWidth: 380, width: '100%', boxSizing: 'border-box', boxShadow: '0 24px 60px rgba(11,30,82,.35)' }}>
            <div style={{ fontSize: 40, textAlign: 'center' }}>🔑</div>
            <h3 style={{ margin: '8px 0 6px', textAlign: 'center', color: NAVY, fontWeight: 900, fontSize: 18 }}>Resend The Key?</h3>
            <p style={{ margin: '0 0 18px', textAlign: 'center', color: '#475569', fontSize: 13.5, fontWeight: 600, lineHeight: 1.6 }}>
              A brand-new key will be sent to another online member and the old key will stop working.
              This costs <b style={{ color: '#b45309' }}>20 Plusses</b>.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                style={{ minHeight: 50, flex: '1 1 140px', borderRadius: 14, border: `1.5px solid ${BORDER}`, background: '#fff', color: NAVY, fontWeight: 900, fontSize: 15, cursor: 'pointer' }}
                onClick={() => setConfirmResend(false)}
              >
                Cancel
              </button>
              <button
                style={{ ...btn, flex: '1 1 140px', width: 'auto', minHeight: 50 }}
                disabled={!!busy}
                onClick={() => act('resend-key')}
              >
                {busy === 'resend-key' ? 'Sending…' : '🔁 Resend (−20)'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MagicMysteryCastle;
