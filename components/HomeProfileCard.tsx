// Home Profile Card templates (2026-12-10) — the Home page's own-profile
// banner in 3 template designs, driven by the effective `homeProfileCard`
// template. Ported from the approved preview artifact — no redesign.
//
// Shared: 18px radius, overflow hidden, full width, single-row flex
// banner, 11px 16px padding (Compact 10px 16px), 16px gap (Compact 12px).
// NO Sign Out on this card (sign-out lives on Profile/Settings only).
//
// Stat order is IDENTICAL in all 3 designs, left to right, icon +
// number only (approved demo 2026-12-23, no Badge pill, no text labels):
//   star XP, bolt Today AP, clock Today Online — 3 pills, one line.
// All three values are REAL only — never the preview's mock +128 AP /
// 2h 33m. Today AP is guarded by todayApDate === today's Dhaka date
// (else 0); Today Online Time is guarded by lastOnlineDate === today's
// Dhaka date (else 0). While the card is mounted the online time ticks
// +1s per second from the guarded base (the viewer IS the user, so they
// are online by definition while looking at their own Home page).
import React, { useEffect, useState } from 'react';
import Avatar from './Avatar';
import type { User } from '../types';
import { formatAp } from '../utils/formatNumber';
import MmcHomeStrip from './MmcHomeStrip';
import { NumberSkeleton } from './LoadingSkeleton';

export type HomeProfileCardDesign = 'royal-navy' | 'clean-light' | 'compact-slim';

export interface HomeProfileCardProps {
  user: User & { lastOnlineDate?: string };
  design?: HomeProfileCardDesign | string;
  /** Card click → the user's own profile (same as the old inline card). */
  onNavigate?: () => void;
  /** Fresh server stats not loaded yet — skeleton pills, never stale 0. */
  loading?: boolean;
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

export const HomeProfileCard: React.FC<HomeProfileCardProps> = ({ user, design, onNavigate, loading }) => {
  const d: HomeProfileCardDesign =
    design === 'clean-light' ? 'clean-light' : design === 'compact-slim' ? 'compact-slim' : 'royal-navy';
  const today = dhakaToday();

  // Today AP — server-tracked for the Dhaka day; a todayApDate that is
  // not today (or missing) means the stored figure is stale → 0.
  const todayAp = formatAp(user.todayApDate === today ? (user.todayAp || 0) : 0);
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
  // Hourly online reward still pays server-side (each full 60m of today
  // online time, max 12/day) with toast/notification, but user asked
  // 2026-12-23 for no hourly progress line on the Home card.
  const onlineLabel = formatOnlineTime(onlineSeconds);

  const xp = user.todayXpDate === today ? (user.todayXp || 0) : 0;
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

  const identity = (
    <div className="hpc-identity" style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 190px', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box' }}>
      <div style={{ position: 'relative', flexShrink: 0, width: avatarSize, height: avatarSize, borderRadius: avatarRadius, background: AVATAR_GRADIENT, boxShadow: avatarRing }}>
        <Avatar
          src={user.avatar}
          fallbackSrc={user.avatarThumb}
          fallbackSrcs={user.avatarCandidates}
          name={user.name}
          gender={user.gender}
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

