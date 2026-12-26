import React, { useEffect, useState } from 'react';
import { mongoService } from '../services/mongoService';
import { NEW_MESSAGE_ARRIVAL_EVENT } from '../utils/newMessageArrival';

// One shared unread-count subscription for every Inbox icon (Home
// header, desktop sidebar, mobile Apps nav, Apps Center tile).
// The count is the server effective-unread total (unreadMsg from
// listenNotificationCounts: own-last = 0, legacy sender derived —
// same source as the Inbox header/tab/filter), refreshed instantly
// on the inbox:message socket event and reconciled by the 15s
// counts poll. A module-level store means Layout + Home + Apps
// share ONE poller instead of stacking duplicates.
export interface NotificationCountsState {
  unread: number;
  unreadMsg: number;
  /** Increments once per real new-message arrival (badge pulse). */
  pulse: number;
}

const EMPTY: NotificationCountsState = { unread: 0, unreadMsg: 0, pulse: 0 };

let storeUserId: string | null = null;
let storeState: NotificationCountsState = EMPTY;
let storeUnsub: (() => void) | null = null;
const listeners = new Set<(s: NotificationCountsState) => void>();

function emit() {
  listeners.forEach((fn) => fn(storeState));
}

function ensureStore(userId: string) {
  if (storeUserId === userId && storeUnsub) return;
  if (storeUnsub) storeUnsub();
  storeUserId = userId;
  storeState = EMPTY;
  storeUnsub = mongoService.listenNotificationCounts(userId, (counts) => {
    storeState = { ...storeState, unread: counts.unread, unreadMsg: counts.unreadMsg };
    emit();
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener(NEW_MESSAGE_ARRIVAL_EVENT, () => {
    storeState = { ...storeState, pulse: storeState.pulse + 1 };
    emit();
  });
}

export function useNotificationCounts(userId?: string | null): NotificationCountsState {
  const [state, setState] = useState<NotificationCountsState>(EMPTY);
  useEffect(() => {
    let uid = userId || null;
    if (!uid) {
      try { uid = JSON.parse(localStorage.getItem('user_session') || '{}').id || null; } catch { uid = null; }
    }
    if (!uid) { setState(EMPTY); return; }
    ensureStore(uid);
    setState(storeState);
    const fn = (s: NotificationCountsState) => setState(s);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, [userId]);
  return state;
}

/** Badge label: hidden at zero, capped at 99+. */
export function formatUnreadBadge(count: number): string {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function unreadMessagesLabel(count: number): string {
  return count > 0 ? `Messages, ${count} unread message${count === 1 ? '' : 's'}` : 'Messages';
}

/**
 * Red unread-count badge for an Inbox icon. Renders nothing at
 * zero; pulses once per new arrival (pulse key remounts the span
 * so the CSS animation replays exactly once).
 */
export const InboxUnreadBadge: React.FC<{
  count: number;
  pulse?: number;
  className?: string;
}> = ({ count, pulse = 0, className = '' }) => {
  const label = formatUnreadBadge(count);
  if (!label) return null;
  return (
    <span
      key={pulse}
      role="status"
      aria-label={`${count} unread message${count === 1 ? '' : 's'}`}
      className={`pointer-events-none inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-black leading-none text-white shadow-md ring-2 ring-white ${pulse ? 'animate-[fbd-badge-pulse_0.7s_ease-out]' : ''} ${className}`}
    >
      {label}
    </span>
  );
};

export default InboxUnreadBadge;
