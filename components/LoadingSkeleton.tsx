import React from 'react';

// Zero-flash fix (2026-12-23): counts that have not loaded yet render
// this pulsing placeholder instead of a misleading 0. A real 0 is
// shown only after the load completes.
export const NumberSkeleton: React.FC<{ className?: string; label?: string }> = ({ className = 'h-4 w-8', label = 'Loading' }) => (
  <span
    role="status"
    aria-label={label}
    data-loading-skeleton="true"
    className={`inline-block animate-pulse rounded-md bg-slate-300/70 align-middle ${className}`}
  />
);

export default NumberSkeleton;
