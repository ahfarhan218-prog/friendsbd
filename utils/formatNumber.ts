export const formatLargeNumber = (num: number | undefined | null): string => {
  if (num === undefined || num === null || isNaN(num)) return "0";
  if (num < 1000) return num.toString();

  const suffixes = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc", "No", "Dc"];
  const tier = Math.floor(Math.log10(num) / 3);
  
  if (tier === 0) return num.toString();
  
  const suffix = suffixes[tier] || "e" + (tier * 3);
  const scale = Math.pow(10, tier * 3);
  const scaled = num / scale;
  
  // Keep up to 2 decimal places, but drop trailing zeros
  return Number(scaled.toFixed(2)) + suffix;
};

// ── FIX-07: one formatter for every money / points / AP balance ──────────
// Balances are stored rounded to 2 decimals server-side (server/routes/
// ap.js), but older rows can still hold binary-float residue
// (15.700000000000001) and a raw value must never reach the screen.
// formatBalance rounds to 2 decimals and drops trailing zeros, so
// 15.7, 125.9 and 0 all render cleanly and no page formats its own way.
// Use it for EVERY ap / balance_taka / goldenCoins / points render.
export const formatBalance = (num: number | undefined | null): string => {
  if (num === undefined || num === null || typeof num !== 'number' || Number.isNaN(num)) return '0';
  return String(Number(num.toFixed(2)));
};

// AP display: exactly TWO decimals (105.89999999999999 -> "105.90").
// Display-only — the stored/server AP value is never changed here.
export const formatAp = (num: number | undefined | null): string => {
  if (num === undefined || num === null || typeof num !== 'number' || !Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
};

// ── AUDIT-B: reputation has no awarding source anywhere — nothing ever
// writes reputation_points / total_rp — so a stored 0 is "no reputation
// yet", not a measured zero. Render it as an em-dash, never "0".
export const formatReputation = (num: number | undefined | null): string => {
  if (num === undefined || num === null || typeof num !== 'number' || Number.isNaN(num) || num === 0) return '—';
  return formatBalance(num);
};
