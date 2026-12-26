// Avatar with the fixed gender default (2026-12-26 user rule).
//
// A member without a photo — or whose stored URL is dead / an old
// random picsum placeholder — shows ONE fixed default avatar:
// Male, Female, or neutral for Other/unknown. No random picture,
// no name-hash initials colour, so every profile looks consistent.
// Real uploaded photos render as-is; if one fails to load the
// gender default takes its place (never a broken-image icon).
import React, { useEffect, useState } from 'react';
import { avatarSrc, defaultAvatarUrl, isPlaceholderAvatar } from '../utils/defaultAvatar';

interface AvatarProps {
  src?: string | null;
  /** Real-photo fallback (e.g. avatarThumb) tried before gender default. */
  fallbackSrc?: string | null;
  name?: string | null;
  /** Stored gender value; picks the fixed Male/Female/neutral default. */
  gender?: string | null;
  className?: string;
  /** Kept for call-site compatibility; default avatar is an image now. */
  textClassName?: string;
  alt?: string;
  style?: React.CSSProperties;
}

const Avatar: React.FC<AvatarProps> = ({
  src,
  fallbackSrc,
  name,
  gender,
  className = '',
  alt,
  style,
}) => {
  const resolved = isPlaceholderAvatar(src) && !isPlaceholderAvatar(fallbackSrc) ? String(fallbackSrc) : avatarSrc(src, gender);
  const [current, setCurrent] = useState(resolved);
  useEffect(() => {
    setCurrent(isPlaceholderAvatar(src) && !isPlaceholderAvatar(fallbackSrc) ? String(fallbackSrc) : avatarSrc(src, gender));
  }, [src, fallbackSrc, gender]);

  return (
    <img
      src={current}
      alt={alt || name || ''}
      className={className}
      style={style}
      loading="lazy"
      decoding="async"
      onError={() => {
        // Real photo first: try the thumbnail before the gender
        // default, so a transient ImgBB load failure does not turn
        // an uploaded profile into the silhouette.
        if (fallbackSrc && !isPlaceholderAvatar(fallbackSrc) && current !== fallbackSrc) {
          setCurrent(String(fallbackSrc));
          return;
        }
        const fallback = defaultAvatarUrl(gender);
        if (current !== fallback) setCurrent(fallback);
      }}
    />
  );
};

export default Avatar;
