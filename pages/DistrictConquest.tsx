// District Conquest BD — weekly 64-district territory game (frontend only).
// Server is the single source of truth: GET /district-conquest/state drives
// everything; every action POSTs then refetches state. Map polygons come from
// shared/districtConquest.json and are drawn on Canvas 2D (Path2D), not SVG.
// Mobile-first: map is the first screen, district actions open as a bottom
// sheet, all tap targets >= 44px, no horizontal overflow at 360-430px.
import { BBCodeParser } from '../components/BBCodeParser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE, getAuthHeaders } from '../services/mongoService';
import { GameClosedPage } from '../components/GameClosedCard';
// @ts-ignore - JSON module; Vite resolves it, tsconfig has no resolveJsonModule yet
import mapData from '../shared/districtConquest.json';

const NAVY = '#1e3a8a';
const BLUE = '#2563eb';
const BG = '#f0f7ff';
const BORDER = '#cfe0f5';
const GOLD = '#d97706';

type Any = any;

const GEO: Any[] = ((mapData as Any)?.districts || []) as Any[];
const GEO_BY_ID: Record<string, Any> = Object.fromEntries(GEO.map((d) => [d.id, d]));
const DIVISIONS = Array.from(new Set(GEO.map((d) => d.division).filter(Boolean))).sort();

// World projection: x = lon * cos(lat~23.7deg), y = -lat. Bounds from data.
const COS_LAT = 0.915;
let MIN_X = Infinity, MAX_X = -Infinity, MIN_Y = Infinity, MAX_Y = -Infinity;
for (const d of GEO) for (const ring of d.polygons || []) for (const p of ring) {
  const x = p[0] * COS_LAT, y = -p[1];
  if (x < MIN_X) MIN_X = x; if (x > MAX_X) MAX_X = x;
  if (y < MIN_Y) MIN_Y = y; if (y > MAX_Y) MAX_Y = y;
}
const WORLD_W = Math.max(0.001, MAX_X - MIN_X);
const WORLD_H = Math.max(0.001, MAX_Y - MIN_Y);
const toWorld = (lon: number, lat: number): [number, number] => [lon * COS_LAT - MIN_X, -lat - MIN_Y];

// Prebuilt Path2D per district in world coords + bbox for hatching.
const PATHS: Record<string, { path: Path2D; bbox: [number, number, number, number]; c: [number, number] }> = {};
if (typeof Path2D !== 'undefined') {
  for (const d of GEO) {
    const path = new Path2D();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const ring of d.polygons || []) {
      ring.forEach((p: number[], i: number) => {
        const [x, y] = toWorld(p[0], p[1]);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
      });
      path.closePath();
    }
    const c = d.centroid ? toWorld(d.centroid[0], d.centroid[1]) : [(x0 + x1) / 2, (y0 + y1) / 2] as [number, number];
    PATHS[d.id] = { path, bbox: [x0, y0, x1, y1], c };
  }
}

const PALETTE = ['#2563eb', '#dc2626', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#65a30d',
  '#ea580c', '#4f46e5', '#0d9488', '#b91c1c', '#9333ea', '#c026d3', '#0284c7', '#16a34a',
  '#ca8a04', '#e11d48', '#2563eb', '#15803d', '#a16207', '#6d28d9', '#be185d', '#0369a1'];
function ownerColor(ownerId: Any): string {
  if (!ownerId) return '#e3eefc';
  const s = String(ownerId);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}
const INCOME_HR: Record<number, number> = { 1: 12, 2: 6, 3: 3 };
const fmt = (n: Any) => (n === null || n === undefined || isNaN(Number(n)) ? '0' : Number(n).toLocaleString('en-US'));
// Exact Jela Points with fraction (income adds +0.05/min on Tier 3, so an
// integer-only balance looks frozen for 20 minutes). 70 -> "70", 70.5 -> "70.5"
const fmtPts = (milli: Any) => {
  const v = Math.round(Number(milli) || 0) / 1000;
  return fmt(parseFloat(v.toFixed(2)));
};
function timeLeft(until: Any, now: number): string {
  if (!until) return '';
  const ms = new Date(until).getTime() - now;
  if (isNaN(ms)) return '';
  if (ms <= 0) return 'expired';
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600),
    m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}
const whenText = (at: Any) => {
  if (!at) return '';
  const d = new Date(at);
  return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
// Income settles on polls/actions, so one minute can contain several
// tiny District income ledger rows. Group consecutive same-minute
// income rows for display only; server ledger/balance are unchanged
// and the grouped total is the exact sum of those rows.
const recentPointRows = (ledger: Any[]) => {
  const rows: Any[] = [];
  for (const entry of Array.isArray(ledger) ? ledger : []) {
    const last = rows[rows.length - 1];
    const sameIncomeMinute = last && entry?.reason === 'District income' && last.reason === 'District income'
      && Math.floor(Number(entry.at) / 60000) === Math.floor(Number(last.at) / 60000);
    if (sameIncomeMinute) last.changeMilli += Number(entry.changeMilli) || 0;
    else rows.push({ ...entry });
    if (rows.length >= 6 && !sameIncomeMinute) break;
  }
  return rows.slice(0, 6);
};

function beep(kind: 'win' | 'tap' | 'error') {
  try {
    const AC = (window as Any).AudioContext || (window as Any).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const notes = kind === 'win' ? [523, 659, 784] : kind === 'error' ? [196] : [440];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.08, ctx.currentTime + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.09 + 0.16);
      o.connect(g); g.connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.09); o.stop(ctx.currentTime + i * 0.09 + 0.18);
    });
    setTimeout(() => ctx.close?.(), 700);
  } catch { /* sound is optional */ }
}

