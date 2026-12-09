// ── Template Shop (2026-12-10) — TemplateStyles ─────────────────────────
// The visual systems of every purchasable template, ported from the
// preview artifacts (see preview_to_live_port skill: port the LOOK, not
// just the text). Each design is a `tpl-*` class applied by the owning
// component (Layout sidebar / mobile nav, Home title / card, profile
// identity card). Rules are scoped under `.layout-root` / `.tpl-scope`
// with higher specificity than the components' own <style> blocks so the
// template wins without touching the base styles. The default design of
// each slot is the base look — no class needed for it.
import React from 'react';

export const sidebarTplClass = (design?: string | null) =>
  design && design !== 'royal-navy' ? `tpl-sidebar-${design}` : 'tpl-sidebar-royal-navy';
export const mobileNavTplClass = (design?: string | null) =>
  design ? `tpl-mobilenav-${design}` : '';
export const homeTitleTplClass = (design?: string | null) =>
  design && design !== 'royal-gradient' ? `tpl-hometitle-${design}` : 'tpl-hometitle-royal-gradient';
export const homeCardTplClass = (design?: string | null) =>
  design && design !== 'royal-navy' ? `tpl-homecard-${design}` : 'tpl-homecard-royal-navy';
export const identityTplClass = (design?: string | null) =>
  design && design !== 'royal-navy' ? `tpl-identity-${design}` : 'tpl-identity-royal-navy';

