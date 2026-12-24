// Reply-shout display order (2026-12-24 user rule): reply content
// first, then the @tag, then the Reply-to shout link. The server
// normalises the legacy "@tag [Reply to #N](...) content" prefix both
// when a shout is stored and when stored shouts are read back, so old
// and new reply shouts render in the same order on every surface.
const LEGACY_REPLY_PREFIX = /^@([A-Za-z0-9_.-]+)\s+(\[Reply to #[^\]]+\]\(\/shouts\?id=[^)]+\))\s+([\s\S]+)$/;

function reorderReplyShoutContent(content) {
  if (typeof content !== 'string') return content;
  const match = content.match(LEGACY_REPLY_PREFIX);
  if (!match) return content;
  const [, username, replyLink, replyContent] = match;
  if (!replyContent.trim()) return content;
  return `${replyContent.trimEnd()} @${username} ${replyLink}`;
}

module.exports = { reorderReplyShoutContent };
