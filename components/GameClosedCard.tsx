import React from 'react';
import { Link } from 'react-router-dom';
import { supportUrl } from '../utils/supportLink';

export type GameClosedTone = 'closed' | 'waiting' | 'completed' | 'live';

const TONES: Record<GameClosedTone, { pill: string; card: string; icon: string }> = {
  closed: {
    pill: 'bg-[#eef2f7] text-[#475569]',
    card: 'bg-white border-[#d7e5fb]',
    icon: 'bg-[#e8f0fe]',
  },
  waiting: {
    pill: 'bg-[#fef3c7] text-[#b45309]',
    card: 'bg-white border-[#d7e5fb]',
    icon: 'bg-[#e8f0fe]',
  },
  completed: {
    pill: 'bg-[#ecfdf5] text-[#15803d]',
    card: 'bg-gradient-to-br from-[#fffbeb] to-[#ecfdf5] border-[#fcd34d]',
    icon: 'bg-gradient-to-br from-[#fde68a] to-[#f59e0b]',
  },
  live: {
    pill: 'bg-[#dcfce7] text-[#15803d]',
    card: 'bg-gradient-to-b from-[#f0fdf4] to-white border-[#86efac]',
    icon: 'bg-[#e8f0fe]',
  },
};

export interface GameClosedCardProps {
  icon: React.ReactNode;
  iconClassName?: string;
  name: React.ReactNode;
  pill: string;
  tone?: GameClosedTone;
  meta?: React.ReactNode;
  countdownLabel?: string;
  countdown?: React.ReactNode;
  actionLabel?: string;
  actionTo?: string;
  onAction?: () => void;
  actionSolid?: boolean;
  /** Support ticket subject prefill; defaults to "<name> problem". */
  supportSubject?: string;
  /** Hide the small secondary Support link (default: shown except live). */
  hideSupport?: boolean;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Demo-approved compact state card (all-games-closed-state-demo):
 * one small card only — icon/name, status pill, next opening/countdown
 * where applicable, and one small action. Long game sections are hidden
 * by the caller while this card is shown.
 */
export const GameClosedCard: React.FC<GameClosedCardProps> = ({
  icon,
  iconClassName = '',
  name,
  pill,
  tone = 'closed',
  meta,
  countdownLabel,
  countdown,
  actionLabel,
  actionTo,
  onAction,
  actionSolid = false,
  supportSubject,
  hideSupport = false,
  children,
  className = '',
}) => {
  const t = TONES[tone];
  const actionClass = `inline-flex min-h-[36px] items-center justify-center rounded-full border-[1.5px] px-4 py-1.5 text-[13px] font-black transition active:scale-95 ${
    actionSolid
      ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-md shadow-blue-900/20'
      : 'border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] hover:bg-[#dbeafe]'
  }`;

  return (
    <section
      data-game-closed-card
      className={`flex w-full items-start gap-3 rounded-[14px] border p-3.5 shadow-[0_2px_8px_rgba(30,58,138,0.05)] sm:p-4 ${t.card} ${className}`}
    >
      <div
        aria-hidden
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[22px] leading-none ${t.icon} ${iconClassName}`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="min-w-0 break-words text-[15px] font-black leading-snug text-[#16294f]">{name}</h2>
          <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[9.5px] font-black uppercase tracking-[0.09em] ${t.pill}`}>
            ● {pill}
          </span>
        </div>
        {meta && <div className="mt-1 text-[13px] font-medium leading-relaxed text-[#5b6b8c]">{meta}</div>}
        {children}
        {countdown !== undefined && countdown !== null && countdown !== '' && (
          <p className="mt-1 text-[13px] font-medium text-[#5b6b8c]">
            {countdownLabel ? `${countdownLabel} ` : ''}
            <b className="text-sm font-black tabular-nums tracking-wide text-[#1e3a8a]">{countdown}</b>
          </p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {actionLabel && (actionTo ? (
            <Link to={actionTo} className={actionClass}>{actionLabel}</Link>
          ) : (
            <button type="button" onClick={onAction} className={actionClass}>{actionLabel}</button>
          ))}
          {/* Small secondary Support link on closed/completed/waiting
              cards (2026-12-26) — prefilled with the game name, never
              on a live/open card. */}
          {!hideSupport && tone !== 'live' && (
            <Link
              to={supportUrl({
                category: 'Game',
                subject: supportSubject || (typeof name === 'string' ? `${name} problem` : 'Game problem'),
              })}
              className="inline-flex min-h-[36px] items-center justify-center rounded-full px-2 py-1.5 text-[13px] font-black text-[#2563eb] transition hover:underline active:scale-95"
            >
              🎧 Support
            </Link>
          )}
        </div>
      </div>
    </section>
  );
};

/** Full-page compact state: the card is the only game content shown. */
export const GameClosedPage: React.FC<GameClosedCardProps & { maxWidthClass?: string }> = ({
  maxWidthClass = 'max-w-xl',
  ...props
}) => (
  <div className="min-h-[60vh] overflow-x-hidden bg-[#f0f7ff] px-3 py-5 pb-28 sm:px-6 sm:py-8">
    <div className={`mx-auto w-full ${maxWidthClass}`}>
      <GameClosedCard {...props} />
    </div>
  </div>
);

export function formatDhakaDateTime(ts: number): string {
  if (!ts || Number.isNaN(ts)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(ts));
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('weekday')} ${get('day')} ${get('month')} • ${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()} BDT`;
}

export function formatCountdownMs(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Milliseconds until next Asia/Dhaka midnight from a real timestamp. */
export function msUntilDhakaMidnight(nowMs: number): number {
  const dhaka = new Date(nowMs + 6 * 60 * 60 * 1000);
  const next = Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate() + 1) - 6 * 60 * 60 * 1000;
  return Math.max(0, next - nowMs);
}

export default GameClosedCard;
