import { useCallback, useEffect, useRef, useState } from 'react';

export interface ScrollMessage {
  id: string;
  isMe?: boolean;
  isRead?: boolean;
}

export interface InitialScrollMetrics {
  clientHeight: number;
  scrollHeight: number;
  targetTop: number;
  targetHeight: number;
  hasUnread: boolean;
}

/**
 * Opening a conversation normally lands at the bottom. The exception is a
 * long latest message (the welcome DM) or an unread block that would start
 * above the bottom viewport: land at its top so it can be read downward.
 */
export function decideInitialScroll(m: InitialScrollMetrics): { mode: 'top' | 'bottom'; scrollTop: number } {
  const viewport = Math.max(0, m.clientHeight);
  const targetTallerThanViewport = m.targetHeight > Math.max(0, viewport - 24);
  const unreadStartsAboveBottomViewport = m.hasUnread && (m.scrollHeight - m.targetTop) > viewport;
  if (targetTallerThanViewport || unreadStartsAboveBottomViewport) {
    return { mode: 'top', scrollTop: Math.max(0, m.targetTop - 12) };
  }
  return { mode: 'bottom', scrollTop: Math.max(0, m.scrollHeight) };
}

export function isNearBottom(scrollTop: number, clientHeight: number, scrollHeight: number, threshold = 140): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= threshold;
}

export function shouldAutoScrollOnNewMessages(newMessages: ScrollMessage[], nearBottom: boolean): boolean {
  if (!newMessages.length) return false;
  return nearBottom || newMessages.some((m) => m.isMe);
}

/**
 * Shared Inbox/Chat message-list scrolling.
 *
 * - Initial open: bottom for short conversations; top of the first unread
 *   (or latest) message when it is too tall / starts above the viewport.
 * - Polling/re-renders with the same message ids never move the list.
 * - A new message auto-scrolls only when the user was already near the
 *   bottom, or when it is the user's own sent message. Otherwise the
 *   manual reading position is preserved.
 *
 * Message rows must carry data-message-id.
 */
export function useMessageScroll(conversationId: string | null | undefined, messages: ScrollMessage[]) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [newBelowCount, setNewBelowCount] = useState(0);
  const stateRef = useRef({
    conversationId: '' as string,
    initialized: false,
    prevIds: new Set<string>(),
    nearBottom: true,
    userMoved: false,
    programmaticUntil: 0,
    timers: [] as ReturnType<typeof setTimeout>[],
  });

  const scrollTo = useCallback((top: number, behavior: ScrollBehavior = 'auto') => {
    const el = containerRef.current;
    if (!el) return;
    stateRef.current.programmaticUntil = Date.now() + 450;
    el.scrollTo({ top, behavior });
    stateRef.current.nearBottom = isNearBottom(top, el.clientHeight, el.scrollHeight);
  }, []);

  const positionInitial = useCallback((msgs: ScrollMessage[]) => {
    const el = containerRef.current;
    if (!el || !msgs.length) return;
    const firstUnread = msgs.find((m) => !m.isMe && !m.isRead);
    const target = firstUnread || msgs[msgs.length - 1];
    const targetEl = el.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(String(target.id))}"]`);
    if (!targetEl) {
      scrollTo(el.scrollHeight);
      return;
    }
    const containerRect = el.getBoundingClientRect();
    const targetRect = targetEl.getBoundingClientRect();
    const targetTop = targetRect.top - containerRect.top + el.scrollTop;
    const decision = decideInitialScroll({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      targetTop,
      targetHeight: targetRect.height,
      hasUnread: !!firstUnread,
    });
    scrollTo(decision.scrollTop);
  }, [scrollTo]);

  useEffect(() => {
    const state = stateRef.current;
    const convId = conversationId || '';
    if (state.conversationId !== convId) {
      setNewBelowCount(0);
      state.timers.forEach(clearTimeout);
      state.conversationId = convId;
      state.initialized = false;
      state.prevIds = new Set();
      state.nearBottom = true;
      state.userMoved = false;
      state.timers = [];
    }
    if (!convId || !messages.length) return;

    if (!state.initialized) {
      state.initialized = true;
      state.prevIds = new Set(messages.map((m) => String(m.id)));
      const snapshot = messages;
      requestAnimationFrame(() => positionInitial(snapshot));
      // BBCode/images can settle a frame later; re-position once, but
      // never after the user has taken over scrolling.
      const timer = setTimeout(() => {
        if (!stateRef.current.userMoved) positionInitial(snapshot);
      }, 140);
      state.timers.push(timer);
      return;
    }

    const newMessages = messages.filter((m) => !state.prevIds.has(String(m.id)));
    state.prevIds = new Set(messages.map((m) => String(m.id)));
    if (!newMessages.length) return; // polling / read-state re-render: no jump
    if (shouldAutoScrollOnNewMessages(newMessages, state.nearBottom)) {
      setNewBelowCount(0);
      requestAnimationFrame(() => {
        const el = containerRef.current;
        if (el) scrollTo(el.scrollHeight, 'smooth');
      });
    } else {
      // Reading above: preserve position and offer the
      // "New message ↓" pill instead of jumping.
      const incoming = newMessages.filter((m) => !m.isMe).length;
      if (incoming) setNewBelowCount((c) => c + incoming);
    }
  }, [conversationId, messages, positionInitial, scrollTo]);

  useEffect(() => () => {
    stateRef.current.timers.forEach(clearTimeout);
  }, []);

  const onScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const state = stateRef.current;
    state.nearBottom = isNearBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    if (state.nearBottom) setNewBelowCount(0);
    if (Date.now() > state.programmaticUntil) state.userMoved = true;
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = containerRef.current;
    setNewBelowCount(0);
    if (el) scrollTo(el.scrollHeight, 'smooth');
  }, [scrollTo]);

  return { containerRef, onScroll, newBelowCount, scrollToBottom };
}
