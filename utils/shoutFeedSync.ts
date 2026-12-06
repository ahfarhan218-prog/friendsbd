// shoutFeedSync.ts — pure state helpers shared by Home + ShoutHistory.
// Why this file exists (2026-12-06, live bugs on the ShoutHistory page):
//   • The feed polls GET /shouts every 3s and REPLACES local state with
//     server truth. An optimistic reply therefore vanished at the next
//     poll whenever its POST was still in flight (Render cold start
//     ~21–30s) — the user saw nothing until a manual refresh.
//     Pending replies are now tracked and merged back into every
//     polled/socket update until the server echoes them (matched by id).
//   • ShoutHistory reacted by re-POSTing the whole shout, but the
//     server's POST allow-list deliberately excludes `userReactions`
//     ("managed by PATCH /:id/react"), so the reaction was never
//     persisted and the next poll wiped it. Reactions go through
//     PATCH /:id/react now (see the pages); toggleReaction() below is
//     the shared optimistic toggle used by both pages.
// Everything here is pure (no fetch, no React) so the harness can test
// it directly via an esbuild bundle.
import { ShoutEntry, ShoutReply, User } from '../types';

/** Pending (optimistic, not yet server-confirmed) replies, by shout id. */
export type PendingReplies = Record<string, ShoutReply[]>;

/** Optimistic reaction toggle: same reaction toggles off, anything else
 *  replaces the user's entry. Returns the new map + whether it toggled off. */
export function toggleReaction(
  prev: Record<string, string | { reaction: string; at?: number }> | undefined | null,
  userId: string,
  type: string,
  currentType?: string
): { reactions: Record<string, string | { reaction: string; at?: number }>; toggledOff: boolean } {
  const reactions = { ...(prev || {}) };
  if (currentType === type) {
    delete reactions[userId];
    return { reactions, toggledOff: true };
  }
  reactions[userId] = type;
  return { reactions, toggledOff: false };
}

/** Apply the server's authoritative userReactions map to one shout. */
export function applyServerReactions(
  shouts: ShoutEntry[],
  shoutId: string,
  userReactions: Record<string, any>
): ShoutEntry[] {
  return shouts.map(s => (s.id === shoutId ? { ...s, userReactions } : s));
}

/** Merge pending replies into a freshly polled/socket list. A pending
 *  reply is kept only while the server list does NOT contain its id —
 *  so a server echo never duplicates the optimistic copy. */
export function mergePendingReplies(shouts: ShoutEntry[], pending: PendingReplies): ShoutEntry[] {
  const ids = Object.keys(pending);
  if (!ids.length) return shouts;
  return shouts.map(s => {
    const list = pending[s.id];
    if (!list || !list.length) return s;
    const have = new Set((s.replies || []).map(r => r.id));
    const missing = list.filter(r => !have.has(r.id));
    if (!missing.length) return s;
    return { ...s, replies: [...(s.replies || []), ...missing] };
  });
}

/** Drop pending replies the server has echoed back (same id present). */
export function prunePendingReplies(pending: PendingReplies, shouts: ShoutEntry[]): PendingReplies {
  const out: PendingReplies = {};
  for (const [shoutId, list] of Object.entries(pending)) {
    const server = shouts.find(s => s.id === shoutId);
    const have = new Set((server?.replies || []).map(r => r.id));
    const rest = list.filter(r => !have.has(r.id));
    if (rest.length) out[shoutId] = rest;
  }
  return out;
}

/** Build the optimistic reply object (id is kept — the server stores
 *  replies as sent, so the same id is how the server echo is matched). */
export function buildOptimisticReply(user: User, content: string, quote?: string): ShoutReply {
  return {
    id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    userId: user.id,
    userName: user.name,
    userAvatar: user.avatar,
    content,
    timestamp: Date.now(),
    quote,
  };
}

/** Append a reply to one shout in a shouts array (new array). */
export function appendReply(shouts: ShoutEntry[], shoutId: string, reply: ShoutReply): ShoutEntry[] {
  return shouts.map(s => (s.id === shoutId ? { ...s, replies: [...(s.replies || []), reply] } : s));
}

/** Remove one reply (by id) from one shout — the rollback path. */
export function removeReply(shouts: ShoutEntry[], shoutId: string, replyId: string): ShoutEntry[] {
  return shouts.map(s =>
    s.id === shoutId ? { ...s, replies: (s.replies || []).filter(r => r.id !== replyId) } : s
  );
}
