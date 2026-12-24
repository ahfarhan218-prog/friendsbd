import { BBCodeParser } from '../components/BBCodeParser';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { SiteNotification } from '../types';
import { mongoService } from '../services/mongoService';
import { QUIZ_SYSTEM_HIDDEN } from '../utils/quizVisibility';
import { useLoadTimeout, PAGE_LOAD_TIMEOUT_MS } from '../utils/loadTimeout';
import { ErrorBoundary } from '../components/ErrorBoundary';

// ── Notifications page (redesigned 2026-12-01, PR: Notifications redesign) ──
// ALL functions from the previous version are kept — nothing was removed:
//   • Full history via server paging: first page 50, then 10/page; live poll on page 1
//   • Mark one read, mark all read, delete one (with exit animation), clear all
//   • Click a notification → mark read + navigate to its link
//   • MESSAGE notifications get an "Open Chat" button
//   • Avatar + type badge, type pill, relative time, skeleton loading, empty state
//   • Filters: All / Social / Games / Rewards / System — plus NEW: Unread,
//     Mentions, and a search box. Filter tabs show counts.
// NEW in this redesign:
//   • Clean white header card (navy title, blue eyebrow, LIVE pill, stats row
//     with dividers: Total / Unread / Mentions) — replaces the blue gradient hero.
//   • Sticky search + filter bar; search matches message text and sender name.
//   • New notification types: REPLY (shout & forum replies — previously
//     mislabelled as LIKE / MENTION / SYSTEM) and LEVEL_UP.
//   • List grouped Today / Earlier, and a "Showing X of Y · Updates live" footer.
//   • Unread cards use a blue tint; read cards are plain white.

// ── helpers ────────────────────────────────────────────────────────────────

const TYPE_META: Record<string, { emoji: string; color: string; bg: string; label: string }> = {
  LIKE:       { emoji: '❤️',  color: '#e11d48', bg: 'rgba(225,29,72,0.10)',  label: 'Like' },
  REACTION:   { emoji: '🔥',  color: '#f97316', bg: 'rgba(249,115,22,0.12)', label: 'Reaction' },
  REPLY:      { emoji: '💬',  color: '#0891b2', bg: 'rgba(8,145,178,0.10)',  label: 'Reply' },
  MENTION:    { emoji: '📢',  color: '#6366f1', bg: 'rgba(99,102,241,0.12)', label: 'Mention' },
  FRIEND_REQ: { emoji: '👥',  color: '#16a34a', bg: 'rgba(22,163,74,0.10)',  label: 'Friend Request' },
  REWARD:     { emoji: '🎁',  color: '#d97706', bg: 'rgba(217,119,6,0.10)',  label: 'Reward' },
  LEVEL_UP:   { emoji: '🏆',  color: '#b45309', bg: 'rgba(180,83,9,0.10)',   label: 'New Badge' },
  GAME_ALERT: { emoji: '🎮',  color: '#3b82f6', bg: 'rgba(59,130,246,0.12)', label: 'Game' },
  SYSTEM:     { emoji: '🔔',  color: '#2563eb', bg: 'rgba(37, 99, 235,0.12)', label: 'System' },
  MESSAGE:    { emoji: '💬',  color: '#0ea5e9', bg: 'rgba(14,165,233,0.12)', label: 'Message' },
};

const FILTERS = [
  { key: 'ALL',      label: 'All',      emoji: '🔔' },
  { key: 'UNREAD',   label: 'Unread',   emoji: '🟢' },
  { key: 'MENTIONS', label: 'Mentions', emoji: '📢' },
  { key: 'SOCIAL',   label: 'Social',   emoji: '💬' },
  { key: 'GAMES',    label: 'Games',    emoji: '🎮' },
  { key: 'REWARDS',  label: 'Rewards',  emoji: '🎁' },
  { key: 'SYSTEM',   label: 'System',   emoji: '⚙️' },
];

