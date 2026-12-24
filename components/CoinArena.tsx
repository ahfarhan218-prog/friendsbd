import React from 'react';

// Shared dark-arena hero for the three coin games — ported from the
// coin-games-redesign-preview artifact (index.html, `.arena` + theme
// tokens). One visual system for Golden Coin, Silver Rush and Color Ball:
// per-game dark gradients, radar rings, pulse rings, sparkles, a 112px
// ridged branded coin / rainbow ball, LIVE NOW status pill and schedule
// pill. The arena stays visible in every state (live / waiting / closed);
// closed shows the OPENS IN countdown, waiting shows the scanline.

export type ArenaGame = 'gold' | 'silver' | 'color';
export type ArenaState = 'live' | 'waiting' | 'closed';

const THEMES: Record<ArenaGame, React.CSSProperties> = {
  gold: {
    '--arena1': '#2a1a05',
    '--arena2': '#57360a',
    '--glow': 'rgba(245,158,11,.55)',
    '--accent': '#d97706',
    '--accent2': '#f59e0b',
    '--deep': '#7c2d12',
  } as React.CSSProperties,
  silver: {
    '--arena1': '#0b2233',
    '--arena2': '#16405c',
    '--glow': 'rgba(34,211,238,.5)',
    '--accent': '#0891b2',
    '--accent2': '#22d3ee',
    '--deep': '#164e63',
  } as React.CSSProperties,
  color: {
    '--arena1': '#1b1440',
    '--arena2': '#33236e',
    '--glow': 'rgba(147,51,234,.55)',
    '--accent': '#2563eb',
    '--accent2': '#9333ea',
    '--deep': '#312e81',
  } as React.CSSProperties,
};

