// Reply-shout display order (2026-12-24 user rule):
//   reply content first, then the @tag, then the Reply-to shout link.
// New shouts are stored in this order; older stored shouts used
// "@tag [Reply to #N](/shouts?id=...) content", so renderers and the
// server read path normalise that exact legacy prefix on the fly.
const LEGACY_REPLY_PREFIX = /^@([A-Za-z0-9_.-]+)\s+(\[Reply to #[^\]]+\]\(\/shouts\?id=[^)]+\))\s+([\s\S]+)$/;

export function reorderReplyShoutContent(content: string): string {
  if (typeof content !== 'string') return content;
  const match = content.match(LEGACY_REPLY_PREFIX);
  if (!match) return content;
  const [, username, replyLink, replyContent] = match;
  if (!replyContent.trim()) return content;
  return `${replyContent.trimEnd()} @${username} ${replyLink}`;
}

export function buildReplyShoutContent(
  replyContent: string,
  username: string,
  displayId: string | number,
  shoutId: string,
): string {
  return `${replyContent.trimEnd()} @${username} [Reply to #${displayId}](/shouts?id=${shoutId})`;
}
