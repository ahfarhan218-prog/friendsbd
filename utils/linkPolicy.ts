// FriendsBD internal-link policy: only this site's links may be clickable.
// External links are anti-spam blocked for everyone, Admin included.
export const FRIENDSBD_HOST = 'friendsbd-hasu.vercel.app';

const normalizeForScan = (value: string): string =>
  String(value || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[。．｡]/g, '.')
    .replace(/\bhxxps?\b/gi, (m) => m.toLowerCase().replace('xx', 'tt'))
    .replace(/(\bhttps?)\s*:\s*\/\s*\//gi, '$1://')
    .replace(/(\bwww)\s*\.\s*/gi, '$1.');

export const normalizeInternalLink = (raw: string): string | null => {
  const url = String(raw || '').trim().replace(/&amp;/gi, '&');
  if (!url || /[\s<>"']/.test(url)) return null;
  if (url.startsWith('#/')) return url.slice(1);
  if (url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')) return url;
  try {
    const parsed = new URL(url.startsWith('//') ? `https:${url}` : url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (parsed.hostname.toLowerCase() !== FRIENDSBD_HOST) return null;
    const path = parsed.hash.startsWith('#/') ? parsed.hash.slice(1) : `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return path || '/';
  } catch {
    return null;
  }
};

export const isInternalLink = (url: string): boolean => normalizeInternalLink(url) !== null;

const stripMediaTags = (text: string): string =>
  text
    .replace(/\[img\][\s\S]*?\[\/img\]/gi, ' ')
    .replace(/\[sphoto(?:=[^\]]+)?\][\s\S]*?\[\/sphoto\]/gi, ' ')
    .replace(/\[youtube(?:=[^\]]+)?\][\s\S]*?\[\/youtube\]/gi, ' ')
    .replace(/\[(?:audio|video)\][\s\S]*?\[\/(?:audio|video)\]/gi, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ');

const BARE_EXTERNAL_RE =
  /(?:\bhttps?:\/\/[^\s<>"'[\]()]+|\bwww\.[^\s<>"'[\]()]+|(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:com|net|org|info|biz|io|co|me|tv|xyz|site|online|app|dev|bd|in|pk|link|click|top|shop|store|live|pro|club|fun|vip|cc|to|ly|gl|be)(?:\/[^\s<>"'[\]()]+)?)/gi;

export const findExternalLink = (raw: string): string | null => {
  if (!raw) return null;
  const text = stripMediaTags(normalizeForScan(String(raw)));
  for (const match of text.matchAll(/\[url(?:=([^\]]+))?\]([\s\S]*?)\[\/url\]/gi)) {
    const target = (match[1] || match[2] || '').trim();
    if (!isInternalLink(target)) return target || match[0];
  }
  for (const match of text.matchAll(/(?<!!)\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1].trim();
    if (!isInternalLink(target)) return target;
  }
  for (const match of text.matchAll(BARE_EXTERNAL_RE)) {
    const target = match[0].replace(/[.,!?;:]+$/, '');
    if (!isInternalLink(target.startsWith('www.') ? `https://${target}` : target)) return target;
  }
  // Protocol-relative and bare scheme tricks.
  const rel = text.match(/(?:^|[\s(["'])(\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s<>"'[\]()]*)/i);
  if (rel && !isInternalLink(rel[1])) return rel[1];
  if (/\b(?:javascript|data|vbscript|file):/i.test(text)) return 'unsafe-link';
  return null;
};

export const hasExternalLink = (text: string): boolean => findExternalLink(text) !== null;

export const redactExternalLinks = (text: string): string => {
  const normalized = normalizeForScan(String(text || ''));
  const mediaRe = /(\[img\][\s\S]*?\[\/img\]|\[sphoto(?:=[^\]]+)?\][\s\S]*?\[\/sphoto\]|\[youtube(?:=[^\]]+)?\][\s\S]*?\[\/youtube\]|\[(?:audio|video)\][\s\S]*?\[\/(?:audio|video)\]|!\[[^\]]*\]\([^)]+\))/gi;
  return normalized.split(mediaRe).map((part, i) => i % 2 === 1 ? part : redactBare(part)).join('');
};

function redactBare(text: string): string {
  // Bare external URLs in old content become non-clickable removed text.
  return text.replace(BARE_EXTERNAL_RE, (target) => {
    const clean = target.replace(/[.,!?;:]+$/, '');
    const suffix = target.slice(clean.length);
    return isInternalLink(clean.startsWith('www.') ? `https://${clean}` : clean)
      ? target
      : `[external link removed]${suffix}`;
  });
}

// Short aliases for specific quiz rules: [rule=mir] -> Might is Right.
export const RULE_SLUG_ALIASES: Record<string, string> = {
  mir: 'might-is-right', md: 'mogoj-dholai', bnm: 'break-and-make',
  dt: 'double-trouble', btb: 'beat-the-bet', rwg: 'restricted-words',
  ftm: 'find-the-mistake', gk: 'general-knowledge',
  fnf: 'fast-n-furious', winner: 'winner-rewards', rewards: 'winner-rewards',
};
export const resolveRuleSlug = (raw: string): string => {
  const slug = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  return RULE_SLUG_ALIASES[slug] || slug;
};
