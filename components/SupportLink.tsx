import React from 'react';
import { Link } from 'react-router-dom';
import { supportUrl, SupportLinkOptions } from '../utils/supportLink';

// Small secondary Support link used in error/closed/payment states.
// Prefills the ticket form; the member still checks and taps Send.
export const SupportLink: React.FC<{
  label?: string;
  className?: string;
} & SupportLinkOptions> = ({ label = '🎧 Support', className = '', ...opts }) => (
  <Link
    to={supportUrl(opts)}
    className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-full border border-[#bfdbfe] bg-[#eff6ff] px-3.5 py-1.5 text-[13px] font-black text-[#2563eb] transition hover:bg-[#dbeafe] active:scale-95 ${className}`}
  >
    {label}
  </Link>
);

export default SupportLink;
