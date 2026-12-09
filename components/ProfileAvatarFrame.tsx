import React from 'react';

// Template-match (2026-12-07): the golden avatar frame from the
// profile-preview template — a conic-gradient gold ring around the
// avatar. The frame id comes from the member's equipped cosmetics
// (activeCosmetics.frame): the points shop (server/routes/shop.js:
// frame_gold / frame_neon / frame_royal) or the RP shop
// (server/routes/rp.js: frame-golden / frame-sapphire / frame-emerald).
// Unknown frame ids fall back to the template gold ring; 'none' or a
// missing frame means no ring at all (the avatar renders unchanged).
const GOLD_RING = 'conic-gradient(from 120deg, #f59e0b, #fde68a, #d97706, #fbbf24, #f59e0b)';
const FRAME_RINGS: Record<string, string> = {
  gold: GOLD_RING,
  neon: 'conic-gradient(from 120deg, #22d3ee, #a5f3fc, #0891b2, #67e8f9, #22d3ee)',
  royal: 'conic-gradient(from 120deg, #7c3aed, #c4b5fd, #4c1d95, #a78bfa, #7c3aed)',
  sapphire: 'conic-gradient(from 120deg, #2563eb, #bfdbfe, #1e40af, #60a5fa, #2563eb)',
  emerald: 'conic-gradient(from 120deg, #059669, #a7f3d0, #065f46, #34d399, #059669)',
  // Phase 3 (Elite economy): the Elite-only shop frames. The ring key is
  // matched by substring against the frame id (frame_elite_crown etc.).
  crown: 'conic-gradient(from 120deg, #fbbf24, #fff7d6, #b45309, #fde68a, #fbbf24)',
  phoenix: 'conic-gradient(from 120deg, #f97316, #fca5a5, #dc2626, #fdba74, #f97316)',
  diamond: 'conic-gradient(from 120deg, #e0f2fe, #ffffff, #38bdf8, #bae6fd, #e0f2fe)',
};

export function frameRingStyle(frame?: string | null): string | null {
  if (!frame || frame === 'none') return null;
  const f = String(frame).toLowerCase();
  for (const key of Object.keys(FRAME_RINGS)) {
    if (f.includes(key)) return FRAME_RINGS[key];
  }
  return GOLD_RING;
}

export const ProfileAvatarFrame: React.FC<{ frame?: string | null; children: React.ReactNode }> = ({ frame, children }) => {
  const ring = frameRingStyle(frame);
  if (!ring) return <>{children}</>;
  return (
    <div className="inline-block rounded-[20px] p-[3px]" style={{ background: ring }}>
      {children}
    </div>
  );
};

export default ProfileAvatarFrame;
