// shoutReactions.ts — shared normalisation for shout userReactions.
// PATCH /api/shouts/:id/react now stores NEW reactions as {reaction, at}
// objects; legacy rows still store plain strings ('love', 'haha', …).
// EVERY read of userReactions (shout or reply) must go through these
// helpers — never compare a raw entry to a reaction type string.
export type UserReactionEntry =
  | string
  | { reaction?: string; at?: number }
  | null
  | undefined;

export const REACTION_ICON: Record<string, string> = {
  like: '👍',
  love: '❤️',
  haha: '😆',
  wow: '😮',
  sad: '😢',
  fire: '🔥',
};

/** Reaction type ('love', 'haha', …) for a stored entry, either shape. */
export function getReactionEmoji(entry: UserReactionEntry): string | undefined {
  if (typeof entry === 'string') return entry || undefined;
  if (entry && typeof entry === 'object') return entry.reaction || undefined;
  return undefined;
}

/** Timestamp (ms) a reaction was made, for the new {reaction, at} shape. */
export function getReactionAt(entry: UserReactionEntry): number | undefined {
  if (entry && typeof entry === 'object') return entry.at;
  return undefined;
}

/** Count reactions by type from a userReactions map of either shape. */
export function countReactions(
  map: Record<string, UserReactionEntry> | undefined | null
): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!map) return counts;
  Object.values(map).forEach((entry) => {
    const type = getReactionEmoji(entry);
    if (type) counts[type] = (counts[type] || 0) + 1;
  });
  return counts;
}
