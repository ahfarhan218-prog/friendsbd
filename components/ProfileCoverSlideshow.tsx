import React, { useEffect, useMemo, useState } from 'react';

// Template-match (2026-12-07): the 3-slide cover slideshow from the
// profile-preview template — auto-advance 3.5s, dots + "📷 n / N"
// counter, Back / Share / Change Cover buttons, 230px desktop / 180px
// mobile, dark gradient shade. The bundled public/covers/ illustrations
// are the same default cover photos for Male, Female and Other profiles
// (the admin profile's default slideshow); a member's own cover photo,
// when set, is preserved as slide 1 ahead of those defaults. Gender is
// shown through the animated accent overlay, strip and chip, not by
// giving one gender a photo cover and another only a gradient.
// Auto-advance pauses under prefers-reduced-motion.
//
// Elite Tools (Phase 2: IDENTITY): when coverType is 'video' and the
// cover URL is a video, slide 1 renders as a muted looping <video>
// (autoplay off under prefers-reduced-motion — the first frame shows
// instead). Non-Elite profiles never get here: the server only stores
// coverType 'video' for active Elite, and hasAnimatedCover() gates the
// render on live Elite status too.
import { isVideoCoverUrl } from './EliteIdentity';
import { profileGenderTheme } from '../utils/defaultAvatar';

export const DEFAULT_COVERS = [
  '/covers/cover-dhaka.webp',
  '/covers/cover-tea.webp',
  '/covers/cover-river.webp',
];

interface Props {
  coverPhoto?: string | null;
  gender?: string | null;
  coverType?: string | null;
  isElite?: boolean;
  isOwner?: boolean;
  coverUploading?: boolean;
  shareCopied?: boolean;
  onBack?: () => void;
  onShare?: () => void;
  onChangeCover?: () => void;
}