const CSS = `
.dc-root{background:radial-gradient(720px 340px at 88% -60px,rgba(245,158,11,.20),transparent 62%),radial-gradient(820px 420px at -10% 0,rgba(37,99,235,.18),transparent 58%),linear-gradient(180deg,#eaf3ff 0,${BG} 340px);min-height:100dvh;width:100%;max-width:100%;overflow-x:hidden;box-sizing:border-box;
  font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0f2a5c;padding:10px 10px 96px}
.dc-root *{box-sizing:border-box;min-width:0}
.dc-wrap{max-width:1240px;margin:0 auto;width:100%}
.dc-card{background:linear-gradient(180deg,#fff,#fbfdff);border:1px solid ${BORDER};border-radius:18px;padding:16px;box-shadow:0 10px 28px rgba(30,58,138,.09),0 2px 6px rgba(30,58,138,.05)}
.dc-btn{min-height:44px;padding:10px 16px;border-radius:12px;border:1px solid ${BLUE};background:linear-gradient(135deg,#3b82f6,${BLUE} 55%,${NAVY});color:#fff;box-shadow:0 6px 16px rgba(37,99,235,.28);transition:transform .15s,box-shadow .15s,opacity .15s;
  font-weight:700;font-size:15px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;touch-action:manipulation;
  flex:0 0 auto;white-space:nowrap;line-height:1.2}
.dc-header{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.dc-title{margin:0;font-size:21px;color:${NAVY};flex:1 1 auto;line-height:1.2}
.dc-header-actions{display:flex;gap:8px;flex:0 0 auto}
.dc-mapcontrols{display:flex;gap:8px;align-items:stretch;margin-bottom:2px}
.dc-searchbox{flex:1 1 auto;position:relative;min-width:0}
.dc-layerselect{flex:0 0 168px;width:168px}
.dc-btn:disabled{opacity:.45;cursor:not-allowed}
.dc-btn:active{transform:translateY(1px) scale(.99)}
.dc-btn-ghost{background:#fff;color:${NAVY};border-color:${BORDER};box-shadow:0 4px 12px rgba(30,58,138,.08)}
.dc-quiz-option{background:#fff!important;color:${NAVY}!important;-webkit-text-fill-color:${NAVY};opacity:1!important}
.dc-quiz-option:disabled{opacity:1!important;cursor:wait}
.dc-quiz-option-selected{background:linear-gradient(135deg,#3b82f6,${BLUE} 55%,${NAVY})!important;color:#fff!important;-webkit-text-fill-color:#fff;border-color:${NAVY}!important}
.dc-quiz-option-correct{background:linear-gradient(135deg,#10b981,#059669)!important;color:#fff!important;-webkit-text-fill-color:#fff;border-color:#047857!important}
.dc-quiz-option-wrong{background:linear-gradient(135deg,#ef4444,#dc2626)!important;color:#fff!important;-webkit-text-fill-color:#fff;border-color:#991b1b!important}
.dc-quiz-feedback{margin:12px 0 0;padding:12px 14px;border-radius:14px;font-weight:900;text-align:center;font-size:17px}
.dc-quiz-feedback-ok{background:#ecfdf5;color:#065f46;border:1px solid #6ee7b7}
.dc-quiz-feedback-bad{background:#fef2f2;color:#991b1b;border:1px solid #fca5a5}
.dc-btn-gold{background:linear-gradient(135deg,#fbbf24,${GOLD} 55%,#d97706);border-color:#d97706;box-shadow:0 6px 16px rgba(245,158,11,.35)}
.dc-btn-red{background:linear-gradient(135deg,#ef4444,#dc2626 60%,#991b1b);border-color:#991b1b;box-shadow:0 6px 16px rgba(220,38,38,.28)}
.dc-chip{min-height:44px;padding:8px 12px;border-radius:999px;background:#fff;border:1px solid ${BORDER};
  display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:600;white-space:nowrap;flex:0 0 auto;line-height:1.2;box-shadow:0 3px 10px rgba(30,58,138,.07)}
.dc-tab{min-height:48px;padding:10px 18px;border-radius:999px;border:1px solid ${BORDER};background:#fff;color:${NAVY};
  font-weight:700;font-size:15px;cursor:pointer;flex:0 0 auto;white-space:nowrap;line-height:1.2;touch-action:manipulation}
.dc-tab{box-shadow:0 4px 12px rgba(30,58,138,.08);transition:transform .15s,box-shadow .15s}
.dc-tab:active{transform:scale(.98)}
.dc-tab-on{background:linear-gradient(135deg,#3b82f6,${BLUE} 45%,${NAVY});color:#fff;border-color:${NAVY};box-shadow:0 8px 20px rgba(37,99,235,.35)}
.dc-scrollrow{display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;padding:4px 2px 8px;-webkit-overflow-scrolling:touch;scrollbar-width:none;max-width:100%}
.dc-scrollrow::-webkit-scrollbar{display:none}
.dc-input{min-height:48px;width:100%;padding:10px 12px;border:1.5px solid ${BORDER};border-radius:14px;font-size:16px;background:#fff;color:#0f2a5c;box-shadow:inset 0 1px 3px rgba(30,58,138,.05)}
.dc-input:focus{outline:3px solid rgba(37,99,235,.22);border-color:${BLUE}}
.dc-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.dc-mapbox{position:relative;border:2px solid rgba(37,99,235,.35);border-radius:20px;overflow:hidden;background:linear-gradient(180deg,#e3f0ff,#cfe5fd);box-shadow:0 18px 44px rgba(30,58,138,.22),0 0 0 4px rgba(37,99,235,.07),0 0 34px rgba(245,158,11,.14);animation:dcFadeUp .45s ease-out}
.dc-mapbox canvas{display:block;width:100%;height:min(58dvh,560px);min-height:340px;touch-action:none;cursor:grab}
.dc-zoom{position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:6px;z-index:5}
.dc-zoom button{min-width:44px;min-height:44px;padding:6px 10px;border-radius:10px;border:1px solid ${BORDER};
  background:rgba(255,255,255,.96);color:${NAVY};font-weight:800;font-size:14px;cursor:pointer;touch-action:manipulation;box-shadow:0 5px 14px rgba(30,58,138,.18)}
.dc-banner{border-radius:16px;padding:11px 14px;box-shadow:0 8px 20px rgba(30,58,138,.10);font-weight:700;font-size:14px;margin:0 0 8px;overflow-wrap:anywhere;line-height:1.35}
.dc-banner-flex{display:flex;align-items:center;gap:10px}
.dc-banner-flex>.dc-banner-text{flex:1 1 auto;min-width:0}
.dc-banner-flex>.dc-btn{flex:0 0 auto}
.dc-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #e6effa}
.dc-row:last-child{border-bottom:none}
.dc-avatar{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:0 0 auto;background:#dbeafe;
  display:inline-flex;align-items:center;justify-content:center;font-weight:800;color:${NAVY};overflow:hidden}
.dc-champ{border:3px solid #f59e0b;box-shadow:0 0 0 2px #fde68a}
.dc-bar{height:10px;border-radius:999px;background:#e3eefc;overflow:hidden}
.dc-bar>div{height:100%;background:${BLUE};border-radius:999px;transition:width .3s}
.dc-modal{position:fixed;inset:0;background:rgba(15,42,92,.58);backdrop-filter:blur(3px);z-index:90;display:flex;align-items:flex-end;justify-content:center}
.dc-sheet{background:linear-gradient(180deg,#fff,#f4f9ff);width:100%;max-width:520px;border-radius:22px 22px 0 0;border-top:4px solid ${GOLD};box-shadow:0 -14px 44px rgba(15,42,92,.35);animation:dcSheetUp .3s ease-out;padding:20px 18px calc(18px + env(safe-area-inset-bottom));
  max-height:88dvh;overflow-y:auto}
.dc-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom));z-index:120;
  background:${NAVY};color:#fff;padding:12px 18px;border-radius:12px;font-weight:700;font-size:15px;max-width:92vw;
  text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.25);overflow-wrap:anywhere}
.dc-attack{position:absolute;left:50%;top:14px;transform:translateX(-50%);z-index:6;background:${NAVY};color:#fff;
  font-weight:800;padding:10px 18px;border-radius:999px;font-size:15px;white-space:nowrap;max-width:94%;overflow:hidden;text-overflow:ellipsis}
@keyframes dcPop{0%{transform:translateX(-50%) scale(.8);opacity:0}60%{transform:translateX(-50%) scale(1.06)}100%{transform:translateX(-50%) scale(1);opacity:1}}
.dc-attack{animation:dcPop .35s ease-out}
.dc-table{width:100%;border-collapse:collapse;font-size:15px}
.dc-table td,.dc-table th{padding:9px 6px;border-bottom:1px solid #e6effa;text-align:left;overflow-wrap:anywhere}

/* Attractive demo look: hero, stat cards, treasure, legend, podium */
@keyframes dcFadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes dcSheetUp{from{opacity:.4;transform:translateY(22px)}to{opacity:1;transform:none}}
@keyframes dcShine{0%{transform:translateX(-130%) skewX(-18deg)}100%{transform:translateX(240%) skewX(-18deg)}}
.dc-hero{position:relative;overflow:hidden;border-radius:22px;padding:18px;margin-bottom:10px;color:#fff;
  background:radial-gradient(420px 200px at 92% -40px,rgba(251,191,36,.55),transparent 62%),radial-gradient(520px 260px at -8% 115%,rgba(56,189,248,.45),transparent 60%),linear-gradient(128deg,#172554 0,${NAVY} 42%,${BLUE} 100%);
  box-shadow:0 18px 42px rgba(30,58,138,.34),inset 0 1px 0 rgba(255,255,255,.25);animation:dcFadeUp .4s ease-out}
.dc-hero::after{content:'';position:absolute;right:-44px;top:-64px;width:190px;height:190px;border-radius:50%;
  border:26px solid rgba(255,255,255,.09);pointer-events:none}
.dc-hero-main{position:relative;z-index:1;display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap}
.dc-hero-text{flex:1 1 260px;min-width:0}
.dc-eyebrow{font-size:11px;font-weight:900;letter-spacing:.16em;color:#fcd34d;text-transform:uppercase;margin-bottom:4px}
.dc-hero .dc-title{color:#fff;font-size:30px;font-weight:900;letter-spacing:-.02em;text-shadow:0 2px 14px rgba(0,0,0,.28)}
.dc-hero-sub{margin:5px 0 0;color:#dbeafe;font-size:14px;line-height:1.4;max-width:560px}
.dc-hero-pills{display:flex;gap:7px;flex-wrap:wrap;margin-top:11px}
.dc-hero-pill{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:6px 11px;border-radius:999px;
  background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.28);color:#fff;font-size:13px;font-weight:800;max-width:100%;overflow-wrap:anywhere;backdrop-filter:blur(4px)}
.dc-hero-pill-gold{background:linear-gradient(135deg,#fbbf24,#d97706);border-color:rgba(255,255,255,.35);color:#fff7e0}
.dc-hero .dc-header-actions{position:relative;z-index:1}
.dc-hero-btn{background:rgba(255,255,255,.14)!important;color:#fff!important;border-color:rgba(255,255,255,.38)!important;backdrop-filter:blur(4px);box-shadow:none}
.dc-stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px;margin:0 0 10px;animation:dcFadeUp .45s ease-out}
.dc-stat{border-radius:16px;padding:11px 12px;border:1px solid ${BORDER};background:#fff;box-shadow:0 8px 20px rgba(30,58,138,.09);min-width:0}
.dc-stat-icon{font-size:19px;line-height:1}
.dc-stat-value{font-size:19px;font-weight:900;color:${NAVY};line-height:1.2;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dc-stat-label{font-size:10.5px;font-weight:900;letter-spacing:.09em;text-transform:uppercase;color:#64748b;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dc-stat-gold{background:linear-gradient(145deg,#fffbeb,#fef3c7);border-color:#fcd34d}
.dc-stat-green{background:linear-gradient(145deg,#ecfdf5,#d1fae5);border-color:#6ee7b7}
.dc-stat-blue{background:linear-gradient(145deg,#eff6ff,#dbeafe);border-color:#93c5fd}
.dc-stat-violet{background:linear-gradient(145deg,#f5f3ff,#ede9fe);border-color:#c4b5fd}
.dc-stat-orange{background:linear-gradient(145deg,#fff7ed,#ffedd5);border-color:#fdba74}
.dc-stat-navy{background:linear-gradient(145deg,${NAVY},${BLUE});border-color:${NAVY}}
.dc-stat-navy .dc-stat-value{color:#fff}.dc-stat-navy .dc-stat-label{color:#bfdbfe}
.dc-treasure{position:relative;overflow:hidden;background:linear-gradient(120deg,#fef3c7,#fde68a 48%,#fbbf24);color:#78350f;border:1.5px solid #f59e0b}
.dc-treasure::after{content:'';position:absolute;top:0;bottom:0;width:42%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.5),transparent);animation:dcShine 3.2s ease-in-out infinite;pointer-events:none}
.dc-legend{position:absolute;left:8px;bottom:8px;z-index:5;background:rgba(255,255,255,.94);border:1px solid ${BORDER};border-radius:12px;
  padding:7px 11px;font-size:12px;font-weight:700;color:${NAVY};max-width:72%;box-shadow:0 6px 18px rgba(30,58,138,.16);backdrop-filter:blur(4px);line-height:1.35}
.dc-panel{border-top:4px solid ${BLUE}}
.dc-feature-card{position:relative;overflow:hidden}
.dc-feature-card::before{content:'';position:absolute;inset:0 0 auto;height:4px;background:linear-gradient(90deg,${BLUE},#38bdf8,${GOLD})}
.dc-race-first{background:linear-gradient(90deg,#fffbeb,transparent);border-radius:12px;padding-left:8px;padding-right:8px}
.dc-podium{display:grid;grid-template-columns:1fr 1.14fr 1fr;gap:9px;align-items:end;margin:6px 0 16px}
.dc-podium-card{text-align:center;border-radius:18px;padding:14px 8px 12px;border:1px solid ${BORDER};background:linear-gradient(180deg,#fff,#eff6ff);
  box-shadow:0 10px 24px rgba(30,58,138,.10);min-width:0}
.dc-podium-1{padding-top:20px;padding-bottom:18px;background:linear-gradient(180deg,#fffbeb,#fef3c7);border:2px solid #f59e0b;box-shadow:0 14px 32px rgba(245,158,11,.28)}
.dc-podium-medal{font-size:26px;line-height:1.1}
.dc-podium-name{font-weight:900;color:${NAVY};overflow-wrap:anywhere;line-height:1.25;margin-top:6px}
.dc-podium-score{font-size:20px;font-weight:900;color:${BLUE};margin-top:3px}
.dc-podium-meta{font-size:12px;color:#64748b;font-weight:700}
.dc-statecard{text-align:center;color:#fff;border:none;background:radial-gradient(420px 200px at 90% -40px,rgba(251,191,36,.5),transparent 62%),linear-gradient(128deg,#172554,${NAVY} 45%,${BLUE});
  box-shadow:0 18px 42px rgba(30,58,138,.32)}
.dc-statecard h2{color:#fff!important;font-size:27px}
@media (min-width:861px){
  .dc-root{padding:16px 16px 48px}
  .dc-grid{grid-template-columns:minmax(0,1.65fr) minmax(300px,1fr);align-items:start}
  .dc-mapbox canvas{height:min(72dvh,720px)}
  .dc-modal{align-items:center}
  .dc-sheet{border-radius:18px}
  .dc-toast{bottom:28px}
}
@media (max-width:860px){
  /* Compact phone header: title row, then Sound/Refresh as a full 2-col grid
     so their text can never be squeezed or clipped. Stat chips/tabs/divisions
     keep natural width (flex:0 0 auto) and scroll sideways instead of
     shrinking; the next chip peeking in is the scroll affordance. */
  .dc-root{padding:8px 8px 96px}
  .dc-header{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;margin-bottom:4px}
  .dc-title{font-size:19px}
  .dc-header-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%}
  .dc-header-actions .dc-btn{width:100%;padding:8px 10px;font-size:14px}
  .dc-scrollrow{gap:6px;padding:2px 2px 6px}
  .dc-chip{min-height:40px;padding:6px 11px;font-size:13px}
  button.dc-chip{min-height:44px}
  .dc-tab{min-height:44px;padding:8px 14px;font-size:14px}
  .dc-banner{padding:8px 10px;margin-bottom:6px;font-size:13.5px}
  .dc-banner-flex .dc-btn{min-height:44px;padding:8px 14px}
  .dc-input{min-height:44px;padding:8px 10px}
  .dc-layerselect{flex-basis:142px;width:142px}
  /* District detail = bottom sheet above the app bottom nav, one-handed. */
  .dc-panel{position:fixed;left:8px;right:8px;bottom:calc(72px + env(safe-area-inset-bottom));z-index:70;
    max-height:54dvh;overflow-y:auto;border-radius:18px;box-shadow:0 10px 36px rgba(15,42,92,.35);padding-bottom:calc(14px + env(safe-area-inset-bottom))}
  .dc-panel-empty{display:none}
  .dc-mapbox canvas{height:min(56dvh,520px)}
  .dc-hero{padding:14px;border-radius:19px;margin-bottom:8px}
  .dc-hero .dc-title{font-size:24px}
  .dc-hero-sub{font-size:13px}
  .dc-hero .dc-header-actions{margin-top:11px}
  .dc-stats{display:flex;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;padding:2px 2px 8px;margin-bottom:4px;-webkit-overflow-scrolling:touch}
  .dc-stats::-webkit-scrollbar{display:none}
  .dc-stat{flex:0 0 31%;min-width:106px;padding:9px 10px}
  .dc-stat-value{font-size:17px}
  .dc-legend{max-width:64%;font-size:11px}
  .dc-podium{gap:6px}
  .dc-podium-card{padding:11px 5px 10px;border-radius:15px}
  .dc-podium-1{padding-top:16px;padding-bottom:14px}
  .dc-podium-name{font-size:13px}
  .dc-podium-score{font-size:17px}
}
@media (prefers-reduced-motion:reduce){.dc-attack,.dc-hero,.dc-stats,.dc-mapbox,.dc-sheet,.dc-treasure::after{animation:none}.dc-bar>div,.dc-btn,.dc-tab{transition:none}}
`;