  // Icon + number pills only (approved demo): star XP, bolt Today AP,
  // clock Today Online. No Badge pill and no visible text labels; the
  // meaning stays in title/aria-label (English) for accessibility.
  const pillBase: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5,
    padding: '6px 11px', borderRadius: 999, fontSize: 13, fontWeight: 800,
    whiteSpace: 'nowrap', flex: '0 1 auto', minWidth: 0, lineHeight: 1.2, boxSizing: 'border-box', overflow: 'hidden',
  };
  const pillThemes: Record<string, React.CSSProperties> =
    d === 'royal-navy'
      ? {
          xp: { background: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.25)', color: '#fff' },
          ap: { background: 'rgba(251,191,36,.18)', border: '1px solid rgba(252,211,77,.45)', color: '#fcd34d' },
          online: { background: 'rgba(52,211,153,.16)', border: '1px solid rgba(110,231,183,.45)', color: '#6ee7b7' },
        }
      : {
          xp: { background: '#eef5ff', border: '1px solid #d7e6f7', color: '#1e3a8a' },
          ap: { background: '#fff7e0', border: '1px solid #fde68a', color: '#92400e' },
          online: { background: '#e6f8ee', border: '1px solid #a7e8c8', color: '#065f46' },
        };
  const stats = (
    <div className="hpc-stats hpc-pills" style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', flex: '0 1 auto', minWidth: 0, maxWidth: '100%', marginLeft: 'auto', boxSizing: 'border-box' }}>
      <span className="hpc-pill" style={{ ...pillBase, ...pillThemes.xp }} title="Today XP" aria-label={loading ? 'Today XP loading' : `${xp} XP today`}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden style={{ flexShrink: 0 }}>
          <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill={d === 'royal-navy' ? '#93c5fd' : '#2563eb'} />
        </svg>
        <span className="hpc-pill-value">{loading ? <NumberSkeleton className="h-3.5 w-8" label="Loading today XP" /> : xp}</span>
      </span>
      <span className="hpc-pill" style={{ ...pillBase, ...pillThemes.ap }} title="Today AP" aria-label={loading ? 'Today AP loading' : `${todayAp} AP today`}>
        <span aria-hidden style={{ flexShrink: 0 }}>⚡</span>
        <span className="hpc-pill-value">{loading ? <NumberSkeleton className="h-3.5 w-10" label="Loading today AP" /> : todayAp}</span>
      </span>
      <span className="hpc-pill" style={{ ...pillBase, ...pillThemes.online }} title="Today online time" aria-label={loading ? 'Today online time loading' : `Online today ${onlineLabel}`}>
        <span aria-hidden style={{ flexShrink: 0 }}>🕐</span>
        <span className="hpc-pill-value">{loading ? <NumberSkeleton className="h-3.5 w-10" label="Loading today online time" /> : onlineLabel}</span>
      </span>
    </div>
  );

  return (
    <>
      <style>{`
        @keyframes hpc-pulse { 0%,100% { opacity: 1; } 50% { opacity: .35; } }
        .tpl-homeprofilecard .hpc-pulse-dot { animation: hpc-pulse 1.6s ease-in-out infinite; }
        .tpl-homeprofilecard, .tpl-homeprofilecard * { box-sizing: border-box; }
        .tpl-homeprofilecard .hpc-pill-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        @media (max-width: 760px) {
          .tpl-homeprofilecard .hpc-row { flex-wrap: wrap; padding: 10px 12px !important; gap: 10px !important; }
          .tpl-homeprofilecard .hpc-identity { flex: 1 1 100% !important; width: 100%; }
          .tpl-homeprofilecard .hpc-pills { width: 100%; margin-left: 0 !important; }
          .tpl-homeprofilecard .hpc-pill { flex: 1 1 0 !important; min-width: 0 !important; padding: 6px 6px !important; font-size: 12.5px !important; gap: 4px !important; }
        }
        @media (max-width: 380px) {
          .tpl-homeprofilecard .hpc-name { font-size: 14px; }
          .tpl-homeprofilecard .hpc-handle { font-size: 12px !important; }
          .tpl-homeprofilecard .hpc-pills { gap: 4px !important; }
          .tpl-homeprofilecard .hpc-pill { padding: 5px 4px !important; font-size: 11.5px !important; }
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
          maxWidth: '100%',
          boxSizing: 'border-box',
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
            flexWrap: 'wrap',
            minWidth: 0,
            boxSizing: 'border-box',
          }}
        >
          {identity}
          {stats}
        </div>
        {/* Magic Mystery Castle strip (2026-12-23, approved demo): below the
            card content, icons + numbers only, renders ONLY after a ticket
            exists (the component returns null otherwise). Its tap stops
            propagation so the card's profile navigation is not triggered. */}
        <MmcHomeStrip />
      </div>
    </>
  );
};

export default HomeProfileCard;
