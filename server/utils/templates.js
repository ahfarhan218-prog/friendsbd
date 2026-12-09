// ── Template Shop (2026-12-10) ──────────────────────────────────────────
// Server-side source of truth for the Elite Tools Templates section.
// The client NEVER decides prices, ownership or expiry: it only displays
// what these helpers / the /api/templates routes return.
//
// Catalog: 3 purchasable categories + the All Package. Each category
// unlocks every design in its slots; buying a category means buying the
// category, never a single design (there is no per-design price).
//   home     → homeTitle + homeCard designs
//   nav      → sidebar + mobileNav designs
//   identity → identityCard designs + profile themes (Elite Phase 2)
//   all      → everything (25% saving vs the three categories: 60→45 RP,
//               100→75 GC).
// Every purchase is valid 30 days from purchase (extended from the current
// expiry on renewal, like the Elite upgrade). Expiry is enforced here, at
// read time — an expired choice falls back to the site default with no
// write and no client involvement.

const TEMPLATE_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;

// Prices are a SERVER-SIDE table (same rule as the Elite upgrade prices
// in server/routes/elite.js): the client sends only `item` + `currency`,
// the cost is looked up here and debited with a conditional atomic $inc.
const CATEGORY_PRICES = {
  home: { rp: 15, gc: 25, label: 'Home Change' },
  nav: { rp: 30, gc: 50, label: 'Nav Bar' },
  identity: { rp: 15, gc: 25, label: 'Identity Card' },
};
const ALL_PACKAGE_PRICE = { rp: 45, gc: 75 };
const CATEGORY_IDS = Object.keys(CATEGORY_PRICES);

// Design ids, per slot. Ids may repeat across slots (e.g. 'royal-navy'
// is a sidebar design AND a home-card design AND an identity-card
// design) — a design is only meaningful inside its own slot.
const DESIGNS = {
  sidebar: ['royal-navy', 'clean-light', 'slim-rail'],
  mobileNav: ['royal-floating', 'clean-light', 'glass-blur', 'golden-premium', 'minimal-dot', 'floating-pill', 'royal-navy-bar', 'clean-light-bar'],
  homeTitle: ['royal-gradient', 'clean-light', 'golden-premium', 'fun-rounded', 'minimal-modern'],
  homeCard: ['royal-navy', 'clean-light', 'sky-glass', 'golden-premium', 'compact-minimal'],
  identityCard: ['royal-navy', 'clean-light', 'compact'],
  profileTheme: ['default', 'ocean', 'midnight', 'sunset', 'royal'],
};
const SLOTS = ['sidebar', 'mobileNav', 'homeTitle', 'homeCard', 'identityCard'];
const SLOT_CATEGORY = {
  sidebar: 'nav',
  mobileNav: 'nav',
  homeTitle: 'home',
  homeCard: 'home',
  identityCard: 'identity',
  profileTheme: 'identity',
};
const SLOT_LABELS = {
  sidebar: 'Sidebar',
  mobileNav: 'Mobile Nav Bar',
  homeTitle: 'Home Title',
  homeCard: 'Home Main Card',
  identityCard: 'Profile Identity Card',
  profileTheme: 'Profile Theme',
};
const DESIGN_LABELS = {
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
  identityCard: { 'royal-navy': 'Royal Navy', 'clean-light': 'Clean Light', 'compact': 'Compact' },
  profileTheme: { default: 'Default', ocean: 'Ocean', midnight: 'Midnight', sunset: 'Sunset', royal: 'Royal' },
};

// Initial site-wide defaults — the user's own picks (2026-12-10). Used
// until an admin sets different ones with PATCH /api/templates/defaults
// (stored on the SiteConfig singleton). A user who owns nothing sees
// these; an expired purchase also falls back to these.
const DEFAULT_TEMPLATES = {
  sidebar: 'royal-navy',
  mobileNav: 'floating-pill',
  homeTitle: 'royal-gradient',
  homeCard: 'royal-navy',
  identityCard: 'royal-navy',
};

function isValidSlot(slot) {
  return SLOTS.includes(slot) || slot === 'profileTheme';
}
function isValidDesign(slot, design) {
  return typeof design === 'string' && Array.isArray(DESIGNS[slot]) && DESIGNS[slot].includes(design);
}
function priceFor(item, currency) {
  const table = item === 'all' ? ALL_PACKAGE_PRICE : CATEGORY_PRICES[item];
  if (!table) return null;
  if (currency === 'RP') return table.rp;
  if (currency === 'GC') return table.gc;
  return null;
}

// Does this purchase list contain an UNEXPIRED purchase covering
// `category` ('home' | 'nav' | 'identity')? An 'all' purchase covers
// every category. `purchases` are TemplatePurchase docs (lean).
function ownsCategory(purchases, category, now = Date.now()) {
  if (!Array.isArray(purchases)) return false;
  return purchases.some((p) => {
    if (!p || Number(p.expiresAt) <= now) return false;
    return p.item === category || p.item === 'all';
  });
}

// Resolve a user's EFFECTIVE templates: the stored choice when it is a
// real design AND (it is the site default OR its category is owned and
// unexpired); otherwise the site default. Expired choices fall back with
// no write — expiry is enforced here, never by trusting a client date.
function effectiveTemplates(user, purchases, defaults, now = Date.now()) {
  const out = {};
  const stored = (user && user.uiTemplates) || {};
  for (const slot of SLOTS) {
    const fallback = (defaults && defaults[slot]) || DEFAULT_TEMPLATES[slot];
    const choice = stored[slot];
    if (typeof choice === 'string' && isValidDesign(slot, choice)) {
      if (choice === fallback || ownsCategory(purchases, SLOT_CATEGORY[slot], now)) {
        out[slot] = choice;
        continue;
      }
    }
    out[slot] = fallback;
  }
  return out;
}

// Effective profile theme for a user: the stored theme when it is
// 'default' or the identity category is owned unexpired; otherwise
// 'default'. (The active-Elite gate lives in the existing rendering
// rule — this only adds the ownership gate.)
function effectiveProfileTheme(user, purchases, now = Date.now()) {
  const theme = user && user.profileTheme;
  if (typeof theme !== 'string' || theme === 'default') return 'default';
  if (!DESIGNS.profileTheme.includes(theme)) return 'default';
  return ownsCategory(purchases, 'identity', now) ? theme : 'default';
}

// Merge stored SiteConfig templateDefaults over the built-in picks,
// dropping any value that is not a real design for its slot.
function resolveDefaults(stored) {
  const out = { ...DEFAULT_TEMPLATES };
  if (stored && typeof stored === 'object') {
    for (const slot of SLOTS) {
      if (typeof stored[slot] === 'string' && isValidDesign(slot, stored[slot])) {
        out[slot] = stored[slot];
      }
    }
  }
  return out;
}

module.exports = {
  TEMPLATE_VALIDITY_MS,
  CATEGORY_PRICES,
  ALL_PACKAGE_PRICE,
  CATEGORY_IDS,
  DESIGNS,
  SLOTS,
  SLOT_CATEGORY,
  SLOT_LABELS,
  DESIGN_LABELS,
  DEFAULT_TEMPLATES,
  isValidSlot,
  isValidDesign,
  priceFor,
  ownsCategory,
  effectiveTemplates,
  effectiveProfileTheme,
  resolveDefaults,
};
