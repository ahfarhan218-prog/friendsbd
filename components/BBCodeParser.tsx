import { avatarSrc, defaultAvatarUrl } from '../utils/defaultAvatar';
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { mongoService } from '../services/mongoService';
import { getSmileyByCode, useSmileys } from '../services/smileyService';
import { SmileyImage } from './SmileyText';
import { normalizeInternalLink, redactExternalLinks, resolveRuleSlug } from '../utils/linkPolicy';
import { reorderReplyShoutContent } from '../utils/shoutReplyOrder';

interface BBCodeParserProps {
  rawText: string;
  /** Design A (profile-pic auto-shout): render [img] as a centered ~200px
      round frame with ring + shadow; tap opens it full size. Default false —
      every other caller keeps the full-width [img] render below. */
  profilePicFrame?: boolean;
  /** Blue/dark message bubble (own Inbox/Chat/Support message): links and
      formatted text render white/underlined instead of blue-on-blue. */
  inverse?: boolean;
}


// [fbdmember] / [fbdmeber]: the VIEWER's own name as a profile link
// (2026-12-24 user rule) — never an all-members list. Each person who
// sees the content sees their own name, linked to their own profile.
const FbdMemberViewer: React.FC<{ user: any; inverse?: boolean }> = ({ user, inverse = false }) => {
  const name = user?.name || user?.username;
  if (!name) return <span className={`font-extrabold ${inverse ? 'text-white underline decoration-white/80 decoration-2 underline-offset-2' : 'text-blue-700'}`}>Guest</span>;
  return (
    <Link to={`/profile/${encodeURIComponent(user.username || user.id)}`}
      className={inverse ? 'font-extrabold text-white underline decoration-white/80 decoration-2 underline-offset-2 hover:text-blue-50 transition-colors' : 'font-extrabold text-blue-600 hover:underline transition-colors'}>{name}</Link>
  );
};

