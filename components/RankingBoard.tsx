import React from 'react';
import Avatar from './Avatar';
import { PresenceDot, PresenceLabel } from './PresenceDot';
import { presenceState } from '../services/presence';

// Small ranking design (2026-12-24, demo ranking-pages-small-demo):
// compact podium (top 3) + compact list rows, presence dot + status
// word (🟢 Online · 🟡 Idle · 🔴 Offline) on every member. Shared by
// AP Board, XP/Points + RP Leaderboard, Top Members and Top Online
// so every ranking page keeps the same small look. Real data only —
// callers pass real rows; nothing here invents a value.
export interface RankingRowData {
  id: string;
  rank: number;
  name: string;
  username?: string;
  avatar?: string;
  gender?: string;
  scoreLabel: string;
  subLabel?: string;
  /** Object carrying presence fields (lastInteractionAt/lastActiveTime/isBot). */
  presenceUser?: any;
  isMe?: boolean;
  badge?: React.ReactNode;
  onClick?: () => void;
}

const MEDAL = ['🥇', '🥈', '🥉'];
const BAR = [
  'from-amber-300 to-yellow-500 h-8 sm:h-12',
  'from-slate-300 to-slate-400 h-6 sm:h-9',
  'from-orange-300 to-amber-600 h-5 sm:h-7',
];
const RING = ['ring-amber-300', 'ring-slate-300', 'ring-orange-300'];

export function onlineCount(rows: RankingRowData[]): number {
  return rows.filter((r) => presenceState(r.presenceUser ?? r) === 'online').length;
}

export const RankingPodium: React.FC<{ rows: RankingRowData[] }> = ({ rows }) => {
  const top = rows.slice(0, 3);
  if (top.length === 0) return null;
  const order = top.length === 3 ? [top[1], top[0], top[2]] : top;
  return (
    <div className="grid grid-cols-3 force-cols-3 w-full items-end gap-1.5 sm:gap-3" aria-label="Top 3">
      {order.map((row) => {
        const place = Math.min(Math.max(row.rank - 1, 0), 2);
        const Tag: any = row.onClick ? 'button' : 'div';
        return (
          <Tag
            key={row.id}
            onClick={row.onClick}
            className={`w-full min-w-0 flex flex-col items-center text-center rounded-2xl px-0.5 sm:px-1 pt-1.5 sm:pt-2 ${row.isMe ? 'bg-blue-50 ring-1 ring-[#2563eb]/40' : ''} ${row.onClick ? 'active:scale-[0.98] transition-transform' : ''}`}
          >
            <span className="text-sm sm:text-lg leading-none" aria-hidden="true">{MEDAL[place]}</span>
            <span className="relative mt-1 shrink-0">
              <Avatar
                src={row.avatar}
                name={row.name}
                gender={row.gender ?? row.presenceUser?.gender}
                className={`${place === 0 ? 'w-12 h-12 sm:w-16 sm:h-16' : 'w-10 h-10 sm:w-12 sm:h-12'} rounded-full object-cover ring-[3px] ${RING[place]}`}
                textClassName={place === 0 ? 'text-lg' : 'text-sm'}
              />
              <PresenceDot user={row.presenceUser ?? row} className="w-3.5 h-3.5" />
            </span>
            <span className="mt-1 w-full min-w-0 break-words [overflow-wrap:anywhere] text-[11px] sm:text-sm font-black text-slate-900 leading-[1.15] sm:leading-tight">
              {row.name}{row.badge}
            </span>
            <span className="max-w-full truncate text-[9px] sm:text-[11px] font-bold text-slate-500 leading-tight whitespace-nowrap">
              <PresenceLabel user={row.presenceUser ?? row} />
            </span>
            <span className="mt-0.5 max-w-full truncate text-[11px] sm:text-xs font-black text-[#2563eb] tabular-nums leading-tight whitespace-nowrap">{row.scoreLabel}</span>
            <span className={`mt-1.5 w-full rounded-t-xl bg-gradient-to-t ${BAR[place]} flex items-start justify-center pt-1 text-[11px] sm:text-xs font-black text-white drop-shadow tabular-nums`}>
              #{row.rank}
            </span>
          </Tag>
        );
      })}
    </div>
  );
};

export const RankingListRow: React.FC<{ row: RankingRowData }> = ({ row }) => {
  const Tag: any = row.onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={row.onClick}
      className={`w-full text-left flex items-center gap-2 sm:gap-2.5 px-2 sm:px-2.5 py-2 rounded-2xl border transition-all min-w-0 ${
        row.isMe
          ? 'bg-blue-50 border-[#2563eb]/50 ring-1 ring-[#2563eb]/30'
          : 'bg-[#f0f7ff]/60 hover:bg-white border-[#cfe0f5]'
      } ${row.onClick ? 'active:scale-[0.99]' : ''}`}
    >
      <span className={`shrink-0 min-w-8 h-8 px-1 rounded-lg border flex items-center justify-center text-xs font-black tabular-nums ${
        row.rank <= 3 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-white text-[#1e3a8a] border-[#cfe0f5]'
      }`}>
        {row.rank <= 3 ? MEDAL[row.rank - 1] : `#${row.rank}`}
      </span>
      <span className="relative shrink-0">
        <Avatar src={row.avatar} name={row.name} gender={row.gender ?? row.presenceUser?.gender} className="w-9 h-9 rounded-full object-cover ring-2 ring-[#cfe0f5]" textClassName="text-xs" />
        <PresenceDot user={row.presenceUser ?? row} className="w-3 h-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-black text-slate-900 leading-tight">
          {row.name}{row.badge}
          {row.isMe && <span className="text-[10px] font-black uppercase tracking-widest text-[#2563eb] ml-1.5">You</span>}
        </span>
        <span className="block truncate text-[11px] font-bold text-slate-500 leading-tight">
          {row.username ? `@${row.username} · ` : ''}<PresenceLabel user={row.presenceUser ?? row} />
          {row.subLabel ? ` · ${row.subLabel}` : ''}
        </span>
      </span>
      <span className="shrink-0 text-right text-[13px] sm:text-sm font-black text-[#2563eb] tabular-nums whitespace-nowrap">{row.scoreLabel}</span>
    </Tag>
  );
};

/** Compact header online chip: 🟢 N online (Idle 5–30m is not counted online). */
export const RankingOnlineChip: React.FC<{ rows: RankingRowData[] }> = ({ rows }) => (
  <span className="shrink-0 bg-white/15 border border-white/25 rounded-full px-2.5 py-1 text-[11px] font-black tabular-nums">
    🟢 {onlineCount(rows)} online
  </span>
);
