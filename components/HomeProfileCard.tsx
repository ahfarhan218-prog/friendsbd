// Home Profile Card templates (2026-12-10) — the Home page's own-profile
// banner in 3 template designs, driven by the effective `homeProfileCard`
// template. Ported from the approved preview artifact — no redesign.
//
// Shared: 18px radius, overflow hidden, full width, single-row flex
// banner, 11px 16px padding (Compact 10px 16px), 16px gap (Compact 12px).
// NO Sign Out on this card (sign-out lives on Profile/Settings only).
//
// Stat order is IDENTICAL in all 3 designs, left to right:
//   XP, XP badge name, Today AP, Today Online.
// All four values are REAL only — never the preview's mock +128 AP /
// 2h 33m. Today AP is guarded by todayApDate === today's Dhaka date
// (else 0); Today Online Time is guarded by lastOnlineDate === today's
// Dhaka date (else 0). While the card is mounted the online time ticks
// +1s per second from the guarded base (the viewer IS the user, so they
// are online by definition while looking at their own Home page).
import React, { useEffect, useState } from 'react';
import Avatar from './Avatar';
import type { User } from '../types';
import { xpBadgeName } from '../utils/xpBadge';
import MmcHomeStrip from './MmcHomeStrip';

export type HomeProfileCardDesign = 'royal-navy' | 'clean-light' | 'compact-slim';

export interface HomeProfileCardProps {
  user: User & { lastOnlineDate?: string };
  design?: HomeProfileCardDesign | string;
  /** Card click → the user's own profile (same as the old inline card). */
  onNavigate?: () => void;
}

// Today's date in Dhaka, same format the heartbeat sends as dateStr
// (components/Layout.tsx: 'en-CA' + Asia/Dhaka → YYYY-MM-DD).
function dhakaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