const TemplateStyles: React.FC = () => (
  <style>{`
/* ═══════════ Template Shop — preview bar ═══════════ */
.tpl-preview-bar {
  position: fixed; left: 50%; transform: translateX(-50%);
  bottom: 92px; z-index: 90; width: min(92vw, 560px);
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  background: #101f4e; color: #eaf2ff; border: 1px solid rgba(251,191,36,.5);
  border-radius: 16px; padding: 10px 12px;
  box-shadow: 0 16px 34px -12px rgba(30,58,138,.55);
}
@media (min-width: 768px) { .tpl-preview-bar { bottom: 20px; } }
.tpl-preview-info { display: flex; align-items: center; gap: 8px; font-size: 13px; min-width: 0; }
.tpl-preview-eye { font-size: 16px; }
.tpl-preview-sub { color: #bcd4ff; font-size: 12px; }
.tpl-preview-actions { display: flex; gap: 6px; flex-shrink: 0; }
.tpl-preview-bar button { border: none; cursor: pointer; font-weight: 800; font-size: 12.5px; border-radius: 10px; padding: 8px 10px; }
.tpl-preview-apply, .tpl-preview-buy { background: linear-gradient(90deg, #2563eb, #3b82f6); color: #fff; }
.tpl-preview-buy-gc { background: linear-gradient(90deg, #f59e0b, #fbbf24); color: #451a03; }
.tpl-preview-exit { background: rgba(255,255,255,.14); color: #eaf2ff; }
.tpl-preview-bar button:disabled { opacity: .6; cursor: wait; }

/* ═══════════ SIDEBAR ═══════════
   Live sidebar keeps its items (Home / History / Apps / Alerts / Me +
   Features); only the LOOK changes. Royal Navy is the default. */
.layout-root .tpl-sidebar-royal-navy.layout-sidebar {
  background: linear-gradient(180deg, #1e3a8a 0%, #162c6b 55%, #101f4e 100%);
  color: #eaf2ff;
}
.layout-root .tpl-sidebar-royal-navy .brand-title { color: #fff; }
.layout-root .tpl-sidebar-royal-navy .brand-sub { color: rgba(234,242,255,.75); }
.layout-root .tpl-sidebar-royal-navy .sidebar-user-card {
  background: rgba(255,255,255,.09); border: 1px solid rgba(255,255,255,.14);
}
.layout-root .tpl-sidebar-royal-navy .user-name { color: #fff; }
.layout-root .tpl-sidebar-royal-navy .user-username { color: #c7d9f8; }
.layout-root .tpl-sidebar-royal-navy .sidebar-nav-item { color: #c7d9f8; }
.layout-root .tpl-sidebar-royal-navy .sidebar-nav-item:hover { background: rgba(255,255,255,.08); }
.layout-root .tpl-sidebar-royal-navy .nav-item-active {
  background: linear-gradient(90deg, #2563eb, #3b82f6); color: #fff;
  box-shadow: 0 6px 16px rgba(37,99,235,.4);
}
.layout-root .tpl-sidebar-royal-navy .nav-section-label { color: rgba(234,242,255,.55); }
.layout-root .tpl-sidebar-royal-navy .nav-badge { background: #ef4444; color: #fff; }
.layout-root .tpl-sidebar-royal-navy .sidebar-action-btn { color: #c7d9f8; }
.layout-root .tpl-sidebar-royal-navy .sidebar-action-btn:hover { background: rgba(255,255,255,.08); }

.layout-root .tpl-sidebar-clean-light.layout-sidebar {
  background: #ffffff; border-right: 1px solid #dbe7f7; color: #13294d;
}
.layout-root .tpl-sidebar-clean-light .brand-title { color: #1e3a8a; }
.layout-root .tpl-sidebar-clean-light .brand-sub { color: #5b7194; }
.layout-root .tpl-sidebar-clean-light .sidebar-user-card {
  background: transparent; border: none; border-top: 1px solid #e6effa; border-radius: 0;
}
.layout-root .tpl-sidebar-clean-light .user-name { color: #13294d; }
.layout-root .tpl-sidebar-clean-light .user-username { color: #5b7194; }
.layout-root .tpl-sidebar-clean-light .sidebar-nav-item { color: #3d5578; }
.layout-root .tpl-sidebar-clean-light .sidebar-nav-item:hover { background: #f0f7ff; }
.layout-root .tpl-sidebar-clean-light .nav-item-active { background: #e3efff; color: #1d4ed8; box-shadow: none; }
.layout-root .tpl-sidebar-clean-light .nav-section-label { color: #7d97bd; }
.layout-root .tpl-sidebar-clean-light .sidebar-action-btn { color: #3d5578; }

/* Slim Icon Rail: 84px rail, icon above a small label, navy gradient. */
.layout-root .tpl-sidebar-slim-rail.layout-sidebar {
  width: 84px; min-width: 84px;
  background: linear-gradient(180deg, #1e3a8a, #12245c);
  color: #c7d9f8; padding-left: 8px; padding-right: 8px;
}
.layout-root .tpl-sidebar-slim-rail .brand-title,
.layout-root .tpl-sidebar-slim-rail .brand-sub,
.layout-root .tpl-sidebar-slim-rail .sidebar-user-card,
.layout-root .tpl-sidebar-slim-rail .nav-section-label,
.layout-root .tpl-sidebar-slim-rail .sidebar-bottom .action-label { display: none; }
.layout-root .tpl-sidebar-slim-rail .sidebar-brand { justify-content: center; }
.layout-root .tpl-sidebar-slim-rail .sidebar-nav-item {
  flex-direction: column; gap: 2px; min-height: 52px; border-radius: 14px; padding: 8px 2px;
}
.layout-root .tpl-sidebar-slim-rail .sidebar-nav-item .nav-label {
  display: block; font-size: 10.5px; font-weight: 600;
}
.layout-root .tpl-sidebar-slim-rail .nav-item-active { background: #2563eb; color: #fff; }
.layout-root .tpl-sidebar-slim-rail .sidebar-bottom { align-items: center; }
/* Slim rail is 84px (preview) vs the 72px collapsed width — the main
   content margin follows the rail exactly on desktop. */
@media (min-width: 1024px) {
  .layout-root aside.tpl-sidebar-slim-rail + .layout-main { margin-left: 84px !important; }
}

/* ═══════════ MOBILE NAV ═══════════
   Live items stay (Home / History / Apps / Alerts / Me). The centre
   Apps item is the raised one (class .mobile-nav-centre, added in
   Layout). Floating Pill is the default. */
.layout-root .mobile-nav { background: transparent; }
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-inner {
  background: #fff; border-radius: 26px; margin: 0 14px 16px;
  padding: 10px 8px; box-shadow: 0 16px 34px -14px rgba(30,58,138,.45);
}
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-item { color: #7d97bd; }
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-item.mobile-item-active { color: #1d4ed8; }
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-item.mobile-item-active .mobile-active-bg { background: #e3efff; }
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-item.mobile-nav-centre {
  margin-top: -26px; background: linear-gradient(135deg, #3b82f6, #1d4ed8);
  border: 4px solid #f0f7ff; border-radius: 50%; width: 54px; height: 54px;
  flex: none; box-shadow: 0 10px 22px rgba(37,99,235,.45); color: #fff;
}
.layout-root .tpl-mobilenav-floating-pill .mobile-nav-item.mobile-nav-centre .mobile-label { color: #1d4ed8; }

.layout-root .tpl-mobilenav-royal-floating .mobile-nav-inner {
  background: linear-gradient(120deg, #16296b, #2563eb);
  border-radius: 24px; margin: 0 12px 12px; padding: 7px 6px;
  box-shadow: 0 16px 30px rgba(30,58,138,.42);
}
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item { color: #bcd4ff; }
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item.mobile-item-active { color: #fff; }
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item.mobile-item-active .mobile-active-bg { background: rgba(255,255,255,.16); }
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item.mobile-item-active .mobile-label { color: #f5b921; }
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item.mobile-nav-centre {
  margin-top: -26px; background: linear-gradient(145deg, #ffd34d, #f59e0b);
  border: 4px solid #f0f7ff; border-radius: 50%; width: 52px; height: 52px;
  flex: none; box-shadow: 0 10px 22px rgba(245,158,11,.5); color: #7c4a00;
}
.layout-root .tpl-mobilenav-royal-floating .mobile-nav-item.mobile-nav-centre .mobile-label { color: #f5b921; }

.layout-root .tpl-mobilenav-clean-light .mobile-nav-inner {
  background: #fff; border-top: 1px solid #d7e4fb; border-radius: 0; margin: 0; padding: 8px 6px 14px;
}
.layout-root .tpl-mobilenav-clean-light .mobile-nav-item { color: #8494b5; }
.layout-root .tpl-mobilenav-clean-light .mobile-nav-item.mobile-item-active { color: #2563eb; }
.layout-root .tpl-mobilenav-clean-light .mobile-nav-item.mobile-item-active .mobile-active-bg { background: #dbeafe; }

.layout-root .tpl-mobilenav-glass-blur .mobile-nav-inner {
  background: rgba(255,255,255,.62); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(255,255,255,.85); border-radius: 999px; margin: 0 12px 12px; padding: 7px 8px;
}
.layout-root .tpl-mobilenav-glass-blur .mobile-nav-item .mobile-label { display: none; }
.layout-root .tpl-mobilenav-glass-blur .mobile-nav-item.mobile-item-active { color: #fff; }
.layout-root .tpl-mobilenav-glass-blur .mobile-nav-item.mobile-item-active .mobile-active-bg {
  background: linear-gradient(145deg, #2563eb, #1e3a8a);
}

.layout-root .tpl-mobilenav-golden-premium .mobile-nav-inner {
  background: linear-gradient(160deg, #131f47, #0a1230);
  border: 1px solid rgba(245,185,33,.45); border-radius: 24px; margin: 0 12px 12px; padding: 7px 6px;
}
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item { color: #8fa3d4; }
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-item-active { color: #f5b921; }
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-item-active .mobile-active-bg { display: none; }
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-item-active::after {
  content: ''; position: absolute; bottom: 3px; left: 50%; transform: translateX(-50%);
  width: 16px; height: 3px; border-radius: 99px; background: #f5b921;
}
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-nav-centre {
  margin-top: -26px; background: linear-gradient(145deg, #ffe27a, #f5b921);
  border: 4px solid #f0f7ff; border-radius: 18px; width: 52px; height: 52px;
  flex: none; transform: rotate(45deg); color: #0a1230;
  box-shadow: 0 10px 22px rgba(245,185,33,.45);
}
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-nav-centre .mobile-icon-wrap,
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-nav-centre .mobile-emoji { transform: rotate(-45deg); }
.layout-root .tpl-mobilenav-golden-premium .mobile-nav-item.mobile-nav-centre .mobile-label { display: none; }

.layout-root .tpl-mobilenav-minimal-dot .mobile-nav-inner {
  background: #fff; border-top: 1px solid #eef3fd; border-radius: 0; margin: 0; padding: 9px 6px 16px; box-shadow: none;
}
.layout-root .tpl-mobilenav-minimal-dot .mobile-nav-item { color: #9aa9c7; }
.layout-root .tpl-mobilenav-minimal-dot .mobile-nav-item.mobile-item-active { color: #1e3a8a; }
.layout-root .tpl-mobilenav-minimal-dot .mobile-nav-item.mobile-item-active .mobile-active-bg { display: none; }
.layout-root .tpl-mobilenav-minimal-dot .mobile-nav-item.mobile-item-active::after {
  content: ''; position: absolute; bottom: 2px; left: 50%; transform: translateX(-50%);
  width: 5px; height: 5px; border-radius: 50%; background: #f5b921; box-shadow: 0 0 0 3px #fff3d1;
}

.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-inner {
  background: linear-gradient(90deg, #162c6b, #1e3a8a 50%, #162c6b);
  border-radius: 0; margin: 0; padding: 10px 8px;
}
.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-item { color: #bcd2f5; }
.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-item.mobile-item-active { color: #f5b301; }
.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-item.mobile-item-active .mobile-active-bg { display: none; }
.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-item.mobile-nav-centre {
  margin-top: -26px; background: linear-gradient(135deg, #fbbf24, #f59e0b);
  border: 4px solid #1a3377; border-radius: 50%; width: 54px; height: 54px;
  flex: none; box-shadow: 0 10px 22px rgba(245,158,11,.5); color: #3a2703;
}
.layout-root .tpl-mobilenav-royal-navy-bar .mobile-nav-item.mobile-nav-centre .mobile-label { color: #f5b301; }

.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-inner {
  background: #fff; border-top: 1px solid #dbe7f7; border-radius: 0; margin: 0; padding: 8px;
}
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item { color: #7d97bd; }
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item.mobile-item-active { color: #1d4ed8; }
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item.mobile-item-active .mobile-active-bg { display: none; }
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item.mobile-item-active::after {
  content: ''; position: absolute; bottom: 2px; left: 50%; transform: translateX(-50%);
  width: 5px; height: 5px; border-radius: 50%; background: #2563eb;
}
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item.mobile-nav-centre {
  margin-top: -26px; background: linear-gradient(135deg, #3b82f6, #1d4ed8);
  border: 4px solid #fff; border-radius: 50%; width: 54px; height: 54px;
  flex: none; box-shadow: 0 10px 22px rgba(37,99,235,.45); color: #fff;
}
.layout-root .tpl-mobilenav-clean-light-bar .mobile-nav-item.mobile-nav-centre .mobile-label { color: #1d4ed8; }

/* ═══════════ HOME TITLE ═══════════
   Applied to the Home header bar (.tpl-hometitle). Royal Gradient is
   the live default (PR #107). */
.tpl-hometitle-royal-gradient {
  background: linear-gradient(125deg, #172f6e 0%, #1e3a8a 38%, #2563eb 78%, #0ea5e9 115%) !important;
  color: #fff;
}
.tpl-hometitle-clean-light { background: #fff !important; color: #1e3a8a; box-shadow: 0 6px 18px rgba(30,58,138,.08); }
.tpl-hometitle-clean-light .tpl-title-wordmark { color: #1e3a8a !important; font-family: 'Plus Jakarta Sans', 'Inter', sans-serif !important; }
.tpl-hometitle-clean-light .tpl-title-tagline { color: #7c90b4 !important; }
.tpl-hometitle-golden-premium {
  background: linear-gradient(130deg, #0b1a3d, #16294d 60%, #1e3a8a) !important;
  border-bottom: 2px solid #c9a227; color: #e7c65a;
}
.tpl-hometitle-golden-premium .tpl-title-wordmark {
  font-family: 'DM Serif Display', serif !important;
  background: linear-gradient(92deg, #f6e27a, #d4af37 45%, #aa8a2e 80%, #f1d97c);
  -webkit-background-clip: text; background-clip: text; color: transparent !important;
}
.tpl-hometitle-golden-premium .tpl-title-tagline { color: #b9c6e2 !important; text-transform: uppercase; letter-spacing: .14em; font-size: 10px !important; }
.tpl-hometitle-fun-rounded { background: #dbeafe !important; border-radius: 0 0 26px 26px; color: #1d4ed8; }
.tpl-hometitle-fun-rounded .tpl-title-wordmark { color: #1d4ed8 !important; font-family: 'Nunito', 'Inter', sans-serif !important; font-weight: 900 !important; }
.tpl-hometitle-fun-rounded .tpl-title-tagline { color: #4b6ea8 !important; font-family: 'Baloo Da 2', cursive !important; }
.tpl-hometitle-minimal-modern { background: #fff !important; border-bottom: 1px solid #e3edfb; color: #111f3d; }
.tpl-hometitle-minimal-modern .tpl-title-wordmark { color: #111f3d !important; letter-spacing: -.03em; text-transform: lowercase; }
.tpl-hometitle-minimal-modern .tpl-title-tagline { display: none !important; }

/* ═══════════ HOME MAIN CARD ═══════════
   Applied to the Home greeting/hero card (.tpl-homecard). Royal Navy
   is the default. */
.tpl-homecard-royal-navy {
  background: linear-gradient(140deg, #081638 0%, #0b1e4b 45%, #1e3a8a 100%) !important;
  color: #fff;
}
.tpl-homecard-clean-light { background: #f0f7ff !important; color: #0f2148; }
.tpl-homecard-sky-glass {
  background: linear-gradient(130deg, #1e3a8a 0%, #2563eb 55%, #0ea5e9 115%) !important;
  color: #fff;
}
.tpl-homecard-golden-premium {
  background: radial-gradient(420px 200px at 85% -30%, rgba(245,179,1,.5), transparent 62%), linear-gradient(125deg, #050f2a, #0b1e4b 58%, #173a7d) !important;
  color: #fff;
}
.tpl-homecard-compact-minimal {
  background: linear-gradient(125deg, #172f6e, #1e3a8a 45%, #2563eb) !important;
  color: #fff;
}

/* ═══════════ HOME TITLE — logo + icons per variant ═══════════ */
.tpl-hometitle-clean-light .tpl-title-logo {
  background: linear-gradient(135deg, #1e3a8a, #2563eb) !important; border-color: transparent !important;
  box-shadow: 0 6px 14px rgba(30,58,138,.3);
}
.tpl-hometitle-clean-light .tpl-title-icon { background: #eaf2fe !important; border-color: transparent !important; color: #1e3a8a !important; }
.tpl-hometitle-golden-premium .tpl-title-logo {
  background: transparent !important; border: 1.5px solid #c9a227 !important; color: #e7c65a !important;
  font-family: 'DM Serif Display', serif !important; border-radius: 50% !important;
}
.tpl-hometitle-golden-premium .tpl-title-icon { background: transparent !important; border: 1px solid rgba(201,162,39,.55) !important; color: #e7c65a !important; }
.tpl-hometitle-fun-rounded .tpl-title-logo {
  background: linear-gradient(135deg, #f59e0b, #f97316) !important; border-color: transparent !important;
  border-radius: 50% !important; font-family: 'Nunito', sans-serif !important; font-weight: 900 !important;
  box-shadow: 0 6px 14px rgba(249,115,22,.4);
}
.tpl-hometitle-fun-rounded .tpl-title-icon { background: #fff !important; border-color: transparent !important; color: #1d4ed8 !important; box-shadow: 0 4px 10px rgba(30,58,138,.15); }
.tpl-hometitle-minimal-modern .tpl-title-logo {
  width: 14px !important; height: 14px !important; min-width: 14px; border-radius: 50% !important;
  background: linear-gradient(135deg, #2563eb, #0ea5e9) !important; border: none !important;
  font-size: 0 !important; padding: 0 !important;
}
.tpl-hometitle-minimal-modern .tpl-title-icon { background: transparent !important; border: none !important; color: #33456b !important; }

/* ═══════════ HOME CARD — inner elements per variant ═══════════
   The live card keeps its elements (greeting, clock, date, LIVE chip,
   ticker, online line). The preview's XP/Level/Online stats grid is NOT
   ported: the live card has no such elements, and adding them would be
   new content, not a template. Only the look of the existing elements
   changes. */
.tpl-homecard-clean-light { background: #ffffff !important; border: 1px solid #cfe0f5 !important; box-shadow: 0 8px 22px rgba(37,99,235,.1); }
.tpl-homecard-clean-light .tpl-card-eyebrow { color: #2563eb !important; }
.tpl-homecard-clean-light .tpl-card-greeting { color: #1e3a8a !important; }
.tpl-homecard-clean-light .tpl-card-sub { color: #4b6390 !important; }
.tpl-homecard-clean-light .tpl-card-clock { color: #1e3a8a !important; }
.tpl-homecard-clean-light .tpl-card-date { color: #4b6390 !important; }
.tpl-homecard-clean-light .tpl-card-live { background: #ecfdf5 !important; color: #047857 !important; }
.tpl-hc-clean-light .tpl-card-ticker { background: #fff !important; border-color: #cfe0f5 !important; }
.tpl-hc-clean-light .tpl-card-ticker .whitespace-nowrap { color: #0f2148 !important; }
.tpl-hc-clean-light .tpl-card-ticker-tag { background: #2563eb !important; color: #fff !important; }
.tpl-hc-clean-light .tpl-card-online { color: #047857 !important; }

.tpl-homecard-sky-glass .tpl-card-eyebrow { color: #dbeafe !important; }
.tpl-homecard-sky-glass .tpl-card-greeting { font-size: 23px !important; }
.tpl-homecard-sky-glass .tpl-card-clock { font-size: 26px !important; }
.tpl-homecard-sky-glass .tpl-card-live { background: rgba(255,255,255,.22) !important; }
.tpl-hc-sky-glass .tpl-card-ticker { border-radius: 999px !important; background: rgba(8,22,56,.28) !important; }
.tpl-hc-sky-glass .tpl-card-online { color: #dbeafe !important; }

.tpl-homecard-golden-premium .tpl-card-eyebrow { color: #fde68a !important; }
.tpl-homecard-golden-premium .tpl-card-greeting { color: #fff !important; }
.tpl-homecard-golden-premium .tpl-card-live { background: rgba(251,191,36,.16) !important; color: #fde68a !important; border: 1px solid rgba(251,191,36,.4); }
.tpl-hc-golden-premium .tpl-card-ticker-tag { background: linear-gradient(90deg, #f59e0b, #fcd34d) !important; color: #451a03 !important; }
.tpl-hc-golden-premium .tpl-card-online { color: #bcd4ff !important; }

.tpl-homecard-compact-minimal .tpl-card-live { display: none !important; }
.tpl-homecard-compact-minimal .tpl-card-greeting { font-size: 16.5px !important; }
.tpl-homecard-compact-minimal .tpl-card-clock { font-size: 16px !important; }
.tpl-hc-compact-minimal .tpl-card-ticker { border-radius: 10px !important; padding-top: 7px !important; padding-bottom: 7px !important; }
.tpl-hc-compact-minimal .tpl-card-online { color: #bcd4ff !important; }

.tpl-hc-royal-navy .tpl-card-online { color: #bcd4ff !important; }

/* ═══════════ PROFILE IDENTITY CARD ═══════════
   The identity card is its own component (ProfileIdentityCard) — the
   variants live there as inline styles + these two helpers. */
.tpl-identity-royal-navy .tpl-identity-session { background: rgba(255,255,255,.13); color: #bbf7d0; }
.tpl-identity-royal-navy .tpl-identity-today { background: rgba(245,185,33,.18); }
.tpl-identity-royal-navy .tpl-identity-today-label { color: #fde68a; }
.tpl-identity-royal-navy .tpl-identity-signout { background: #fff; color: #b91c1c; }
.tpl-identity-royal-navy .tpl-identity-mini-btn { background: rgba(255,255,255,.15); border-color: rgba(255,255,255,.25); color: #fff; }
.tpl-identity-clean-light .tpl-identity-session { background: #dcfce7; color: #15803d; }
.tpl-identity-clean-light .tpl-identity-today { background: #f0f7ff; border: 1px solid #d3e3f8; }
.tpl-identity-clean-light .tpl-identity-today:nth-child(2) { background: #fffbeb; border-color: #fde68a; }
.tpl-identity-clean-light .tpl-identity-today-label { color: #5b7194; }
.tpl-identity-clean-light .tpl-identity-signout { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
.tpl-identity-clean-light .tpl-identity-mini-btn { background: #eff6ff; border-color: #cfe0f5; color: #1d4ed8; }
.tpl-identity-compact .tpl-identity-session { background: rgba(255,255,255,.13); color: #bbf7d0; }
.tpl-identity-compact .tpl-identity-today { background: rgba(245,185,33,.16); }
.tpl-identity-compact .tpl-identity-today-label { color: #fde68a; }
.tpl-identity-compact .tpl-identity-signout { background: rgba(255,255,255,.12); color: #fecaca; }
.tpl-identity-compact .tpl-identity-mini-btn { background: rgba(255,255,255,.15); border-color: rgba(255,255,255,.25); color: #fff; }
@media (max-width: 540px) {
  .tpl-identity-card { padding: 14px !important; border-radius: 20px !important; }
  .tpl-identity-card h1 { font-size: .94rem !important; white-space: nowrap; }
  .tpl-identity-card .grid-cols-2 { gap: 6px !important; }
}
`}</style>
);

export default TemplateStyles;
