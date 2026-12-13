/**
 * topMembers.ts — pure ordering / filtering for the Apps Center
 * "Top Member" page (2026-12-13, user order: "App center a je top
 * member ache sekhane user rank wise full list show korbe").
 *
 * The rank itself is computed ONLY on the server
 * (server/utils/userRank.js: RP×10 + Total AP + Plusses×0.5 + XP×0.1
 * + online-hours×2, unique positions 1..N over the whole population)
 * and attached to every GET /users row as userRank / userRankScore /
 * userRankTotal. This module never derives a rank from a partial
 * list — it only orders the server-ranked rows for display and
 * filters them for search. A row with no server rank sorts last and
 * renders "—", never an invented position.
 */
import type { User } from '../types';

export type TopMember = User & { user_role?: string };

const rankOf = (u: TopMember): number =>
  typeof u.userRank === 'number' && Number.isFinite(u.userRank)
    ? u.userRank
    : Number.POSITIVE_INFINITY;

const scoreOf = (u: TopMember): number =>
  typeof u.userRankScore === 'number' && Number.isFinite(u.userRankScore)
    ? u.userRankScore
    : Number.NEGATIVE_INFINITY;

/**
 * Full list, #1 to last, by server User Rank. Duplicate ids (a
 * defensive guard — the server population has one row per user) keep
 * only their best-ranked row so nobody appears twice.
 */
export function sortTopMembers(users: TopMember[]): TopMember[] {
  const byId = new Map<string, TopMember>();
  for (const u of Array.isArray(users) ? users : []) {
    if (!u || u.id === undefined || u.id === null) continue;
    const key = String(u.id);
    const prev = byId.get(key);
    if (!prev || rankOf(u) < rankOf(prev)) byId.set(key, u);
  }
  return [...byId.values()].sort((a, b) => {
    if (rankOf(a) !== rankOf(b)) return rankOf(a) - rankOf(b);
    if (scoreOf(a) !== scoreOf(b)) return scoreOf(b) - scoreOf(a);
    return String(a.username || a.name || '').localeCompare(
      String(b.username || b.name || ''),
    );
  });
}

/** Search by full name or username (case-insensitive, "@" tolerated). */
export function filterTopMembers(users: TopMember[], query: string): TopMember[] {
  const q = query.trim().toLowerCase().replace(/^@+/, '');
  if (!q) return users;
  return users.filter(
    (u) =>
      String(u.name || '').toLowerCase().includes(q) ||
      String(u.username || '').toLowerCase().includes(q),
  );
}

/** The viewer's own row, or null when not logged in / not in the list. */
export function findViewer(
  users: TopMember[],
  viewerId: string | null | undefined,
): TopMember | null {
  if (!viewerId) return null;
  return users.find((u) => String(u.id) === String(viewerId)) || null;
}