// Same formatter as pages/Home.tsx (0s / 45s / 12m 30s / 1h 5m).
function formatOnlineTime(seconds?: number): string {
  if (!seconds) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

const AVATAR_GRADIENT = 'linear-gradient(140deg,#38bdf8,#2563eb 60%,#1e3a8a)';

export const HomeProfileCard: React.FC<HomeProfileCardProps> = ({ user, design, onNavigate }) => {
  const d: HomeProfileCardDesign =
    design === 'clean-light' ? 'clean-light' : design === 'compact-slim' ? 'compact-slim' : 'royal-navy';
  const today = dhakaToday();

  // Today AP — server-tracked for the Dhaka day; a todayApDate that is
  // not today (or missing) means the stored figure is stale → 0.
  const todayAp = user.todayApDate === today ? (user.todayAp || 0) : 0;
  // Today Online Time — same guard on lastOnlineDate (else 0, never
  // yesterday's stale figure). Layout's activity loop keeps
  // lastOnlineDate current in the local session, so this is today's
  // figure in practice.
  const onlineBase =
    user.lastOnlineDate === today ? (user.todayOnlineTime || 0) : 0;

  // Live +1s tick from the guarded base. Resets whenever the base moves
  // (Home re-feeds activeUser from localStorage every second via the
  // Layout activity loop), so the display advances exactly 1s/s whether
  // the parent refreshes the prop or not.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setTick(0);
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [onlineBase]);
  const onlineSeconds = onlineBase + tick;
  // Hourly online reward progress (server pays each full 60m of today
  // online time, max 12/day): x/60m toward the next bucket.
  const hourlyGrants = (user as any).onlineHourGrantDay === today ? Math.min(12, (user as any).onlineHourGrantsToday || 0) : 0;
  const hourlyProgressMin = hourlyGrants >= 12 ? 60 : Math.min(60, Math.floor(Math.max(0, onlineSeconds - hourlyGrants * 3600) / 60));
  const onlineLabel = formatOnlineTime(onlineSeconds);

  const xp = user.points || 0;
  const badge = xpBadgeName(xp);
  const isElite = !!user.isPremium;
  const isVerified = !!user.isVerified;
  const compact = d === 'compact-slim';
  const avatarSize = compact ? 42 : 46;
  const avatarRadius = compact ? 13 : 14;
  const handleColor = d === 'royal-navy' ? '#93c5fd' : '#2563eb';
  const verifiedFill = d === 'royal-navy' ? '#38bdf8' : d === 'clean-light' ? '#7c3aed' : '#2563eb';
  const avatarRing =
    d === 'royal-navy' ? '0 0 0 2.5px #fbbf24' : d === 'clean-light' ? '0 0 0 2.5px #bfdbfe' : 'none';

  const rootStyle: React.CSSProperties =
    d === 'royal-navy'
      ? {
          background: 'linear-gradient(120deg,#16296b 0%,#1e3a8a 45%,#2563eb 100%)',
          color: '#fff',
          boxShadow: '0 10px 24px rgba(30,58,138,.24)',
        }
      : d === 'clean-light'
        ? {
            background: '#ffffff',
            color: '#12233f',
            border: '1.5px solid #cfe2f8',
            boxShadow: '0 8px 24px rgba(37,99,235,.10)',
          }
        : {
            background: '#ffffff',
            color: '#12233f',
            border: '1.5px solid #cfe2f8',
            boxShadow: '0 6px 18px rgba(37,99,235,.08)',
          };

  const statValue: React.CSSProperties = { fontSize: 15, fontWeight: 800, lineHeight: 1.15 };
  const statLabel: React.CSSProperties = {
    fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', opacity: 0.72,
  };

  const identity = (
    <div className="hpc-identity" style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
      <div style={{ position: 'relative', flexShrink: 0, width: avatarSize, height: avatarSize, borderRadius: avatarRadius, background: AVATAR_GRADIENT, boxShadow: avatarRing }}>
        <Avatar
          src={user.avatar}
          name={user.name}
          className="object-cover"
          style={{ width: '100%', height: '100%', borderRadius: avatarRadius }}
        />
        <span
          aria-hidden
          style={{ position: 'absolute', right: -2, bottom: -2, width: 13, height: 13, borderRadius: '50%', background: '#22c55e', border: '2.5px solid #fff' }}
        />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span className="hpc-name" style={{ fontSize: 15.5, fontWeight: 800, lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {user.name}
          </span>
          {isVerified && (
            <svg width="15" height="15" viewBox="0 0 16 16" aria-label="Verified" style={{ flexShrink: 0 }}>
              <circle cx="8" cy="8" r="8" fill={verifiedFill} />
              <path d="M4.8 8.2l2.2 2.2 4.2-4.6" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          {isElite && (
            <span style={{ flexShrink: 0, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 999, padding: '1px 7px', fontSize: 12, lineHeight: 1.5 }}>
              👑
            </span>
          )}
        </div>
        <p className="hpc-handle" style={{ fontSize: 12.5, fontWeight: 700, color: handleColor, margin: '1px 0 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          @{user.username}
        </p>
      </div>
    </div>
  );

  let stats: React.ReactNode = null;
  if (d === 'royal-navy') {
    const cell: React.CSSProperties = {
      padding: '6px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, minWidth: 0,
    };
    const divider: React.CSSProperties = { borderLeft: '1px solid rgba(255,255,255,.13)' };
    stats = (
      <div className="hpc-stats" style={{ marginLeft: 'auto', display: 'grid', gridTemplateColumns: 'repeat(4, auto)', background: 'rgba(8,20,52,.35)', border: '1px solid rgba(255,255,255,.16)', borderRadius: 13, flexShrink: 0 }}>
        <div style={cell}>
          <span className="hpc-stat-value" style={statValue}>{xp}</span>
          <span style={statLabel}>XP</span>
        </div>
        <div style={{ ...cell, ...divider }}>
          <span className="hpc-stat-value" style={statValue}>{badge}</span>
          <span style={statLabel}>Badge</span>
        </div>
        <div style={{ ...cell, ...divider }}>
          <span className="hpc-stat-value" style={{ ...statValue, color: '#fcd34d' }}>{todayAp}</span>
          <span style={statLabel}>Today AP</span>
        </div>
        <div style={{ ...cell, ...divider }}>
          <span className="hpc-stat-value" style={{ ...statValue, color: '#6ee7b7' }}>{onlineLabel}</span>
          <span style={statLabel}>Today Online</span>
        </div>
      </div>
    );
  } else if (d === 'clean-light') {
    const midCell: React.CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, minWidth: 0 };
    const midLabel: React.CSSProperties = { ...statLabel, color: '#7c8da6', opacity: 1 };
    const tileIcon: React.CSSProperties = {
      width: 31, height: 31, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 15, color: '#fff', flexShrink: 0,
    };
    stats = (
      <>
        <div className="hpc-mid" style={{ marginLeft: 10, display: 'flex', gap: 18, alignItems: 'center', flexShrink: 0 }}>
          <div style={midCell}>
            <span className="hpc-stat-value" style={statValue}>{xp}</span>
            <span style={midLabel}>XP</span>
          </div>
          <div style={midCell}>
            <span className="hpc-stat-value" style={statValue}>{badge}</span>
            <span style={midLabel}>Badge</span>
          </div>
        </div>
        <div className="hpc-stats hpc-tiles" style={{ marginLeft: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#fff7e0', border: '1px solid #fde68a', color: '#7c4a03', borderRadius: 12, padding: '6px 12px 6px 7px' }}>
            <span style={{ ...tileIcon, background: '#f59e0b' }}>⚡</span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
              <span className="hpc-stat-value" style={statValue}>{todayAp}</span>
              <span style={{ ...statLabel, opacity: 0.8 }}>Today AP</span>
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#e6f8ee', border: '1px solid #a7e8c8', color: '#065f46', borderRadius: 12, padding: '6px 12px 6px 7px' }}>
            <span style={{ ...tileIcon, background: '#059669' }}>🕐</span>
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
              <span className="hpc-stat-value" style={statValue}>{onlineLabel}</span>
              <span style={{ ...statLabel, opacity: 0.8 }}>Today Online</span>
            </span>
          </div>
        </div>
      </>
    );
  } else {
    const pill: React.CSSProperties = {
      display: 'inline-flex', alignItems: 'center', gap: 5, background: '#eef5ff', border: '1px solid #d7e6f7',
      padding: '6px 11px', borderRadius: 999, fontSize: 12, fontWeight: 800, color: '#1e3a8a', whiteSpace: 'nowrap',
    };
    const pillLabel: React.CSSProperties = { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: '#7c8da6' };
    stats = (
      <div className="hpc-stats hpc-pills" style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
        <span style={pill}>
          <span className="hpc-pill-value">{xp}</span>
          <span style={pillLabel}>XP</span>
        </span>
        <span style={pill}>
          <span className="hpc-pill-value">{badge}</span>
          <span style={pillLabel}>Badge</span>
        </span>
        <span style={{ ...pill, background: '#fff7e0', border: '1px solid #fde68a', color: '#92400e' }}>
          <span className="hpc-pill-value">{todayAp}</span>
          <span style={{ ...pillLabel, color: '#92400e', opacity: 0.8 }}>Today</span>
        </span>
        <span style={{ ...pill, background: '#e6f8ee', border: '1px solid #a7e8c8', color: '#065f46' }}>
          <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: '#22c55e', flexShrink: 0 }} />
          <span className="hpc-pill-value">{onlineLabel}</span>
          <span style={{ ...pillLabel, color: '#065f46', opacity: 0.8 }}>Today Online</span>
        </span>
      </div>
    );
  }

  return (
    <>
      <style>{`
        @keyframes hpc-pulse { 0%,100% { opacity: 1; } 50% { opacity: .35; } }
        .tpl-homeprofilecard .hpc-pulse-dot { animation: hpc-pulse 1.6s ease-in-out infinite; }
        @media (max-width: 760px) {
          .tpl-homeprofilecard .hpc-row { flex-wrap: wrap; }
          .tpl-homeprofilecard .hpc-stats { margin-left: 0 !important; width: 100%; }
          .tpl-homeprofilecard-royal-navy .hpc-stats { grid-template-columns: repeat(4, 1fr); }
          .tpl-homeprofilecard-clean-light .hpc-mid { margin-left: 0; }
          .tpl-homeprofilecard-clean-light .hpc-tiles { grid-template-columns: 1fr 1fr; }
        }
        @media (max-width: 380px) {
          .tpl-homeprofilecard-royal-navy .hpc-online-pill { display: none; }
          .tpl-homeprofilecard .hpc-name { font-size: 14px; }
          .tpl-homeprofilecard .hpc-stat-value { font-size: 14px; }
          .tpl-homeprofilecard .hpc-pill-value { font-size: 11.5px; }
        }
      `}</style>
      <div
        className={`tpl-homeprofilecard tpl-homeprofilecard-${d}`}
        role="button"
        tabIndex={0}
        onClick={() => onNavigate?.()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNavigate?.(); } }}
        style={{
          ...rootStyle,
          borderRadius: 18,
          overflow: 'hidden',
          width: '100%',
          cursor: 'pointer',
        }}
      >
        <div
          className="hpc-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: compact ? '10px 16px' : '11px 16px',
            gap: compact ? 12 : 16,
            flexWrap: compact ? 'wrap' : 'nowrap',
          }}
        >
          {identity}
          {d === 'royal-navy' && (
            <span className="hpc-online-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.25)', padding: '5px 10px', borderRadius: 999, fontSize: 11.5, fontWeight: 800, color: '#fff', flexShrink: 0 }}>
              <span aria-hidden className="hpc-pulse-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#4ade80' }} />
              Online
            </span>
          )}
          {stats}
        </div>
        {/* Magic Mystery Castle strip (2026-12-23, approved demo): below the
            card content, icons + numbers only, renders ONLY after a ticket
            exists (the component returns null otherwise). Its tap stops
            propagation so the card's profile navigation is not triggered. */}
        <div style={{ padding: '0 16px 10px', fontSize: 11.5, fontWeight: 700, opacity: 0.9 }}>
          ⚡ Hourly reward: {hourlyProgressMin}/60m · {hourlyGrants}/12 today{hourlyGrants >= 12 ? ' · daily limit reached' : ''}
          <div style={{ height: 5, borderRadius: 999, background: 'rgba(127,127,127,.25)', marginTop: 4, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${(hourlyProgressMin / 60) * 100}%`, background: '#f59e0b', borderRadius: 999 }} />
          </div>
        </div>
        <MmcHomeStrip />
      </div>
    </>
  );
};

export default HomeProfileCard;
