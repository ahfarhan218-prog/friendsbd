import React, { useEffect, useMemo, useState } from 'react';

// Template-match (2026-12-07): the 3-slide cover slideshow from the
// profile-preview template — auto-advance 3.5s, dots + "📷 n / N"
// counter, Back / Share / Change Cover buttons, 230px desktop / 180px
// mobile, dark gradient shade. Default slides are the template's three
// illustrations (public/covers/, copied from the preview — never
// hotlinked from the artifact); the member's own cover photo, when set,
// becomes slide 1. Auto-advance pauses under prefers-reduced-motion.
export const DEFAULT_COVERS = [
  '/covers/cover-dhaka.webp',
  '/covers/cover-tea.webp',
  '/covers/cover-river.webp',
];

interface Props {
  coverPhoto?: string | null;
  isOwner?: boolean;
  coverUploading?: boolean;
  shareCopied?: boolean;
  onBack?: () => void;
  onShare?: () => void;
  onChangeCover?: () => void;
}

export const ProfileCoverSlideshow: React.FC<Props> = ({
  coverPhoto, isOwner, coverUploading, shareCopied, onBack, onShare, onChangeCover,
}) => {
  const slides = useMemo(
    () => (coverPhoto ? [coverPhoto, ...DEFAULT_COVERS] : DEFAULT_COVERS),
    [coverPhoto],
  );
  const [index, setIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    try {
      setReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch { /* jsdom / old browsers: keep auto-advance */ }
  }, []);
  useEffect(() => {
    if (reducedMotion || slides.length <= 1) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % slides.length), 3500);
    return () => clearInterval(t);
  }, [reducedMotion, slides.length]);
  const safeIndex = Math.min(index, slides.length - 1);

  return (
    <div className="relative overflow-hidden h-[180px] sm:h-[230px]">
      {slides.map((src, i) => (
        <img
          key={`${src}-${i}`}
          src={src}
          alt={i === 0 && coverPhoto ? 'Cover photo' : `Cover photo ${i + 1}`}
          className="absolute inset-0 h-full w-full object-cover transition-opacity"
          style={{ opacity: i === safeIndex ? 1 : 0, transitionDuration: '0.9s' }}
        />
      ))}
      {/* dark gradient shade (template) */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent pointer-events-none" />
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
        <button onClick={onBack} className="px-3 py-2 rounded-xl bg-white/20 backdrop-blur text-white text-sm font-bold border border-white/30 hover:bg-white/30 transition-all">← Back</button>
        <button onClick={onShare} className="px-3 py-2 rounded-xl bg-white/20 backdrop-blur text-white text-sm font-bold border border-white/30 hover:bg-white/30 transition-all">{shareCopied ? '✓ Copied!' : '🔗 Share'}</button>
      </div>
      {isOwner && (
        <button onClick={onChangeCover} disabled={coverUploading}
          className="absolute top-16 right-4 px-3 py-2 rounded-xl bg-white/20 backdrop-blur text-white text-sm font-bold border border-white/30 hover:bg-white/30 transition-all disabled:opacity-50">
          {coverUploading ? 'Uploading…' : '🖼️ Change Cover'}
        </button>
      )}
      {/* dots + counter (template) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
        {slides.map((_, i) => (
          <button key={i} aria-label={`Cover ${i + 1}`} onClick={() => setIndex(i)}
            className={`h-2 rounded-full transition-all ${i === safeIndex ? 'w-[22px] bg-white' : 'w-2 bg-white/50 hover:bg-white/70'}`} />
        ))}
        <span className="ml-1 text-xs font-bold text-white/90">📷 {safeIndex + 1} / {slides.length}</span>
      </div>
    </div>
  );
};

export default ProfileCoverSlideshow;
