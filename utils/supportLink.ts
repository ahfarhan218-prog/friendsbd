// Support link-up (2026-12-26): one builder for every internal
// /support deep link so category/subject/message prefill stays
// consistent. Prefill only fills the form — it never auto-sends.
export type SupportCategory = 'Account' | 'Reward' | 'Payment' | 'Game' | 'Report' | 'Other';

export interface SupportLinkOptions {
  tab?: 'faq' | 'new' | 'mine';
  category?: SupportCategory;
  subject?: string;
  message?: string;
  ticket?: string;
}

export function supportUrl(opts: SupportLinkOptions = {}): string {
  const q = new URLSearchParams();
  q.set('tab', opts.tab || 'new');
  if (opts.category) q.set('category', opts.category);
  if (opts.subject) q.set('subject', opts.subject.slice(0, 120));
  if (opts.message) q.set('message', opts.message.slice(0, 2000));
  if (opts.ticket) q.set('ticket', opts.ticket);
  return `/support?${q.toString()}`;
}
