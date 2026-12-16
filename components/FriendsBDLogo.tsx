import React, { useId } from 'react';

interface Props {
  size?: number;
  className?: string;
}

// FriendsBD "Two Friends" logo (Option B, 2026-12-16): sky-blue + gold
// friend figures with a gold heart on a navy/blue gradient tile
// (#172f6e -> #1e3a8a -> #2563eb -> #0ea5e9). Same geometry as the
// public/logo.svg master and the PNG icon set (scripts/generate-logo.py),
// so the in-app logo, favicon, PWA icon and push icon all match.
// Gradient/clip ids are per-instance (useId) \u2014 the logo renders several
// times on one page (sidebar + Home header) and duplicate SVG ids would
// make later instances reuse the first one's defs.
const FriendsBDLogo: React.FC<Props> = ({ size = 48, className = '' }) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tileId = `fbd-tile-${uid}`;
  const clipId = `fbd-clip-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="FriendsBD logo"
    >
      <defs>
        <linearGradient id={tileId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#172f6e" />
          <stop offset="0.38" stopColor="#1e3a8a" />
          <stop offset="0.75" stopColor="#2563eb" />
          <stop offset="1" stopColor="#0ea5e9" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect width="512" height="512" rx="112" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect width="512" height="512" fill={`url(#${tileId})`} />
        <circle cx="435" cy="0" r="154" fill="#ffffff" opacity="0.09" />
        <circle cx="5" cy="497" r="148" fill="#ffffff" opacity="0.06" />
        {/* bodies: sky friend + gold friend */}
        <path d="M92 448 L92 410 A94 110 0 0 1 280 410 L280 448 Z" fill="#38bdf8" stroke="#ffffff" strokeWidth="9" />
        <path d="M232 448 L232 410 A94 110 0 0 1 420 410 L420 448 Z" fill="#f59e0b" stroke="#ffffff" strokeWidth="9" />
        {/* heads */}
        <circle cx="186" cy="222" r="56" fill="#7dd3fc" stroke="#ffffff" strokeWidth="9" />
        <circle cx="326" cy="222" r="56" fill="#fcd34d" stroke="#ffffff" strokeWidth="9" />
        {/* faces */}
        <circle cx="166" cy="217" r="6.5" fill="#1e3a8a" />
        <circle cx="206" cy="217" r="6.5" fill="#1e3a8a" />
        <circle cx="306" cy="217" r="6.5" fill="#1e3a8a" />
        <circle cx="346" cy="217" r="6.5" fill="#1e3a8a" />
        <path d="M170 233 Q186 247 202 233" fill="none" stroke="#1e3a8a" strokeWidth="7" strokeLinecap="round" />
        <path d="M310 233 Q326 247 342 233" fill="none" stroke="#1e3a8a" strokeWidth="7" strokeLinecap="round" />
        {/* gold heart */}
        <path
          d="M256 170 C250 154 208 132 208 102 C208 82 222 70 238 70 C248 70 254 76 256 84 C258 76 264 70 274 70 C290 70 304 82 304 102 C304 132 262 154 256 170 Z"
          fill="#fbbf24"
          stroke="#ffffff"
          strokeWidth="9"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
};

export default FriendsBDLogo;