// Ported verbatim (class names prefixed `ca-`) from the preview artifact.
const ARENA_CSS = `
.coin-arena{
  position:relative;overflow:hidden;border-radius:24px;text-align:center;color:#fff;
  width:100%;max-width:512px;min-width:0;box-sizing:border-box;
  background:
    radial-gradient(420px 260px at 50% 30%, var(--glow) 0%, transparent 62%),
    linear-gradient(180deg,var(--arena2),var(--arena1));
  padding:14px 14px;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 24px 44px -22px rgba(19,41,79,.65);
}
.coin-arena::before{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.5) 1px,transparent 1.4px);background-size:46px 46px;opacity:.16;pointer-events:none}
.ca-status-pill{position:relative;z-index:3;display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;max-width:100%;box-sizing:border-box;text-align:center;overflow-wrap:anywhere;gap:8px;font-size:11.5px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);padding:7px 13px;border-radius:999px;backdrop-filter:blur(4px)}
.ca-status-pill .ca-dot{width:8px;height:8px;border-radius:50%;background:#22c55e;animation:ca-ping 1.6s infinite}
.ca-status-pill .ca-dot.wait{background:#f59e0b}
.ca-status-pill .ca-dot.closed{background:#94a3b8;animation:none}
@keyframes ca-ping{0%{box-shadow:0 0 0 0 rgba(34,197,94,.7)}70%{box-shadow:0 0 0 7px rgba(34,197,94,0)}100%{box-shadow:0 0 0 0 rgba(34,197,94,0)}}
.ca-coin-zone{position:relative;height:148px;display:grid;place-items:center;margin-top:6px}
.ca-ring{position:absolute;border-radius:50%;border:1.5px solid rgba(255,255,255,.22)}
.ca-ring.r1{width:136px;height:136px}
.ca-ring.r2{width:168px;height:168px;border-style:dashed;opacity:.65;animation:ca-spin 26s linear infinite}
.ca-ring.r3{width:208px;height:208px;opacity:.35}
.ca-ring.r2::after{content:"";position:absolute;top:-4px;left:50%;width:8px;height:8px;border-radius:50%;background:#fff;box-shadow:0 0 12px #fff}
@keyframes ca-spin{to{transform:rotate(360deg)}}
.ca-pulse-ring{position:absolute;width:136px;height:136px;border-radius:50%;border:2px solid var(--glow);opacity:0}
.coin-arena.is-live .ca-pulse-ring{animation:ca-expand 2.2s ease-out infinite}
.coin-arena.is-live .ca-pulse-ring.p2{animation-delay:1.1s}
@keyframes ca-expand{0%{transform:scale(.82);opacity:.9}100%{transform:scale(1.45);opacity:0}}
.ca-shadow-ellipse{position:absolute;bottom:6px;width:100px;height:16px;border-radius:50%;background:radial-gradient(ellipse,rgba(0,0,0,.5),transparent 70%)}
.ca-coin{position:relative;z-index:2;width:112px;height:112px;border-radius:50%;animation:ca-floaty 3.4s ease-in-out infinite;transition:filter .4s}
@keyframes ca-floaty{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-11px) rotate(2deg)}}
.ca-coin .ca-ridges{position:absolute;inset:0;border-radius:50%}
.coin-arena[data-game="gold"] .ca-ridges{background:repeating-conic-gradient(from 0deg,#92400e 0 5deg,#fbbf24 5deg 10deg)}
.coin-arena[data-game="silver"] .ca-ridges{background:repeating-conic-gradient(from 0deg,#64748b 0 5deg,#e2e8f0 5deg 10deg)}
.ca-coin .ca-face{position:absolute;inset:7px;border-radius:50%;display:grid;place-items:center;overflow:hidden;
  box-shadow:inset 0 -14px 24px rgba(0,0,0,.22),inset 0 12px 20px rgba(255,255,255,.55)}
.coin-arena[data-game="gold"] .ca-face{background:radial-gradient(circle at 34% 28%,#fef3c7,#fbbf24 48%,#d97706 82%,#b45309)}
.coin-arena[data-game="silver"] .ca-face{background:radial-gradient(circle at 34% 28%,#ffffff,#dbe7f3 48%,#94a9c4 82%,#64748b)}
.ca-coin .ca-face::before{content:"";position:absolute;inset:9px;border-radius:50%;border:2.5px dashed rgba(255,255,255,.65)}
.ca-coin .ca-face::after{content:"";position:absolute;inset:-40%;background:linear-gradient(115deg,transparent 42%,rgba(255,255,255,.6) 50%,transparent 58%);transform:translateX(-70%);animation:ca-shine 3.8s ease-in-out infinite}
@keyframes ca-shine{0%,55%{transform:translateX(-70%)}85%,100%{transform:translateX(70%)}}
.ca-coin .ca-symbol{position:relative;z-index:1;display:grid;place-items:center;gap:2px}
.ca-coin .ca-symbol svg{width:40px;height:40px}
.ca-coin .ca-brand{font-family:inherit;font-size:10.5px;font-weight:800;letter-spacing:.3em;text-indent:.3em}
.coin-arena[data-game="gold"] .ca-brand{color:#7c2d12}
.coin-arena[data-game="silver"] .ca-brand{color:#334155}
.coin-arena[data-game="color"] .ca-brand{color:#fff}
.ca-ball .ca-brand{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:800;letter-spacing:.3em;text-indent:.3em;text-shadow:0 2px 10px rgba(0,0,0,.6)}
.ca-ball{position:relative;z-index:2;width:112px;height:112px;border-radius:50%;animation:ca-floaty 3.4s ease-in-out infinite;transition:filter .4s;
  background:conic-gradient(from 215deg,#f43f5e 0 16%,#f97316 16% 33%,#facc15 33% 50%,#22c55e 50% 66%,#0ea5e9 66% 83%,#8b5cf6 83% 100%);
  box-shadow:inset -22px -26px 44px rgba(0,0,0,.35),inset 14px 16px 30px rgba(255,255,255,.35),0 26px 40px -18px rgba(0,0,0,.55)}
.ca-ball::before{content:"";position:absolute;left:16%;top:9%;width:46%;height:30%;border-radius:50%;background:radial-gradient(ellipse,rgba(255,255,255,.95),transparent 70%);transform:rotate(-24deg)}
.ca-ball::after{content:"";position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 50% 50%,transparent 52%,rgba(0,0,0,.22) 100%)}
.ca-orbit{position:absolute;z-index:3;width:26px;height:26px;border-radius:50%;box-shadow:inset -5px -6px 10px rgba(0,0,0,.3),inset 4px 5px 8px rgba(255,255,255,.6)}
.ca-orbit.o1{background:radial-gradient(circle at 34% 28%,#fda4af,#e11d48);left:12%;top:20%;animation:ca-floaty 2.8s ease-in-out infinite}
.ca-orbit.o2{background:radial-gradient(circle at 34% 28%,#fde68a,#f59e0b);right:10%;top:34%;width:20px;height:20px;animation:ca-floaty 3.2s .4s ease-in-out infinite}
.ca-orbit.o3{background:radial-gradient(circle at 34% 28%,#a5f3fc,#0284c7);right:18%;bottom:12%;width:17px;height:17px;animation:ca-floaty 2.6s .8s ease-in-out infinite}
.ca-spark{position:absolute;z-index:3;width:15px;height:15px;background:#fff;clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%);animation:ca-twinkle 2.4s ease-in-out infinite;pointer-events:none}
@keyframes ca-twinkle{0%,100%{opacity:.15;transform:scale(.6) rotate(0)}50%{opacity:1;transform:scale(1.15) rotate(35deg)}}
.coin-arena:not(.is-live) .ca-coin,.coin-arena:not(.is-live) .ca-ball{filter:saturate(.45) brightness(.82)}
.coin-arena.is-closed .ca-coin,.coin-arena.is-closed .ca-ball{filter:saturate(.25) brightness(.68)}
.ca-scanline{position:absolute;left:8%;right:8%;height:3px;border-radius:3px;background:linear-gradient(90deg,transparent,var(--accent2),transparent);box-shadow:0 0 16px var(--glow);z-index:4;display:none}
.coin-arena.is-waiting .ca-scanline{display:block;animation:ca-scan 2.6s ease-in-out infinite}
@keyframes ca-scan{0%,100%{top:16%}50%{top:82%}}
.coin-arena h3{position:relative;z-index:3;margin:2px auto 6px;max-width:100%;padding:0 6px;box-sizing:border-box;text-align:center;white-space:normal;overflow-wrap:anywhere;text-wrap:balance;font-size:20px;font-weight:800;font-style:italic;text-transform:uppercase;letter-spacing:.01em;text-shadow:0 4px 18px rgba(0,0,0,.45)}
.coin-arena .ca-sub{position:relative;z-index:3;margin:0 auto;width:100%;max-width:min(38ch,100%);padding:0 8px;box-sizing:border-box;text-align:center;white-space:normal;overflow-wrap:anywhere;text-wrap:balance;color:rgba(255,255,255,.85);font-weight:600;font-size:12.5px;line-height:1.45}
.ca-reward-chip{position:relative;z-index:3;display:inline-flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;max-width:100%;box-sizing:border-box;text-align:center;white-space:normal;overflow-wrap:anywhere;margin-top:8px;background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:6px 12px;font-weight:800;font-size:12px}
.ca-countdown{position:relative;z-index:3;font-size:24px;font-weight:800;letter-spacing:.08em;margin-top:10px;font-variant-numeric:tabular-nums;text-shadow:0 4px 18px rgba(0,0,0,.45)}
.ca-countdown-label{position:relative;z-index:3;margin-top:14px;font-size:11.5px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;opacity:.75}
.ca-grab{position:relative;z-index:3;width:100%;margin-top:12px;border:0;border-radius:18px;padding:12px 14px;
  font-size:15.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#fff;overflow:hidden;cursor:pointer;
  background:linear-gradient(92deg,var(--accent),var(--accent2));box-shadow:0 16px 30px -12px var(--glow),inset 0 1px 0 rgba(255,255,255,.5);
  transition:transform .15s,opacity .2s}
.ca-grab::after{content:"";position:absolute;inset:0;background:linear-gradient(115deg,transparent 40%,rgba(255,255,255,.45) 50%,transparent 60%);transform:translateX(-110%);animation:ca-shine 2.6s ease-in-out infinite}
.ca-grab:active{transform:scale(.98)}
.ca-grab[disabled]{background:rgba(255,255,255,.16);color:rgba(255,255,255,.75);box-shadow:none;cursor:default}
.ca-grab[disabled]::after{display:none}
.ca-schedule-pill{display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;max-width:100%;box-sizing:border-box;text-align:center;white-space:normal;overflow-wrap:anywhere;gap:8px;background:#fff;border:1px solid #cfe0f5;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:800;color:#33507e;box-shadow:0 6px 14px -10px rgba(30,58,138,.5)}
.ca-initial-avatar{width:32px;height:32px;flex:none;border-radius:12px;display:grid;place-items:center;color:#fff;font-weight:800;font-size:16px;position:relative}
.ca-initial-avatar-dot{position:absolute;right:-2px;bottom:-2px;width:11px;height:11px;border-radius:50%;background:#22c55e;border:2.5px solid #fff}
@media(max-width:480px){.coin-arena{padding:12px 10px}.coin-arena h3{font-size:18px}.coin-arena .ca-sub{font-size:13.5px;padding:0 4px}}
@media(prefers-reduced-motion:reduce){
  .coin-arena *, .coin-arena *::before, .coin-arena *::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}
}
`;

