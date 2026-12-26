import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { mongoService, LinkedAccount, LoginHistoryEntry } from '../services/mongoService';
import NewBadge from './NewBadge';
import { triggerToast } from './NotificationToast';
import { formatSerialUserId } from '../utils/serialUserId';

// Fake-ID detection (2026-12-09): staff-only "Linked Accounts" + "Login
// history" sections for a profile page. The parent gates rendering on the
// viewer being admin/moderator (matching the server's requireAdminOrMod
// DB-role gate); the server is the enforcer — a 403 here hides the whole
// section instead of showing an error. A match is a suspicion, never
// proof: the heading says so, and every action (Ban / Dismiss / Bulk ban)
// is a human decision. Ban reuses the existing POST /users/:id/ban call
// ({ reason, isBanned: true }); bulk ban also bans the viewed account
// itself (server-side list = target + linked), so its confirm step says
// so explicitly. IPs are rendered exactly as the server returns them
// (full for admins, masked for moderators) and nowhere else.

const STRENGTH_STYLE: Record<LinkedAccount['strength'], { label: string; cls: string }> = {
  strong: { label: 'Strong match', cls: 'bg-rose-500/10 text-rose-700 border-rose-500/30' },
  medium: { label: 'Medium match', cls: 'bg-amber-500/10 text-amber-700 border-amber-500/30' },
  weak: { label: 'Weak match', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

function fmtDate(v?: number | string | null): string {
  if (v == null || v === '') return '—';
  const ms = typeof v === 'number' ? (v < 10_000_000_000 ? v * 1000 : v) : Date.parse(v);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtTime(v?: number | string | null): string {
  if (v == null || v === '') return '—';
  const ms = typeof v === 'number' ? (v < 10_000_000_000 ? v * 1000 : v) : Date.parse(v);
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const LinkedAccountsSection: React.FC<{
  profileId: string;
  profileName?: string;
  /** True when the viewer is an admin (DB role) — Ban / Bulk ban are admin-only. */
  isAdmin: boolean;
}> = ({ profileId, profileName, isAdmin }) => {
  const [links, setLinks] = useState<LinkedAccount[] | null>(null);
  const [linksLoading, setLinksLoading] = useState(true);
  const [linksError, setLinksError] = useState('');
  const [hidden, setHidden] = useState(false);
  const [history, setHistory] = useState<LoginHistoryEntry[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmBanId, setConfirmBanId] = useState<string | null>(null);
  const [bulkArmed, setBulkArmed] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

  const loadLinks = useCallback(async () => {
    setLinksLoading(true);
    setLinksError('');
    try {
      const data = await mongoService.getLinkedAccounts(profileId);
      setLinks(Array.isArray(data?.links) ? data.links : []);
    } catch (err: any) {
      // 403 = not staff after all (role changed, stale session): hide
      // the staff section entirely — the server already refused.
      if (String(err?.message || '').includes('[403]') || String(err?.message || '').includes('403')) {
        setHidden(true);
      } else {
        setLinksError('Could not load linked accounts. Please try again.');
      }
    } finally {
      setLinksLoading(false);
    }
  }, [profileId]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      setHistory(await mongoService.getLoginHistory(profileId));
    } catch (err: any) {
      if (String(err?.message || '').includes('[403]') || String(err?.message || '').includes('403')) {
        setHidden(true);
      } else {
        setHistoryError('Could not load login history. Please try again.');
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    loadLinks();
    loadHistory();
  }, [loadLinks, loadHistory]);

  const handleDismiss = async (link: LinkedAccount) => {
    setBusyId(`dismiss-${link.user.id}`);
    try {
      await mongoService.dismissLink(profileId, link.user.id);
      setLinks((prev) => (prev || []).filter((l) => l.user.id !== link.user.id));
    } catch (err: any) {
      console.error(err);
      triggerToast({ id: 'dismiss-err-' + Date.now(), type: 'SYSTEM', message: 'Could not dismiss this link. Please try again.', senderId: 'system', senderName: 'System', senderAvatar: '', timestamp: Date.now(), isRead: false } as any);
    } finally {
      setBusyId(null);
    }
  };

  const handleBan = async (link: LinkedAccount) => {
    setBusyId(`ban-${link.user.id}`);
    try {
      await mongoService.banUser(link.user.id, 'Linked account ban — fake ID review');
      triggerToast({ id: 'ban-ok-' + Date.now(), type: 'SYSTEM', message: `@${link.user.username} has been banned.`, senderId: 'system', senderName: 'System', senderAvatar: '', timestamp: Date.now(), isRead: false } as any);
      setConfirmBanId(null);
      await loadLinks();
    } catch (err: any) {
      console.error(err);
      triggerToast({ id: 'ban-err-' + Date.now(), type: 'SYSTEM', message: 'Ban failed. Please try again.', senderId: 'system', senderName: 'System', senderAvatar: '', timestamp: Date.now(), isRead: false } as any);
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkBan = async () => {
    setBulkBusy(true);
    setBulkMsg('');
    try {
      const res = await mongoService.bulkBanLinked(profileId, 'Bulk ban: linked accounts');
      const banned = res?.banned?.length || 0;
      const skipped = res?.skipped?.length || 0;
      setBulkMsg(`Banned ${banned} account${banned === 1 ? '' : 's'}${skipped ? ` — ${skipped} skipped (already banned or staff)` : ''}.`);
      setBulkArmed(false);
      await loadLinks();
    } catch (err: any) {
      console.error(err);
      setBulkMsg('Bulk ban failed. Please try again.');
      setBulkArmed(false);
    } finally {
      setBulkBusy(false);
    }
  };

  if (hidden) return null;

  const unbannedLinks = (links || []).filter((l) => !l.user.isBanned);

  return (
    <div className="space-y-4">
      {/* ── Linked Accounts ─────────────────────────────────────────── */}
      <div className="pf-card p-4 sm:p-6 text-left">
        <h3 className="text-slate-900 font-black text-lg">🔗 Possible linked accounts</h3>
        <p className="text-slate-500 text-sm mt-1">
          Accounts that may belong to the same person — shared device, IP, or similar details.
          A match is a suspicion, not proof. Review before taking action.
        </p>

        {linksLoading ? (
          <p className="text-slate-500 text-sm font-bold mt-4">Loading linked accounts…</p>
        ) : linksError ? (
          <div className="mt-4">
            <p className="text-rose-600 text-sm font-bold">{linksError}</p>
            <button onClick={loadLinks} className="mt-2 px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]">Retry</button>
          </div>
        ) : !links || links.length === 0 ? (
          <p className="text-slate-500 text-sm font-bold mt-4">No linked accounts found.</p>
        ) : (
          <>
            <div className="mt-4 space-y-3">
              {links.map((link) => {
                const s = STRENGTH_STYLE[link.strength] || STRENGTH_STYLE.weak;
                const banBusy = busyId === `ban-${link.user.id}`;
                const dismissBusy = busyId === `dismiss-${link.user.id}`;
                return (
                  <div key={link.user.id} className="flex flex-col gap-3 p-3 rounded-2xl bg-[#f0f7ff] border border-[#dbeafe]">
                    <div className="flex items-start gap-3 min-w-0">
                      <img
                        src={avatarSrc(link.user.avatar, link.user.gender)}
                        className="w-11 h-11 rounded-xl object-cover border border-[#cfe0f5] shrink-0"
                        alt=""
                        onError={(e) => { (e.target as HTMLImageElement).src = defaultAvatarUrl(link.user.gender); }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Link to={`/profile/${link.user.username}`} className="font-black text-slate-900 text-sm hover:underline truncate">
                            @{link.user.username}
                          </Link>
                          <NewBadge createdAt={link.user.createdAt} />
                          {link.user.isVerified && <span className="text-blue-600 text-xs shrink-0" title="Verified">✓</span>}
                          {link.user.isBanned && (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 border border-rose-500/20">Banned</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 font-semibold mt-0.5">
                          User ID {formatSerialUserId(link.user.userId)} · Joined {fmtDate(link.user.createdAt)}
                          {link.user.lastActiveTime ? ` · Last active ${fmtDate(link.user.lastActiveTime)}` : ''}
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${s.cls}`}>{s.label}</span>
                          {link.reasons.map((r) => (
                            <span key={r} className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white text-slate-600 border border-[#cfe0f5]">{r}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Link to={`/profile/${link.user.username}`} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]">
                        View profile
                      </Link>
                      {isAdmin && !link.user.isBanned && (
                        confirmBanId === link.user.id ? (
                          <>
                            <button onClick={() => handleBan(link)} disabled={banBusy} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-60">
                              {banBusy ? 'Banning…' : 'Confirm ban'}
                            </button>
                            <button onClick={() => setConfirmBanId(null)} disabled={banBusy} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-600 text-xs font-bold hover:bg-[#dbeafe]">Cancel</button>
                          </>
                        ) : (
                          <button onClick={() => setConfirmBanId(link.user.id)} disabled={busyId !== null} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-60">
                            Ban
                          </button>
                        )
                      )}
                      <button onClick={() => handleDismiss(link)} disabled={dismissBusy || busyId !== null} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-600 text-xs font-bold hover:bg-[#dbeafe] disabled:opacity-60">
                        {dismissBusy ? 'Dismissing…' : 'Dismiss'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Bulk ban (admin only) — also bans the viewed account itself. */}
            {isAdmin && unbannedLinks.length > 0 && (
              <div className="mt-4 pt-4 border-t border-[#cfe0f5]">
                {bulkArmed ? (
                  <div className="space-y-2">
                    <p className="text-sm font-bold text-rose-700">
                      Ban {profileName || 'this account'} and all {unbannedLinks.length} linked account{unbannedLinks.length === 1 ? '' : 's'}?
                      Already-banned and staff accounts are skipped. This cannot be undone from here — use Manage to unban.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button onClick={handleBulkBan} disabled={bulkBusy} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-60">
                        {bulkBusy ? 'Banning…' : `Yes, ban all ${unbannedLinks.length + 1}`}
                      </button>
                      <button onClick={() => setBulkArmed(false)} disabled={bulkBusy} className="px-3 py-2 rounded-xl bg-white border border-[#cfe0f5] text-slate-600 text-xs font-bold hover:bg-[#dbeafe]">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => setBulkArmed(true)} disabled={bulkBusy} className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-60">
                    Ban all linked accounts
                  </button>
                )}
                {bulkMsg && <p className="text-sm font-bold text-slate-700 mt-2">{bulkMsg}</p>}
              </div>
            )}
            {bulkMsg && !bulkArmed && unbannedLinks.length === 0 && (
              <p className="text-sm font-bold text-slate-700 mt-4">{bulkMsg}</p>
            )}
          </>
        )}
      </div>

      {/* ── Login history ───────────────────────────────────────────── */}
      <div className="pf-card p-4 sm:p-6 text-left">
        <h3 className="text-slate-900 font-black text-lg">🕓 Login history</h3>
        <p className="text-slate-500 text-sm mt-1">Most recent logins for this account (latest 20).</p>

        {historyLoading ? (
          <p className="text-slate-500 text-sm font-bold mt-4">Loading login history…</p>
        ) : historyError ? (
          <div className="mt-4">
            <p className="text-rose-600 text-sm font-bold">{historyError}</p>
            <button onClick={loadHistory} className="mt-2 px-3 py-2 rounded-xl bg-[#eff6ff] border border-[#cfe0f5] text-blue-700 text-xs font-bold hover:bg-[#dbeafe]">Retry</button>
          </div>
        ) : !history || history.length === 0 ? (
          <p className="text-slate-500 text-sm font-bold mt-4">No login history found.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-slate-500 border-b border-[#cfe0f5]">
                  <th className="py-2 pr-3 font-bold">Time</th>
                  <th className="py-2 pr-3 font-bold">IP</th>
                  <th className="py-2 font-bold">Device</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h, i) => (
                  <tr key={`${h.at}-${i}`} className="border-b border-[#eff6ff] last:border-0">
                    <td className="py-2 pr-3 font-semibold text-slate-700 whitespace-nowrap">{fmtTime(h.at)}</td>
                    {/* IP rendered exactly as the server returns it (full
                        for admins, masked for moderators). */}
                    <td className="py-2 pr-3 font-mono text-xs text-slate-700 whitespace-nowrap">{h.ip || '—'}</td>
                    <td className="py-2 font-mono text-xs text-slate-500 break-all" title={h.userAgent || ''}>{h.device || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default LinkedAccountsSection;