export const ProfileCoverSlideshow: React.FC<Props> = ({
  coverPhoto, gender, coverType, isElite, isOwner, coverUploading, shareCopied, onBack, onShare, onChangeCover,
}) => {
  const isVideo = coverType === 'video' && !!isElite && isVideoCoverUrl(coverPhoto);
  const hasCustomCover = !!coverPhoto;
  const slides = useMemo(
    () => (coverPhoto ? [coverPhoto, ...DEFAULT_COVERS] : [...DEFAULT_COVERS]),
    [coverPhoto],
  );
  const [index, setIndex] = useState(0);
  useEffect(() => { setIndex(0); }, [coverPhoto]);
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
  const genderTheme = profileGenderTheme(gender);

  const sparkles = [8, 18, 30, 44, 57, 68, 79, 90];
  return (
    <div className="relative h-[180px] overflow-hidden shadow-lg sm:h-[230px]" style={{ background: genderTheme.coverGradient }}>
      <style>{`
        @keyframes fbd-cover-shift { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }
        @keyframes fbd-cover-sparkle { 0%,100%{opacity:.15;transform:translateY(8px) scale(.7)} 50%{opacity:.95;transform:translateY(-14px) scale(1.15)} }
        @keyframes fbd-cover-symbol { 0%,100%{transform:translateY(0) scale(1)} 50%{transform:translateY(-10px) scale(1.06)} }
        @keyframes fbd-cover-kenburns { 0%{transform:scale(1)} 100%{transform:scale(1.08)} }
        .fbd-cover-animated { background-size:220% 220%; animation:fbd-cover-shift 9s ease-in-out infinite; }
        .fbd-cover-sparkle { animation:fbd-cover-sparkle 3.2s ease-in-out infinite; }
        .fbd-cover-symbol { animation:fbd-cover-symbol 5s ease-in-out infinite; }
        .fbd-cover-slide-active { animation:fbd-cover-kenburns 3.5s ease-out forwards; }
        @media (prefers-reduced-motion: reduce) {
          .fbd-cover-animated,.fbd-cover-sparkle,.fbd-cover-symbol,.fbd-cover-slide-active { animation:none !important; }
        }
      `}</style>
      {/* Animated gender base for Male/Female/Other alike. The same
          bundled default cover photos render above it for every gender;
          a custom cover stays first when the member has set one. */}
      <div className="fbd-cover-animated absolute inset-0 pointer-events-none" style={{ background: genderTheme.coverGradient }} aria-hidden="true" />
      {slides.map((src, i) => {
        // Slide 1 is the member's own cover: a <video> when it is an
        // Elite animated cover, an <img> otherwise.
        if (i === 0 && isVideo && coverPhoto) {
          return (
            <video
              key={`${src}-${i}`}
              src={src}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity ${i === safeIndex && !reducedMotion ? 'fbd-cover-slide-active' : ''}`}
              style={{ opacity: safeIndex === 0 ? 1 : 0, transitionDuration: '0.9s' }}
              autoPlay={!reducedMotion}
              muted
              loop
              playsInline
            />
          );
        }
        return (
          <img
            key={`${src}-${i}`}
            src={src}
            alt={i === 0 && hasCustomCover ? 'Cover photo' : `Default cover photo ${(hasCustomCover ? i : i + 1)}`}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity ${i === safeIndex && !reducedMotion ? 'fbd-cover-slide-active' : ''}`}
            style={{ opacity: i === safeIndex ? 1 : 0, transitionDuration: '0.9s' }}
            onError={(e) => { const el = e.currentTarget; if (!el.src.endsWith(DEFAULT_COVERS[0])) el.src = DEFAULT_COVERS[0]; else el.style.display = 'none'; }}
          />
        );
      })}
      {/* Gender accent/animation parity over the shared default photos
          and over custom/Elite covers alike. */}
      <div className="fbd-cover-animated absolute inset-0 pointer-events-none" style={{ background: genderTheme.coverGradient, opacity: hasCustomCover ? 0.18 : 0.28 }} aria-hidden="true" />
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        {sparkles.map((left, i) => (
          <span key={left} className="fbd-cover-sparkle absolute text-white" style={{ left: `${left}%`, top: `${18 + (i % 4) * 16}%`, fontSize: 12 + (i % 3) * 7, animationDelay: `${i * 0.35}s`, textShadow: `0 0 12px ${genderTheme.accent}` }}>✦</span>
        ))}
      </div>
      {!hasCustomCover && (
        <div className="fbd-cover-symbol absolute inset-0 flex items-center justify-center text-[120px] font-black text-white/20 select-none pointer-events-none" aria-hidden="true">{genderTheme.symbol}</div>
      )}
      {/* Gender identity stays visible over custom/Elite covers. */}
      <div className="absolute inset-x-0 bottom-0 h-2 pointer-events-none" style={{ background: genderTheme.coverGradient }} />
      <div className="absolute bottom-4 left-4 z-10 rounded-full px-3 py-1 text-xs font-black text-white shadow-lg pointer-events-none" style={{ background: genderTheme.accent }}>
        {genderTheme.symbol} {genderTheme.label}
      </div>
      {/* dark gradient shade (template) */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent pointer-events-none" />
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
        <button onClick={onBack} className="px-3 py-2 rounded-xl bg-slate-950/55 text-white text-sm font-bold border border-white/50 shadow-lg backdrop-blur hover:bg-slate-950/70 transition-all">← Back</button>
        <button onClick={onShare} className="px-3 py-2 rounded-xl bg-slate-950/55 text-white text-sm font-bold border border-white/50 shadow-lg backdrop-blur hover:bg-slate-950/70 transition-all">{shareCopied ? '✓ Copied!' : '🔗 Share'}</button>
      </div>
      {isOwner && (
        <button onClick={onChangeCover} disabled={coverUploading}
          className="absolute top-16 right-4 px-3 py-2 rounded-xl bg-slate-950/55 text-white text-sm font-bold border border-white/50 shadow-lg backdrop-blur hover:bg-slate-950/70 transition-all disabled:opacity-50">
          {coverUploading ? 'Uploading…' : '🖼️ Change Cover'}
        </button>
      )}
      {/* dots + counter (template) */}
      {slides.length > 0 && (<div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
        {slides.map((_, i) => (
          <button key={i} aria-label={`Cover ${i + 1}`} onClick={() => setIndex(i)}
            className={`h-2 rounded-full transition-all ${i === safeIndex ? 'w-[22px] bg-white' : 'w-2 bg-white/50 hover:bg-white/70'}`} />
        ))}
        <span className="ml-1 rounded-full bg-slate-950/55 px-2 py-0.5 text-xs font-bold text-white shadow">📷 {safeIndex + 1} / {slides.length}</span>
      </div>)}
    </div>
  );
};

export default ProfileCoverSlideshow;