function Avatar({ src, name, champ, size }: Any) {
  const [bad, setBad] = useState(false);
  const st: Any = size ? { width: size, height: size } : undefined;
  if (src && !bad) return <img className={`dc-avatar${champ ? ' dc-champ' : ''}`} style={st} src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />;
  return <span className={`dc-avatar${champ ? ' dc-champ' : ''}`} style={st}>{String(name || '?').trim().charAt(0).toUpperCase() || '?'}</span>;
}

/* ---------------- Canvas map: tap select, drag pan, pinch/wheel zoom ---------------- */
const DistrictMap = React.memo(function DistrictMap({ districts, me, selectedId, division, layer, attackFx, onSelect }: Any) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef({ k: 100, x: 0, y: 0, fit: 100, fitted: false, moved: false });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Any>(null);
  const [, setTick] = useState(0);
  const stateRef = useRef<Any>({});
  stateRef.current = { districts, me, selectedId, division, layer, attackFx };

  const byId = useMemo(() => Object.fromEntries((districts || []).map((d: Any) => [d.id, d])), [districts]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(50, Math.round(rect.width)), H = Math.max(50, Math.round(rect.height));
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const v = viewRef.current;
    v.fit = Math.min(W / WORLD_W, H / WORLD_H) * 0.98;
    if (!v.fitted || !v.moved) {
      v.k = v.fit; v.x = (W - WORLD_W * v.k) / 2; v.y = (H - WORLD_H * v.k) / 2; v.fitted = true;
    }
    const { districts: ds, me: my, selectedId: sel, division: div, layer: lay, attackFx: fx } = stateRef.current;
    const map: Record<string, Any> = Object.fromEntries((ds || []).map((d: Any) => [d.id, d]));
    const selD = sel ? map[sel] : null;
    const neighbors = new Set<string>(selD?.neighbors || GEO_BY_ID[sel]?.neighbors || []);
    const now = Date.now();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#dcebfb'; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);

    for (const g of GEO) {
      const d = map[g.id] || g;
      const rec = PATHS[g.id];
      if (!rec) continue;
      const dim = div && g.division !== div;
      ctx.globalAlpha = dim ? 0.25 : 1;
      let fill = '#e3eefc';
      if (lay === 'tiers') fill = g.tier === 1 ? '#f59e0b' : g.tier === 2 ? '#60a5fa' : '#bfdbfe';
      else if (lay === 'defence') {
        const shieldOn = d.shield && new Date(d.shield.expiresAt).getTime() > now;
        if (shieldOn && d.lockLevel > 0) fill = '#14b8a6';
        else if (shieldOn) fill = '#22d3ee';
        else if (d.lockLevel > 0) fill = ['#c4b5fd', '#a78bfa', '#7c3aed'][Math.min(2, d.lockLevel - 1)];
        else fill = d.ownerId ? '#93c5fd' : '#e3eefc';
      } else fill = d.ownerId ? ownerColor(d.ownerId) : '#e3eefc';
      ctx.fillStyle = fill;
      ctx.fill(rec.path);
      // Shield hatch
      if (d.shield && new Date(d.shield.expiresAt).getTime() > now && !dim) {
        ctx.save(); ctx.clip(rec.path);
        ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.6 / v.k;
        const [x0, y0, x1, y1] = rec.bbox, step = 9 / v.k;
        ctx.beginPath();
        for (let x = x0 - (y1 - y0); x < x1; x += step) { ctx.moveTo(x, y1); ctx.lineTo(x + (y1 - y0), y0); }
        ctx.stroke(); ctx.restore();
      }
      const mine = my && d.ownerId && String(d.ownerId) === String(my.id);
      ctx.strokeStyle = mine ? NAVY : 'rgba(30,58,138,.55)';
      ctx.lineWidth = (mine ? 2 : 1) / v.k;
      ctx.setLineDash([]);
      ctx.stroke(rec.path);
      ctx.globalAlpha = 1;
    }
    // Neighbours of selected: gold dashed; selected: thick navy outline
    for (const g of GEO) {
      const rec = PATHS[g.id];
      if (!rec) continue;
      if (neighbors.has(g.id)) {
        ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.6 / v.k; ctx.setLineDash([6 / v.k, 4 / v.k]);
        ctx.stroke(rec.path); ctx.setLineDash([]);
      }
      if (g.id === sel) {
        ctx.strokeStyle = NAVY; ctx.lineWidth = 3.4 / v.k; ctx.stroke(rec.path);
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 / v.k; ctx.stroke(rec.path);
      }
    }
    // Attack flash on the district
    if (fx && PATHS[fx.districtId]) {
      const rec = PATHS[fx.districtId];
      const age = now - fx.at;
      const t = reducedMotion() ? 0.5 : Math.min(1, age / 1500);
      ctx.globalAlpha = 0.55 * (1 - t);
      ctx.fillStyle = '#facc15'; ctx.fill(rec.path);
      ctx.globalAlpha = 1;
      if (!reducedMotion()) {
        ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3 / v.k;
        ctx.beginPath(); ctx.arc(rec.c[0], rec.c[1], (8 + t * 46) / v.k, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // Screen-space markers + labels
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const showNames = v.k > v.fit * 1.7;
    for (const g of GEO) {
      const d = map[g.id] || g;
      const rec = PATHS[g.id];
      if (!rec) continue;
      if (div && g.division !== div) continue;
      const sx = rec.c[0] * v.k + v.x, sy = rec.c[1] * v.k + v.y;
      if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (g.tier === 1) {
        ctx.font = 'bold 15px system-ui'; ctx.fillStyle = '#92400e';
        ctx.fillText('★', sx, sy - 9);
      }
      const badges: { t: string; bg: string }[] = [];
      if (d.shield && new Date(d.shield.expiresAt).getTime() > now) badges.push({ t: '🛡', bg: '#0891b2' });
      if (d.lockLevel > 0) badges.push({ t: `L${d.lockLevel}`, bg: '#7c3aed' });
      if (d.revengeProtectedUntil && new Date(d.revengeProtectedUntil).getTime() > now) badges.push({ t: '🔥', bg: '#ea580c' });
      if (d.myRevengeExpiresAt && new Date(d.myRevengeExpiresAt).getTime() > now) badges.push({ t: '!', bg: '#dc2626' });
      if (d.treasure) badges.push({ t: '◆', bg: GOLD });
      if (d.siege) badges.push({ t: '⚔', bg: '#b91c1c' });
      badges.slice(0, 3).forEach((b, i) => {
        const bx = sx + (i - (Math.min(3, badges.length) - 1) / 2) * 22, by = sy + (g.tier === 1 ? 8 : 0);
        ctx.beginPath(); ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fillStyle = b.bg; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 9px system-ui';
        ctx.fillText(b.t, bx, by + 0.5);
      });
      if (showNames || g.id === sel || neighbors.has(g.id)) {
        ctx.font = `${g.id === sel ? '800' : '600'} 11px system-ui`;
        ctx.fillStyle = NAVY;
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 3;
        const ly = sy + (badges.length ? 24 : g.tier === 1 ? 12 : 2);
        ctx.strokeText(g.name, sx, ly); ctx.fillText(g.name, sx, ly);
      }
    }
  }, []);

  useEffect(() => { draw(); }, [draw, districts, me, selectedId, division, layer, attackFx]);
  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);
  // Animate attack pulse
  useEffect(() => {
    if (!attackFx || reducedMotion()) return;
    let raf = 0;
    const loop = () => { draw(); if (Date.now() - attackFx.at < 1600) raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [attackFx, draw]);

  const zoomAt = (cx: number, cy: number, factor: number) => {
    const v = viewRef.current;
    const k2 = Math.min(v.fit * 9, Math.max(v.fit * 0.7, v.k * factor));
    const s = k2 / v.k;
    v.x = cx - (cx - v.x) * s; v.y = cy - (cy - v.y) * s; v.k = k2; v.moved = true;
    draw();
  };
  const centerOn = (id: string, mult: number) => {
    const canvas = canvasRef.current, rec = PATHS[id];
    if (!canvas || !rec) return;
    const rect = canvas.getBoundingClientRect(), v = viewRef.current;
    v.k = Math.min(v.fit * 9, v.fit * mult);
    v.x = rect.width / 2 - rec.c[0] * v.k; v.y = rect.height / 2 - rec.c[1] * v.k; v.moved = true;
    draw();
  };
  // Expose zoom-to-district for search select
  useEffect(() => { (window as Any).__dcZoomTo = (id: string) => centerOn(id, 3.4); }, []);
  const dhaka = GEO.find((g) => g.id === 'dhaka') || GEO.find((g) => /dhaka/i.test(g.name));

  const localPos = (e: Any) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hitTest = (px: number, py: number): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const v = viewRef.current;
    // Inverse-transform the tap into world coords, then isPointInPath on the
    // world-space Path2D (identity transform) — exact at any zoom/pan.
    const wx = (px - v.x) / v.k, wy = (py - v.y) / v.k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let hit: string | null = null;
    for (const g of GEO) {
      const rec = PATHS[g.id];
      if (rec && ctx.isPointInPath(rec.path, wx, wy)) hit = g.id; // last (smallest enclave) wins
    }
    draw();
    return hit;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = localPos(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 1) gesture.current = { start: p, last: p, t: Date.now(), moved: 0, pinch: 0 };
    else if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      gesture.current = { pinch: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, moved: 99, t: Date.now() };
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = localPos(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current, v = viewRef.current;
    if (!g) return;
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (g.pinch > 0) zoomAt(mid.x, mid.y, dist / g.pinch);
      v.x += mid.x - g.mid.x; v.y += mid.y - g.mid.y; v.moved = true;
      g.pinch = dist; g.mid = mid; g.moved = 99;
      draw();
    } else if (pointers.current.size === 1 && g.last) {
      const dx = p.x - g.last.x, dy = p.y - g.last.y;
      g.moved += Math.abs(dx) + Math.abs(dy);
      if (g.moved > 6) { v.x += dx; v.y += dy; v.moved = true; draw(); }
      g.last = p;
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = localPos(e);
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      if (g && g.moved <= 6 && Date.now() - g.t < 500) {
        const id = hitTest(p.x, p.y);
        if (id) onSelect(id);
      }
      gesture.current = null;
    }
  };
  // Non-passive wheel listener so zooming the map does not scroll the page.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.18 : 1 / 1.18);
    };
    canvas.addEventListener('wheel', handler, { passive: false });
    return () => canvas.removeEventListener('wheel', handler);
  }, [draw]);
  const fullMap = () => { viewRef.current.moved = false; viewRef.current.fitted = false; draw(); setTick((t) => t + 1); };

  return (
    <div className="dc-mapbox">
      <canvas ref={canvasRef} aria-label="Bangladesh district map. Tap a district to select it."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
      {attackFx && Date.now() - attackFx.at < 2600 && <div className="dc-attack">{attackFx.label}</div>}
      <div className="dc-zoom">
        <button type="button" aria-label="Zoom in" onClick={() => { const r = canvasRef.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.35); }}>＋</button>
        <button type="button" aria-label="Zoom out" onClick={() => { const r = canvasRef.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.35); }}>－</button>
        {dhaka && <button type="button" onClick={() => centerOn(dhaka.id, 3.4)}>Dhaka</button>}
        <button type="button" onClick={fullMap}>Full map</button>
      </div>
      <div className="dc-legend">
        ★ Tier 1 · 🛡 Shield · L1–L3 Lock · ! Revenge · ◆ Treasure
        {selectedId && byId[selectedId] ? <> · <b>{byId[selectedId].name}</b> selected</> : ' · Tap a district'}
      </div>
    </div>
  );
});