const SPARKS: Array<[number, number, number]> = [
  [14, 18, 0],
  [82, 14, 0.5],
  [90, 52, 1],
  [8, 58, 0.8],
  [24, 84, 1.3],
  [76, 86, 0.3],
];

function HeroArt({ game }: { game: ArenaGame }) {
  const sparks = SPARKS.map(([left, top, delay], i) => (
    <span
      key={i}
      className="ca-spark"
      style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${delay}s` }}
    />
  ));
  if (game === 'color') {
    return (
      <>
        {sparks}
        <span className="ca-orbit o1" />
        <span className="ca-orbit o2" />
        <span className="ca-orbit o3" />
        <div className="ca-ball" role="img" aria-label="Rainbow color ball">
          <span className="ca-brand">FRIENDSBD</span>
        </div>
      </>
    );
  }
  const symbol =
    game === 'gold' ? (
      <svg width="62" height="62" viewBox="0 0 24 24" fill="#92400e" aria-hidden="true">
        <path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9L12 2.6z" />
      </svg>
    ) : (
      <svg width="58" height="58" viewBox="0 0 24 24" fill="#475569" aria-hidden="true">
        <path d="M20.4 14.2A8.6 8.6 0 1 1 9.8 3.6a7.2 7.2 0 1 0 10.6 10.6z" />
      </svg>
    );
  return (
    <>
      {sparks}
      <div className="ca-coin" role="img" aria-label={game === 'gold' ? 'Golden coin' : 'Silver coin'}>
        <div className="ca-ridges" />
        <div className="ca-face">
          <div className="ca-symbol">
            {symbol}
            <span className="ca-brand">FRIENDSBD</span>
          </div>
        </div>
      </div>
    </>
  );
}

export interface CoinArenaProps {
  game: ArenaGame;
  state: ArenaState;
  title: string;
  sub: string;
  /** Closed-state OPENS IN countdown (HH:MM:SS). */
  countdown?: string;
  /** Live/waiting reward line, e.g. "First grab wins +1 Coin · +10 AP". */
  rewardChip?: string;
  children?: React.ReactNode;
}

const STATUS_LABEL: Record<ArenaState, string> = {
  live: 'Live now',
  waiting: 'Waiting for drop',
  closed: 'Closed',
};

const STATUS_DOT: Record<ArenaState, string> = {
  live: '',
  waiting: 'wait',
  closed: 'closed',
};

export function CoinArena({ game, state, title, sub, countdown, rewardChip, children }: CoinArenaProps) {
  return (
    <section className={`coin-arena is-${state}`} data-game={game} data-state={state} style={THEMES[game]}>
      <style>{ARENA_CSS}</style>
      <span className="ca-status-pill">
        <span className={`ca-dot ${STATUS_DOT[state]}`} />
        <span>{STATUS_LABEL[state]}</span>
      </span>
      <div className="ca-coin-zone">
        <div className="ca-ring r3" />
        <div className="ca-ring r2" />
        <div className="ca-ring r1" />
        <div className="ca-pulse-ring" />
        <div className="ca-pulse-ring p2" />
        <div className="ca-scanline" />
        <HeroArt game={game} />
        <div className="ca-shadow-ellipse" />
      </div>
      <h3>{title}</h3>
      <p className="ca-sub">{sub}</p>
      {countdown ? (<><div className="ca-countdown-label">Opens In</div><div className="ca-countdown">{countdown}</div></>) : null}
      {rewardChip ? <span className="ca-reward-chip">{rewardChip}</span> : null}
      {children}
    </section>
  );
}

/** Schedule pill shown above the arena, as in the preview. */
export function SchedulePill({ label }: { label: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', margin: '16px 0 14px' }}>
      <span className="ca-schedule-pill">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        <span>{label}</span>
      </span>
    </div>
  );
}

// ---------- grabber-list avatars (preview style) ----------
// The preview renders grabbers with gradient initial avatars, not photos.
// Live lists read real per-browser localStorage logs — the names/times stay
// real; only the avatar rendering changes (no <img>).

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#ec4899,#be185d)',
  'linear-gradient(135deg,#0ea5e9,#2563eb)',
  'linear-gradient(135deg,#14b8a6,#0f766e)',
  'linear-gradient(135deg,#f97316,#c2410c)',
  'linear-gradient(135deg,#22c55e,#15803d)',
  'linear-gradient(135deg,#6366f1,#4338ca)',
  'linear-gradient(135deg,#a855f7,#7e22ce)',
  'linear-gradient(135deg,#f59e0b,#b45309)',
];

export function avatarGradient(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

export function InitialAvatar({ name, className = '' }: { name: string; className?: string }) {
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      className={`ca-initial-avatar ${className}`}
      style={{ background: avatarGradient(name || '?') }}
      aria-hidden="true"
    >
      {initial}
      <span className="ca-initial-avatar-dot" />
    </div>
  );
}

export default CoinArena;
