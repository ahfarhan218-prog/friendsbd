// ── Template Shop (2026-12-10) — Templates page (/templates) ───────────
// (Moved off /elite-tools 2026-12-10; the shop itself is unchanged.)
// Elite-only section. Categories are bought (RP or GC, server-side
// atomic purchase, valid 30 days); buying a category unlocks ALL its
// designs, then the user switches freely. Preview shows a design live
// on the user's own page BEFORE buying — preview grants and deducts
// nothing; the floating preview bar is where buying happens.
// Profile themes (Elite Phase 2) are an Elite benefit, not a purchase:
// any active Elite member may apply any theme through the existing
// PATCH /users/me/profile-theme (Elite-checked server-side). There is
// no Identity category any more (removed 2026-12-10).
import React, { useState } from 'react';
import { useTemplates } from './TemplateContext';
import { eliteApi } from '../services/siteFeatures';
import {
  TEMPLATE_ALL_PACKAGE,
  TEMPLATE_CATEGORY_PRICES,
  TEMPLATE_DESIGNS,
  TEMPLATE_DESIGN_LABELS,
  TEMPLATE_SLOT_CATEGORY,
  TEMPLATE_SLOT_LABELS,
  TemplateCurrency,
  TemplatePurchasableCategory,
  TemplateSlot,
  formatTemplateExpiry,
  isTemplateOwned,
  templatePurchaseFor,
} from '../utils/templates';
import { triggerToast } from './NotificationToast';

// Mini swatch backgrounds — the design's signature look, so each row
// reads at a glance. (Full live preview is the Preview button.)
const DESIGN_SWATCH: Record<string, string> = {
  'sidebar:royal-navy': 'linear-gradient(180deg,#1e3a8a,#101f4e)',
  'sidebar:clean-light': '#ffffff',
  'sidebar:slim-rail': 'linear-gradient(180deg,#1e3a8a,#12245c)',
  'mobileNav:royal-floating': 'linear-gradient(120deg,#16296b,#2563eb)',
  'mobileNav:clean-light': '#ffffff',
  'mobileNav:glass-blur': 'linear-gradient(135deg,rgba(37,99,235,.55),rgba(255,255,255,.7))',
  'mobileNav:golden-premium': 'linear-gradient(160deg,#131f47,#0a1230)',
  'mobileNav:minimal-dot': '#ffffff',
  'mobileNav:floating-pill': '#ffffff',
  'mobileNav:royal-navy-bar': 'linear-gradient(90deg,#162c6b,#1e3a8a)',
  'mobileNav:clean-light-bar': '#ffffff',
  'homeTitle:royal-gradient': 'linear-gradient(125deg,#172f6e,#2563eb 78%,#0ea5e9)',
  'homeTitle:clean-light': '#ffffff',
  'homeTitle:golden-premium': 'linear-gradient(130deg,#0b1a3d,#1e3a8a)',
  'homeTitle:fun-rounded': '#dbeafe',
  'homeTitle:minimal-modern': '#ffffff',
  'homeCard:royal-navy': 'linear-gradient(140deg,#081638,#1e3a8a)',
  'homeCard:clean-light': '#f0f7ff',
  'homeCard:sky-glass': 'linear-gradient(130deg,#1e3a8a,#0ea5e9)',
  'homeCard:golden-premium': 'linear-gradient(125deg,#050f2a,#173a7d)',
  'homeCard:compact-minimal': 'linear-gradient(125deg,#172f6e,#2563eb)',
  'homeProfileCard:royal-navy': 'linear-gradient(140deg,#081638,#1e3a8a)',
  'homeProfileCard:clean-light': '#ffffff',
  'homeProfileCard:compact-slim': '#f0f7ff',
};

// Profile themes (Elite Phase 2) — gradient + label, from EliteIdentity.
const PROFILE_THEMES: { id: string; label: string; gradient: string }[] = [
  { id: 'default', label: 'Default', gradient: 'linear-gradient(135deg,#2563eb,#1e3a8a)' },
  { id: 'ocean', label: 'Ocean', gradient: 'linear-gradient(135deg,#0ea5e9,#0369a1)' },
  { id: 'midnight', label: 'Midnight', gradient: 'linear-gradient(135deg,#1e293b,#0f172a)' },
  { id: 'sunset', label: 'Sunset', gradient: 'linear-gradient(135deg,#f59e0b,#ef4444)' },
  { id: 'royal', label: 'Royal', gradient: 'linear-gradient(135deg,#7c3aed,#4c1d95)' },
];

