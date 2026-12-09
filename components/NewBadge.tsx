import React from 'react';
import { isNewAccount } from '../utils/isNewAccount';

// Fake-ID detection (2026-12-09): "NEW" badge for accounts created within
// the last 7 days. Renders nothing for older accounts (or a missing /
// unparsable createdAt), so call sites can drop it next to any username
// without their own date check.
const NewBadge: React.FC<{
  createdAt?: number | string | Date | null;
  className?: string;
}> = ({ createdAt, className = '' }) => {
  if (!isNewAccount(createdAt)) return null;
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black tracking-wide bg-emerald-500 text-white shrink-0 ${className}`}
      title="Joined in the last 7 days"
    >
      NEW
    </span>
  );
};

export default NewBadge;