/* ---------------- Main page ---------------- */
export default function DistrictConquest() {
  const [state, setState] = useState<Any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [division, setDivision] = useState('');
  const [search, setSearch] = useState('');
  const [layer, setLayer] = useState('owners');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<Any>(null);
  const [attackFx, setAttackFx] = useState<Any>(null);
  const [now, setNow] = useState(Date.now());
  const [serverOffset, setServerOffset] = useState(0);
  const [sound, setSound] = useState(() => { try { return localStorage.getItem('dc_sound') === '1'; } catch { return false; } });
  const toastTimer = useRef<Any>(null);
  const fetchInFlightRef = useRef<Promise<Any> | null>(null);
  const stateSeqRef = useRef(0);
  const busyRef = useRef('');

  const showToast = useCallback((msg: string) => {
    if (!msg) return;
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4200);
  }, []);

  const fetchState = useCallback((silent = false): Promise<Any> => {
    // One state request at a time: the 30s poll, manual refresh and
    // post-action reconcile used to race each other through the same
    // server CAS document and could also overwrite newer answer state.
    if (fetchInFlightRef.current) return fetchInFlightRef.current;
    const seq = stateSeqRef.current;
    if (!silent) setLoading(true);
    const run = (async () => {
      const controller = new AbortController();
      // Render free tier cold start alone can take ~14s; the old 15s
      // abort killed normal slow loads and leaked Chrome's raw
      // abort message as the page error.
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const res = await fetch(`${API_BASE}/district-conquest/state`, { headers: getAuthHeaders(), signal: controller.signal });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `Could not load the game (${res.status}).`);
        if (Number.isFinite(data?.serverNow)) setServerOffset(data.serverNow - Date.now());
        // A POST that returned fresh state while this GET was in flight
        // wins; never roll the quiz back to the pre-answer question.
        if (seq === stateSeqRef.current) { setState(data); setError(''); }
        return data;
      } catch (e: Any) {
        if (!silent) {
          setError(e?.name === 'AbortError'
            ? 'The game server took too long to respond (it may be waking up). Please tap Retry.'
            : (e?.message || 'Could not load District Conquest. Check your connection and retry.'));
        }
        return null;
      } finally { clearTimeout(timer); if (!silent) setLoading(false); }
    })();
    fetchInFlightRef.current = run;
    void run.finally(() => { if (fetchInFlightRef.current === run) fetchInFlightRef.current = null; });
    return run;
  }, []);

  useEffect(() => { fetchState(); }, [fetchState]);
  useEffect(() => {
    // Full state is the expensive request: poll once a minute, never
    // while the tab is hidden, and refresh once when it returns.
    // Own actions/quiz answers return fresh state or a patch directly.
    const t = setInterval(() => { if (!document.hidden) fetchState(true); }, 60000);
    const onVisible = () => { if (!document.hidden) fetchState(true); };
    document.addEventListener('visibilitychange', onVisible);
    // Page-level countdowns only need a coarse clock. The quiz owns a
    // fast local clock, so the map/page no longer re-renders (and the
    // canvas no longer redraws) every second.
    const tick = setInterval(() => setNow(Date.now()), 15000);
    return () => { clearInterval(t); clearInterval(tick); document.removeEventListener('visibilitychange', onVisible); };
  }, [fetchState]);
  useEffect(() => { try { localStorage.setItem('dc_sound', sound ? '1' : '0'); } catch { /* ignore */ } }, [sound]);

  const post = useCallback(async (path: string, body: Any = {}, opts: Any = {}) => {
    const busyKey = opts.busyKey || path;
    busyRef.current = busyKey;
    setBusy(busyKey);
    const controller = new AbortController();
    // 45s, not 15s: a sleeping/slow Render backend must not have a
    // normal answer aborted client-side (the answer may still land
    // server-side, leaving the UI stale on the old question).
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 45000);
    try {
      const res = await fetch(`${API_BASE}/district-conquest${path}`, {
        method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(body), signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        showToast(data?.error || `Action failed (${res.status}).`);
        if (sound) beep('error');
        // Reconcile in the background; never keep the caller (quiz
        // "Checking your answer…") blocked on a second state fetch.
        void fetchState(true);
        return null;
      }
      if (Number.isFinite(data?.state?.serverNow)) setServerOffset(data.state.serverNow - Date.now());
      if (Number.isFinite(data?.patch?.serverNow)) setServerOffset(data.patch.serverNow - Date.now());
      if (data?.patch) {
        stateSeqRef.current += 1;
        setState((prev: Any) => prev ? {
          ...prev,
          serverNow: data.patch.serverNow,
          quiz: data.patch.quiz,
          missions: data.patch.missions || prev.missions,
          me: { ...prev.me, ...(data.patch.me || {}) },
        } : prev);
        setError('');
      }
      if (data?.state) {
        stateSeqRef.current += 1;
        setState((prev: Any) => ({
          ...data.state,
          me: {
            ...data.state.me,
            canManage: prev?.me?.canManage ?? data.state.me?.canManage,
            isAdmin: prev?.me?.isAdmin ?? data.state.me?.isAdmin,
          },
        }));
        setError('');
      }
      if (data?.message && !opts.quiet) showToast(data.message);
      else if (opts.success) showToast(opts.success);
      if (opts.fx) {
        setAttackFx({ ...opts.fx, at: Date.now() });
        if (sound) beep('win');
        setTimeout(() => setAttackFx(null), 2800);
      } else if (sound && opts.beep) beep('tap');
      // Quiz start/answer return a lightweight patch in the same
      // response, so no second request is needed before feedback/next.
      if (!data?.state && !data?.patch) void fetchState(true);
      return data;
    } catch {
      // The request may still have landed server-side. Reconcile state
      // in the background so a landed answer advances the quiz instead
      // of leaving the old question on screen for a duplicate retry
      // (the server's exact-question guard prevents double scoring).
      showToast('Network error. Checking the latest game state — retry if your answer did not move on.');
      void fetchState(true);
      return null;
    } finally {
      clearTimeout(timer);
      if (busyRef.current === busyKey) { busyRef.current = ''; setBusy(''); }
    }
  }, [fetchState, showToast, sound]);

  const me = state?.me || {};
  const districts: Any[] = state?.districts || [];
  const districtById = useMemo(() => Object.fromEntries(districts.map((d: Any) => [d.id, d])), [districts]);
  const selected = selectedId ? districtById[selectedId] || null : null;
  const wallet = Number(me.walletPoints ?? Math.floor((me.walletMilli || 0) / 1000));
  const walletExact = fmtPts(me.walletMilli ?? wallet * 1000);
  const nextPointMins = me.nextPointAt ? Math.max(1, Math.ceil((me.nextPointAt - now) / 60000)) : null;
  const incomePaused = !!me.incomePaused;
  const incomeRate = Number(me.incomeRatePerMinute ?? me.incomePerMinute ?? 0);
  const season = state?.season || {};
  const searchHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return districts.filter((d) => d.name.toLowerCase().includes(q) || (d.ownerName || '').toLowerCase().includes(q)).slice(0, 8);
  }, [search, districts]);

  const activeEvents: Any[] = useMemo(() => (state?.events || []).filter((e: Any) => e.active), [state?.events]);
  const top5: Any[] = useMemo(
    () => [...(state?.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 5),
    [state?.players],
  );

  const doAction = (action: Any, district: Any) => {
    const price = Number(action.price || 0);
    setConfirm({
      title: `${action.label} — ${district.name}?`,
      body: price > 0
        ? `This costs ${fmt(price)} Jela Points. Your balance: ${fmt(wallet)} → ${fmt(wallet - price)} points after payment.`
        : 'This action is free.',
      confirmLabel: price > 0 ? `Pay ${fmt(price)} points` : 'Confirm',
      onConfirm: async () => {
        setConfirm(null);
        const key = (window.crypto as Any)?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await post('/action', { type: action.type, districtId: district.id, idempotencyKey: key }, {
          busyKey: `action-${action.type}`,
          fx: ['capture', 'claim', 'revenge', 'siege'].includes(action.type)
            ? { districtId: district.id, label: `${action.label}: ${district.name}!` } : null,
          beep: true,
        });
      },
    });
  };

  const tabs = [
    ['map', '🗺 Map / Empire'], ['quiz', '❓ Quiz'], ['missions', '🎯 Missions'],
    ['squad', '👥 Squad'], ['rankings', '🏆 Rankings'], ['warlog', '⚔ War Log'], ['rules', '📜 Rules'],
  ];

  if (state && ['frozen', 'archived', 'paused'].includes(String(season.status || '').toLowerCase())) {
    const seasonStatus = String(season.status).toLowerCase();
    return (
      <GameClosedPage
        icon="🗺️"
        name="District Conquest BD"
        pill={seasonStatus === 'paused' ? 'Season Paused' : seasonStatus === 'archived' ? 'Season Archived' : 'Season Freeze'}
        tone={seasonStatus === 'paused' ? 'waiting' : 'closed'}
        meta={<>{season.name || 'Current season'}<br />{seasonStatus === 'paused'
          ? 'The season is paused by Admin. Actions are blocked until it resumes.'
          : 'The season is frozen and resetting. Districts will reopen with the new season.'}</>}
        actionLabel="Back to Apps"
        actionTo="/apps"
      />
    );
  }
  if (loading && !state) return (
    <div className="dc-root"><style>{CSS}</style><div className="dc-wrap">
      <div className="dc-card dc-statecard" style={{ padding: 40 }}>
        <div style={{ fontSize: 40 }}>🗺</div><h2 style={{ color: NAVY }}>District Conquest BD</h2>
        <p>Loading the 64-district map…</p>
      </div></div></div>
  );
  if (error && !state) return (
    <div className="dc-root"><style>{CSS}</style><div className="dc-wrap">
      <div className="dc-card dc-statecard" style={{ padding: 32 }}>
        <div style={{ fontSize: 40 }}>⚠️</div><h2 style={{ color: NAVY }}>District Conquest BD</h2>
        <p style={{ overflowWrap: 'anywhere' }}>{error}</p>
        <button className="dc-btn" onClick={() => fetchState()}>Retry</button>
      </div></div></div>
  );

  return (
    <div className="dc-root"><style>{CSS}</style><div className="dc-wrap">
      {/* Attractive hero (demo look, live data) */}
      <header className="dc-hero">
        <div className="dc-hero-main">
          <div className="dc-hero-text">
            <div className="dc-eyebrow">FriendsBD · 64 Districts · 8 Divisions</div>
            <h1 className="dc-title">🗺 District Conquest BD</h1>
            <p className="dc-hero-sub">Claim districts, defend your empire and conquer Bangladesh — one district at a time.</p>
            <div className="dc-hero-pills">
              <span className="dc-hero-pill"><Avatar src={me.avatar} name={me.name} champ={me.championFrame} size={24} />
                {me.name || 'Player'}{me.adminFrame ? ' 👑 Admin' : ''}{me.championFrame ? ' 🏆 Champion' : ''}</span>
              <span className="dc-hero-pill dc-hero-pill-gold">⏳ {season.name || 'Season'}{season.freezeAt ? ` · ends in ${timeLeft(season.freezeAt, now)}` : ''}{season.phase ? ` · ${season.phase}` : ''}</span>
              {season.is2x && <span className="dc-hero-pill">⚡ 2X LIVE</span>}
            </div>
          </div>
          <div className="dc-header-actions">
            <button className="dc-btn dc-hero-btn" aria-label="Toggle sound" onClick={() => { setSound(!sound); if (!sound) beep('tap'); }}>
              {sound ? '🔊 Sound on' : '🔇 Sound off'}
            </button>
            <button className="dc-btn dc-hero-btn" onClick={() => fetchState()} disabled={loading}>↻ Refresh</button>
          </div>
        </div>
      </header>

      {/* Colorful stat cards (live values only) */}
      <div className="dc-stats" aria-label="Your status">
        <div className="dc-stat dc-stat-gold"><div className="dc-stat-icon">💰</div><div className="dc-stat-value">{walletExact} pts</div><div className="dc-stat-label">Jela Points</div></div>
        <div className="dc-stat dc-stat-green"><div className="dc-stat-icon">📈</div><div className="dc-stat-value">{incomePaused ? 'Paused' : `+${fmt(me.incomePerMinute ?? 0)}/min`}</div><div className="dc-stat-label">{incomePaused ? `Income paused · +${fmt(incomeRate)}/min while online` : `Income +${fmt(me.incomePerHour)}/hr${nextPointMins ? ` · next +1 in ~${nextPointMins}m` : ''}`}</div></div>
        <div className="dc-stat dc-stat-blue"><div className="dc-stat-icon">🏰</div><div className="dc-stat-value">{fmt((me.districts || []).length)}</div><div className="dc-stat-label">Districts</div></div>
        <div className="dc-stat dc-stat-violet"><div className="dc-stat-icon">⭐</div><div className="dc-stat-value">{fmt(me.score)}{me.rank ? ` · #${me.rank}` : ''}</div><div className="dc-stat-label">Score · Rank</div></div>
        <div className="dc-stat dc-stat-orange"><div className="dc-stat-icon">🔥</div><div className="dc-stat-value">{fmt(me.streak)}</div><div className="dc-stat-label">Day Streak</div></div>
        <div className="dc-stat dc-stat-navy"><div className="dc-stat-icon">⏳</div><div className="dc-stat-value">{season.freezeAt ? timeLeft(season.freezeAt, now) : (season.phase || 'Live')}</div><div className="dc-stat-label">{season.name || 'Season'}</div></div>
      </div>

      {/* Banners */}
      {season.is2x && <p className="dc-banner" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>⚡ 2X INCOME is LIVE — districts pay double while you are active!</p>}
      {state?.announcement?.text && (
        <p className="dc-banner" style={{ background: 'linear-gradient(90deg,#1e3a8a,#2563eb)', color: '#fff', border: '1px solid #1e3a8a' }}>
          📢 <b>Admin Announcement:</b> {state.announcement.text}
        </p>
      )}
      {me.frozen && (
        <p className="dc-banner" style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }}>
          🧊 Your District Conquest account is frozen by Admin. Reason: {me.frozen.reason || 'Under review.'} You cannot earn, spend or claim until Admin unfreezes you. Your FriendsBD account is unaffected.
        </p>
      )}
      {state?.boss?.districtId && (
        <p className="dc-banner dc-banner-flex" style={{ background: 'linear-gradient(90deg,#fef3c7,#fde68a)', color: '#92400e', border: '1px solid #f59e0b' }}>
          <span className="dc-banner-text">👑 <b>Boss District: {state.boss.districtName}</b> — capture it for +{fmt(state.boss.bonus)} Jela Points!</span>
          <button className="dc-btn dc-btn-gold" onClick={() => { setTab('map'); setSelectedId(state.boss.districtId); }}>View</button>
        </p>
      )}
      {state?.giftDrop?.districtId && (
        <p className="dc-banner dc-banner-flex" style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7' }}>
          <span className="dc-banner-text">🎁 <b>Gift Drop: {state.giftDrop.districtName}</b> — +{fmt(state.giftDrop.bonus)} pts, first capture wins{state.giftDrop.live ? ' — LIVE now!' : ` · starts in ${timeLeft(state.giftDrop.startsAt, now)}`}.</span>
          <button className="dc-btn" onClick={() => { setTab('map'); setSelectedId(state.giftDrop.districtId); }}>View</button>
        </p>
      )}
      {state?.divisionWar?.status === 'active' && (
        <div className="dc-banner" style={{ background: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd' }}>
          ⚔ <b>Division War LIVE</b> · ends in {timeLeft(state.divisionWar.endsAt, now)}
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {(state.divisionWar.scores || []).map((x: Any) => (
              <span key={x.name} className="dc-chip">{x.name}: {fmt(x.score)} ({fmt(x.owned)} 🏰)</span>
            ))}
          </span>
        </div>
      )}
      {(state?.schedules || []).map((x: Any) => (
        <p key={x.id} className="dc-banner" style={{ background: '#f0f7ff', color: NAVY, border: `1px solid ${BORDER}` }}>
          ⏰ {x.kind === 'treasure' ? `Treasure District ${x.districtName || ''}` : 'Supply Drop'} starts in {timeLeft(x.startsAt, now)}.
        </p>
      ))}
      {season.finalPush && <p className="dc-banner" style={{ background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }}>🚨 Final Push! The season is about to freeze — defend your districts!</p>}
      {activeEvents.map((e: Any) => (
        <p key={e.id} className="dc-banner" style={{ background: '#dbeafe', color: NAVY, border: `1px solid ${BORDER}` }}>
          🎉 {e.label || e.type}{e.endsAt ? ` · ends in ${timeLeft(e.endsAt, now)}` : ''}
        </p>
      ))}
      {state?.treasure?.districtId && !state.treasure.claimed && (
        <p className="dc-banner dc-banner-flex dc-treasure">
          <span className="dc-banner-text">◆ Treasure District: <b>{state.treasure.districtName}</b> — capture it for a {fmt(state.treasure.bonus)}-point bonus!</span>
          <button className="dc-btn dc-btn-gold"
            onClick={() => { setTab('map'); setSelectedId(state.treasure.districtId); setTimeout(() => (window as Any).__dcZoomTo?.(state.treasure.districtId), 80); }}>View</button>
        </p>
      )}
      {(me.districts || []).length === 0 && wallet < 30 && (
        <div className="dc-banner" style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7' }}>
          💰 You need 30 Jela Points to claim a district — you have {walletExact}. Earn spendable points now:
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button className="dc-btn" onClick={() => setTab('quiz')}>❓ Daily Quiz</button>
            <button className="dc-btn dc-btn-ghost" onClick={() => setTab('missions')}>🎯 Missions</button>
          </span>
        </div>
      )}
      {me.underdog?.eligible && !me.underdog?.choice && (
        <div className="dc-banner" style={{ background: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd' }}>
          🐺 Underdog bonus — pick one:
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button className="dc-btn" disabled={!!busy} onClick={() => post('/underdog', { choice: 'discount' }, { success: 'Underdog discount activated!' })}>Discount on captures</button>
            <button className="dc-btn dc-btn-ghost" disabled={!!busy} onClick={() => post('/underdog', { choice: 'credit' }, { success: 'Underdog credit added!' })}>Free points credit</button>
          </span>
        </div>
      )}

      {/* Tabs: horizontally scrollable, one-handed */}
      <nav className="dc-scrollrow" aria-label="District Conquest sections">
        {tabs.map(([id, label]) => (
          <button key={id} className={`dc-tab${tab === id ? ' dc-tab-on' : ''}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      {tab === 'map' && (
        <>
          {/* Map controls */}
          <div className="dc-mapcontrols">
            <div className="dc-searchbox">
              <input className="dc-input" placeholder="Search district…" value={search}
                onChange={(e) => setSearch(e.target.value)} aria-label="Search district or owner" />
              {searchHits.length > 0 && (
                <div className="dc-card" style={{ position: 'absolute', left: 0, right: 0, top: 54, zIndex: 30, padding: 6 }}>
                  {searchHits.map((d: Any) => (
                    <button key={d.id} className="dc-btn dc-btn-ghost" style={{ width: '100%', justifyContent: 'flex-start', border: 'none', marginBottom: 2, whiteSpace: 'normal', textAlign: 'left' }}
                      onClick={() => { setSelectedId(d.id); setSearch(''); (window as Any).__dcZoomTo?.(d.id); }}>
                      <span style={{ width: 14, height: 14, borderRadius: 4, background: ownerColor(d.ownerId), flex: '0 0 auto' }} />
                      {d.name} · {d.division} · {d.ownerName || 'Empty'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <select className="dc-input dc-layerselect" value={layer}
              onChange={(e) => setLayer(e.target.value)} aria-label="Map layer">
              <option value="owners">Owners</option>
              <option value="tiers">Tiers</option>
              <option value="defence">Shield &amp; Lock</option>
            </select>
          </div>
          <div className="dc-scrollrow" aria-label="Division filter">
            <button className={`dc-tab${!division ? ' dc-tab-on' : ''}`} onClick={() => setDivision('')}>All Bangladesh</button>
            {DIVISIONS.map((dv) => (
              <button key={dv} className={`dc-tab${division === dv ? ' dc-tab-on' : ''}`}
                onClick={() => setDivision(division === dv ? '' : dv)}>{dv}</button>
            ))}
          </div>

          <div className="dc-grid">
            <DistrictMap districts={districts} me={me} selectedId={selectedId} division={division}
              layer={layer} attackFx={attackFx} onSelect={setSelectedId} />
            <DistrictPanel district={selected} me={me} wallet={wallet} now={now} busy={busy}
              onAction={doAction} onClose={() => setSelectedId(null)}
              onSelectNeighbor={(id: string) => setSelectedId(id)} districts={districts}
              onGoTab={(t: string) => { setTab(t); setSelectedId(null); }} />
          </div>

          {/* Stats BELOW the map (mobile order) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,300px),1fr))', gap: 12, marginTop: 12 }}>
            <section className="dc-card dc-feature-card">
              <h3 style={{ marginTop: 0, color: NAVY }}>🏰 My Empire</h3>
              <p style={{ margin: '4px 0' }}>Balance <b>{walletExact} pts</b> · Income <b>{incomePaused ? 'Paused' : `+${fmt(me.incomePerMinute ?? 0)}/min`}</b> {incomePaused ? `(idle 5m+/offline · +${fmt(incomeRate)}/min while online)` : `(+${fmt(me.incomePerHour)}/hr${nextPointMins ? `, next +1 in ~${nextPointMins}m` : ''})`} · Score <b>{fmt(me.score)}</b>{me.rank ? <> · Rank <b>#{me.rank}</b></> : null}</p>
              {(me.districts || []).length === 0
                ? <p>{wallet < 30
                    ? <>Not enough Jela Points to claim yet — need 30, you have {fmt(wallet)}. Earn from the <b>Daily Quiz</b> and <b>Missions</b> tabs first.</>
                    : me.firstPickUsed ? 'You hold no district. Claim an empty one or take revenge to re-enter!' : 'Claim any empty district for 30 points!'}</p>
                : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {(me.districts || []).map((id: string) => {
                      const d = districtById[id];
                      return <button key={id} className="dc-chip" style={{ cursor: 'pointer' }}
                        onClick={() => { setSelectedId(id); (window as Any).__dcZoomTo?.(id); }}>
                        {d?.tier === 1 ? '★ ' : ''}{d?.name || id}{d?.shield ? ' 🛡' : ''}{d?.lockLevel ? ` L${d.lockLevel}` : ''}{d?.revengeProtectedUntil ? ' 🔥' : ''}
                      </button>;
                    })}
                  </div>}
              {(state?.ledger || []).length > 0 && <>
                <h4 style={{ color: NAVY, marginBottom: 4 }}>Recent points</h4>
                {recentPointRows(state.ledger || []).map((l: Any, i: number) => (
                  <div key={i} className="dc-row" style={{ fontSize: 14 }}>
                    <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{l.reason}</span>
                    <b style={{ color: l.changeMilli >= 0 ? '#059669' : '#dc2626' }}>{l.changeMilli >= 0 ? '+' : ''}{(l.changeMilli / 1000).toFixed(1)}</b>
                    <span style={{ color: '#64748b' }}>{whenText(l.at)}</span>
                  </div>
                ))}</>}
            </section>

            <section className="dc-card dc-feature-card">
              <h3 style={{ marginTop: 0, color: NAVY }}>🏁 Ranking Race — Top 5</h3>
              {top5.length === 0 ? <p>No players yet this season.</p> : top5.map((p: Any, i: number) => (
                <div key={p.id} className={`dc-row${i === 0 ? ' dc-race-first' : ''}`}>
                  <b style={{ width: 30 }}>{['🥇', '🥈', '🥉', '4.', '5.'][i]}</b>
                  <Avatar src={p.avatar} name={p.name} size={34} />
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{p.name}</b>{p.squadName ? <span style={{ color: '#64748b' }}> · {p.squadName}</span> : null}</span>
                  <span>{fmt(p.districts)} 🏰</span><b>{fmt(p.score)}</b>
                </div>
              ))}
              <h4 style={{ color: NAVY, marginBottom: 4 }}>Divisions</h4>
              {(state?.divisions || []).map((dv: Any) => (
                <div key={dv.name} className="dc-row" style={{ fontSize: 14 }}>
                  <button className="dc-chip" style={{ cursor: 'pointer' }} onClick={() => setDivision(dv.name)}>{dv.name}</button>
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{dv.leaderName ? <>Led by <b>{dv.leaderName}</b> ({fmt(dv.leaderCount)})</> : 'No leader yet'}</span>
                  <span>Mine {fmt(dv.myCount)}/{fmt(dv.total)}</span>
                </div>
              ))}
            </section>
          </div>
        </>
      )}

      {tab === 'quiz' && <QuizTab quiz={state?.quiz} streak={me.streak} serverOffset={serverOffset} post={post} />}
      {tab === 'missions' && <MissionsTab missions={state?.missions || []} busy={busy} post={post} />}
      {tab === 'squad' && <SquadTab state={state} me={me} busy={busy} post={post} />}
      {tab === 'rankings' && <RankingsTab state={state} />}
      {tab === 'warlog' && <WarLogTab warLog={state?.warLog || []} />}
      {tab === 'rules' && <RulesTab prizeNote={state?.prizeNote} />}
    </div>

    {confirm && (
      <div className="dc-modal" role="dialog" aria-modal="true">
        <div className="dc-sheet">
          <h3 style={{ marginTop: 0, color: NAVY, overflowWrap: 'anywhere' }}>{confirm.title}</h3>
          <p style={{ fontSize: 16, overflowWrap: 'anywhere' }}>{confirm.body}</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="dc-btn" style={{ flex: '1 1 150px' }} disabled={!!busy} onClick={confirm.onConfirm}>{confirm.confirmLabel || 'Confirm'}</button>
            <button className="dc-btn dc-btn-ghost" style={{ flex: '1 1 110px' }} onClick={() => setConfirm(null)}>Cancel</button>
          </div>
        </div>
      </div>
    )}
    {toast && <div className="dc-toast" role="status">{toast}</div>}
    </div>
  );
}

/* District detail: side panel on desktop, bottom sheet on mobile */
function DistrictPanel({ district: d, me, wallet, now, busy, onAction, onClose, onSelectNeighbor, districts, onGoTab }: Any) {
  if (!d) return (
    <aside className="dc-card dc-panel dc-panel-empty">
      <h3 style={{ marginTop: 0, color: NAVY }}>Select a district</h3>
      <p>Tap any district on the map to see its owner, income, defences and actions. Gold dashed borders are its neighbours — capture needs a border, and empty claims need a border unless the whole division is completely empty.</p>
      <p>★ Tier 1 pays 12 pts/hr · Tier 2 pays 6/hr · Tier 3 pays 3/hr while you are active.</p>
    </aside>
  );
  const mine = d.ownerId && String(d.ownerId) === String(me.id);
  const districtById = Object.fromEntries(districts.map((x: Any) => [x.id, x]));
  const neighbors = (GEO_BY_ID[d.id]?.neighbors || d.neighbors || []).map((id: string) => districtById[id]).filter(Boolean);
  return (
    <aside className="dc-card dc-panel" aria-label={`${d.name} details`}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span style={{ width: 18, height: 18, borderRadius: 5, background: ownerColor(d.ownerId), flex: '0 0 auto', marginTop: 4, border: `1px solid ${BORDER}` }} />
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: 0, color: NAVY, fontSize: 20, overflowWrap: 'anywhere' }}>{d.tier === 1 ? '★ ' : ''}{d.name}{d.treasure ? ' ◆' : ''}</h3>
          <div style={{ color: '#475569', fontSize: 14 }}>{d.division} Division · Tier {d.tier} · +{INCOME_HR[d.tier] || 3} pts/hr while active{d.boss ? ` · 👑 Boss +${d.bossBonus}` : ''}{d.gift ? ` · 🎁 Gift +${d.giftBonus}` : ''}{d.ownerIsAdmin ? ' · 👑 Admin district' : ''}</div>
        </div>
        <button className="dc-btn dc-btn-ghost" aria-label="Close district panel" onClick={onClose}>✕</button>
      </div>

      <div className="dc-row">
        {d.ownerId ? <><Avatar src={d.ownerAvatar} name={d.ownerName} size={36} />
          <span style={{ flex: 1, overflowWrap: 'anywhere' }}>Owner <b>{d.ownerName || 'Unknown'}</b>{mine ? ' (you)' : ''}</span></>
          : <span style={{ flex: 1 }}>🌱 Empty district — claim it!</span>}
        {d.heldSince && <span style={{ color: '#64748b', fontSize: 13 }}>since {whenText(d.heldSince)}</span>}
      </div>
      {d.shield && new Date(d.shield.expiresAt).getTime() > now && <p style={{ margin: '8px 0' }}>🛡 Shield ({d.shield.type}) — <b>{timeLeft(d.shield.expiresAt, now)}</b> left</p>}
      {!d.shield && d.shieldCooldownUntil && new Date(d.shieldCooldownUntil).getTime() > now &&
        <p style={{ margin: '8px 0' }}>🛡 Shield cooldown — <b>{timeLeft(d.shieldCooldownUntil, now)}</b> left</p>}
      {d.firstOwnerName && <p style={{ margin: '8px 0', color: '#475569' }}>🏰 First occupier: <b>{d.firstOwnerName}</b>{String(d.firstOwnerId) === String(me.id) ? ' (you)' : ''} · {d.revengeUsed ? 'Revenge already used this season — no revenge back.' : 'Only the first occupier can take revenge, once this season.'}</p>}
      {d.revengeProtectedUntil && new Date(d.revengeProtectedUntil).getTime() > now && <p style={{ margin: '8px 0', color: '#7c2d12', fontWeight: 700 }}>🔥 Revenge protection — nobody can claim/capture/siege for <b>{timeLeft(d.revengeProtectedUntil, now)}</b></p>}
      {d.lockLevel > 0 && <p style={{ margin: '8px 0' }}>🔒 Lock Level {d.lockLevel}</p>}
      {d.siege && <p style={{ margin: '8px 0' }}>⚔ Under siege by <b>{d.siege.byName}</b> — capture window <b>{timeLeft(d.siege.until, now)}</b></p>}
      {d.myRevengeExpiresAt && new Date(d.myRevengeExpiresAt).getTime() > now &&
        <p style={{ margin: '8px 0', color: '#b91c1c', fontWeight: 700 }}>! Your one first-occupier revenge window: {timeLeft(d.myRevengeExpiresAt, now)} left (30 pts)</p>}
      {d.treasure && <p style={{ margin: '8px 0', color: '#854d0e', fontWeight: 700 }}>◆ Treasure district — bonus for capturing it!</p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        {(d.actions || []).length === 0 && <p style={{ color: '#64748b' }}>No actions available on this district right now.</p>}
        {(d.actions || []).map((a: Any) => {
          const cantAfford = Number(a.price) > 0 && Number(a.price) > wallet;
          return (
          <div key={a.type}>
            <button className={`dc-btn${['capture', 'revenge', 'siege'].includes(a.type) ? ' dc-btn-red' : ''}`}
              style={{ width: '100%', minHeight: 52, fontSize: 16, whiteSpace: 'normal' }}
              disabled={!a.enabled || cantAfford || !!busy} onClick={() => onAction(a, d)}>
              {a.label}{Number(a.price) > 0 ? ` — ${fmt(a.price)} pts` : ' — Free'}
            </button>
            {!a.enabled && a.reason && <div style={{ fontSize: 13, color: '#b45309', padding: '4px 2px 0', overflowWrap: 'anywhere' }}>{a.reason}</div>}
            {a.enabled && cantAfford && <div style={{ fontSize: 13, color: '#b45309', padding: '4px 2px 0', overflowWrap: 'anywhere' }}>
              Not enough Jela Points. Need {fmt(a.price)}, you have {fmt(wallet)}. Earn more from the Daily Quiz, Missions, or district income.</div>}
          </div>
          );
        })}
        {(d.actions || []).some((a: Any) => Number(a.price) > wallet) && onGoTab && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button className="dc-btn" onClick={() => onGoTab('quiz')}>❓ Daily Quiz</button>
            <button className="dc-btn dc-btn-ghost" onClick={() => onGoTab('missions')}>🎯 Missions</button>
          </div>
        )}
      </div>

      {neighbors.length > 0 && <>
        <h4 style={{ color: NAVY, margin: '14px 0 6px' }}>Neighbours</h4>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {neighbors.map((n: Any) => (
            <button key={n.id} className="dc-chip" style={{ cursor: 'pointer' }} onClick={() => onSelectNeighbor(n.id)}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: ownerColor(n.ownerId) }} />
              {n.name}{n.ownerName ? ` · ${n.ownerName}` : ' · Empty'}
            </button>
          ))}
        </div></>}
    </aside>
  );
}

/* ---------------- Quiz ---------------- */
function QuizTab({ quiz, streak, serverOffset, post }: Any) {
  const q = quiz || {};
  const [picked, setPicked] = useState<number | null>(null);
  const [answering, setAnswering] = useState(false);
  const [starting, setStarting] = useState(false);
  const [feedback, setFeedback] = useState<Any>(null);
  const [now, setNow] = useState(() => Date.now() + (serverOffset || 0));
  const submitKeyRef = useRef('');
  const timeoutAttemptRef = useRef(0);
  const feedbackTimerRef = useRef<Any>(null);

  // Fast clock lives only in the quiz tab; the rest of the game page
  // and canvas do not re-render/redraw every second.
  useEffect(() => {
    const tick = () => setNow(Date.now() + (serverOffset || 0));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [serverOffset]);
  useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

  const questionKey = q.question ? `${q.date || ''}:${q.currentIndex || 0}:${q.question.id}` : '';
  const startsAt = q.startsAt ? new Date(q.startsAt).getTime() : 0;
  const deadline = q.deadlineAt ? new Date(q.deadlineAt).getTime() : 0;
  const questionTimeMs = Number(q.questionTimeMs) > 0 ? Number(q.questionTimeMs) : 60000;
  const waitingFeedback = !!feedback || (startsAt > now && !!q.question);
  const remain = deadline ? Math.min(questionTimeMs, Math.max(0, deadline - now)) : 0;

  // During brief feedback, keep the answered question on screen even
  // though the same-response patch already contains the next one.
  const refreshFeedback = !feedback && startsAt > now && q.lastAnswer?.question
    ? { question: q.lastAnswer.question, currentIndex: q.lastAnswer.currentIndex || 0, total: q.total }
    : null;
  const display = feedback?.snapshot || refreshFeedback || q;
  const displayQuestion = display.question;
  const displayIndex = display.currentIndex || 0;

  const submitAnswer = useCallback(async (optionIndex: number) => {
    if (!q.question || answering || feedback || picked !== null || startsAt > Date.now() + (serverOffset || 0)) return;
    const key = questionKey;
    const snapshot = {
      ...q,
      question: q.question ? { ...q.question, options: [...(q.question.options || [])] } : null,
    };
    submitKeyRef.current = key;
    setPicked(optionIndex >= 0 ? optionIndex : null);
    setAnswering(true);
    try {
      const data = await post('/quiz/answer', {
        optionIndex,
        questionId: q.question.id,
        currentIndex: q.currentIndex || 0,
      }, { busyKey: 'quiz-answer', quiet: true });
      if (data?.ok && submitKeyRef.current === key) {
        const fb = {
          snapshot,
          picked: optionIndex >= 0 ? optionIndex : null,
          correct: !!data.correct,
          wrong: data.wrong !== undefined ? !!data.wrong : !data.correct,
          timedOut: !!data.timedOut,
          earned: Number(data.earned || 0),
          remainMs: remain,
          finished: !!data.finished,
        };
        setFeedback(fb);
        clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = setTimeout(() => setFeedback(null), Number(data.feedbackMs || q.feedbackMs || 900));
      }
      // On network/API failure post() reconciles state in the
      // background. If the answer landed, the patch/state has already
      // advanced; if not, finally below re-enables this same question.
    } finally {
      if (submitKeyRef.current === key) {
        submitKeyRef.current = '';
        setPicked(null);
        setAnswering(false);
      }
    }
  }, [answering, feedback, picked, post, q, questionKey, remain, serverOffset, startsAt]);

  useEffect(() => {
    if (!q.question || q.finished || answering || feedback || picked !== null || !deadline || remain > 0) return;
    if (Date.now() - timeoutAttemptRef.current < 3000) return;
    timeoutAttemptRef.current = Date.now();
    void submitAnswer(-1);
  }, [answering, deadline, feedback, now, picked, q.finished, q.question, remain, submitAnswer]);

  const displayRemain = feedback ? Number(feedback.remainMs || 0) : refreshFeedback ? Math.max(0, startsAt - now) : remain;
  const displayRemainSeconds = Math.ceil(displayRemain / 1000);
  const displayTimerText = `${Math.floor(displayRemainSeconds / 60)}:${String(displayRemainSeconds % 60).padStart(2, '0')}`;
  const displayPct = Math.min(100, (displayRemain / questionTimeMs) * 100);
  const lastAnswer = !feedback && startsAt > now ? q.lastAnswer : null;
  const feedbackView = feedback || (lastAnswer ? {
    picked: lastAnswer.optionIndex,
    correct: !!lastAnswer.correct,
    wrong: !!lastAnswer.wrong,
    timedOut: !!lastAnswer.timedOut,
    earned: Number(lastAnswer.earned || 0),
  } : null);

  return (
    <section className="dc-card" style={{ maxWidth: 640, margin: '0 auto' }}>
      <h3 style={{ marginTop: 0, color: NAVY }}>❓ Daily Quiz {q.date ? `· ${q.date}` : ''}</h3>
      <p style={{ margin: '4px 0 12px' }}>🔥 Streak <b>{fmt(streak)} days</b> · Earned today <b>{fmt(q.earned)} pts</b>
        {q.total ? <> · Correct <b>{fmt(q.correct)}/{fmt(q.total)}</b></> : null}</p>
      {q.finished && !feedback ? (
        <div style={{ textAlign: 'center', padding: '18px 0' }}>
          <div style={{ fontSize: 44 }}>🎉</div>
          <p style={{ fontSize: 17 }}>Quiz finished! You got <b>{fmt(q.correct)}/{fmt(q.total)}</b> correct and earned <b>{fmt(q.earned)} points</b>. Come back tomorrow to keep your streak.</p>
        </div>
      ) : displayQuestion ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, color: NAVY, flexWrap: 'wrap', gap: 6 }}>
            <span>Question {fmt(displayIndex + 1)} of {fmt(display.total || q.total)}</span>
            <span>{displayQuestion.category || 'General'}</span>
            {deadline > 0 && <span style={{ color: displayRemain < 6000 ? '#dc2626' : NAVY }}>⏱ {displayTimerText}</span>}
          </div>
          <div className="dc-bar" style={{ margin: '8px 0 14px' }}><div style={{ width: `${displayPct}%`, background: displayRemain < 6000 ? '#dc2626' : BLUE }} /></div>
          <p style={{ fontSize: 19, fontWeight: 700, overflowWrap: 'anywhere' }}>{displayQuestion.text}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(displayQuestion.options || []).map((opt: string, i: number) => {
              const isPicked = feedbackView ? feedbackView.picked === i : picked === i;
              const resultClass = feedbackView && isPicked
                ? (feedbackView.correct ? ' dc-quiz-option-correct' : ' dc-quiz-option-wrong')
                : (isPicked ? ' dc-quiz-option-selected' : '');
              return (
                <button key={i} type="button"
                  className={`dc-btn dc-quiz-option${resultClass}`}
                  style={{ minHeight: 56, justifyContent: 'flex-start', textAlign: 'left', fontSize: 16, overflowWrap: 'anywhere', whiteSpace: 'normal' }}
                  disabled={answering || picked !== null || waitingFeedback}
                  onClick={() => void submitAnswer(i)}>
                  <b>{'ABCD'[i] || i + 1}.</b>&nbsp;{opt}
                  {feedbackView && isPicked ? (feedbackView.correct ? ' ✅' : ' ❌') : ''}
                </button>
              );
            })}
          </div>
          {answering && !feedbackView && <p style={{ margin: '10px 0 0', color: '#475569', fontWeight: 700 }}>Checking your answer…</p>}
          {feedbackView && (
            <div className={`dc-quiz-feedback ${feedbackView.correct ? 'dc-quiz-feedback-ok' : 'dc-quiz-feedback-bad'}`} role="status">
              {feedbackView.timedOut
                ? '⏰ Time up — counted as wrong.'
                : feedbackView.correct
                  ? `✅ Correct! +${fmt(feedbackView.earned)} Jela Points.`
                  : '❌ Wrong answer.'}
            </div>
          )}
        </>
      ) : (
        <div style={{ textAlign: 'center', padding: '14px 0' }}>
          <p style={{ fontSize: 16 }}>Answer today&apos;s questions to earn Jela Points for claims, shields and captures. You get <b>1 minute for each question</b>. Time up counts as wrong.</p>
          <button className="dc-btn" style={{ minHeight: 54, fontSize: 17, width: '100%', maxWidth: 360 }}
            disabled={starting}
            onClick={async () => {
              if (starting) return;
              setStarting(true);
              try { await post('/quiz/start', {}, { busyKey: 'quiz-start', quiet: true }); }
              finally { setStarting(false); }
            }}>
            {starting ? 'Starting…' : q.attempted ? 'Continue Quiz' : 'Start Today\'s Quiz'}
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------------- Missions ---------------- */
function MissionsTab({ missions, busy, post }: Any) {
  return (
    <section className="dc-card" style={{ maxWidth: 720, margin: '0 auto' }}>
      <h3 style={{ marginTop: 0, color: NAVY }}>🎯 Daily Missions</h3>
      {missions.length === 0 && <p>No missions today. Check back tomorrow!</p>}
      {missions.map((m: Any) => {
        const pct = m.target ? Math.min(100, ((m.progress || 0) / m.target) * 100) : 0;
        return (
          <div key={m.id} style={{ padding: '12px 0', borderBottom: '1px solid #e6effa' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 200px', fontWeight: 700, overflowWrap: 'anywhere' }}>{m.label}</span>
              <span className="dc-chip">🎁 {fmt(m.reward)} pts</span>
              <span style={{ fontWeight: 700 }}>{fmt(m.progress)}/{fmt(m.target)}</span>
              {m.claimed ? <span className="dc-chip" style={{ color: '#059669' }}>✅ Claimed</span>
                : <button className="dc-btn dc-btn-gold" disabled={!m.claimable || !!busy}
                    onClick={() => post('/missions/claim', { missionId: m.id }, { busyKey: `mission-${m.id}`, success: `Mission reward claimed: +${fmt(m.reward)} points!`, beep: true })}>
                    {m.claimable ? 'Claim' : 'In progress'}
                  </button>}
            </div>
            <div className="dc-bar" style={{ marginTop: 8 }}><div style={{ width: `${pct}%` }} /></div>
          </div>
        );
      })}
    </section>
  );
}

/* ---------------- Squad ---------------- */
function SquadTab({ state, me, busy, post }: Any) {
  const [name, setName] = useState('');
  const [invite, setInvite] = useState('');
  const [chat, setChat] = useState('');
  const [ally, setAlly] = useState('');
  const squad = state?.mySquad || null;
  const squads: Any[] = state?.squads || [];
  const isCaptain = squad && String(squad.captainId) === String(me.id);
  const invitesReceived: Any[] = squad?.invitesReceived || state?.invitesReceived || [];
  const otherSquads = squads.filter((s) => !squad || String(s.id) !== String(squad.id));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,330px),1fr))', gap: 12 }}>
      <section className="dc-card">
        <h3 style={{ marginTop: 0, color: NAVY }}>👥 My Squad</h3>
        {invitesReceived.length > 0 && <>
          <h4 style={{ color: NAVY, margin: '6px 0' }}>Invitations</h4>
          {invitesReceived.map((inv: Any) => (
            <div key={inv.squadId} className="dc-row" style={{ flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 160px', overflowWrap: 'anywhere' }}><b>{inv.squadName}</b> · Captain {inv.captainName}</span>
              <button className="dc-btn" disabled={!!busy} onClick={() => post('/squad/respond', { squadId: inv.squadId, accept: true }, { success: 'Joined the squad!' })}>Accept</button>
              <button className="dc-btn dc-btn-ghost" disabled={!!busy} onClick={() => post('/squad/respond', { squadId: inv.squadId, accept: false })}>Decline</button>
            </div>
          ))}</>}
        {!squad ? (
          <>
            <p>Squads of up to 3 players fight together — combined score, squad chat and alliances. Create your own or accept an invitation.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="dc-input" style={{ flex: '1 1 200px' }} placeholder="Squad name" maxLength={40}
                value={name} onChange={(e) => setName(e.target.value)} aria-label="Squad name" />
              <button className="dc-btn" disabled={!!busy || !name.trim()}
                onClick={async () => { if (await post('/squad/create', { name: name.trim() }, { success: 'Squad created!' })) setName(''); }}>
                Create Squad</button>
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: '4px 0', overflowWrap: 'anywhere' }}><b style={{ fontSize: 18 }}>{squad.name}</b> · Score <b>{fmt(squad.score)}</b>
              {squad.rosterLocked ? ' · 🔒 Roster locked' : ''}{isCaptain ? ' · You are Captain 👑' : ''}</p>
            {(squad.members || []).map((m: Any) => (
              <div key={m.id} className="dc-row">
                <Avatar src={m.avatar} name={m.name} size={36} />
                <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{m.name}</b>{String(m.id) === String(squad.captainId) ? ' 👑 Captain' : ''}{String(m.id) === String(me.id) ? ' (you)' : ''}</span>
                {isCaptain && String(m.id) !== String(me.id) &&
                  <button className="dc-btn dc-btn-ghost" disabled={!!busy}
                    onClick={() => post('/squad/remove', { userId: m.id }, { success: 'Member removed.' })}>Remove</button>}
              </div>
            ))}
            {(squad.invites || []).length > 0 && <p style={{ fontSize: 14, color: '#64748b' }}>
              Pending invites: {(squad.invites || []).map((i: Any) => i.name).join(', ')}</p>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <input className="dc-input" style={{ flex: '1 1 180px' }} placeholder="Invite by username" value={invite}
                onChange={(e) => setInvite(e.target.value)} aria-label="Invite by username" />
              <button className="dc-btn" disabled={!!busy || !invite.trim()}
                onClick={async () => { if (await post('/squad/invite', { username: invite.trim() }, { success: 'Invitation sent!' })) setInvite(''); }}>Invite</button>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <select className="dc-input" style={{ flex: '1 1 180px', width: 'auto' }} value={ally}
                onChange={(e) => setAlly(e.target.value)} aria-label="Alliance squad">
                <option value="">Choose alliance squad…</option>
                {otherSquads.map((s: Any) => <option key={s.id} value={s.id}>{s.name} ({fmt((s.memberIds || []).length)} members)</option>)}
              </select>
              <button className="dc-btn dc-btn-ghost" disabled={!!busy || !ally}
                onClick={() => post('/squad/alliance', { squadId: ally }, { success: 'Alliance updated!' })}>Set Alliance</button>
            </div>
            {(squad.allianceSquadIds || []).length > 0 && <p style={{ fontSize: 14 }}>
              🤝 Allies: {(squad.allianceSquadIds || []).map((id: string) => squads.find((s) => String(s.id) === String(id))?.name || id).join(', ')}</p>}
            <button className="dc-btn dc-btn-red" style={{ marginTop: 12 }} disabled={!!busy}
              onClick={() => post('/squad/leave', {}, { success: 'You left the squad.' })}>Leave Squad</button>
          </>
        )}
      </section>

      <section className="dc-card">
        <h3 style={{ marginTop: 0, color: NAVY }}>💬 Squad Chat</h3>
        {!squad ? <p>Join a squad to use squad chat.</p> : <>
          <div style={{ maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 2 }}>
            {(squad.chat || []).length === 0 && <p style={{ color: '#64748b' }}>No messages yet. Say hello to your squad!</p>}
            {(squad.chat || []).map((c: Any) => (
              <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Avatar src={c.avatar} name={c.name} size={32} />
                <div style={{ background: String(c.userId) === String(me.id) ? '#dbeafe' : '#f1f5f9', borderRadius: 12, padding: '8px 12px', flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: NAVY }}>{c.name} <span style={{ color: '#94a3b8', fontWeight: 600 }}>{whenText(c.at)}</span></div>
                  <div style={{ overflowWrap: 'anywhere' }} className="bbcode-render"><BBCodeParser rawText={c.text} /></div>
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <input className="dc-input" style={{ flex: 1 }} placeholder="Message your squad…" maxLength={300} value={chat}
              onChange={(e) => setChat(e.target.value)} aria-label="Squad chat message"
              onKeyDown={(e) => { if (e.key === 'Enter' && chat.trim()) { post('/squad/chat', { text: chat.trim() }); setChat(''); } }} />
            <button className="dc-btn" disabled={!!busy || !chat.trim()}
              onClick={async () => { const t = chat.trim(); setChat(''); await post('/squad/chat', { text: t }); }}>Send</button>
          </div>
        </>}
        <h4 style={{ color: NAVY, marginBottom: 4 }}>All Squads</h4>
        {squads.length === 0 && <p>No squads yet this season.</p>}
        {[...squads].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 10).map((s: Any, i: number) => (
          <div key={s.id} className="dc-row" style={{ fontSize: 14 }}>
            <b style={{ width: 26 }}>{i + 1}.</b>
            <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{s.name}</b> · {fmt((s.memberIds || []).length)} members</span>
            <b>{fmt(s.score)}</b>
          </div>
        ))}
      </section>
    </div>
  );
}

/* ---------------- Rankings ---------------- */
function RankingsTab({ state }: Any) {
  const [sub, setSub] = useState('solo');
  const players = [...(state?.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
  const squads = [...(state?.squads || [])].sort((a, b) => (b.score || 0) - (a.score || 0));
  return (
    <section className="dc-card" style={{ maxWidth: 760, margin: '0 auto' }}>
      <h3 style={{ marginTop: 0, color: NAVY }}>🏆 Rankings</h3>
      <div className="dc-scrollrow">
        {[['solo', 'Solo'], ['squad', 'Squads'], ['division', 'Divisions']].map(([id, label]) => (
          <button key={id} className={`dc-tab${sub === id ? ' dc-tab-on' : ''}`} onClick={() => setSub(id)}>{label}</button>
        ))}
      </div>
      {sub === 'solo' && players.length >= 3 && (
        <div className="dc-podium" aria-label="Top 3 podium">
          {[players[1], players[0], players[2]].map((p: Any, k: number) => {
            const rank = [2, 1, 3][k];
            return (
              <div key={p.id} className={`dc-podium-card${rank === 1 ? ' dc-podium-1' : ''}`}>
                <div className="dc-podium-medal">{['🥇', '🥈', '🥉'][rank - 1]}</div>
                <Avatar src={p.avatar} name={p.name} champ={rank === 1} size={rank === 1 ? 54 : 44} />
                <div className="dc-podium-name">{p.name}</div>
                <div className="dc-podium-score">{fmt(p.score)}</div>
                <div className="dc-podium-meta">🏰 {fmt(p.districts)} districts · Rank #{rank}</div>
              </div>
            );
          })}
        </div>
      )}
      {sub === 'solo' && (players.length === 0 ? <p>No players yet.</p> : players.map((p: Any, i: number) => (
        <div key={p.id} className="dc-row">
          <b style={{ width: 34 }}>{i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`}</b>
          <Avatar src={p.avatar} name={p.name} champ={i === 0} size={38} />
          <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{p.name}</b>
            <span style={{ color: '#64748b' }}> @{p.username}{p.squadName ? ` · ${p.squadName}` : ''}{p.isCaptain ? ' 👑' : ''}</span></span>
          <span title="Districts">🏰 {fmt(p.districts)}</span>
          <span title="Tier 1 districts">★ {fmt(p.tier1)}</span>
          <b>{fmt(p.score)}</b>
        </div>
      )))}
      {sub === 'squad' && (squads.length === 0 ? <p>No squads yet.</p> : squads.map((s: Any, i: number) => (
        <div key={s.id} className="dc-row">
          <b style={{ width: 34 }}>{i + 1}.</b>
          <span style={{ flex: 1, overflowWrap: 'anywhere' }}><b>{s.name}</b>
            <span style={{ color: '#64748b' }}> · {(s.members || []).map((m: Any) => m.name).join(', ')}</span></span>
          <b>{fmt(s.score)}</b>
        </div>
      )))}
      {sub === 'division' && (state?.divisions || []).map((dv: Any) => (
        <div key={dv.name} className="dc-row" style={{ flexWrap: 'wrap' }}>
          <b style={{ flex: '1 1 130px' }}>{dv.name}</b>
          <span style={{ flex: '2 1 180px', overflowWrap: 'anywhere' }}>{dv.leaderName ? <>Leader <b>{dv.leaderName}</b> ({fmt(dv.leaderCount)} districts)</> : 'No leader yet'}</span>
          <span>Mine {fmt(dv.myCount)}/{fmt(dv.total)}</span>
          <span>Squads {fmt(dv.squadCount)}</span>
        </div>
      ))}
      {state?.prizeNote && <p className="dc-banner" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d', marginTop: 14 }}>🎁 {state.prizeNote}</p>}
      {(state?.hallOfFame || []).length > 0 && <>
        <h4 style={{ color: NAVY }}>👑 Hall of Fame</h4>
        {(state.hallOfFame || []).map((h: Any, i: number) => (
          <div key={i} className="dc-row" style={{ flexWrap: 'wrap', fontSize: 14 }}>
            <b style={{ flex: '1 1 140px', overflowWrap: 'anywhere' }}>{h.seasonName}</b>
            <span style={{ flex: '2 1 200px', overflowWrap: 'anywhere' }}>Champion <b>{h.championName}</b> ({fmt(h.score)}) · Most districts {h.mostDistrictsName || '—'} · Best squad {h.bestSquadName || '—'}</span>
            <span style={{ color: '#64748b' }}>{whenText(h.at)}</span>
          </div>
        ))}</>}
    </section>
  );
}

/* ---------------- War Log ---------------- */
function WarLogTab({ warLog }: Any) {
  const [type, setType] = useState('');
  const [div, setDiv] = useState('');
  const [q, setQ] = useState('');
  const types = Array.from(new Set(warLog.map((w: Any) => w.type).filter(Boolean))).sort() as string[];
  const rows = warLog.filter((w: Any) =>
    (!type || w.type === type) && (!div || w.division === div) &&
    (!q.trim() || `${w.actorName} ${w.targetName} ${w.districtName} ${w.text}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <section className="dc-card" style={{ maxWidth: 760, margin: '0 auto' }}>
      <h3 style={{ marginTop: 0, color: NAVY }}>⚔ War Log</h3>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <input className="dc-input" style={{ flex: '2 1 180px' }} placeholder="Search player or district…" value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search war log" />
        <select className="dc-input" style={{ flex: '1 1 130px', width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Event type">
          <option value="">All events</option>
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="dc-input" style={{ flex: '1 1 130px', width: 'auto' }} value={div} onChange={(e) => setDiv(e.target.value)} aria-label="Division">
          <option value="">All divisions</option>
          {DIVISIONS.map((dv) => <option key={dv} value={dv}>{dv}</option>)}
        </select>
      </div>
      {rows.length === 0 && <p>No war events match. The map is quiet… for now.</p>}
      {rows.slice(0, 100).map((w: Any) => (
        <div key={w.id} className="dc-row" style={{ alignItems: 'flex-start' }}>
          <span style={{ fontSize: 20 }}>{w.type === 'capture' ? '⚔' : w.type === 'claim' ? '🏰' : w.type === 'revenge' ? '🔥' : w.type === 'siege' ? '💥' : w.type === 'shield' ? '🛡' : w.type === 'lock' ? '🔒' : '📣'}</span>
          <span style={{ flex: 1, overflowWrap: 'anywhere' }}>
            {w.text || <><b>{w.actorName}</b>{w.targetName ? <> → <b>{w.targetName}</b></> : null}{w.districtName ? <> · {w.districtName}</> : null}</>}
            <span style={{ display: 'block', fontSize: 13, color: '#64748b' }}>
              {w.division ? `${w.division} · ` : ''}{whenText(w.at)}{w.points ? ` · ${fmt(w.points)} pts` : ''}
            </span>
          </span>
        </div>
      ))}
    </section>
  );
}

/* ---------------- Rules ---------------- */
function RulesTab({ prizeNote }: Any) {
  const prices: [string, string][] = [
    ['Claim an empty district (always; no border needed if its division is completely empty)', '30 pts'],
    ['Capture an occupied district (border, no shield/lock)', '60 pts'],
    ['Revenge reclaim — first occupier only, once per season, within 24 hours', '30 pts'],
    ['Shield 12 hours (blocks capture & revenge)', '50 pts'],
    ['Shield 24 hours (absolute protection)', '100 pts'],
    ['Lock Level 1 / 2 / 3 (total invested)', '40 / 60 / 80 pts'],
    ['Siege: break Lock L1 / L2 / L3', '75 / 100 / 125 pts'],
  ];
  return (
    <section className="dc-card" style={{ maxWidth: 760, margin: '0 auto' }}>
      <h3 style={{ marginTop: 0, color: NAVY }}>📜 How to Play</h3>
      <ol style={{ paddingLeft: 22, lineHeight: 1.65, marginTop: 0 }}>
        <li>Claim an empty district for 30 points — always. Capturing a district someone else owns costs 60 points.</li>
        <li>If a whole division is completely empty, you can claim a district there with no border needed. Once anyone owns a district in that division, empty claims there must border your own district.</li>
        <li>Districts earn income only while you are online and active: ★ Tier 1 pays 12 pts/hr, Tier 2 pays 6/hr, Tier 3 pays 3/hr. You stay Online for 5 minutes after your last activity; at 5 minutes you become Idle and income pauses, and offline time also earns nothing and that time is not paid later. During 2X windows active income doubles.</li>
        <li>Expand by capturing enemy districts that border your own. Shielded or locked districts must be sieged first.</li>
        <li>Only the player who first occupied a district this season can take revenge on it, and only once. If it is captured from them, they get a 24-hour window to reclaim it for 30 points from anywhere. After that revenge, the district has 12-hour protection — nobody can claim, capture, siege or revenge it back.</li>
        <li>Defend with Shields and Locks. A 24-hour Shield blocks everything; after it expires there is a short shield cooldown.</li>
        <li>Earn more from the Daily Quiz (1 minute per question), Daily Missions, treasure districts and events like Border Rush and Supply Drop.</li>
        <li>Your Jela Point balance carries into the next week — it does not reset, and there is no weekly 100-point grant. A new player receives 100 points only when first joining District Conquest.</li>
        <li>The weekly season winner automatically receives 2 RP, 2 Golden Balls and 10 Plusses when the season resets.</li>
        <li>Form a 3-player squad, chat, and make alliances. Score comes from districts held over time — hold more, hold longer.</li>
        <li>When the season freezes, the champion enters the Hall of Fame and wears the champion frame next season.</li>
      </ol>
      <h4 style={{ color: NAVY }}>💰 Price List</h4>
      <table className="dc-table"><tbody>
        {prices.map(([a, b]) => <tr key={a}><td>{a}</td><td style={{ textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>{b}</td></tr>)}
      </tbody></table>
      <p style={{ fontSize: 14, color: '#475569' }}>Exact prices are always shown on the action button before you pay, including event discounts. Jela Points carry from week to week and do not convert into RP, AP, Plusses, coins or Taka.</p>
      {prizeNote && <p className="dc-banner" style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>🎁 {prizeNote}</p>}
    </section>
  );
}