const CATEGORY_SLOTS: Record<TemplatePurchasableCategory, TemplateSlot[]> = {
  home: ['homeTitle', 'homeCard'],
  nav: ['sidebar', 'mobileNav'],
  profileCard: ['homeProfileCard'],
};

const TemplateShop: React.FC = () => {
  const { loaded, isElite, catalog, active, preview, setPreview, clearPreview, apply, purchase, refresh, balances } = useTemplates();
  const [busy, setBusy] = useState<string | null>(null);
  const [themePreview, setThemePreview] = useState<string | null>(null);
  const [appliedTheme, setAppliedTheme] = useState<string | null>(null);

  const purchases = catalog?.purchases || [];
  const categories = catalog?.categories || (Object.keys(TEMPLATE_CATEGORY_PRICES) as TemplatePurchasableCategory[]).map((id) => ({ id, ...TEMPLATE_CATEGORY_PRICES[id] }));
  const allPkg = catalog?.allPackage || { id: 'all' as const, ...TEMPLATE_ALL_PACKAGE };
  // All Package copy is computed from the category set, never hardcoded:
  // the singles total and the saving move when a category is added.
  const singlesRp = categories.reduce((s, c) => s + c.rp, 0);
  const singlesGc = categories.reduce((s, c) => s + c.gc, 0);
  const savePct = singlesRp > 0 && singlesGc > 0
    ? Math.max(
        Math.round(((singlesRp - allPkg.rp) / singlesRp) * 100),
        Math.round(((singlesGc - allPkg.gc) / singlesGc) * 100),
      )
    : 0;

  const doBuy = async (item: TemplatePurchasableCategory | 'all', currency: TemplateCurrency) => {
    if (!isElite) return;
    setBusy(`buy-${item}-${currency}`);
    const res = await purchase(item, currency);
    setBusy(null);
    triggerToast({
      id: `tpl-${item}-${Date.now()}`,
      senderId: 'system', senderName: 'Templates', senderAvatar: '',
      type: 'SYSTEM',
      message: res.success
        ? `${item === 'all' ? 'All Package' : TEMPLATE_CATEGORY_PRICES[item as TemplatePurchasableCategory]?.label || item} unlocked for 30 days!`
        : (res.error || 'Purchase failed.'),
      timestamp: Date.now(), isRead: false,
    });
  };

  const doApply = async (slot: TemplateSlot, design: string) => {
    setBusy(`apply-${slot}-${design}`);
    const ok = await apply(slot, design);
    setBusy(null);
    if (ok) {
      triggerToast({
        id: `tpl-apply-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: `${TEMPLATE_DESIGN_LABELS[slot][design]} applied.`,
        timestamp: Date.now(), isRead: false,
      });
    }
  };

  const doApplyTheme = async (themeId: string) => {
    setBusy(`theme-${themeId}`);
    try {
      await eliteApi.setProfileTheme(themeId);
      setAppliedTheme(themeId);
      await refresh();
      triggerToast({
        id: `tpl-theme-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: 'Profile theme applied.',
        timestamp: Date.now(), isRead: false,
      });
    } catch (err: any) {
      triggerToast({
        id: `tpl-theme-fail-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: err?.message || 'Could not apply this theme.',
        timestamp: Date.now(), isRead: false,
      });
    } finally {
      setBusy(null);
    }
  };

  const allOwned = purchases.some((p) => p.item === 'all' && p.expiresAt > Date.now());
  const allPurchase = purchases.filter((p) => p.item === 'all' && p.expiresAt > Date.now()).sort((a, b) => b.expiresAt - a.expiresAt)[0];

  return (
    <div className="bg-white border border-[#cfe0f5] rounded-2xl shadow-sm overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-[#e6effa]" style={{ background: 'linear-gradient(120deg,#081638,#0b1e4b 55%,#173a7d)' }}>
        <h2 className="text-lg sm:text-xl font-black text-white">🎨 Templates</h2>
        <p className="text-xs sm:text-sm text-blue-100 mt-1">
          Redesign your sidebar, mobile nav, home and home profile card. Buy a category once — switch freely among its designs for 30 days, then renew. Preview any design live before you buy; preview charges nothing.
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className="px-2.5 py-1 rounded-full text-xs font-black bg-white/15 text-white">💎 {balances.rp} RP</span>
          <span className="px-2.5 py-1 rounded-full text-xs font-black bg-amber-400/20 text-amber-200">🪙 {balances.gc} GC</span>
          {!isElite && <span className="px-2.5 py-1 rounded-full text-xs font-black bg-rose-500/20 text-rose-200">Elite only — subscribe to buy</span>}
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-5">
        {/* All Package */}
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-black text-[#1e3a8a]">👑 All Package <span className="ml-1 px-2 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-700">UP TO {savePct}% SAVE</span></p>
              <p className="text-xs text-slate-600 mt-0.5">Everything — {categories.map((c) => c.label).join(' · ')} — for 30 days. Singles total {singlesRp} RP / {singlesGc} GC.</p>
              {allPurchase && <p className="text-xs font-bold text-emerald-700 mt-1">Owned until {formatTemplateExpiry(allPurchase.expiresAt)}</p>}
            </div>
            <div className="flex gap-2">
              <button disabled={!isElite || busy !== null} onClick={() => doBuy('all', 'RP')} className="px-3.5 py-2.5 rounded-xl bg-[#2563eb] text-white text-sm font-black disabled:opacity-50">
                {busy === 'buy-all-RP' ? 'Buying…' : `Buy ${allPkg.rp} RP`}
              </button>
              <button disabled={!isElite || busy !== null} onClick={() => doBuy('all', 'GC')} className="px-3.5 py-2.5 rounded-xl bg-amber-400 text-amber-900 text-sm font-black disabled:opacity-50">
                {busy === 'buy-all-GC' ? 'Buying…' : `Buy ${allPkg.gc} GC`}
              </button>
            </div>
          </div>
        </div>

        {/* Categories */}
        {categories.map((cat) => {
          const owned = isTemplateOwned(purchases, cat.id);
          const catPurchase = templatePurchaseFor(purchases, cat.id);
          return (
            <div key={cat.id} className="rounded-2xl border border-[#cfe0f5] overflow-hidden">
              <div className="px-4 py-3 bg-[#f0f7ff] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-black text-[#1e3a8a]">{cat.label}</p>
                  <p className="text-xs text-slate-500">
                    {owned
                      ? `Owned until ${catPurchase ? formatTemplateExpiry(catPurchase.expiresAt) : ''}${allOwned ? ' (All Package)' : ''}`
                      : `Buy once, switch freely for 30 days`}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button disabled={!isElite || owned || busy !== null} onClick={() => doBuy(cat.id, 'RP')} className="px-3 py-2 rounded-xl bg-[#2563eb] text-white text-xs font-black disabled:opacity-50">
                    {busy === `buy-${cat.id}-RP` ? 'Buying…' : owned ? 'Owned ✓' : `Buy ${cat.rp} RP`}
                  </button>
                  <button disabled={!isElite || owned || busy !== null} onClick={() => doBuy(cat.id, 'GC')} className="px-3 py-2 rounded-xl bg-amber-400 text-amber-900 text-xs font-black disabled:opacity-50">
                    {busy === `buy-${cat.id}-GC` ? 'Buying…' : owned ? 'Owned ✓' : `Buy ${cat.gc} GC`}
                  </button>
                </div>
              </div>

              {/* Designs in this category */}
              <div className="divide-y divide-[#eef3fd]">
                {CATEGORY_SLOTS[cat.id].map((slot) => (
                  <div key={slot} className="px-4 py-3">
                    <p className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-2">{TEMPLATE_SLOT_LABELS[slot]}</p>
                    <div className="space-y-2">
                      {(catalog?.designs?.[slot] || TEMPLATE_DESIGNS[slot]).map((design) => {
                        const label = (catalog?.designLabels?.[slot]?.[design]) || TEMPLATE_DESIGN_LABELS[slot][design] || design;
                        const isActive = active[slot] === design;
                        const isPreviewing = preview?.slot === slot && preview?.design === design;
                        const isDefault = design === (catalog?.defaults?.[slot] || '');
                        const canApply = isDefault || owned;
                        return (
                          <div key={design} className={`flex items-center gap-3 rounded-xl px-2 py-2 ${isActive ? 'bg-[#e3efff]' : ''}`}>
                            <span
                              className="w-11 h-11 rounded-xl shrink-0 border border-[#cfe0f5] shadow-sm"
                              style={{ background: DESIGN_SWATCH[`${slot}:${design}`] || '#e3efff' }}
                              aria-hidden
                            />
                            <span className="flex-1 min-w-0">
                              <span className="block text-sm font-black text-slate-900 truncate">{label}</span>
                              <span className="block text-[11px] text-slate-500">
                                {isActive ? 'Currently applied' : isDefault ? 'Site default — free to use' : owned ? 'Owned' : `Locked — buy ${cat.label}`}
                              </span>
                            </span>
                            <button
                              onClick={() => (isPreviewing ? clearPreview() : setPreview(slot, design, label))}
                              className={`px-3 py-2 rounded-xl text-xs font-black shrink-0 ${isPreviewing ? 'bg-slate-900 text-white' : 'bg-[#eff6ff] border border-[#cfe0f5] text-blue-700'}`}
                            >
                              {isPreviewing ? 'Stop preview' : '👁️ Preview'}
                            </button>
                            <button
                              disabled={!canApply || isActive || busy === `apply-${slot}-${design}`}
                              onClick={() => doApply(slot, design)}
                              className="px-3 py-2 rounded-xl text-xs font-black shrink-0 bg-[#2563eb] text-white disabled:opacity-40"
                            >
                              {busy === `apply-${slot}-${design}` ? 'Applying…' : isActive ? 'Applied ✓' : canApply ? 'Apply' : '🔒 Locked'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

              </div>
            </div>
          );
        })}

        {/* Profile themes — an Elite benefit, not a purchase: any active
            Elite member may apply any theme. Preview shows the theme on
            a sample card; Apply sets it on your profile. */}
        <div className="rounded-2xl border border-[#cfe0f5] overflow-hidden">
          <div className="px-4 py-3 bg-[#f0f7ff]">
            <p className="font-black text-[#1e3a8a]">Profile Theme</p>
            <p className="text-xs text-slate-500">Included with Elite — no separate price. Preview shows the theme on a sample card; Apply sets it on your profile.</p>
          </div>
          <div className="px-4 py-3">
            <div className="space-y-2">
              {PROFILE_THEMES.map((t) => {
                const canApply = t.id === 'default' || isElite;
                const isPreviewing = themePreview === t.id;
                return (
                  <div key={t.id}>
                    <div className="flex items-center gap-3 rounded-xl px-2 py-2">
                      <span className="w-11 h-11 rounded-xl shrink-0 border border-[#cfe0f5] shadow-sm" style={{ background: t.gradient }} aria-hidden />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-black text-slate-900 truncate">{t.label}</span>
                        <span className="block text-[11px] text-slate-500">{t.id === 'default' ? 'Site default — free to use' : isElite ? 'Elite benefit' : 'Locked — Elite only'}</span>
                      </span>
                      <button
                        onClick={() => setThemePreview(isPreviewing ? null : t.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-black shrink-0 ${isPreviewing ? 'bg-slate-900 text-white' : 'bg-[#eff6ff] border border-[#cfe0f5] text-blue-700'}`}
                      >
                        {isPreviewing ? 'Hide preview' : '👁️ Preview'}
                      </button>
                      <button
                        disabled={!canApply || busy === `theme-${t.id}`}
                        onClick={() => doApplyTheme(t.id)}
                        className="px-3 py-2 rounded-xl text-xs font-black shrink-0 bg-[#2563eb] text-white disabled:opacity-40"
                      >
                        {busy === `theme-${t.id}` ? 'Applying…' : appliedTheme === t.id ? 'Applied ✓' : canApply ? 'Apply' : '🔒 Locked'}
                      </button>
                    </div>
                    {isPreviewing && (
                      <div className="mx-2 mb-2 rounded-xl p-3 text-white" style={{ background: t.gradient }}>
                        <p className="text-sm font-black">Sample Name 👑</p>
                        <p className="text-xs opacity-80">@sample · This is how your profile header looks in {t.label}.</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {!loaded && <p className="text-xs text-slate-500 text-center">Loading your templates…</p>}
      </div>
    </div>
  );
};

export default TemplateShop;
