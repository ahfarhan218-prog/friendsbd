// Verified tick mark (2026-12-13): Blue Tick / Gold Tick shown next to
// a member's name. The type comes from the server-computed
// `verifiedTick` field (read-time expiry) — the client never invents it.
import React from 'react';

export type VerifiedTickType = 'blue' | 'gold' | null | undefined;

export const VerifiedTick: React.FC<{ tick?: VerifiedTickType; size?: number }> = ({ tick, size = 16 }) => {
  if (tick !== 'blue' && tick !== 'gold') return null;
  const gold = tick === 'gold';
  const label = gold ? 'Gold Verified' : 'Blue Verified';
  return (
    <span
      title={label}
      aria-label={label}
      data-testid={`verified-tick-${tick}`}
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 20 20" fill="currentColor" className={gold ? 'text-amber-500' : 'text-blue-600'} aria-hidden="true">
        <path
          fillRule="evenodd"
          d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
          clipRule="evenodd"
        />
      </svg>
    </span>
  );
};

export default VerifiedTick;