// [refresh] / [refresh/] (alias [refreshqz]): quiz topic refresh button (2026-12-24 user request).
// Inside a forum topic it soft-refreshes thread + replies without a
// full page reload (TopicThreadDetails listens for the event and calls
// preventDefault); anywhere else it falls back to a page reload.
const RefreshQzButton: React.FC<{ label?: string; inverse?: boolean }> = ({ label, inverse = false }) => {
  const [spinning, setSpinning] = useState(false);
  const onClick = () => {
    if (spinning) return;
    setSpinning(true);
    const ev = new CustomEvent('fbd:refresh-quiz', { cancelable: true });
    const handled = !window.dispatchEvent(ev);
    if (!handled) {
      window.location.reload();
      return;
    }
    window.setTimeout(() => setSpinning(false), 900);
  };
  return (
    <button type="button" onClick={onClick} disabled={spinning}
      aria-label="Refresh quiz topic"
      className={`inline-flex items-center gap-[7px] mt-3 min-h-[40px] px-[18px] py-2 rounded-full font-extrabold text-sm active:scale-[0.98] transition-all disabled:opacity-80 ${inverse ? 'bg-white text-[#1d4ed8] shadow-sm' : 'bg-[#2563eb] text-white'}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={spinning ? 'animate-spin' : ''}><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>
      {label?.trim() || 'Refresh'}
    </button>
  );
};

export const BBCodeParser: React.FC<BBCodeParserProps> = ({ rawText, profilePicFrame = false, inverse = false }) => {
  const linkClass = inverse
    ? 'text-white font-extrabold underline decoration-white/80 decoration-2 underline-offset-2 hover:text-blue-50 transition-colors'
    : 'text-blue-600 font-bold hover:underline hover:text-blue-700 transition-all';
  const mentionClass = inverse
    ? 'text-white font-extrabold underline decoration-white/80 decoration-2 underline-offset-2 hover:text-blue-50 transition-colors'
    : 'text-blue-600 font-extrabold hover:underline transition-colors';
  // Internal-link policy: only FriendsBD links are clickable. External
  // links render as plain text for everyone (anti-spam), Admin included.
  const isSafeExternalUrl = (url: string): boolean => {
    try { const p = new URL(url); return p.protocol === 'http:' || p.protocol === 'https:'; } catch { return false; }
  };
  const renderSafeLink = (url: string, text: React.ReactNode, index: number, className: string): React.ReactNode => {
    const internal = normalizeInternalLink(url);
    if (internal) return <Link key={index} to={internal} className={className}>{text}</Link>;
    return <span key={index}>{text}</span>;
  };
  // M-2: YouTube embeds only accept a real 11-char video id.
  const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  // M-2: image sources must be http(s) (or a same-origin path).
  const isSafeImageSrc = (src: string): boolean => (src.startsWith('/') && !src.startsWith('//')) || isSafeExternalUrl(src);
  // M-2: [clr]/[color] values must be a plain color (hex or named color),
  // never arbitrary CSS — a `;` in the value could smuggle extra rules.
  const isSafeColor = (c: string): boolean =>
    /^#[0-9a-fA-F]{3,8}$/.test(c.trim()) || /^[a-zA-Z]+$/.test(c.trim());
  // M-2: [size] must be a plain number or a number with px/em/rem/%.
  const safeFontSize = (size: string): string | null => {
    const s = size.trim();
    if (/^\d+$/.test(s)) return `${Math.min(48, Math.max(8, parseInt(s, 10)))}px`;
    if (/^\d+(\.\d+)?(px|em|rem|%)$/.test(s)) return s;
    return null;
  };
  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('user_session');
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      return null;
    }
  });

  const [allUsers, setAllUsers] = useState<any[]>([]);

  // Design A lightbox: full-size profile photo opened from the framed [img].
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // Listen to storage changes to update currentUser reactively
  useEffect(() => {
    const handleStorage = () => {
      try {
        const saved = localStorage.getItem('user_session');
        if (saved) {
          setCurrentUser(JSON.parse(saved));
        }
      } catch (e) {
        // ignore
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Design A lightbox: Escape closes the full-size photo.
  useEffect(() => {
    if (!lightboxSrc) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLightboxSrc(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightboxSrc]);

  // Load all users for mentions resolution
  useEffect(() => {
    try {
      const savedUsers = localStorage.getItem('friends_bd_users');
      if (savedUsers) {
        setAllUsers(JSON.parse(savedUsers));
      }
    } catch (e) {
      // ignore
    }

    // Set up a listener for users changes if available
    const unsub = mongoService.listenUsers((users) => {
      setAllUsers(users);
    });
    return () => unsub();
  }, []);

  // Regex to match tags, @mentions, and #hashtags
  const TAG_REGEX = /(?:(?:\[\s*(?:refresh|refreshqz)\s*\/\s*\]|\[\s*(?:refresh|refreshqz)\s*\][^\[]*?\[\s*\/(?:refresh|refreshqz)\s*\]|\[\s*(?:refresh|refreshqz)\s*\])|\[fbdme(?:m)?ber\]|\[user\][^\[]*?\[\/user\]|\[member\]|\[\/user\]|\[user\]|@\w+@|@\w+|#\w+|\[[^\]]+\]\([^)]+\)|\[avatar\]|\[onmood\]|\[marry\]|\[inventory\]|\[mshop\]|\[extset\]|\[helpown\]|\[\s*br\s*\/?\s*\]|(?:\[\s*hr\s*\]\s*\[\s*\/hr\s*\]|\[\s*\/?\s*hr\s*\/?\s*\])|\[youtube=[^\]]+\][\s\S]*?\[\/youtube\]|\[youtube\][\s\S]*?\[\/youtube\]|\[b\][\s\S]*?\[\/b\]|\[u\][\s\S]*?\[\/u\]|\[i\][\s\S]*?\[\/i\]|\[s\][\s\S]*?\[\/s\]|\[big\][\s\S]*?\[\/big\]|\[small\][\s\S]*?\[\/small\]|\[center\][\s\S]*?\[\/center\]|\[left\][\s\S]*?\[\/left\]|\[right\][\s\S]*?\[\/right\]|\[highlight(?:=[^\]]+)?\][\s\S]*?\[\/highlight\]|\[rainbow\][\s\S]*?\[\/rainbow\]|\[glow(?:=[^\]]+)?\][\s\S]*?\[\/glow\]|\[shadow\][\s\S]*?\[\/shadow\]|\[marquee\][\s\S]*?\[\/marquee\]|\[blink\][\s\S]*?\[\/blink\]|\[emoji(?:=[^\]]+)?\][\s\S]*?\[\/emoji\]|\[quote(?:=[^\]]+)?\][\s\S]*?\[\/quote\]|\[code\][\s\S]*?\[\/code\]|\[spoiler(?:=[^\]]+)?\][\s\S]*?\[\/spoiler\]|\[list(?:=[^\]]+)?\][\s\S]*?\[\/list\]|\[table\][\s\S]*?\[\/table\]|\[rules(?:=[^\]]+)?\][\s\S]*?\[\/rules\]|\[rule=[^\]]+\][\s\S]*?\[\/rule\]|\[url(?:=[^\]]+)?\][\s\S]*?\[\/url\]|\[img\][\s\S]*?\[\/img\]|\[audio\][\s\S]*?\[\/audio\]|\[video\][\s\S]*?\[\/video\]|\[sphoto(?:=[^\]]+)?\][\s\S]*?\[\/sphoto\]|\[clr=[^\]]+\][\s\S]*?\[\/clr\]|\[color=[^\]]+\][\s\S]*?\[\/color\]|\[size=[^\]]+\][\s\S]*?\[\/size\]|\[mention(?:=[^\]]+)?\][\s\S]*?\[\/mention\]|\[topic=[^\]]+\][\s\S]*?\[\/topic\]|\[topic\][\s\S]*?\[\/topic\]|\[archive=\d+\][\s\S]*?\[\/(?:archive|topic)\]|\[blog=\d+\][\s\S]*?\[\/blog\]|\[club=\d+\][\s\S]*?\[\/club\]|\[user=[^\]]+\][\s\S]*?\[\/user\]|\[gb=\d+\][\s\S]*?\[\/gb\]|\[poll=\d+\][\s\S]*?\[\/poll\]|\[room=\d+\][\s\S]*?\[\/room\])/i;

  const parseMatch = (token: string, index: number): React.ReactNode => {
    const lower = token.toLowerCase();

    const refreshQzMatch = token.match(/^\[\s*(?:refresh|refreshqz)\s*(?:\/\s*\]|\]([^\[]*?)\[\s*\/(?:refresh|refreshqz)\s*\]|\])$/i);
    if (refreshQzMatch) {
      return <RefreshQzButton key={index} label={refreshQzMatch[1]} inverse={inverse} />;
    }

    if (lower === '[fbdmember]' || lower === '[fbdmeber]') {
      return <FbdMemberViewer key={index} user={currentUser} inverse={inverse} />;
    }

    // [user]User Name[/user] — profile link by name/username (no =id).
    const userNameMatch = token.match(/^\[user\]([^\[]*?)\[\/user\]$/i);
    if (userNameMatch && userNameMatch[1].trim()) {
      const name = userNameMatch[1].trim();
      const matched = allUsers.find((u) =>
        u.username?.toLowerCase() === name.toLowerCase() || u.name?.toLowerCase() === name.toLowerCase());
      const target = matched ? (matched.username || matched.id) : name;
      return (
        <Link key={index} to={`/profile/${encodeURIComponent(target)}`}
          className={mentionClass}>{name}</Link>
      );
    }

    // Category A: Viewer Context Aware Tags (Dynamic Real-time)
    if (lower === '[member]') {
      const name = currentUser?.username || currentUser?.name || 'Guest';
      return <span key={index} className={`font-extrabold ${inverse ? 'text-white underline decoration-white/80 decoration-2 underline-offset-2' : 'text-blue-700'}`}>{name}</span>;
    }

    if (lower === '[/user]' || lower === '[user]') {
      const name = currentUser?.username || currentUser?.name || 'Guest';
      const uid = currentUser?.id || 'me';
      return (
        <Link
          key={index}
          to={`/profile/${uid}`}
          className={mentionClass}
        >
          {name}
        </Link>
      );
    }

    // Markdown link support: [text](url) — only FriendsBD internal links
    // are clickable; external links render as plain text (anti-spam).
    if (token.startsWith('[') && token.includes('](')) {
      const textMatch = token.match(/\[([^\]]+)\]/);
      const urlMatch = token.match(/\(([^)]+)\)/);
      if (textMatch && urlMatch) {
        const linkText = textMatch[1];
        const linkUrl = urlMatch[1].trim();
        if (!normalizeInternalLink(linkUrl)) return <span key={index}>{redactExternalLinks(linkText)}</span>;
        return renderSafeLink(
          linkUrl,
          <>🔗 {linkText}</>,
          index,
          inverse ? 'text-white font-extrabold underline decoration-white/80 decoration-2 underline-offset-2 transition-all inline-flex flex-wrap items-center gap-1 bg-white/15 px-2 py-0.5 rounded-lg border border-white/40' : 'text-blue-600 font-bold hover:underline transition-all inline-flex flex-wrap items-center gap-1 bg-white/30 px-2 py-0.5 rounded-lg border border-[#cfe0f5]'
        );
      }
    }

    // Category B: User Mention & Social Tags
    if (token.startsWith('@') && token.endsWith('@')) {
      const username = token.slice(1, -1);
      const matched = allUsers.find(
        (u) =>
          u.username?.toLowerCase() === username.toLowerCase() ||
          u.name?.toLowerCase() === username.toLowerCase()
      );
      const uid = matched ? matched.id : username;
      return (
        <Link
          key={index}
          to={`/profile/${uid}`}
          className={mentionClass}
        >
          @{username}
        </Link>
      );
    }

    // Hashtag support
    if (token.startsWith('#')) {
      const tag = token.substring(1);
      return (
        <Link
          key={index}
          to={`/search?q=%23${tag}`}
          className={inverse ? 'text-white font-extrabold underline decoration-white/80 decoration-2 underline-offset-2 hover:text-blue-50 transition-colors' : 'text-sky-600 font-bold hover:underline transition-colors'}
        >
          #{tag}
        </Link>
      );
    }

    // Standard @username mention support (no trailing @)
    if (token.startsWith('@')) {
      const username = token.substring(1);
      const matched = allUsers.find(
        (u) =>
          u.username?.toLowerCase() === username.toLowerCase() ||
          u.name?.toLowerCase() === username.toLowerCase()
      );
      const uid = matched ? matched.id : username;
      return (
        <Link
          key={index}
          to={`/profile/${uid}`}
          className={mentionClass}
        >
          @{username}
        </Link>
      );
    }

    if (lower === '[avatar]') {
      const avatarUrl = avatarSrc(currentUser?.avatar, currentUser?.gender);
      return (
        <img
          key={index}
          src={avatarUrl}
          className="w-7 h-7 rounded-full border border-[#cfe0f5] inline-block align-middle mx-1 shadow-sm object-cover"
          alt="User Avatar"
        />
      );
    }

    if (lower === '[onmood]') {
      return (
        <Link
          key={index}
          to="/settings"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="Mood Status"
        >
          🎭 Mood
        </Link>
      );
    }

    if (lower === '[marry]') {
      return (
        <Link
          key={index}
          to="/friends"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="Relationship"
        >
          💍 Relationship
        </Link>
      );
    }

    if (lower === '[inventory]') {
      return (
        <Link
          key={index}
          to="/shop"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="My Inventory"
        >
          🎒 Inventory
        </Link>
      );
    }

    if (lower === '[mshop]') {
      return (
        <Link
          key={index}
          to="/shop"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="Member Shop"
        >
          🏪 Shop
        </Link>
      );
    }

    if (lower === '[extset]') {
      return (
        <Link
          key={index}
          to="/settings"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="Extended Settings"
        >
          ⚙️ Settings
        </Link>
      );
    }

    if (lower === '[helpown]') {
      return (
        <Link
          key={index}
          to="/support"
          className="inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-[#cfe0f5] rounded-xl text-xs sm:text-sm font-black uppercase tracking-wider text-slate-600 hover:text-slate-900 transition-all active:scale-95 mx-0.5 shadow-sm"
          title="Help Support"
        >
          🎧 Support
        </Link>
      );
    }

    if (/^\[\s*br\s*\/?\s*\]$/i.test(token)) {
      return <br key={index} />;
    }
    // Divider variants: [hr] [hr/] [hr /] [/hr] [hr][/hr] — legacy
    // quiz topics use [hr/], which used to render raw (2026-12-24).
    if (/^\[\s*\/?\s*hr\s*\/?\s*\]$|^\[\s*hr\s*\]\s*\[\s*\/hr\s*\]$/i.test(token)) {
      return <hr key={index} className="my-3 border-[#cfe0f5]" />;
    }

    // Category C: Media & Formatting Blocks
    const ytMatch = token.match(/^\[youtube=([^\]]+)\]([\s\S]*?)\[\/youtube\]$/i);
    if (ytMatch) {
      const videoId = ytMatch[1].trim();
      const label = ytMatch[2];
      // M-2: only a valid 11-char YouTube id may be embedded — anything
      // else (query smuggling, extra path) renders as plain text.
      if (!YOUTUBE_ID_RE.test(videoId)) {
        return <span key={index}>{label || videoId}</span>;
      }
      return (
        <div key={index} className="my-4 max-w-lg rounded-3xl overflow-hidden border border-[#cfe0f5] bg-[#f0f7ff]/40 shadow-inner group">
          <div className="relative aspect-video w-full">
            <iframe
              src={`https://www.youtube.com/embed/${videoId}`}
              title={label || "YouTube Video"}
              frameBorder="0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              className="w-full h-full"
            />
          </div>
          {label && (
            <div className="p-3 bg-white/50 border-t border-[#cfe0f5]/50 text-left">
              <span className="text-sm font-black text-blue-600 uppercase tracking-wider block mb-0.5">YouTube Video</span>
              <span className="text-sm font-bold text-slate-600">{label}</span>
            </div>
          )}
        </div>
      );
    }

    const boldMatch = token.match(/^\[b\]([\s\S]*?)\[\/b\]$/i);
    if (boldMatch) {
      return <strong key={index} className={`font-extrabold ${inverse ? 'text-white' : 'text-slate-900'}`}>{renderRecursive(boldMatch[1])}</strong>;
    }

    const underlineMatch = token.match(/^\[u\]([\s\S]*?)\[\/u\]$/i);
    if (underlineMatch) {
      return <span key={index} className={`underline decoration-2 underline-offset-2 ${inverse ? 'decoration-white/80' : 'decoration-indigo-500/50'}`}>{renderRecursive(underlineMatch[1])}</span>;
    }

    const italicMatch = token.match(/^\[i\]([\s\S]*?)\[\/i\]$/i);
    if (italicMatch) {
      return <em key={index} className={`italic ${inverse ? 'text-blue-50' : 'text-slate-600'}`}>{renderRecursive(italicMatch[1])}</em>;
    }

    const bigMatch = token.match(/^\[big\]([\s\S]*?)\[\/big\]$/i);
    if (bigMatch) {
      return <span key={index} className={`text-xl font-bold tracking-tight ${inverse ? 'text-white' : 'text-slate-900'}`}>{renderRecursive(bigMatch[1])}</span>;
    }

    const smallMatch = token.match(/^\[small\]([\s\S]*?)\[\/small\]$/i);
    if (smallMatch) {
      return <span key={index} className={`text-sm font-medium ${inverse ? 'text-blue-100' : 'text-slate-400'}`}>{renderRecursive(smallMatch[1])}</span>;
    }

    const centerMatch = token.match(/^\[center\]([\s\S]*?)\[\/center\]$/i);
    if (centerMatch) {
      return (
        <div key={index} className="text-center w-full my-2">
          {renderRecursive(centerMatch[1])}
        </div>
      );
    }

    const quoteMatch = token.match(/^\[quote(?:=([^\]]+))?\]([\s\S]*?)\[\/quote\]$/i);
    if (quoteMatch) {
      const author = quoteMatch[1];
      const text = quoteMatch[2];
      return (
        <blockquote key={index} className="border-l-4 border-indigo-500/40 bg-blue-50 pl-4 py-2 pr-2 my-3 rounded-r-xl italic text-slate-600">
          {author && (
            <span className="block text-xs sm:text-sm font-black uppercase text-blue-600 mb-1 not-italic">
              {author} wrote:
            </span>
          )}
          {renderRecursive(text)}
        </blockquote>
      );
    }

    const rulesMatch = token.match(/^\[rules(?:=([^\]]+))?\]([\s\S]*?)\[\/rules\]$/i);
    if (rulesMatch) {
      const tab = (rulesMatch[1] || '').trim().toLowerCase();
      const text = rulesMatch[2].trim() || '📜 FriendsBD Rules';
      const to = ['site', 'quiz', 'winner', 'newbie'].includes(tab) ? `/rules?tab=${tab}` : '/rules';
      return <Link key={index} to={to} className={linkClass}>{renderRecursive(text)}</Link>;
    }
    const ruleMatch = token.match(/^\[rule=([^\]]+)\]([\s\S]*?)\[\/rule\]$/i);
    if (ruleMatch) {
      const slug = resolveRuleSlug(ruleMatch[1]);
      const text = ruleMatch[2].trim() || '📜 FriendsBD Rules';
      const to = slug ? `/rules?rule=${encodeURIComponent(slug)}` : '/rules';
      return <Link key={index} to={to} className={linkClass}>{renderRecursive(text)}</Link>;
    }

    const urlMatch = token.match(/^\[url(?:=([^\]]+))?\]([\s\S]*?)\[\/url\]$/i);
    if (urlMatch) {
      const url = (urlMatch[1] || urlMatch[2]).trim();
      const text = urlMatch[2] || urlMatch[1];
      const internal = normalizeInternalLink(url);
      if (internal) return <Link key={index} to={internal} className={linkClass}>{renderRecursive(text)}</Link>;
      return <span key={index}>{renderRecursive(redactExternalLinks(text))}</span>;
    }

    const imgMatch = token.match(/^\[img\]([\s\S]*?)\[\/img\]$/i);
    if (imgMatch) {
      const src = imgMatch[1].trim();
      if (!isSafeImageSrc(src)) return <span key={index}>[image]</span>;
      if (profilePicFrame) {
        // Design A: profile-pic auto-shout only — centered ~200px round
        // frame with ring + shadow; tap opens the photo full size.
        // Every other [img] keeps the full-width render below.
        return (
          <button
            key={index}
            type="button"
            onClick={() => setLightboxSrc(src)}
            aria-label="View profile picture full size"
            className="block mx-auto my-4 cursor-pointer rounded-full focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-400"
          >
            <img src={src} alt="Profile picture" className="w-[200px] h-[200px] rounded-full object-cover ring-4 ring-[#2563eb] shadow-xl" />
          </button>
        );
      }
      return (
        <img key={index} src={src} alt="BBCode Attachment" className="max-w-full h-auto rounded-2xl border border-[#cfe0f5] my-3 inline-block shadow-md" />
      );
    }

    const sphotoMatch = token.match(/^\[sphoto(?:=([^\]]+))?\]([\s\S]*?)\[\/sphoto\]$/i);
    if (sphotoMatch) {
      const src = (sphotoMatch[1] || sphotoMatch[2]).trim();
      if (!isSafeImageSrc(src)) return <span key={index}>[photo]</span>;
      return (
        <div key={index} className="my-6 p-1 bg-gradient-to-tr from-amber-400 via-blue-500 to-rose-500 rounded-[2.2rem] shadow-xl max-w-sm mx-auto">
          <img src={src} className="w-full rounded-[2rem] border-2 border-white object-cover" alt="S-Photo" />
        </div>
      );
    }

    const clrMatch = token.match(/^\[clr=([^\]]+)\]([\s\S]*?)\[\/clr\]$/i);
    if (clrMatch) {
      const color = clrMatch[1].trim();
      const text = clrMatch[2];
      if (!isSafeColor(color)) return <span key={index}>{renderRecursive(text)}</span>;
      return <span key={index} style={{ color }}>{renderRecursive(text)}</span>;
    }

    const colorMatch = token.match(/^\[color=([^\]]+)\]([\s\S]*?)\[\/color\]$/i);
    if (colorMatch) {
      const color = colorMatch[1].trim();
      const text = colorMatch[2];
      if (!isSafeColor(color)) return <span key={index}>{renderRecursive(text)}</span>;
      return <span key={index} style={{ color }}>{renderRecursive(text)}</span>;
    }

    const sizeMatch = token.match(/^\[size=([^\]]+)\]([\s\S]*?)\[\/size\]$/i);
    if (sizeMatch) {
      const size = sizeMatch[1];
      const text = sizeMatch[2];
      const styleSize = safeFontSize(size);
      if (!styleSize) return <span key={index}>{renderRecursive(text)}</span>;
      return <span key={index} style={{ fontSize: styleSize }}>{renderRecursive(text)}</span>;
    }

    // Category D: Relational Database Route Builders
    const topicMatch = token.match(/^\[topic=([^\]]+)\]([\s\S]*?)\[\/topic\]$/i);
    if (topicMatch) {
      const topicId = topicMatch[1];
      const text = topicMatch[2];
      return (
        <Link key={index} to={`/forum/thread/${topicId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const archiveMatch = token.match(/^\[archive=(\d+)\]([\s\S]*?)\[\/(?:archive|topic)\]$/i);
    if (archiveMatch) {
      const archiveId = archiveMatch[1];
      const text = archiveMatch[2];
      return (
        <Link key={index} to={`/timeline?archiveId=${archiveId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const blogMatch = token.match(/^\[blog=(\d+)\]([\s\S]*?)\[\/blog\]$/i);
    if (blogMatch) {
      const blogId = blogMatch[1];
      const text = blogMatch[2];
      return (
        <Link key={index} to={`/blog/${blogId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const clubMatch = token.match(/^\[club=(\d+)\]([\s\S]*?)\[\/club\]$/i);
    if (clubMatch) {
      const clubId = clubMatch[1];
      const text = clubMatch[2];
      return (
        <Link key={index} to={`/club/${clubId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const userMatch = token.match(/^\[user=([^\]]+)\]([\s\S]*?)\[\/user\]$/i);
    if (userMatch) {
      const userId = userMatch[1];
      const text = userMatch[2];
      return (
        <Link key={index} to={`/profile/${userId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const gbMatch = token.match(/^\[gb=(\d+)\]([\s\S]*?)\[\/gb\]$/i);
    if (gbMatch) {
      const gbId = gbMatch[1];
      const text = gbMatch[2];
      return (
        <Link key={index} to={`/profile/${gbId}?tab=Guestbook`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const pollMatch = token.match(/^\[poll=(\d+)\]([\s\S]*?)\[\/poll\]$/i);
    if (pollMatch) {
      const pollId = pollMatch[1];
      const text = pollMatch[2];
      return (
        <Link key={index} to={`/poll/${pollId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const pollMatchShort = token.match(/^\[poll=(\d+)\]([\s\S]*?)\[\/topic\]$/i);
    if (pollMatchShort) {
      const pollId = pollMatchShort[1];
      const text = pollMatchShort[2];
      return (
        <Link key={index} to={`/poll/${pollId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const roomMatch = token.match(/^\[room=(\d+)\]([\s\S]*?)\[\/room\]$/i);
    if (roomMatch) {
      const roomId = roomMatch[1];
      const text = roomMatch[2];
      return (
        <Link key={index} to={`/conference/${roomId}`} className={linkClass}>
          {renderRecursive(text)}
        </Link>
      );
    }

    const simple = (re: RegExp) => token.match(re);
    let m: RegExpMatchArray | null;
    if ((m = simple(/^\[s\]([\s\S]*?)\[\/s\]$/i)))
      return <s key={index} className="line-through">{renderRecursive(m[1])}</s>;
    if ((m = simple(/^\[left\]([\s\S]*?)\[\/left\]$/i)))
      return <div key={index} className="text-left w-full my-2">{renderRecursive(m[1])}</div>;
    if ((m = simple(/^\[right\]([\s\S]*?)\[\/right\]$/i)))
      return <div key={index} className="text-right w-full my-2">{renderRecursive(m[1])}</div>;
    if ((m = simple(/^\[highlight(?:=([^\]]+))?\]([\s\S]*?)\[\/highlight\]$/i))) {
      const bg = m[1] && isSafeColor(m[1]) ? m[1].trim() : '#fde68a';
      return <mark key={index} style={{ backgroundColor: bg }} className="rounded px-1">{renderRecursive(m[2])}</mark>;
    }
    if ((m = simple(/^\[code\]([\s\S]*?)\[\/code\]$/i)))
      return <pre key={index} className="my-3 overflow-x-auto rounded-2xl bg-[#0f2040] text-blue-50 p-3 text-xs sm:text-sm font-mono whitespace-pre-wrap">{m[1]}</pre>;
    if ((m = simple(/^\[spoiler(?:=([^\]]+))?\]([\s\S]*?)\[\/spoiler\]$/i)))
      return (
        <details key={index} className="my-3 rounded-2xl border border-[#cfe0f5] bg-[#f0f7ff]/60 px-3 py-2">
          <summary className="cursor-pointer text-sm font-black text-[#1e3a8a]">{m[1] || 'Spoiler — tap to show'}</summary>
          <div className="pt-2">{renderRecursive(m[2])}</div>
        </details>
      );
    if ((m = simple(/^\[list(?:=([^\]]+))?\]([\s\S]*?)\[\/list\]$/i))) {
      const ordered = /^(1|a|i)$/i.test((m[1] || '').trim());
      const items = m[2].split(/\[\*\]/).map((x) => x.trim()).filter(Boolean);
      const Tag = ordered ? 'ol' : 'ul';
      return (
        <Tag key={index} className={`${ordered ? 'list-decimal' : 'list-disc'} pl-6 my-2 space-y-1`}>
          {items.map((item, i) => <li key={i}>{renderRecursive(item)}</li>)}
        </Tag>
      );
    }
    if ((m = simple(/^\[table\]([\s\S]*?)\[\/table\]$/i))) {
      const inner = m[1];
      let rows: string[][] = [];
      const trs = [...inner.matchAll(/\[tr\]([\s\S]*?)\[\/tr\]/gi)];
      if (trs.length) {
        rows = trs.map((tr) => [...tr[1].matchAll(/\[t[dh]\]([\s\S]*?)\[\/t[dh]\]/gi)].map((c) => c[1].trim()));
      } else {
        rows = inner.trim().split(/\n+/).map((line) => line.split('|').map((c) => c.trim())).filter((r) => r.some(Boolean));
      }
      if (!rows.length) return <span key={index}>{renderRecursive(inner)}</span>;
      return (
        <div key={index} className="my-3 overflow-x-auto rounded-2xl border border-[#cfe0f5]">
          <table className="w-full text-sm">
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className={ri === 0 ? 'bg-[#f0f7ff] font-black text-[#1e3a8a]' : 'bg-white'}>
                  {row.map((cell, ci) => (
                    <td key={ci} className="border border-[#cfe0f5] px-3 py-2">{renderRecursive(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if ((m = simple(/^\[audio\]([\s\S]*?)\[\/audio\]$/i))) {
      const src = m[1].trim();
      if (!isSafeImageSrc(src)) return <span key={index}>[audio]</span>;
      return <audio key={index} controls preload="none" src={src} className="my-3 w-full max-w-md block" />;
    }
    if ((m = simple(/^\[video\]([\s\S]*?)\[\/video\]$/i))) {
      const src = m[1].trim();
      if (!isSafeImageSrc(src)) return <span key={index}>[video]</span>;
      return <video key={index} controls preload="metadata" src={src} className="my-3 w-full max-w-lg rounded-2xl border border-[#cfe0f5] block" />;
    }
    if ((m = simple(/^\[youtube\]([\s\S]*?)\[\/youtube\]$/i))) {
      const raw = m[1].trim();
      const idMatch = raw.match(/(?:v=|youtu\.be\/|embed\/)?([A-Za-z0-9_-]{11})/);
      if (!idMatch) return <span key={index}>{raw}</span>;
      return (
        <div key={index} className="my-4 max-w-lg rounded-3xl overflow-hidden border border-[#cfe0f5]">
          <div className="relative aspect-video w-full">
            <iframe src={`https://www.youtube.com/embed/${idMatch[1]}`} title="YouTube Video" frameBorder="0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen className="w-full h-full" />
          </div>
        </div>
      );
    }
    if ((m = simple(/^\[mention(?:=([^\]]+))?\]([\s\S]*?)\[\/mention\]$/i))) {
      const name = (m[1] || m[2]).trim();
      const label = m[2].trim() || name;
      const matched = allUsers.find((u) =>
        u.username?.toLowerCase() === name.toLowerCase() || u.name?.toLowerCase() === name.toLowerCase());
      const target = matched ? (matched.username || matched.id) : name;
      return (
        <Link key={index} to={`/profile/${encodeURIComponent(target)}`}
          className={mentionClass}>@{label.replace(/^@/, '')}</Link>
      );
    }
    if ((m = simple(/^\[topic\]([\s\S]*?)\[\/topic\]$/i))) {
      const id = m[1].trim();
      if (!/^\d+$/.test(id)) return <span key={index}>{renderRecursive(m[1])}</span>;
      return <Link key={index} to={`/forum/thread/${id}`} className={linkClass}>📝 Topic #{id}</Link>;
    }
    if ((m = simple(/^\[rainbow\]([\s\S]*?)\[\/rainbow\]$/i)))
      return (
        <span key={index} className="font-extrabold elite-name-rainbow" style={{
          backgroundImage: 'linear-gradient(90deg,#ef4444,#f59e0b,#22c55e,#2563eb,#a855f7,#ef4444)',
          WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
        }}>{renderRecursive(m[1])}</span>
      );
    if ((m = simple(/^\[glow(?:=([^\]]+))?\]([\s\S]*?)\[\/glow\]$/i))) {
      const c = m[1] && isSafeColor(m[1]) ? m[1].trim() : '#2563eb';
      return <span key={index} style={{ textShadow: `0 0 8px ${c}, 0 0 16px ${c}` }} className="font-bold">{renderRecursive(m[2])}</span>;
    }
    if ((m = simple(/^\[shadow\]([\s\S]*?)\[\/shadow\]$/i)))
      return <span key={index} style={{ textShadow: '2px 2px 4px rgba(15,32,64,0.45)' }} className="font-bold">{renderRecursive(m[1])}</span>;
    if ((m = simple(/^\[marquee\]([\s\S]*?)\[\/marquee\]$/i)))
      return (
        <div key={index} className="my-2 overflow-hidden whitespace-nowrap rounded-xl bg-[#f0f7ff] border border-[#cfe0f5] px-2 py-1.5">
          <span className="inline-block animate-marquee font-bold text-[#1e3a8a]">{renderRecursive(m[1])}</span>
        </div>
      );
    if ((m = simple(/^\[blink\]([\s\S]*?)\[\/blink\]$/i)))
      return <span key={index} className="animate-pulse font-extrabold">{renderRecursive(m[1])}</span>;
    if ((m = simple(/^\[emoji(?:=([^\]]+))?\]([\s\S]*?)\[\/emoji\]$/i))) {
      const EMOJI: Record<string, string> = {
        smile: '😊', laugh: '😂', love: '❤️', heart: '❤️', fire: '🔥', star: '⭐',
        thumbsup: '👍', clap: '👏', party: '🎉', crown: '👑', cool: '😎', sad: '😢',
        angry: '😠', wow: '😮', pray: '🙏', check: '✅', cross: '❌', gift: '🎁',
      };
      const name = (m[1] || m[2]).trim().toLowerCase();
      return <span key={index} className="text-lg align-middle">{EMOJI[name] || m[2].trim() || '😊'}</span>;
    }


    return token;
  };

  // Smiley :code: tokens — expanded to images wherever text renders
  // (shouts, forum posts, comments). Unknown/deleted codes fall back to
  // plain :code: text. useSmileys() subscribes so user-uploaded smileys
  // render once they load; the key forces a fresh lookup then.
  const { version: smileyVersion } = useSmileys();
  const SMILEY_RE = /:([a-z0-9]{2,10}):/;

  const expandSmileys = (text: string, nextKey: () => number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    const parts = text.split(/(:[a-z0-9]{2,10}:)/g);
    for (const part of parts) {
      const m = part.match(/^:([a-z0-9]{2,10}):$/);
      if (!m) {
        if (part) out.push(redactExternalLinks(part));
        continue;
      }
      const item = getSmileyByCode(m[1]);
      if (!item) {
        out.push(part);
        continue;
      }
      out.push(<SmileyImage key={nextKey()} item={item} size={20} />);
    }
    return out;
  };

  const renderRecursive = (text: string): React.ReactNode[] => {
    if (!text) return [];

    const nodes: React.ReactNode[] = [];
    let remaining = text;
    let keyCounter = 0;
    const nextKey = () => keyCounter++;

    while (remaining.length > 0) {
      const tagMatch = remaining.match(TAG_REGEX);
      const smileyMatch = remaining.match(SMILEY_RE);
      const tagIdx = tagMatch ? tagMatch.index ?? 0 : Infinity;
      const smileyIdx = smileyMatch ? smileyMatch.index ?? 0 : Infinity;
      if (tagIdx === Infinity && smileyIdx === Infinity) {
        nodes.push(...expandSmileys(remaining, nextKey));
        break;
      }

      if (smileyIdx < tagIdx) {
        if (smileyIdx > 0) nodes.push(...expandSmileys(remaining.substring(0, smileyIdx), nextKey));
        const item = getSmileyByCode(smileyMatch![1]);
        if (item) nodes.push(<SmileyImage key={nextKey()} item={item} size={20} />);
        else nodes.push(smileyMatch![0]);
        remaining = remaining.substring(smileyIdx + smileyMatch![0].length);
      } else {
        if (tagIdx > 0) nodes.push(...expandSmileys(remaining.substring(0, tagIdx), nextKey));
        nodes.push(parseMatch(tagMatch![0], nextKey()));
        remaining = remaining.substring(tagIdx + tagMatch![0].length);
      }
    }

    return nodes;
  };

  return (
    <div key={smileyVersion} className="whitespace-pre-wrap leading-relaxed select-text break-words">
      {renderRecursive(reorderReplyShoutContent(rawText || ''))}
      {/* Design A lightbox: full-size profile photo; backdrop / ✕ / Esc closes */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 bg-[#0f2040]/70 z-[300] flex items-center justify-center p-4 sm:p-6 backdrop-blur-sm"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            aria-label="Close full-size photo"
            className="absolute top-4 right-4 w-10 h-10 bg-[#f0f7ff]/80 text-slate-900 rounded-full flex items-center justify-center text-sm font-bold z-50 hover:bg-rose-500/20 hover:text-rose-600 border border-[#cfe0f5] hover:border-rose-500/30 transition-all"
          >
            ✕
          </button>
          <img
            src={lightboxSrc}
            alt="Profile picture full size"
            className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};

export default BBCodeParser;

