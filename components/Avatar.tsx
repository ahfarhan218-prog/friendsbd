// Avatar with the fixed gender default (2026-12-26 user rule).
//
// A member without a photo — or whose stored URL is dead / an old
// random picsum placeholder — shows ONE fixed default avatar:
// Male, Female, or neutral for Other/unknown. No random picture,
// no name-hash initials colour, so every profile looks consistent.
// Real uploaded photos render as-is; if one fails to load the
// gender default takes its place (never a broken-image icon).
import React, { useEffect, useState } from 'react';
import { defaultAvatarUrl, isPlaceholderAvatar } from '../utils/defaultAvatar';

interface AvatarProps {
  src?: string | null;
  /** Real-photo fallback (e.g. avatarThumb) tried before gender default. */
  fallbackSrc?: string | null;
  /** Extra real-photo candidates tried in order before gender default. */
  fallbackSrcs?: Array<string | null | undefined>;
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
  fallbackSrcs,
  name,
  gender,
  className = '',
  alt,
  style,
}) => {
  // Candidate chain: main photo, thumbnail, then any extra real
  // photos (e.g. session avatar when the server copy is a dead URL).
  // Gender default only after every real candidate fails / none exist.
  const candidates = [src, fallbackSrc, ...(fallbackSrcs || [])]
    .filter((v): v is string => !isPlaceholderAvatar(v))
    .map(String)
    .filter((v, i, a) => a.indexOf(v) === i);
  const candidateKey = candidates.join('|');
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [candidateKey, gender]);
  const current = candidates[idx] || defaultAvatarUrl(gender);

  return (
    <img
      src={current}
      alt={alt || name || ''}
      className={className}
      style={style}
      loading="lazy"
      decoding="async"
      onError={() => {
        // Walk every real-photo candidate before the gender default,
        // so one dead server URL cannot silhouette an uploaded profile
        // while another copy (thumbnail/session) still loads.
        if (idx < candidates.length) setIdx(idx + 1);
      }}
    />
  );
};

export default Avatar;
