import React, { useState } from 'react';
import { RpApproval, positionMedal, positionLabel } from '../services/rpService';

export const RP_STATUS_PILL: Record<string, string> = {
  Pending: 'bg-amber-500/10 text-amber-700 border-amber-500/30',
  Approved: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30',
  Rejected: 'bg-rose-500/10 text-rose-700 border-rose-500/30',
  Revoked: 'bg-slate-500/10 text-slate-600 border-slate-500/30',
};

function fmtDateTime(ts?: number | string): string {
  if (!ts) return '—';
  const n = typeof ts === 'number' ? ts : Number(ts);
  const d = isNaN(n) ? new Date(String(ts)) : new Date(n);
  return isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

interface RpApprovalCardProps {
  approval: RpApproval | any;
  busy?: boolean;
  /** Approve / Reject with an optional note. */
  onDecide?: (approval: any, status: 'Approved' | 'Rejected', note?: string) => void;
  /** When set (and onDecide is absent), Approve/Reject render disabled with this reason. */
  decideDisabledReason?: string;
  /** Revoke an Approved item (admin, reason required). */
  onRevoke?: (approval: any, reason: string) => void;
  /** "Approve all" for this approval's quiz group. */
  onApproveAll?: (quizId: string) => void;
}

/**
 * One reward-approval request as a card: avatar + name, RP gradient badge,
 * position medal, reason, clickable forum link, requested-by, date,
 * anti-cheat flag warning, dispute badge, Approve / Reject + note,
 * and Revoke on Approved items.
 * Shared by the Executive Approval Dashboard and the Admin Panel inline list.
 */
const RpApprovalCard: React.FC<RpApprovalCardProps> = ({
  approval: a, busy, onDecide, onRevoke, onApproveAll, decideDisabledReason,
}) => {
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [showRevoke, setShowRevoke] = useState(false);

  const rp = typeof a.rp_amount === 'number' ? a.rp_amount : 0;
  const position = typeof a.position === 'number' ? a.position : 0;
  const status: string = a.status || 'Pending';
  const username = a.target_username || a.targetName || a.username || a.target_user_id || 'Unknown';
  const avatar = a.target_avatar || a.avatar;
  const forumLink = a.quiz_link || a.forumLink;
  const forumTitle = a.quiz_title || a.quizTitle || 'Forum quiz';
  const quizId = a.quiz_id || a.quizId;

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-[1.5rem] p-4 sm:p-5 relative overflow-hidden">
      {a.flagged && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          ⚠️ Anti-cheat flag: {a.flagReason || 'Unusually fast answers — please check before approving.'}
        </div>
      )}
      {a.disputed && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-xs font-bold">
          🚩 Disputed{a.disputeReason ? `: ${a.disputeReason}` : ' — under review.'}
        </div>
      )}
      {a.appealed && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 text-xs font-bold">
          📩 Appeal filed — awaiting review.
        </div>
      )}

      <div className="flex flex-wrap items-start gap-3">
        {avatar ? (
          <img src={avatar} alt={username} className="w-11 h-11 rounded-2xl object-cover border border-[#cfe0f5] shrink-0"
            onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
        ) : (
          <span className="w-11 h-11 rounded-2xl bg-blue-100 text-[#1e3a8a] font-black flex items-center justify-center text-base shrink-0">
            {String(username)[0]?.toUpperCase()}
          </span>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-black text-slate-900 truncate">@{username}</p>
            {position > 0 && (
              <span className="text-sm font-black text-slate-700 shrink-0">
                {positionMedal(position)} {positionLabel(position)}
              </span>
            )}
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider border ${RP_STATUS_PILL[status] || RP_STATUS_PILL.Pending}`}>
              {status}
            </span>
          </div>
          <p className="text-sm text-slate-600 mt-1">“{a.reason || 'No reason given'}”</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-slate-500 font-medium">
            {forumLink ? (
              <a href={forumLink} className="text-[#2563eb] hover:underline font-bold truncate max-w-full">
                🎯 {forumTitle}
              </a>
            ) : (
              <span>🎯 {forumTitle}</span>
            )}
            <span>Requested by @{a.requested_by_username || a.requestedByName || a.requestedBy || '—'}</span>
            <span>🕒 {fmtDateTime(a.created_at || a.timestamp)}</span>
            {a.approved_by_username && <span>Approved by @{a.approved_by_username}</span>}
          </div>
          {a.note && <p className="text-xs text-slate-500 mt-2 italic">Note: {a.note}</p>}
        </div>
        <span className="shrink-0 px-3 py-2 rounded-xl text-sm font-black text-white bg-gradient-to-r from-[#2563eb] to-[#1e3a8a]">
          +{rp} RP
        </span>
      </div>

      {status === 'Pending' && (onDecide || decideDisabledReason) && (
        <div className="mt-4 pt-3 border-t border-[#cfe0f5]/60">
          {onDecide && showNote ? (
            <input
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="Note for the requester (optional)…"
              className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb] mb-2"
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={busy || !onDecide}
              title={!onDecide ? decideDisabledReason : undefined}
              onClick={() => onDecide?.(a, 'Approved', note.trim() || undefined)}
              className="flex-1 min-h-[44px] px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-black rounded-xl shadow-sm transition-all disabled:opacity-50"
            >
              ✅ Approve
            </button>
            <button
              disabled={busy || !onDecide}
              title={!onDecide ? decideDisabledReason : undefined}
              onClick={() => onDecide?.(a, 'Rejected', note.trim() || undefined)}
              className="flex-1 min-h-[44px] px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-sm font-black rounded-xl shadow-sm transition-all disabled:opacity-50"
            >
              ✖️ Reject
            </button>
            {onDecide && (
              <button
                onClick={() => setShowNote(v => !v)}
                className="px-4 py-2.5 min-h-[44px] bg-white border border-[#cfe0f5] text-slate-600 text-sm font-bold rounded-xl hover:bg-[#f0f7ff] transition-all"
              >
                📝 Note
              </button>
            )}
            {quizId && onApproveAll && onDecide && (
              <button
                disabled={busy}
                onClick={() => onApproveAll(quizId)}
                className="px-4 py-2.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl shadow-sm transition-all disabled:opacity-50"
              >
                Approve all for this quiz
              </button>
            )}
          </div>
          {!onDecide && decideDisabledReason && (
            <p className="mt-2 text-xs font-bold text-amber-700">{decideDisabledReason}</p>
          )}
        </div>
      )}

      {status === 'Approved' && onRevoke && (
        <div className="mt-4 pt-3 border-t border-[#cfe0f5]/60">
          {showRevoke ? (
            <div className="space-y-2">
              <input
                value={revokeReason}
                onChange={e => setRevokeReason(e.target.value)}
                placeholder="Reason for revoking (required)…"
                className="w-full bg-[#f0f7ff] border border-[#cfe0f5] rounded-xl px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2563eb]"
              />
              <div className="flex gap-2">
                <button
                  disabled={busy || revokeReason.trim().length < 3}
                  onClick={() => onRevoke(a, revokeReason.trim())}
                  className="flex-1 min-h-[44px] px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-sm font-black rounded-xl transition-all disabled:opacity-50"
                >
                  Confirm revoke
                </button>
                <button onClick={() => setShowRevoke(false)} className="px-4 py-2.5 min-h-[44px] bg-white border border-[#cfe0f5] text-slate-600 text-sm font-bold rounded-xl">
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setShowRevoke(true)}
              className="px-4 py-2.5 min-h-[44px] bg-white border border-rose-200 text-rose-600 text-sm font-bold rounded-xl hover:bg-rose-50 transition-all"
            >
              ↩️ Revoke this reward
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default RpApprovalCard;
