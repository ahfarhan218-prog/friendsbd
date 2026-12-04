// FIX-22 (P3): Avatar with a clean initials fallback.
//
// Many avatar URLs in the database are dead: profile photos uploaded to
// the Render backend live on its ephemeral disk (`POST /upload` writes to
// `server/uploads/`), so the file is gone after the next redeploy/restart
// and the stored URL 404s — e.g. the admin's avatar
// `/uploads/image-1789592883578-323981470.jpg` is a 404 today. (Durable
// storage — imgbb/S3/Cloudinary — is the real fix for uploads; until
// then no avatar may ever render as a broken-image icon.)
//
// `Avatar` renders the image when it loads and a navy/blue initials tile
// when the URL is missing, empty, or fails to load. Same `className` in
// both branches, so layout never shifts. Used on Home, Profile,
// UserProfile, Friends, Leaderboard, ShoutCard, PostCard and the Admin
// Panel shouts list. Live TV keeps its own text-logo fallback from
// PR #33 (ui-avatars URL via `channelLogo` + onError).
import React, { useEffect, useState } from 'react';

// Light-blue identity palette (bg #f0f7ff, primary #2563eb, navy #1e3a8a).
const PALETTE = [
  'bg-[#2563eb]',
  'bg-[#1e3a8a]',
  'bg-indigo-600',
  'bg-sky-600',
  'bg-cyan-700',
  'bg-blue-500',
  'bg-violet-600',
];

function initialsFor(name?: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function colorFor(name?: string | null): string {
  const s = name || '?';
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

interface AvatarProps {
  src?: string | null;
  name?: string | null;
  className?: string;
  /** Text size of the initials (defaults to text-sm). Pass e.g. text-2xl for large avatars. */
  textClassName?: string;
  alt?: string;
  style?: React.CSSProperties;
}

const Avatar: React.FC<AvatarProps> = ({
  src,
  name,
  className = '',
  textClassName = 'text-sm',
  alt,
  style,
}) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  // Empty src renders a broken-image icon and onError does not fire
  // reliably for it — treat it as missing up front.
  if (!src || failed) {
    return (
      <div
        className={`${className} ${colorFor(name)} flex items-center justify-center font-black text-white shrink-0 select-none`}
        style={style}
        role="img"
        aria-label={alt || name || 'avatar'}
      >
        <span className={textClassName}>{initialsFor(name)}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt || name || ''}
      className={className}
      style={style}
      onError={() => setFailed(true)}
    />
  );
};

export default Avatar;
