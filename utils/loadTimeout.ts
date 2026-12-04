// FIX-21 (P3): shared load-timeout pattern.
//
// Root cause of the endless skeletons: a data load had no deadline. The
// polling listeners in mongoService only clear a page's `loading` flag when
// the first response arrives, and a hung fetch (e.g. a cold Render backend)
// never arrives — so the skeleton/spinner stayed on screen forever.
//
// The pattern is now shared instead of patched ad hoc per page:
//   • `useLoadTimeout(loading)` — true once `loading` has stayed true for
//     `ms` (default 5s). Pages render their skeleton while loading and
//     NOT timed out, and an empty state / retry button once timed out.
//     The background load keeps running, so content still appears if a
//     late response lands.
//   • `fetchWithTimeout(...)` — fetch() that aborts after `ms` (default
//     8s), for pages that call fetch() directly (Timeline, Forums).
//   • `apiFetch` in services/mongoService.ts and services/forumService.ts
//     applies the same 8s deadline to GETs, so a hung request can never
//     stall a poller loop forever. Mutations (POST/PATCH/DELETE) are NOT
//     timed out: aborting a slow write that already landed server-side
//     would risk duplicate actions.
//
// Pages already compliant before this change (left untouched): Friends
// (8s AbortController + error + retry, PR #33 FIX-05) and the quiz deck
// (8s timeout + retry, PR #33 FIX-01).
import { useEffect, useState } from 'react';

/** How long a page may show a skeleton/spinner before it must show an
 *  empty state or a retry button instead. */
export const PAGE_LOAD_TIMEOUT_MS = 5000;

/** Deadline for a single data-load request. */
export const API_TIMEOUT_MS = 8000;

/**
 * Returns true once `loading` has stayed true continuously for `ms`.
 * Resets to false the moment `loading` clears (e.g. a late response
 * finally arrives), so a page that recovers shows its content, and
 * whenever `resetKey` changes (a retry re-runs the load while `loading`
 * never flickers false — without this, a retry would flash the page's
 * "not found" / empty branch for one render).
 */
export function useLoadTimeout(
  loading: boolean,
  ms: number = PAGE_LOAD_TIMEOUT_MS,
  resetKey?: unknown
): boolean {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    setTimedOut(false);
    if (!loading) return;
    const t = setTimeout(() => setTimedOut(true), ms);
    return () => clearTimeout(t);
  }, [loading, ms, resetKey]);
  return timedOut;
}

/**
 * fetch() with a deadline. Rejects with a DOMException named
 * 'AbortError' (same as a caller-aborted fetch) when the timeout fires,
 * so existing `err?.name === 'AbortError'` handling keeps working.
 * If the caller passes their own signal, it wins and no timer is set.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  ms: number = API_TIMEOUT_MS
): Promise<Response> {
  if (init?.signal) return fetch(input, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
