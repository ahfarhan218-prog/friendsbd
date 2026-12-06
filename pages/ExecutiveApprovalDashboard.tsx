import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../services/mongoService';
import { rpService, RpApproval } from '../services/rpService';
import RpApprovalCard from '../components/RpApprovalCard';
import { triggerToast } from '../components/NotificationToast';

// Workstream C: local auth-header helper (same Bearer token as
// mongoService.getAuthHeaders()).
const authHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('auth_token');
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
};

const STATUS_FILTERS = ['Pending', 'Approved', 'Rejected', 'Revoked'] as const;

/**
 * Executive Approval Dashboard — redesigned RP approvals queue.
 * Cards: avatar + name, RP gradient badge, position medal, reason,
 * clickable forum link, requested-by, date, anti-cheat flag warning,
 * dispute badge. Approve / Reject + note, "Approve all" per quiz group,
 * status filter chips, Revoke on Approved items. Admin only.
 * Data: GET /api/reward-approvals?status= (new RP contract; the old
 * plusses-based rows are read defensively by RpApprovalCard).
 */
const ExecutiveApprovalDashboard: React.FC = () => {
  const navigate = useNavigate();

  const [requests, setRequests] = useState<RpApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('Pending');
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<any>(null);
  // H-8 (defense in depth): the role is verified server-side via /auth/me,
  // not taken from the localStorage session (which anyone can fabricate).
  const [serverRole, setServerRole] = useState<string | null>(null);

  // Load user session
  useEffect(() => {
    try {
      const sess = localStorage.getItem('user_session');
      if (sess) setCurrentUser(JSON.parse(sess));
    } catch (e) {
      console.error(e);
    }
    fetch(`${API_BASE}/auth/me`, { headers: authHeaders() })
      .then(res => (res.ok ? res.json() : null))
      .then(me => { if (me?.role) setServerRole(me.role); })
      .catch(() => {});
  }, []);

  const fetchRequests = useCallback(async () => {
    try {
      const list = await rpService.getApprovals({ status: statusFilter });
      list.sort((a, b) => {
        const ta = typeof a.created_at === 'number' ? a.created_at : new Date(String(a.created_at || 0)).getTime();
        const tb = typeof b.created_at === 'number' ? b.created_at : new Date(String(b.created_at || 0)).getTime();
        return tb - ta;
      });
      setRequests(list);
    } catch (err) {
      console.error('Failed to load approvals:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  // Fetch requests and poll for updates (admin-only endpoint:
  // the Bearer token is required — the old code fetched with no auth).
  useEffect(() => {
    setLoading(true);
    fetchRequests();
    const interval = setInterval(fetchRequests, 8000);
    return () => clearInterval(interval);
  }, [fetchRequests]);

  // Verify authorization — server-confirmed role only (localStorage role
  // is not trusted). The credit endpoint itself requires role === 'admin';
  // a senior_staff user can view but their approval will fail honestly
  // at the credit step instead of silently pretending to succeed.
  const isAuthorized = serverRole === 'admin' || serverRole === 'senior_staff';
  const isAdmin = serverRole === 'admin';

  const toast = (message: string) => triggerToast({
    id: 'rp-approval-' + Date.now(), senderId: 'system', senderName: 'System',
    senderAvatar: 'https://i.pravatar.cc/100?img=12', type: 'SYSTEM',
    message, timestamp: Date.now(), isRead: false,
  } as any);

  const handleDecide = async (req: RpApproval, status: 'Approved' | 'Rejected', note?: string) => {
    // Approver ≠ requester: the server enforces this; the client hides
    // the buttons for your own requests too.
    if (currentUser?.id && req.requested_by_id === currentUser.id) {
      toast('You cannot approve your own request.');
      return;
    }
    setActioningId(req.id);
    try {
      await rpService.decideApproval(req.id, status, note);
      // Approved items stay visible under the Approved filter (with
      // Revoke); Pending ones leave this list.
      setRequests(prev => statusFilter === 'Pending'
        ? prev.filter(r => r.id !== req.id)
        : prev.map(r => r.id === req.id ? { ...r, status } : r));
      toast(status === 'Approved'
        ? `Approved! @${req.target_username || req.target_user_id} credited +${req.rp_amount} RP.`
        : `Request for @${req.target_username || req.target_user_id} rejected.`);
    } catch (err: any) {
      toast(`Decision failed: ${err?.message || 'check the console'}. No balances were changed.`);
    } finally {
      setActioningId(null);
    }
  };

  const handleRevoke = async (req: RpApproval, reason: string) => {
    setActioningId(req.id);
    try {
      await rpService.revokeApproval(req.id, reason);
      setRequests(prev => statusFilter === 'Approved'
        ? prev.map(r => r.id === req.id ? { ...r, status: 'Revoked' as const } : r)
        : prev.filter(r => r.id !== req.id));
      toast(`Revoked +${req.rp_amount} RP from @${req.target_username || req.target_user_id}.`);
    } catch (err: any) {
      toast(`Revoke failed: ${err?.message || 'check the console'}.`);
    } finally {
      setActioningId(null);
    }
  };

  const handleApproveAll = async (quizId: string) => {
    setActioningId(`all-${quizId}`);
    try {
      const res = await rpService.approveAllForQuiz(quizId);
      // Server replies { approved: [...], failed: [...] }. Only remove the
      // items the server actually approved — failed/skipped ones (e.g. your
      // own requests) stay in the list.
      const approvedArr = Array.isArray(res?.approved) ? res.approved : null;
      const failedArr = Array.isArray(res?.failed) ? res.failed : [];
      if (!approvedArr) {
        toast('Approve-all finished but the server reply was unclear — nothing was removed. Refresh to check.');
        return;
      }
      const approvedIds = new Set(approvedArr.map((x: any) => x.id));
      const approvedCount = approvedIds.size;
      const failedCount = failedArr.length;
      setRequests(prev => prev.filter(r => !(r.quiz_id === quizId && r.status === 'Pending' && approvedIds.has(r.id))));
      toast(approvedCount > 0
        ? `Approved ${approvedCount} reward(s) for this quiz${failedCount > 0 ? ` · ${failedCount} skipped — you filed ${failedCount === 1 ? 'it' : 'them'}` : ''}.`
        : `Nothing approved — ${failedCount > 0 ? 'the pending request(s) were filed by you; another admin must approve.' : 'no rewards were approved.'}`);
    } catch (err: any) {
      toast(`Approve-all failed: ${err?.message || 'check the console'}.`);
    } finally {
      setActioningId(null);
    }
  };

  // Group pending items by quiz for the "Approve all" summary.
  const pendingByQuiz = requests.reduce<Record<string, RpApproval[]>>((acc, r) => {
    if (r.status !== 'Pending') return acc;
    const key = r.quiz_id || 'no-quiz';
    (acc[key] = acc[key] || []).push(r);
    return acc;
  }, {});

  if (!isAuthorized && !loading) {
    return (
      <div className="min-h-screen bg-transparent flex flex-col items-center justify-center p-4 sm:p-6 text-center overflow-x-hidden">
        <span className="text-4xl">🛡️</span>
        <h2 className="text-lg font-black text-rose-600 mt-2">Access Restrained</h2>
        <p className="text-sm text-slate-400 max-w-xs mt-1">
          Only admins or senior staff members are authorized to access this ledger approval panel.
        </p>
        <button
          onClick={() => navigate('/home')}
          className="mt-6 px-5 py-3 bg-slate-100 hover:bg-slate-200 text-sm font-bold rounded-2xl transition-all"
        >
          Return Home
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent text-[#0f172a] font-sans antialiased pb-24 relative overflow-x-hidden">
      {/* Decorative Orbs */}
      <div className="absolute top-0 right-0 w-full max-w-[400px] h-[400px] bg-indigo-600/5 rounded-full blur-[110px] pointer-events-none" />
      <div className="absolute bottom-20 left-10 w-[300px] h-[300px] bg-blue-600/5 rounded-full blur-[95px] pointer-events-none" />

      {/* Header Panel */}
      <header className="p-4 sm:p-6 border-b border-[#cfe0f5]/50 bg-[#f0f7ff]/20 backdrop-blur-md">
        <div className="max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <button
              onClick={() => navigate(-1)}
              className="p-3 text-slate-400 hover:text-slate-900 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-2xl transition-all"
            >
              <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
            <div>
              <h1 className="text-xl font-black text-slate-900 tracking-tight">Executive Approval Dashboard</h1>
              <p className="text-sm text-slate-400 mt-1">Review RP reward requests — approve, reject, or revoke. RP is credited server-side on approval.</p>
            </div>
          </div>
        </div>
      </header>

      {/* Main Review Section */}
      <main className="p-4 sm:p-6 max-w-full max-w-5xl mx-auto px-4 sm:px-6 mx-auto mt-6 space-y-4">
        {/* Status filter chips */}
        <div className="flex gap-1.5 flex-wrap">
          {STATUS_FILTERS.map(f => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={`px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest transition-all ${
                statusFilter === f
                  ? 'bg-[#2563eb] text-white shadow'
                  : 'bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50'
              }`}
            >
              {f}
            </button>
          ))}
          <button
            onClick={fetchRequests}
            className="px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-black uppercase tracking-widest bg-white text-slate-600 border border-[#cfe0f5] hover:bg-blue-50 transition-all"
          >
            ↻ Refresh
          </button>
        </div>

        {/* Approve-all summary for pending quizzes */}
        {statusFilter === 'Pending' && Object.keys(pendingByQuiz).length > 0 && (
          <div className="bg-white border border-[#cfe0f5] rounded-2xl p-4 space-y-2">
            <p className="text-xs font-black text-slate-500 uppercase tracking-widest">Approve all by quiz</p>
            {Object.entries(pendingByQuiz).map(([quizId, items]) => {
              // Only items filed by someone else can be approved by you.
              const actionable = items.filter(i => i.requested_by_id !== currentUser?.id);
              return (
                <div key={quizId} className="flex flex-wrap items-center gap-3">
                  <p className="text-sm font-bold text-slate-700 flex-1 min-w-0 truncate">
                    {items[0]?.quiz_title || 'Quiz'} — {items.length} pending · {items.reduce((s, i) => s + (i.rp_amount || 0), 0)} RP total
                    {actionable.length < items.length && (
                      <span className="text-amber-700"> · {actionable.length} can be approved by you</span>
                    )}
                  </p>
                  <button
                    disabled={actioningId === `all-${quizId}` || actionable.length === 0}
                    title={actionable.length === 0 ? 'All pending requests for this quiz were filed by you — another admin must approve them.' : undefined}
                    onClick={() => handleApproveAll(quizId)}
                    className="px-4 py-2.5 min-h-[44px] bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-black rounded-xl transition-all disabled:opacity-50"
                  >
                    {actionable.length === items.length ? `Approve all (${items.length})` : `Approve ${actionable.length} of ${items.length}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-3">
            <div className="w-8 h-8 border-2 border-indigo-500/20 border-t-indigo-500 rounded-full animate-spin" />
            <span className="text-sm text-slate-500 font-bold">Loading {statusFilter.toLowerCase()} approvals…</span>
          </div>
        ) : requests.length === 0 ? (
          <div className="py-20 bg-white/40 border border-[#cfe0f5]/50 rounded-[2.5rem] text-center space-y-2 max-w-md mx-auto">
            <span className="text-3xl block">📋</span>
            <h3 className="text-sm font-black text-slate-900">All Caught Up!</h3>
            <p className="text-sm text-slate-400">There are no {statusFilter.toLowerCase()} reward requests to action.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {requests.map(req => {
              const ownRequest = currentUser?.id && req.requested_by_id === currentUser.id;
              return (
                <div key={req.id} className="relative">
                  {actioningId === req.id && (
                    <div className="absolute inset-0 bg-[#f0f7ff]/70 backdrop-blur-[1.5px] z-10 flex items-center justify-center rounded-[1.5rem]">
                      <div className="w-6 h-6 border-2 border-indigo-500/20 border-t-indigo-500 rounded-full animate-spin" />
                    </div>
                  )}
                  {ownRequest && req.status === 'Pending' && (
                    <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mb-2">
                      ℹ️ You filed this request — another admin must approve it (approver ≠ requester).
                    </p>
                  )}
                  <RpApprovalCard
                    approval={req}
                    busy={actioningId === req.id}
                    onDecide={ownRequest ? undefined : handleDecide}
                    decideDisabledReason={ownRequest && req.status === 'Pending' ? 'You filed this request — another admin must approve it.' : undefined}
                    onRevoke={isAdmin && req.status === 'Approved' ? handleRevoke : undefined}
                    onApproveAll={isAdmin ? handleApproveAll : undefined}
                  />
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

export default ExecutiveApprovalDashboard;
