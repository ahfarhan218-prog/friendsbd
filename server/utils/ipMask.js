// ── IP masking (fake-ID detection, 2026-12-09) ───────────────────────
// Admins see full IPs; moderators see masked IPs. Nothing in the
// linked-accounts endpoint returns a raw IP to anyone.
//   IPv4  1.2.3.4            → 1.***.***.4
//   IPv6  2001:db8:85a3::8a2e:370:7334 → 2001:***:***:***:***:***:***:7334
//   (first + last group kept, middle groups masked)
// IPv4-mapped IPv6 (::ffff:1.2.3.4) is treated as its IPv4 address.
function maskIp(ip) {
  if (!ip || typeof ip !== 'string') return '';
  let s = ip.trim();
  // Strip a zone id (fe80::1%eth0) — never part of the address.
  const pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct);
  // IPv4-mapped IPv6: ::ffff:1.2.3.4 → 1.2.3.4
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) s = mapped[1];
  // IPv4: 1.2.3.4 → 1.***.***.4
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return `${v4[1]}.***.***.${v4[4]}`;
  // IPv6: keep first + last group, mask the middle. Compressed '::'
  // expands to empty segments when split — those count as middle groups.
  if (s.includes(':')) {
    const parts = s.split(':');
    if (parts.length < 3) return '***';
    const middle = parts.slice(1, -1).map(() => '***');
    return [parts[0], ...middle, parts[parts.length - 1]].join(':');
  }
  return '***';
}

// Full IP for admins, masked IP for everyone else (moderators).
function ipForRole(ip, isAdmin) {
  if (!ip || typeof ip !== 'string') return '';
  return isAdmin ? ip : maskIp(ip);
}

module.exports = { maskIp, ipForRole };