function timeAgo(ts: number): string {
  // AUDIT-A: a notification without a usable timestamp rendered
  // "NaNd ago"; guard instead of trusting the stored value.
  if (!Number.isFinite(ts)) return '';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// First page 50, following pages 10 (server-side, like Shout History).
function pageWindow(page: number, totalPages: number): (number | '…')[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
  const pages = [...new Set([1, 2, page - 1, page, page + 1, totalPages - 1, totalPages])]
    .filter(n => n >= 1 && n <= totalPages).sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  pages.forEach((n, i) => { if (i && n - pages[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}

// ── component ──────────────────────────────────────────────────────────────

const NotificationsInner: React.FC = () => {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<SiteNotification[]>([]);
  const [filter, setFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [overall, setOverall] = useState({ total: 0, unread: 0, mentions: 0 });
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const fetchSeqRef = useRef(0);
  const stateRef = useRef({ page, filter, q: debouncedQuery });
  stateRef.current = { page, filter, q: debouncedQuery };
  // FIX-21: `loading` only cleared when the notifications poller first
  // fires. If the backend hangs, the skeleton stayed forever. After 5s
  // show a retry state instead; the poller keeps running, so a late
  // response still lands and clears this.
  const loadTimedOut = useLoadTimeout(loading, PAGE_LOAD_TIMEOUT_MS, reloadKey);

  const userId = (() => {
    try { return JSON.parse(localStorage.getItem('user_session') || '{}').id || ''; }
    catch { return ''; }
  })();

  // ── Load: full history, server-paged (page 1 = 50, then 10/page) ──
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadPage = useCallback(async (targetPage: number, targetFilter: string, q: string) => {
    const seq = ++fetchSeqRef.current;
    try {
      const data = await mongoService.fetchNotificationsPage(userId, { page: targetPage, filter: targetFilter, q });
      if (seq !== fetchSeqRef.current) return;
      setNotifications(Array.isArray(data?.notifications) ? data.notifications : []);
      setTotal(data?.total || 0);
      setTotalPages(data?.totalPages || 1);
      if (data?.page && data.page !== targetPage) setPage(data.page);
      setCounts(data?.counts || {});
      setOverall(data?.overall || { total: 0, unread: 0, mentions: 0 });
      setLoading(false);
    } catch {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => { loadPage(page, filter, debouncedQuery); }, [loadPage, page, filter, debouncedQuery, reloadKey]);

  // Live poll: page 1 only, current filter/search preserved — a poll
  // never yanks the reader off an older page.
  useEffect(() => {
    const t = setInterval(() => {
      const cur = stateRef.current;
      if (cur.page !== 1) return;
      loadPage(1, cur.filter, cur.q);
    }, 5000);
    return () => clearInterval(t);
  }, [loadPage]);

  // ── Actions ────────────────────────────────────────────────
  const markAllRead = useCallback(async () => {
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    setOverall(prev => ({ ...prev, unread: 0 }));
    setCounts(prev => ({ ...prev, UNREAD: 0 }));
    await mongoService.markAllNotificationsRead(userId);
    const cur = stateRef.current;
    loadPage(cur.page, cur.filter, cur.q);
  }, [userId, loadPage]);

  const markRead = useCallback(async (id: string) => {
    setNotifications(prev => {
      const target = prev.find(n => n.id === id);
      if (target && !target.isRead) {
        setOverall(o => ({ ...o, unread: Math.max(0, o.unread - 1) }));
        setCounts(c => ({ ...c, UNREAD: Math.max(0, (c.UNREAD || 0) - 1) }));
      }
      return prev.map(n => n.id === id ? { ...n, isRead: true } : n);
    });
    await mongoService.markNotificationRead(userId, id);
  }, [userId]);

  const deleteNotif = useCallback(async (id: string) => {
    setDeletingId(id);
    setTimeout(async () => {
      await mongoService.deleteNotification(userId, id);
      setDeletingId(null);
      const cur = stateRef.current;
      // Last item on a later page deleted → step back one page.
      const remaining = notifications.length - 1;
      const nextPage = remaining <= 0 && cur.page > 1 ? cur.page - 1 : cur.page;
      if (nextPage !== cur.page) setPage(nextPage);
      else loadPage(cur.page, cur.filter, cur.q);
    }, 300);
  }, [userId, loadPage, notifications.length]);

  const clearAllNotifications = useCallback(async () => {
    if (!window.confirm('Are you sure you want to delete all notifications?')) return;
    setNotifications([]); setTotal(0); setTotalPages(1); setPage(1);
    setCounts({}); setOverall({ total: 0, unread: 0, mentions: 0 });
    await mongoService.deleteAllNotifications(userId);
    loadPage(1, stateRef.current.filter, stateRef.current.q);
  }, [userId, loadPage]);

  const clearSearchAndFilters = useCallback(() => {
    setSearchQuery('');
    setFilter('ALL');
    setPage(1);
  }, []);

  // ── Derived (server already filtered/searched/paged) ──
  const filtered = QUIZ_SYSTEM_HIDDEN ? notifications.filter(n => !(n.link || '').startsWith('/quiz')) : notifications;
  const unreadCount = overall.unread;
  const mentionsCount = overall.mentions;
  const filterCounts: Record<string, number> = {
    ALL: counts.ALL || 0,
    UNREAD: counts.UNREAD || 0,
    MENTIONS: counts.MENTIONS || 0,
    SOCIAL: counts.SOCIAL || 0,
    GAMES: counts.GAMES || 0,
    REWARDS: counts.REWARDS || 0,
    SYSTEM: counts.SYSTEM || 0,
  };
  const todayItems = filtered.filter(n => Date.now() - n.timestamp < 86400000);
  const earlierItems = filtered.filter(n => Date.now() - n.timestamp >= 86400000);
  const hasActiveSearchOrFilter = searchQuery.trim() !== '' || filter !== 'ALL';
  const rangeStart = total === 0 ? 0 : (page === 1 ? 1 : 50 + (page - 2) * 10 + 1);
  const rangeEnd = rangeStart + filtered.length - (filtered.length ? 1 : 0);

  const renderCard = (n: SiteNotification) => {
    const meta = TYPE_META[n.type] || TYPE_META.SYSTEM;
    const isDeleting = deletingId === n.id;
    return (
      <div
        key={n.id}
        className={`notif-card ${!n.isRead ? 'notif-card-unread' : ''} ${isDeleting ? 'notif-card-exit' : ''} ${n.type === 'MESSAGE' ? 'notif-card-message' : ''}`}
        onClick={() => { markRead(n.id); if (n.link) navigate(n.link); }}
      >
        {/* Unread indicator bar */}
        {!n.isRead && <div className="notif-unread-bar" />}

        {/* Avatar */}
        <div className="notif-avatar-wrap">
          <img
            src={n.senderAvatar || `https://picsum.photos/seed/${n.senderId || 'sys'}/100`}
            alt={n.senderName}
            className="notif-avatar"
            onError={(e) => { (e.target as HTMLImageElement).src = `https://picsum.photos/seed/${n.senderId}/100`; }}
          />
          <div
            className="notif-type-badge"
            style={{ background: meta.color }}
            title={meta.label}
          >
            {meta.emoji}
          </div>
        </div>

        {/* Body */}
        <div className="notif-body">
          <div className="notif-body-top">
            <span
              className="notif-type-pill"
              style={{ background: meta.bg, color: meta.color }}
            >
              {meta.label}
            </span>
            <span className="notif-time">{timeAgo(n.timestamp)}</span>
          </div>
          <p className="notif-message">
            <span className="notif-sender">{n.senderName}</span>{' '}
            <BBCodeParser rawText={n.message} />
          </p>
          {/* Message type: show quick reply button */}
          {n.type === 'MESSAGE' && n.link && (
            <button
              className="notif-reply-btn"
              onClick={(e) => { e.stopPropagation(); markRead(n.id); navigate(n.link!); }}
            >
              💬 Open Chat
            </button>
          )}
        </div>

        {/* Actions */}
        <div className="notif-actions" onClick={e => e.stopPropagation()}>
          {!n.isRead && (
            <button
              className="notif-action-btn"
              onClick={() => markRead(n.id)}
              title="Mark as read"
            >
              <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </button>
          )}
          <button
            className="notif-action-btn notif-delete-btn"
            onClick={() => deleteNotif(n.id)}
            title="Delete"
          >
            <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="notif-page overflow-x-hidden">

      {/* ── HEADER: clean white card ─────────────────────────── */}
      <div className="notif-header-card">
        <div className="notif-header-top">
          <button className="notif-back-btn" onClick={() => navigate(-1)} aria-label="Go back">
            <svg width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>

          <div className="notif-title-block">
            <p className="notif-eyebrow">FriendsBD · Stay updated</p>
            <div className="notif-title-row">
              <h1 className="notif-title">Notifications</h1>
              <span className="notif-live-pill"><span className="notif-live-dot" />LIVE</span>
            </div>
            <p className="notif-subtitle">
              {unreadCount > 0
                ? `You have ${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}.`
                : 'You are all caught up.'}
            </p>
          </div>

          <div className="notif-header-actions">
            {unreadCount > 0 && (
              <button className="notif-mark-all-btn" onClick={markAllRead}>
                ✓ Mark all read
              </button>
            )}
            {overall.total > 0 && (
              <button className="notif-clear-all-btn" onClick={clearAllNotifications} title="Delete all notifications">
                <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                Clear all
              </button>
            )}
          </div>
        </div>

        {/* Stats row */}
        <div className="notif-stats-row">
          <div className="notif-stat">
            <span className="notif-stat-num">{overall.total}</span>
            <span className="notif-stat-label">Total</span>
          </div>
          <div className="notif-stat-divider" />
          <div className="notif-stat">
            <span className="notif-stat-num notif-stat-num-unread">{unreadCount}</span>
            <span className="notif-stat-label">Unread</span>
          </div>
          <div className="notif-stat-divider" />
          <div className="notif-stat">
            <span className="notif-stat-num">{mentionsCount}</span>
            <span className="notif-stat-label">Mentions &amp; replies</span>
          </div>
        </div>
      </div>

      {/* ── STICKY SEARCH + FILTER BAR ─────────────────────── */}
      <div className="notif-toolbar">
        <div className="notif-search-wrap">
          <span className="notif-search-icon">🔍</span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }}
            placeholder="Search notifications…"
            className="notif-search-input"
            aria-label="Search notifications"
          />
          {searchQuery && (
            <button className="notif-search-clear" onClick={() => { setSearchQuery(''); setPage(1); }} aria-label="Clear search">✕</button>
          )}
        </div>
        <div className="notif-filters">
          {FILTERS.map(f => (
            <button
              key={f.key}
              onClick={() => { setFilter(f.key); setPage(1); }}
              className={`notif-filter-tab ${filter === f.key ? 'filter-active' : ''}`}
            >
              <span>{f.emoji}</span>
              <span>{f.label}</span>
              {filterCounts[f.key] > 0 && (
                <span className={`filter-count ${filter === f.key ? 'filter-count-active' : ''}`}>
                  {filterCounts[f.key]}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ── LIST ──────────────────────────────────────────── */}
      <div className="notif-list">

        {loading && loadTimedOut ? (
          /* FIX-21: timed out — retry instead of a permanent skeleton */
          <div className="notif-empty">
            <div className="notif-empty-icon">⏱️</div>
            <p className="notif-empty-title">Notifications are taking too long to load</p>
            <p className="notif-empty-sub">Check your connection and try again.</p>
            <button className="notif-empty-clear-btn" onClick={() => setReloadKey(k => k + 1)}>
              Retry
            </button>
          </div>
        ) : loading ? (
          /* Skeleton */
          <div className="notif-skeleton-wrap">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="notif-skeleton">
                <div className="sk-avatar" />
                <div className="sk-body">
                  <div className="sk-line sk-line-wide" />
                  <div className="sk-line sk-line-narrow" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          /* Empty state */
          <div className="notif-empty">
            <div className="notif-empty-icon">📭</div>
            <p className="notif-empty-title">No notifications here</p>
            <p className="notif-empty-sub">
              {hasActiveSearchOrFilter
                ? 'Nothing matches this search or filter. Try a different one.'
                : "You're all caught up! Check back later."}
            </p>
            {hasActiveSearchOrFilter && (
              <button className="notif-empty-clear-btn" onClick={clearSearchAndFilters}>
                Clear search &amp; filters
              </button>
            )}
          </div>
        ) : (
          /* Notification cards, grouped Today / Earlier */
          <>
            {todayItems.length > 0 && (
              <>
                <p className="notif-group-label">Today</p>
                {todayItems.map(renderCard)}
              </>
            )}
            {earlierItems.length > 0 && (
              <>
                <p className="notif-group-label">Earlier</p>
                {earlierItems.map(renderCard)}
              </>
            )}
          </>
        )}
      </div>

      {/* ── FOOTER ────────────────────────────────────────── */}
      {!loading && total > 0 && (
        <>
          <p className="notif-footer">
            Showing {rangeStart}–{rangeEnd} of {total} notifications · Page {page} of {totalPages}
          </p>
          {totalPages > 1 && (
            <div className="notif-pager">
              <button className="notif-pager-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</button>
              {pageWindow(page, totalPages).map((n, i) => n === '…'
                ? <span key={`gap-${i}`} className="notif-pager-gap">…</span>
                : <button key={n} className={`notif-pager-btn ${n === page ? 'notif-pager-active' : ''}`} onClick={() => setPage(n)}>{n}</button>)}
              <button className="notif-pager-btn" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next →</button>
            </div>
          )}
        </>
      )}

      {/* ── STYLES ────────────────────────────────────────── */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap');

        .notif-page {
          min-height: 100vh;
          background: #f0f7ff;
          font-family: 'Inter', sans-serif;
          padding-bottom: 5rem;
        }

        /* ── Header card (clean white, same pattern as Members / Shouts / Apps) ── */
        .notif-header-card {
          background: #fff;
          border-bottom: 1px solid #cfe0f5;
          padding: 1.25rem 1.25rem 1rem;
          margin-bottom: 1rem;
        }
        .notif-header-top {
          display: flex;
          align-items: flex-start;
          gap: 0.875rem;
          max-width: 64rem;
          margin: 0 auto;
        }
        .notif-back-btn {
          width: 40px; height: 40px;
          border-radius: 12px;
          background: #f0f7ff;
          border: 1px solid #cfe0f5;
          color: #1e3a8a;
          display: flex; align-items: center; justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
          flex-shrink: 0;
        }
        .notif-back-btn:hover { background: #dbeafe; }
        .notif-back-btn:active { transform: scale(0.93); }

        .notif-title-block { flex: 1; min-width: 0; }
        .notif-eyebrow {
          font-size: 0.65rem; font-weight: 800; color: #2563eb;
          text-transform: uppercase; letter-spacing: 0.12em;
          margin: 0 0 2px;
        }
        .notif-title-row {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
        }
        .notif-title {
          font-size: 1.5rem; font-weight: 900; color: #1e3a8a;
          letter-spacing: -0.02em; margin: 0; line-height: 1.15;
        }
        .notif-live-pill {
          display: inline-flex; align-items: center; gap: 5px;
          background: #ecfdf5; color: #047857;
          border: 1px solid #a7f3d0;
          font-size: 0.6rem; font-weight: 800; letter-spacing: 0.08em;
          padding: 3px 9px; border-radius: 999px;
        }
        .notif-live-dot {
          width: 7px; height: 7px; border-radius: 50%;
          background: #10b981;
          animation: notif-pulse 1.6s ease-in-out infinite;
        }
        @keyframes notif-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(16,185,129,0.45); }
          50% { box-shadow: 0 0 0 5px rgba(16,185,129,0); }
        }
        .notif-subtitle {
          font-size: 0.8rem; color: #64748b; font-weight: 500;
          margin: 6px 0 0; line-height: 1.5;
        }

        .notif-header-actions {
          display: flex; flex-wrap: wrap; gap: 8px;
          flex-shrink: 0;
        }
        .notif-mark-all-btn {
          background: #2563eb;
          border: 1px solid #2563eb;
          color: #fff; font-size: 0.7rem; font-weight: 700;
          padding: 8px 14px; border-radius: 10px;
          cursor: pointer; transition: all 0.2s;
          white-space: nowrap;
        }
        .notif-mark-all-btn:hover { background: #1d4ed8; }
        .notif-clear-all-btn {
          background: #fff;
          border: 1px solid #fecaca;
          color: #dc2626; font-size: 0.7rem; font-weight: 700;
          padding: 8px 14px; border-radius: 10px;
          cursor: pointer; transition: all 0.2s;
          display: flex; align-items: center; gap: 5px;
          white-space: nowrap;
        }
        .notif-clear-all-btn:hover { background: #fef2f2; }
        .notif-clear-all-btn:active { transform: scale(0.95); }

        /* Stats row */
        .notif-stats-row {
          display: flex; align-items: center; gap: 1.25rem;
          max-width: 64rem; margin: 1rem auto 0;
          padding-top: 0.875rem;
          border-top: 1px solid #e2e8f0;
        }
        .notif-stat { display: flex; align-items: baseline; gap: 6px; }
        .notif-stat-num {
          font-size: 1.15rem; font-weight: 900; color: #1e3a8a; line-height: 1;
        }
        .notif-stat-num-unread { color: #2563eb; }
        .notif-stat-label {
          font-size: 0.68rem; font-weight: 600; color: #64748b;
        }
        .notif-stat-divider {
          width: 1px; height: 20px; background: #e2e8f0;
        }

        /* ── Sticky toolbar ── */
        .notif-toolbar {
          position: sticky; top: 0; z-index: 20;
          background: rgba(240,247,255,0.95);
          backdrop-filter: blur(8px);
          padding: 0.5rem 1rem 0.75rem;
          max-width: 64rem; margin: 0 auto;
          display: flex; flex-direction: column; gap: 8px;
        }
        .notif-search-wrap {
          display: flex; align-items: center; gap: 8px;
          background: #fff;
          border: 1px solid #cfe0f5;
          border-radius: 12px;
          padding: 0 12px;
        }
        .notif-search-wrap:focus-within { border-color: #2563eb; }
        .notif-search-icon { font-size: 0.85rem; flex-shrink: 0; }
        .notif-search-input {
          flex: 1; min-width: 0;
          border: none; outline: none; background: transparent;
          padding: 10px 0;
          font-size: 0.85rem; color: #0f172a; font-family: inherit;
        }
        .notif-search-input::placeholder { color: #64748b; }
        .notif-search-clear {
          border: none; background: #f1f5f9; color: #64748b;
          width: 22px; height: 22px; border-radius: 50%;
          cursor: pointer; font-size: 0.6rem; flex-shrink: 0;
          display: flex; align-items: center; justify-content: center;
        }

        /* Filter tabs */
        .notif-filters {
          display: flex; gap: 8px;
          overflow-x: auto; padding: 0 2px;
          scrollbar-width: none;
        }
        .notif-filters::-webkit-scrollbar { display: none; }
        .notif-filter-tab {
          display: inline-flex; align-items: center; gap: 5px;
          white-space: nowrap;
          background: #fff;
          border: 1px solid #cfe0f5;
          color: #475569;
          font-size: 0.72rem; font-weight: 700;
          padding: 7px 13px; border-radius: 999px;
          cursor: pointer; transition: all 0.2s;
          flex-shrink: 0;
        }
        .notif-filter-tab:hover { border-color: #93c5fd; color: #2563eb; }
        .filter-active {
          background: #2563eb !important;
          color: #fff !important;
          border-color: #2563eb !important;
          box-shadow: 0 2px 10px rgba(37,99,235,0.35);
        }
        .filter-count {
          background: #dbeafe;
          color: #1d4ed8;
          font-size: 0.6rem; font-weight: 800;
          padding: 1px 7px; border-radius: 999px;
          min-width: 18px; text-align: center;
        }
        .filter-count-active {
          background: rgba(255,255,255,0.25) !important;
          color: #fff !important;
        }

        /* ── List ── */
        .notif-list {
          padding: 0 1rem;
          max-width: 64rem; margin: 0 auto;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .notif-group-label {
          font-size: 0.65rem; font-weight: 800; color: #64748b;
          text-transform: uppercase; letter-spacing: 0.12em;
          padding: 0 4px; margin: 4px 0 2px;
        }

        /* Skeleton */
        .notif-skeleton-wrap { display: flex; flex-direction: column; gap: 10px; }
        .notif-skeleton {
          background: #fff; border-radius: 18px; padding: 16px;
          display: flex; align-items: center; gap: 14px;
          border: 1px solid #f1f5f9;
        }
        .sk-avatar {
          width: 52px; height: 52px; border-radius: 14px;
          background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%);
          background-size: 200% 100%;
          animation: shimmer 1.5s infinite;
          flex-shrink: 0;
        }
        .sk-body { flex: 1; display: flex; flex-direction: column; gap: 8px; }
        .sk-line {
          height: 10px; border-radius: 6px;
          background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%);
          background-size: 200% 100%;
          animation: shimmer 1.5s infinite;
        }
        .sk-line-wide { width: 70%; }
        .sk-line-narrow { width: 40%; }
        @keyframes shimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }

        /* Empty */
        .notif-empty {
          text-align: center; padding: 4rem 2rem;
          background: #fff; border-radius: 24px;
          border: 1px solid #f1f5f9;
        }
        .notif-empty-icon { font-size: 3rem; margin-bottom: 1rem; }
        .notif-empty-title {
          font-size: 0.9rem; font-weight: 800; color: #334155;
          margin: 0 0 6px;
        }
        .notif-empty-sub {
          font-size: 0.75rem; color: #64748b; font-weight: 500; margin: 0;
        }
        .notif-empty-clear-btn {
          margin-top: 1rem;
          background: #2563eb; color: #fff;
          border: none; border-radius: 10px;
          font-size: 0.72rem; font-weight: 700;
          padding: 9px 16px; cursor: pointer;
        }
        .notif-empty-clear-btn:hover { background: #1d4ed8; }

        /* ── Card ── */
        .notif-card {
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 18px;
          padding: 14px 14px 14px 18px;
          display: flex;
          align-items: flex-start;
          gap: 14px;
          cursor: pointer;
          transition: all 0.25s ease;
          position: relative;
          overflow: hidden;
          box-shadow: 0 1px 4px rgba(0,0,0,0.04);
        }
        .notif-card:hover {
          border-color: #93c5fd;
          box-shadow: 0 4px 16px rgba(0,0,0,0.07);
          transform: translateY(-1px);
        }
        .notif-card:active { transform: scale(0.99); }
        .notif-card-unread {
          background: #eff6ff;
          border-color: #bfdbfe;
          box-shadow: 0 2px 12px rgba(37, 99, 235,0.07);
        }
        .notif-card-exit {
          opacity: 0;
          transform: translateX(30px) scale(0.97);
          pointer-events: none;
        }
        .notif-unread-bar {
          position: absolute;
          left: 0; top: 20%; bottom: 20%;
          width: 3px; border-radius: 0 4px 4px 0;
          background: linear-gradient(180deg, #2563eb, #1d4ed8);
          box-shadow: 0 0 8px rgba(37, 99, 235,0.4);
        }

        /* Avatar */
        .notif-avatar-wrap {
          position: relative; flex-shrink: 0;
          width: 52px; height: 52px;
        }
        .notif-avatar {
          width: 52px; height: 52px;
          border-radius: 14px; object-fit: cover;
          border: 2px solid #f0f7ff;
          box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        }
        .notif-type-badge {
          position: absolute;
          bottom: -4px; right: -4px;
          width: 22px; height: 22px;
          border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          font-size: 0.65rem;
          border: 2px solid #fff;
          box-shadow: 0 2px 6px rgba(0,0,0,0.15);
        }

        /* Body */
        .notif-body {
          flex: 1; min-width: 0;
          display: flex; flex-direction: column; gap: 5px;
        }
        .notif-body-top {
          display: flex; align-items: center; gap: 8px;
        }
        .notif-type-pill {
          font-size: 0.58rem; font-weight: 800;
          padding: 2px 8px; border-radius: 999px;
          letter-spacing: 0.04em; text-transform: uppercase;
          flex-shrink: 0;
        }
        .notif-time {
          font-size: 0.62rem; font-weight: 600; color: #64748b;
          margin-left: auto; flex-shrink: 0;
          white-space: nowrap;
        }
        .notif-message {
          font-size: 0.8rem; color: #475569;
          line-height: 1.45; margin: 0;
          /* AUDIT-G: was -webkit-line-clamp: 2 — long notifications
             (e.g. mentions with a shout link) were cut mid-sentence.
             Notifications now read in full; the card grows with them. */
          overflow-wrap: anywhere;
        }
        .notif-sender {
          font-weight: 800; color: #0f172a;
        }

        /* Actions */
        .notif-actions {
          display: flex; flex-direction: column; gap: 4px;
          flex-shrink: 0;
        }
        .notif-action-btn {
          width: 30px; height: 30px;
          border-radius: 9px;
          border: 1px solid #e2e8f0;
          background: #f0f7ff;
          color: #64748b;
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; transition: all 0.18s;
        }
        .notif-action-btn:hover { background: #e0f2fe; border-color: #93c5fd; color: #0284c7; }
        .notif-delete-btn:hover { background: #fef2f2 !important; border-color: #dc2626 !important; color: #ef4444 !important; }
        .notif-action-btn:active { transform: scale(0.9); }

        /* Message type notification card */
        .notif-card-message {
          background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%);
          border-color: #bfdbfe;
        }
        .notif-card-message .notif-unread-bar {
          background: linear-gradient(180deg, #0ea5e9, #0284c7);
          box-shadow: 0 0 8px rgba(14,165,233,0.4);
        }

        /* Open Chat reply button inside message notification */
        .notif-reply-btn {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          margin-top: 6px;
          padding: 5px 12px;
          background: linear-gradient(135deg, #0ea5e9, #0284c7);
          color: #fff;
          font-size: 0.65rem;
          font-weight: 800;
          border-radius: 8px;
          border: none;
          cursor: pointer;
          transition: all 0.18s;
          letter-spacing: 0.02em;
          box-shadow: 0 2px 8px rgba(14,165,233,0.3);
        }
        .notif-reply-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(14,165,233,0.4);
        }
        .notif-reply-btn:active { transform: scale(0.95); }

        .notif-pager {
          display: flex; flex-wrap: wrap; gap: 6px; justify-content: center;
          align-items: center; margin: 0.75rem auto 0; max-width: 64rem; padding: 0 1rem;
        }
        .notif-pager-btn {
          min-height: 44px; min-width: 44px; padding: 8px 12px;
          background: #fff; border: 1px solid #cfe0f5; border-radius: 10px;
          color: #1e3a8a; font-size: 0.75rem; font-weight: 700; cursor: pointer;
        }
        .notif-pager-btn:disabled { opacity: 0.4; cursor: default; }
        .notif-pager-active { background: #2563eb; border-color: #2563eb; color: #fff; }
        .notif-pager-gap { color: #64748b; font-weight: 700; }
        .notif-footer {
          text-align: center;
          font-size: 0.7rem; font-weight: 600; color: #64748b;
          margin: 1.25rem 0 0;
        }

        @media (max-width: 480px) {
          .notif-header-card { padding: 1rem 0.75rem 0.75rem; }
          .notif-header-top { gap: 0.5rem; flex-wrap: wrap; }
          .notif-title { font-size: 1.2rem; }
          .notif-subtitle { font-size: 0.72rem; }
          .notif-mark-all-btn, .notif-clear-all-btn { padding: 6px 10px; font-size: 0.62rem; }
          .notif-stats-row { gap: 0.75rem; }
          .notif-stat-num { font-size: 1rem; }
          .notif-toolbar { padding: 0.5rem 0.5rem 0.6rem; }
          .notif-list { padding: 0 0.5rem; gap: 6px; }
          .notif-card { padding: 8px; gap: 8px; border-radius: 14px; }
          .notif-avatar-wrap, .notif-avatar { width: 34px; height: 34px; border-radius: 10px; }
          .notif-type-badge { width: 16px; height: 16px; font-size: 0.45rem; bottom: -2px; right: -2px; border-width: 1px; }
          .notif-actions { gap: 2px; }
          .notif-action-btn { width: 22px; height: 22px; border-radius: 6px; }
          .notif-action-btn svg { width: 10px; height: 10px; }
          .notif-body { gap: 2px; }
          .notif-body-top { gap: 3px; }
          .notif-type-pill { font-size: 0.45rem; padding: 1px 4px; }
          .notif-time { font-size: 0.5rem; }
          .notif-message { font-size: 0.65rem; line-height: 1.35; }
          .notif-empty { padding: 2rem 1rem; }
          .notif-empty-icon { font-size: 2rem; }
          .notif-filters { gap: 4px; }
          .notif-filter-tab { padding: 5px 9px; font-size: 0.62rem; border-radius: 999px; }
          .notif-reply-btn { padding: 3px 6px; font-size: 0.5rem; border-radius: 6px; }
        }
      `}</style>
    </div>
  );
};

// AUDIT-A: /notifications had no ErrorBoundary (App.tsx only wraps
// Profile + the cricket pages), so any render error blanked the whole
// SPA. The page now self-wraps: a crash shows the boundary's message +
// Try again card instead of a white page. (FIX-21's 5s load timeout +
// retry state was already wired here and is kept as-is.)
const Notifications: React.FC = () => (
  <ErrorBoundary>
    <NotificationsInner />
  </ErrorBoundary>
);

export default Notifications;
