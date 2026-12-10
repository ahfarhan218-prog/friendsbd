// ── Template Shop (2026-12-10; Identity Card removed 2026-12-10) ──────
// Client mirror of server/utils/templates.js ──
// The server is the source of truth for prices, ownership and expiry
// (GET /api/templates returns the catalog + the caller's purchases).
// This file only holds the design ids, labels and the built-in defaults
// so the shop can render before the fetch lands. Never price, grant or
// expire anything from here. Catalog: Home + Nav + Home Profile Card
// categories and the All Package; profile themes are an Elite benefit,
// not a purchase.
import type { User } from '../types';

export type TemplateSlot = 'sidebar' | 'mobileNav' | 'homeTitle' | 'homeCard' | 'homeProfileCard';
export type TemplateCategory = 'home' | 'nav' | 'all';
// A category a user can buy on its own. 'all' is the bundle, not a
// purchasable category — TemplateCategory stays 'home' | 'nav' | 'all'.
export type TemplatePurchasableCategory = Exclude<TemplateCategory, 'all'> | 'profileCard';
export type TemplateCurrency = 'RP' | 'GC';

export interface UiTemplates {
  sidebar?: string;
  mobileNav?: string;
  homeTitle?: string;
  homeCard?: string;
  homeProfileCard?: string;
}

export interface TemplatePurchase {
  item: TemplatePurchasableCategory | 'all';
  currency: 'RP' | 'GC' | 'ADMIN';
  amount: number;
  purchasedAt: number;
  expiresAt: number;
  grantedBy?: string | null;
}

export interface TemplateCatalog {
  categories: { id: TemplatePurchasableCategory; label: string; rp: number; gc: number }[];
  allPackage: { id: 'all'; label: string; rp: number; gc: number };
  designs: Record<string, string[]>;
  designLabels: Record<string, Record<string, string>>;
  slotLabels: Record<string, string>;
  slotCategory: Record<string, string>;
  validityDays: number;
  defaults: UiTemplates;
  isElite: boolean;
  purchases: TemplatePurchase[];
  active: UiTemplates;
  uiTemplates: UiTemplates;
  balances: { rp: number; gc: number };
}

export const TEMPLATE_SLOT_ORDER: TemplateSlot[] = ['sidebar', 'mobileNav', 'homeTitle', 'homeCard', 'homeProfileCard'];

export const TEMPLATE_DESIGNS: Record<TemplateSlot, string[]> = {
  sidebar: ['royal-navy', 'clean-light', 'slim-rail'],
  mobileNav: ['royal-floating', 'clean-light', 'glass-blur', 'golden-premium', 'minimal-dot', 'floating-pill', 'royal-navy-bar', 'clean-light-bar'],
  homeTitle: ['royal-gradient', 'clean-light', 'golden-premium', 'fun-rounded', 'minimal-modern'],
  homeCard: ['royal-navy', 'clean-light', 'sky-glass', 'golden-premium', 'compact-minimal'],
  homeProfileCard: ['royal-navy', 'clean-light', 'compact-slim'],
};

export const TEMPLATE_DESIGN_LABELS: Record<TemplateSlot, Record<string, string>> = {
  sidebar: { 'royal-navy': 'Royal Navy', 'clean-light': 'Clean Light', 'slim-rail': 'Slim Icon Rail' },
  mobileNav: {
    'royal-floating': 'Royal Floating', 'clean-light': 'Clean Light', 'glass-blur': 'Glass Blur',
    'golden-premium': 'Golden Premium', 'minimal-dot': 'Minimal Dot', 'floating-pill': 'Floating Pill',
    'royal-navy-bar': 'Royal Navy Bar', 'clean-light-bar': 'Clean Light Bar',
  },
  homeTitle: {
    'royal-gradient': 'Royal Gradient', 'clean-light': 'Clean Light', 'golden-premium': 'Golden Premium',
    'fun-rounded': 'Fun Rounded', 'minimal-modern': 'Minimal Modern',
  },
  homeCard: {
    'royal-navy': 'Royal Navy', 'clean-light': 'Clean Light', 'sky-glass': 'Sky Glass',
    'golden-premium': 'Golden Premium', 'compact-minimal': 'Compact Minimal',
  },
  homeProfileCard: { 'royal-navy': 'Royal Navy', 'clean-light': 'Clean Light', 'compact-slim': 'Compact Slim' },
};

export const TEMPLATE_SLOT_LABELS: Record<TemplateSlot, string> = {
  sidebar: 'Sidebar',
  mobileNav: 'Mobile Nav Bar',
  homeTitle: 'Home Title',
  homeCard: 'Home Main Card',
  homeProfileCard: 'Home Profile Card',
};

export const TEMPLATE_SLOT_CATEGORY: Record<TemplateSlot, TemplatePurchasableCategory> = {
  sidebar: 'nav',
  mobileNav: 'nav',
  homeTitle: 'home',
  homeCard: 'home',
  homeProfileCard: 'profileCard',
};

// Prices — server-side table mirrored for display only. The purchase call
// sends only item + currency; the server looks up the cost and debits.
export const TEMPLATE_CATEGORY_PRICES: Record<TemplatePurchasableCategory, { label: string; rp: number; gc: number }> = {
  home: { label: 'Home Change', rp: 15, gc: 25 },
  nav: { label: 'Nav Bar', rp: 30, gc: 50 },
  profileCard: { label: 'Home Profile Card', rp: 15, gc: 25 },
};
export const TEMPLATE_ALL_PACKAGE = { label: 'All Package', rp: 35, gc: 60 };

// The user's picks — initial site defaults (server DEFAULT_TEMPLATES).
export const TEMPLATE_DEFAULTS: UiTemplates = {
  sidebar: 'royal-navy',
  mobileNav: 'floating-pill',
  homeTitle: 'royal-gradient',
  homeCard: 'royal-navy',
  homeProfileCard: 'royal-navy',
};

export function isTemplateOwned(purchases: TemplatePurchase[], category: TemplatePurchasableCategory, now = Date.now()): boolean {
  return purchases.some((p) => p.expiresAt > now && (p.item === category || p.item === 'all'));
}

export function templatePurchaseFor(purchases: TemplatePurchase[], category: TemplatePurchasableCategory, now = Date.now()): TemplatePurchase | undefined {
  const mine = purchases
    .filter((p) => p.expiresAt > now && (p.item === category || p.item === 'all'))
    .sort((a, b) => b.expiresAt - a.expiresAt);
  return mine[0];
}

export function formatTemplateExpiry(expiresAt: number): string {
  return new Date(expiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Effective templates for rendering: preview override wins, then the
// server-resolved active set, then the built-in defaults. The server
// already resolved ownership/expiry into `active` — the client never
// re-decides it.
export function resolveActiveTemplates(user: User | null | undefined, serverActive?: UiTemplates | null): UiTemplates {
  const stored = (user as any)?.uiTemplates as UiTemplates | undefined;
  return {
    sidebar: serverActive?.sidebar || stored?.sidebar || TEMPLATE_DEFAULTS.sidebar,
    mobileNav: serverActive?.mobileNav || stored?.mobileNav || TEMPLATE_DEFAULTS.mobileNav,
    homeTitle: serverActive?.homeTitle || stored?.homeTitle || TEMPLATE_DEFAULTS.homeTitle,
    homeCard: serverActive?.homeCard || stored?.homeCard || TEMPLATE_DEFAULTS.homeCard,
    homeProfileCard: serverActive?.homeProfileCard || stored?.homeProfileCard || TEMPLATE_DEFAULTS.homeProfileCard,
  };
}
