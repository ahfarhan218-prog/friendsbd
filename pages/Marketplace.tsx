import { BBCodeParser } from '../components/BBCodeParser';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SupportLink } from '../components/SupportLink';
import { API_BASE, getAuthHeaders, mongoService } from '../services/mongoService';
import { triggerToast } from '../components/NotificationToast';
import { VerifiedTick } from '../components/VerifiedTick';
import { formatAp, formatBalance } from '../utils/formatNumber';

/**
 * Marketplace — frontend for the marketplace-upgrade API contract:
 *   GET    /marketplace?search&category&sort
 *   POST   /marketplace
 *   POST   /marketplace/:id/buy            { quantity }
 *   POST   /marketplace/:id/offer          { price, quantity }
 *   GET    /marketplace/offers/mine
 *   POST   /marketplace/offers/:id/accept | /reject
 *   POST   /marketplace/:id/report
 *   GET    /marketplace/admin/reports
 *   POST   /marketplace/admin/reports/:id/remove | /dismiss
 *   GET    /marketplace/my-shop
 *   POST   /marketplace/:id/boost
 * (DELETE /marketplace/:id is the pre-existing remove-own-listing route.)
 *
 * Response shapes are normalised defensively (array or {items|listings|data},
 * id or _id, category or type, stock or quantity, …) so the page keeps
 * working while the backend rolls out, and every failure surfaces as a
 * readable banner/toast instead of a blank page. Balances come from the
 * live server user record (session copy only as first paint), mirroring
 * Wallet FIX-06 — nothing is ever granted or computed client-side; paid /
 * balance figures shown after a purchase are the server's when returned.
 */

const toastMsg = (message: string) =>
  triggerToast({
    id: 'mp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    senderId: 'system', senderName: 'Marketplace', senderAvatar: '',
    type: 'SYSTEM', message, timestamp: Date.now(), isRead: false,
  } as any);

const readSession = (): any | null => {
  try { return JSON.parse(localStorage.getItem('user_session') || 'null'); }
  catch { return null; }
};

/** Fetch wrapper: throws Error(server message) on any non-2xx. */
async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { headers: getAuthHeaders(), ...init });
  } catch (e: any) {
    throw new Error(e?.message ? `Network error: ${e.message}` : 'Network error. Please check your connection and try again.');
  }
  const text = await res.text().catch(() => '');
  let data: any = {};
  if (text) { try { data = JSON.parse(text); } catch { data = { message: text }; } }
  if (!res.ok) {
    const err: any = new Error(data?.error || data?.message || `Request failed (${res.status}). Please try again.`);
    err.status = res.status;
    throw err;
  }
  return data as T;
}
const post = <T = any>(path: string, body?: any) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

// ── Currencies / categories / sorts ──────────────────────────────────────────

interface CurrencyMeta { key: string; label: string; short: string; icon: string; userField: string; }
const CURRENCIES: CurrencyMeta[] = [
  { key: 'goldenCoins', label: 'Golden Coins', short: 'Golden', icon: '🪙', userField: 'goldenCoins' },
  { key: 'silverPoints', label: 'Silver Points', short: 'Silver', icon: '🔘', userField: 'silverPoints' },
  { key: 'ap', label: 'AP', short: 'AP', icon: '⚡', userField: 'ap' },
  { key: 'plusses', label: 'Plusses', short: 'Plusses', icon: '➕', userField: 'plusses' },
  { key: 'taka', label: 'Taka Balance', short: 'Taka', icon: '৳', userField: 'balance_taka' },
];
const currencyMeta = (key: string): CurrencyMeta =>
  CURRENCIES.find(c => c.key === key) ||
  ({ key, label: key || 'Coins', short: key || 'Coins', icon: '🪙', userField: key } as CurrencyMeta);

const fmtMoney = (value: any, currency: string): string => {
  const n = typeof value === 'number' ? value : Number(value) || 0;
  const meta = currencyMeta(currency);
  return `${meta.icon} ${currency === 'ap' ? formatAp(n) : formatBalance(n)} ${meta.short}`;
};

interface CategoryMeta { key: string; label: string; icon: string; gradient: string; }
const CATEGORIES: CategoryMeta[] = [
  { key: 'all', label: 'All', icon: '🏪', gradient: 'from-blue-100 to-indigo-100' },
  { key: 'balls', label: 'Balls', icon: '🟡', gradient: 'from-amber-100 to-yellow-100' },
  { key: 'coins', label: 'Coins', icon: '🪙', gradient: 'from-yellow-100 to-amber-100' },
  { key: 'badges', label: 'Badges', icon: '🎖️', gradient: 'from-blue-100 to-sky-100' },
  { key: 'frames', label: 'Frames', icon: '🖼️', gradient: 'from-violet-100 to-purple-100' },
  { key: 'themes', label: 'Themes', icon: '🎨', gradient: 'from-pink-100 to-rose-100' },
  { key: 'gifts', label: 'Gifts', icon: '🎁', gradient: 'from-rose-100 to-pink-100' },
  { key: 'monsters', label: 'Monsters', icon: '👾', gradient: 'from-emerald-100 to-teal-100' },
  { key: 'boosts', label: 'Boosts', icon: '🚀', gradient: 'from-indigo-100 to-blue-100' },
  { key: 'collectibles', label: 'Collectibles', icon: '💎', gradient: 'from-cyan-100 to-blue-100' },
];
const categoryMeta = (key: string): CategoryMeta =>
  CATEGORIES.find(c => c.key === key) ||
  ({ key, label: key ? key[0].toUpperCase() + key.slice(1) : 'Item', icon: '📦', gradient: 'from-blue-100 to-indigo-100' } as CategoryMeta);

const SORTS = [
  { key: 'featured', label: '⭐ Featured first' },
  { key: 'newest', label: '🕒 Newest' },
  { key: 'price-low', label: '💰 Price: low to high' },
  { key: 'price-high', label: '💎 Price: high to low' },
  { key: 'best-selling', label: '🛒 Best selling' },
  { key: 'ending-soon', label: '⏳ Ending soon' },
];

const ICON_CHOICES = ['📦', '🎖️', '💎', '🎨', '🎮', '👑', '🔥', '⭐', '🎁', '🏆', '🛡️', '⚔️', '🧸', '📸', '🎵', '🚀', '💰', '🪙', '🔴', '🌟'];

// ── Normalisation (tolerant of old + new backend shapes) ─────────────────────

const numOrNull = (v: any): number | null => {
  const n = typeof v === 'number' ? v : v != null && v !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

const asArray = (payload: any, keys: string[]): any[] => {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const k of keys) if (Array.isArray(payload[k])) return payload[k];
  }
  return [];
};

export interface MpItem {
  id: string; title: string; description: string; price: number; currency: string;
  category: string; icon: string; imageUrl: string;
  sellerId: string; sellerName: string; sellerAvatar: string; sellerTick: any;
  official: boolean; rating: number | null; ratingCount: number | null; sellerSales: number | null;
  stock: number | null; expiresAt: number | null; featured: boolean;
  boostUntil: number | null; status: string; createdAt: number | null; soldCount: number | null;
  raw: any;
}

const toTime = (v: any): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : new Date(v).getTime();
  return Number.isFinite(n) && n > 0 ? n : null;
};

function normalizeItem(raw: any): MpItem {
  const seller = (raw?.seller && typeof raw.seller === 'object') ? raw.seller : {};
  const sellerName = raw?.sellerName || seller.name || seller.username || 'Member';
  const official = !!(raw?.official || raw?.isOfficial || raw?.sellerType === 'official' ||
    seller.official || seller.isOfficial || /^friendsbd$/i.test(String(sellerName).trim()));
  return {
    id: String(raw?.id ?? raw?._id ?? ''),
    title: raw?.title || raw?.name || 'Untitled item',
    description: raw?.description || '',
    price: numOrNull(raw?.price) ?? 0,
    currency: raw?.currency || 'goldenCoins',
    category: raw?.category || raw?.type || 'item',
    icon: raw?.icon || raw?.emoji || '',
    imageUrl: raw?.imageUrl || raw?.image || '',
    sellerId: String(raw?.sellerId ?? seller.id ?? seller._id ?? ''),
    sellerName: official && !raw?.sellerName && !seller.name ? 'FriendsBD' : sellerName,
    sellerAvatar: raw?.sellerAvatar || seller.avatar || '',
    sellerTick: raw?.sellerVerifiedTick || seller.verifiedTick || null,
    official,
    // 0 means no real reviews yet, not a zero-star rating.
    rating: (() => { const r = numOrNull(raw?.sellerRating ?? raw?.rating ?? seller.rating); return r !== null && r > 0 ? r : null; })(),
    ratingCount: (() => { const c = numOrNull(raw?.ratingCount ?? raw?.reviewsCount ?? seller.ratingCount); return c !== null && c > 0 ? c : null; })(),
    sellerSales: numOrNull(raw?.sellerSales),
    stock: numOrNull(raw?.stock ?? raw?.availableStock ?? raw?.quantity),
    expiresAt: toTime(raw?.expiresAt ?? raw?.expiryDate ?? raw?.expiry),
    featured: !!(raw?.featured || raw?.isFeatured),
    boostUntil: toTime(raw?.boostUntil ?? raw?.boostedUntil),
    status: raw?.status || 'active',
    createdAt: toTime(raw?.createdAt),
    // Server derives this from completed purchases only; 0 stays hidden.
    soldCount: numOrNull(raw?.soldCount),
    raw,
  };
}

const isBoosted = (item: MpItem) => !!item.boostUntil && item.boostUntil > Date.now();
const isExpired = (item: MpItem) => !!item.expiresAt && item.expiresAt <= Date.now();
const isSoldOut = (item: MpItem) => item.stock !== null && item.stock <= 0;

function timeLeft(ts: number | null): string {
  if (!ts) return '';
  const diff = ts - Date.now();
  if (diff <= 0) return 'Expired';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m left`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h left`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day left' : `${days} days left`;
}

const dateLabel = (ts: number | null): string =>
  ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const stars = (rating: number): string => {
  const full = Math.max(0, Math.min(5, Math.round(rating)));
  return '★'.repeat(full) + '☆'.repeat(5 - full);
};

/** Price limit may arrive as a number, or a per-currency map, on any payload. */
const extractPriceLimit = (payload: any): any => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  return payload.priceLimit ?? payload.maxPrice ?? payload.priceLimits ?? payload.limits?.price ?? null;
};
const priceLimitFor = (limit: any, currency: string): number | null => {
  if (limit == null) return null;
  if (typeof limit === 'number') return limit;
  if (typeof limit === 'object') return numOrNull(limit[currency] ?? limit.default ?? limit.max);
  return numOrNull(limit);
};

// ── Small shared pieces ──────────────────────────────────────────────────────

const ItemVisual: React.FC<{ item: MpItem; tall?: boolean }> = ({ item, tall }) => {
  const [imgError, setImgError] = useState(false);
  const cat = categoryMeta(item.category);
  const showImg = !!item.imageUrl && !imgError;
  return (
    <div className={`relative w-full ${tall ? 'h-52 sm:h-64' : 'h-28 sm:h-36'} rounded-t-[19px] overflow-hidden bg-gradient-to-br ${cat.gradient} flex items-center justify-center`}>
      {showImg ? (
        <img src={item.imageUrl} alt={item.title} loading="lazy" className="absolute inset-0 w-full h-full object-cover"
          onError={() => setImgError(true)} />
      ) : (
        <span className={`${tall ? 'text-7xl' : 'text-5xl'} drop-shadow-sm`} aria-hidden="true">
          {item.icon || cat.icon}
        </span>
      )}
      <div className="absolute top-2 left-2 flex flex-wrap gap-1 max-w-[85%]">
        {(item.featured || isBoosted(item)) && (
          <span className="text-[10px] font-black uppercase tracking-wide bg-amber-400 text-amber-950 px-2 py-0.5 rounded-full shadow">
            {isBoosted(item) ? '🚀 Boosted' : '⭐ Featured'}
          </span>
        )}
        {item.official && (
          <span className="text-[10px] font-black uppercase tracking-wide bg-[#1e3a8a] text-white px-2 py-0.5 rounded-full shadow">
            🏛️ FriendsBD Official
          </span>
        )}
      </div>
      {isSoldOut(item) && (
        <span className="absolute inset-0 bg-slate-900/45 flex items-center justify-center text-white font-black uppercase tracking-widest text-sm">Sold out</span>
      )}
      {isExpired(item) && !isSoldOut(item) && (
        <span className="absolute inset-0 bg-slate-900/45 flex items-center justify-center text-white font-black uppercase tracking-widest text-sm">Expired</span>
      )}
    </div>
  );
};

const SellerLine: React.FC<{ item: MpItem; mine?: boolean }> = ({ item, mine }) => (
  <p className="text-xs text-slate-500 flex items-center gap-1 flex-wrap min-w-0">
    <span className="truncate">
      {item.official ? '🏛️ ' : 'by '}<span className="font-bold text-slate-700">{item.sellerName}</span>
    </span>
    <VerifiedTick tick={item.sellerTick} size={13} />
    {mine && <span className="font-bold text-blue-700">· Your listing</span>}
    {item.rating !== null ? (
      <span className="text-amber-500 font-bold whitespace-nowrap" title={`Seller rating ${item.rating}`}>
        {stars(item.rating)} {formatBalance(item.rating)}
        {item.ratingCount !== null && <span className="text-slate-400 font-semibold"> ({item.ratingCount})</span>}
      </span>
    ) : (
      !item.official && (item.sellerSales !== null && item.sellerSales > 0
        ? <span className="text-slate-400 whitespace-nowrap">· {item.sellerSales} sold</span>
        : <span className="text-slate-400 whitespace-nowrap">· New seller</span>)
    )}
  </p>
);

const StockExpiryLine: React.FC<{ item: MpItem }> = ({ item }) => (
  <p className="text-[11px] font-semibold flex flex-wrap gap-x-2 gap-y-0.5">
    {item.stock !== null ? (
      isSoldOut(item)
        ? <span className="text-rose-600">Out of stock</span>
        : item.stock <= 3
          ? <span className="text-amber-600">🔥 Only {item.stock} left</span>
          : <span className="text-emerald-600">📦 {item.stock} in stock</span>
    ) : (
      <span className="text-emerald-600">📦 In stock</span>
    )}
    {item.expiresAt && (
      <span className={isExpired(item) ? 'text-rose-600' : 'text-slate-500'}>⏳ {timeLeft(item.expiresAt)}</span>
    )}
    {item.soldCount !== null && item.soldCount > 0 && (
      <span className="text-slate-500">🛒 {item.soldCount} sold</span>
    )}
  </p>
);

const EmptyState: React.FC<{ icon: string; title: string; hint?: string; children?: React.ReactNode }> =
  ({ icon, title, hint, children }) => (
    <div className="text-center py-14 px-4">
      <p className="text-5xl mb-3" aria-hidden="true">{icon}</p>
      <p className="font-black text-[#1e3a8a]">{title}</p>
      {hint && <p className="text-sm text-slate-500 mt-1">{hint}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );

const ErrorBanner: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3">
    <p className="text-sm font-bold text-rose-700">⚠️ {message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className="mp-btn bg-rose-600 text-white hover:bg-rose-700">Retry</button>
    )}
  </div>
);

const SkeletonGrid: React.FC = () => (
  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4" aria-label="Loading listings">
    {Array.from({ length: 8 }).map((_, i) => (
      <div key={i} className="mp-card overflow-hidden animate-pulse">
        <div className="h-28 sm:h-36 bg-blue-100" />
        <div className="p-3 sm:p-4 space-y-2">
          <div className="h-3 w-1/3 bg-blue-100 rounded" />
          <div className="h-4 w-4/5 bg-blue-100 rounded" />
          <div className="h-3 w-3/5 bg-blue-100 rounded" />
          <div className="h-9 w-full bg-blue-100 rounded-xl" />
        </div>
      </div>
    ))}
  </div>
);

// ── Page ─────────────────────────────────────────────────────────────────────

type Tab = 'shop' | 'sell' | 'myshop' | 'admin';

const Marketplace: React.FC = () => {
  const session = useMemo(readSession, []);
  const [liveUser, setLiveUser] = useState<any>(null);
  const me = liveUser || session;
  const myId = String(me?.id ?? session?.id ?? '');
  const isAdmin = [me?.role, me?.user_role, session?.role, session?.user_role]
    .some(r => String(r || '').toLowerCase() === 'admin');

  const [tab, setTab] = useState<Tab>('shop');
  const [priceLimit, setPriceLimit] = useState<any>(null);

  // Shop
  const [items, setItems] = useState<MpItem[]>([]);
  const [shopLoading, setShopLoading] = useState(true);
  const [shopError, setShopError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('featured');
  const shopSeq = useRef(0);

  // Detail modal
  const [selected, setSelected] = useState<MpItem | null>(null);
  const [qty, setQty] = useState(1);
  const [panel, setPanel] = useState<'none' | 'offer' | 'report'>('none');
  const [confirming, setConfirming] = useState(false);
  const [purchase, setPurchase] = useState<{ title: string; quantity: number; paid: number; currency: string; balance: number | null } | null>(null);
  const [offerPrice, setOfferPrice] = useState('');
  const [reportReason, setReportReason] = useState('Scam or fraud');
  const [reportDetails, setReportDetails] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // Sell form
  const [sell, setSell] = useState({
    title: '', description: '', category: 'collectibles', icon: '📦', imageUrl: '',
    price: '', currency: 'goldenCoins', stock: '1', expiryDays: '7', featured: false,
  });
  const [sellError, setSellError] = useState('');

  // My Shop
  const [myListings, setMyListings] = useState<MpItem[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [earnings, setEarnings] = useState<Record<string, number>>({});
  const [myLoading, setMyLoading] = useState(false);
  const [myError, setMyError] = useState('');

  // Admin
  const [reports, setReports] = useState<any[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const balanceOf = useCallback((currency: string): number => {
    const field = currencyMeta(currency).userField;
    return numOrNull(me?.[field] ?? me?.[currency]) ?? 0;
  }, [me]);

  const refreshUser = useCallback(async (): Promise<any | null> => {
    if (!myId) return null;
    try {
      const u = await mongoService.getUser(myId);
      if (u) { setLiveUser(u); return u; }
    } catch { /* keep last known balances */ }
    return null;
  }, [myId]);

  // Live balances (session copy is only the first paint).
  useEffect(() => {
    if (!session?.id) return;
    const unsub = mongoService.listenUser(session.id, (u: any) => { if (u) setLiveUser(u); });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadShop = useCallback(async () => {
    const seq = ++shopSeq.current;
    setShopLoading(true);
    setShopError('');
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (category !== 'all') params.set('category', category);
      if (sort) params.set('sort', sort);
      const qs = params.toString();
      const data = await api(`/marketplace${qs ? `?${qs}` : ''}`);
      if (seq !== shopSeq.current) return;
      setItems(asArray(data, ['items', 'listings', 'data', 'results']).map(normalizeItem).filter(i => i.id));
      const limit = extractPriceLimit(data);
      if (limit != null) setPriceLimit(limit);
    } catch (e: any) {
      if (seq !== shopSeq.current) return;
      setShopError(e?.message || 'Could not load the marketplace. Please try again.');
    } finally {
      if (seq === shopSeq.current) setShopLoading(false);
    }
  }, [search, category, sort]);

  // Debounced (re)load whenever search / category / sort changes.
  useEffect(() => {
    const t = setTimeout(loadShop, search ? 350 : 0);
    return () => clearTimeout(t);
  }, [loadShop, search]);

  const loadMyShop = useCallback(async () => {
    setMyLoading(true);
    setMyError('');
    const errors: string[] = [];
    const [shopRes, offersRes] = await Promise.allSettled([
      api('/marketplace/my-shop'),
      api('/marketplace/offers/mine'),
    ]);
    if (shopRes.status === 'fulfilled') {
      const data = shopRes.value;
      setMyListings(asArray(data, ['listings', 'items', 'myListings', 'data']).map(normalizeItem).filter(i => i.id));
      const saleRows = asArray(data, ['sales', 'recentSales', 'orders']);
      setSales(saleRows);
      const limit = extractPriceLimit(data);
      if (limit != null) setPriceLimit(limit);
      // Earnings: per-currency map, or a single total, else sum the sales.
      const earn: Record<string, number> = {};
      const rawEarn = data?.earnings ?? data?.totalEarnings ?? data?.earningsByCurrency;
      if (rawEarn && typeof rawEarn === 'object') {
        Object.entries(rawEarn).forEach(([k, v]) => { const n = numOrNull(v); if (n !== null) earn[k] = n; });
      } else if (numOrNull(rawEarn) !== null) {
        earn[data?.earningsCurrency || 'goldenCoins'] = numOrNull(rawEarn) as number;
      }
      if (Object.keys(earn).length === 0) {
        saleRows.forEach((s: any) => {
          const cur = s.currency || s.item?.currency || 'goldenCoins';
          const amt = numOrNull(s.total ?? s.amount ?? s.earned ??
            ((numOrNull(s.price) ?? 0) * (numOrNull(s.quantity) ?? 1))) ?? 0;
          earn[cur] = (earn[cur] || 0) + amt;
        });
      }
      setEarnings(earn);
      // Offers may also ride along on the my-shop payload.
      const embedded = asArray(data, ['offers', 'pendingOffers', 'receivedOffers']);
      if (embedded.length && offersRes.status !== 'fulfilled') setOffers(embedded);
    } else {
      errors.push(shopRes.reason?.message || 'Could not load your shop.');
      // Graceful fallback (older backend): my listings from the shop list.
      setMyListings(prev => prev.length ? prev : items.filter(i => i.sellerId && i.sellerId === myId));
    }
    if (offersRes.status === 'fulfilled') {
      setOffers(asArray(offersRes.value, ['offers', 'data', 'received', 'items']));
    } else if (shopRes.status !== 'fulfilled' || !asArray(shopRes.value, ['offers', 'pendingOffers']).length) {
      errors.push(offersRes.reason?.message || 'Could not load offers.');
    }
    if (errors.length) setMyError(errors.join(' '));
    setMyLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId]);

  const loadAdmin = useCallback(async () => {
    setAdminLoading(true);
    setAdminError('');
    try {
      const data = await api('/marketplace/admin/reports');
      setReports(asArray(data, ['reports', 'data', 'items']));
      const limit = extractPriceLimit(data);
      if (limit != null) setPriceLimit(limit);
    } catch (e: any) {
      setAdminError(e?.message || 'Could not load marketplace reports.');
    } finally {
      setAdminLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'myshop') loadMyShop();
    if (tab === 'admin' && isAdmin) loadAdmin();
  }, [tab, isAdmin, loadMyShop, loadAdmin]);

  // Client-side filter/sort as well, so the UI stays correct even if the
  // server ignores the query params (older backend returns everything).
  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = items.filter(item => {
      if (category !== 'all' && item.category !== category) return false;
      if (q && !`${item.title} ${item.description} ${item.sellerName} ${item.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const featuredScore = (i: MpItem) => (i.featured || isBoosted(i) ? 1 : 0);
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case 'price-low': return a.price - b.price;
        case 'price-high': return b.price - a.price;
        case 'best-selling': return (b.soldCount ?? 0) - (a.soldCount ?? 0) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
        case 'ending-soon': return (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity);
        case 'newest': return (b.createdAt ?? 0) - (a.createdAt ?? 0);
        default: return featuredScore(b) - featuredScore(a) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
      }
    });
  }, [items, search, category, sort]);

  const pendingOffers = offers.filter(o => !o.status || String(o.status).toLowerCase() === 'pending').length;
  const pendingReports = reports.filter(r => !r.status || String(r.status).toLowerCase() === 'pending').length;
  const featuredCount = items.filter(i => i.featured || isBoosted(i)).length;
  const officialCount = items.filter(i => i.official).length;

  // ── Actions ────────────────────────────────────────────────────────────────

  const openDetail = (item: MpItem) => {
    setSelected(item);
    setQty(1);
    setPanel('none');
    setConfirming(false);
    setPurchase(null);
    setOfferPrice('');
    setReportDetails('');
    setReportReason('Scam or fraud');
  };
  const closeDetail = () => { setSelected(null); setConfirming(false); setPurchase(null); setPanel('none'); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDetail(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleBuy = async () => {
    if (!selected || busy) return;
    setBusy('buy');
    try {
      const data = await post(`/marketplace/${selected.id}/buy`, { quantity: qty });
      const paid = numOrNull(data?.paid ?? data?.totalPaid ?? data?.total ?? data?.amount)
        ?? selected.price * qty;
      let balance = numOrNull(data?.balance ?? data?.newBalance ??
        data?.balances?.[selected.currency] ?? data?.user?.[currencyMeta(selected.currency).userField]);
      if (balance === null) {
        const u = await refreshUser();
        balance = numOrNull(u?.[currencyMeta(selected.currency).userField]);
      } else {
        refreshUser();
      }
      setPurchase({
        title: data?.inventoryItem?.itemName || data?.item?.title || selected.title,
        quantity: qty, paid, currency: selected.currency, balance,
      });
      setConfirming(false);
      toastMsg(`✅ Purchased "${selected.title}" — paid ${fmtMoney(paid, selected.currency)}.`);
      loadShop();
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Purchase failed. Please try again.'}`);
      setConfirming(false);
    } finally {
      setBusy(null);
    }
  };

  const handleOffer = async () => {
    if (!selected || busy) return;
    const price = Number(offerPrice);
    if (!Number.isFinite(price) || price <= 0) { toastMsg('Enter a valid offer price.'); return; }
    setBusy('offer');
    try {
      await post(`/marketplace/${selected.id}/offer`, { price, quantity: qty });
      toastMsg(`🤝 Offer sent: ${fmtMoney(price, selected.currency)} × ${qty} for "${selected.title}". The seller can accept or reject it.`);
      setPanel('none');
      setOfferPrice('');
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Could not send your offer. Please try again.'}`);
    } finally {
      setBusy(null);
    }
  };

  const handleReport = async () => {
    if (!selected || busy) return;
    setBusy('report');
    try {
      await post(`/marketplace/${selected.id}/report`, { reason: reportReason, details: reportDetails.trim() });
      toastMsg('🚩 Report sent. An admin will review this listing. Thank you!');
      setPanel('none');
      setReportDetails('');
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Could not send the report. Please try again.'}`);
    } finally {
      setBusy(null);
    }
  };

  const handleBoost = async (item: MpItem) => {
    if (busy) return;
    setBusy('boost-' + item.id);
    try {
      const data = await post(`/marketplace/${item.id}/boost`, { hours: 24 });
      const until = toTime(data?.boostUntil ?? data?.boostedUntil) ?? Date.now() + 24 * 3600 * 1000;
      const patch = (list: MpItem[]) => list.map(i => i.id === item.id ? { ...i, boostUntil: until, featured: true } : i);
      setItems(patch);
      setMyListings(patch);
      if (selected?.id === item.id) setSelected({ ...selected, boostUntil: until, featured: true });
      const paid = numOrNull(data?.paid ?? data?.cost);
      toastMsg(`🚀 "${item.title}" boosted for 24 hours!${paid !== null ? ` Paid ${fmtMoney(paid, data?.currency || 'goldenCoins')}.` : ''}`);
      refreshUser();
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Boost failed. Please try again.'}`);
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveListing = async (item: MpItem) => {
    if (busy) return;
    setBusy('remove-' + item.id);
    try {
      await api(`/marketplace/${item.id}`, { method: 'DELETE' });
      setItems(prev => prev.filter(i => i.id !== item.id));
      setMyListings(prev => prev.filter(i => i.id !== item.id));
      if (selected?.id === item.id) closeDetail();
      toastMsg(`🗑️ Listing "${item.title}" removed.`);
      setConfirmKey(null);
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Could not remove the listing.'}`);
    } finally {
      setBusy(null);
    }
  };

  const handleCreate = async () => {
    if (busy) return;
    const price = Number(sell.price);
    const stock = Math.floor(Number(sell.stock));
    if (!sell.title.trim()) { setSellError('Give your item a title.'); return; }
    if (!Number.isFinite(price) || price <= 0) { setSellError('Enter a price greater than 0.'); return; }
    if (!Number.isFinite(stock) || stock < 1) { setSellError('Stock must be at least 1.'); return; }
    if (sell.imageUrl.trim() && !/^https?:\/\//i.test(sell.imageUrl.trim())) {
      setSellError('Image URL must start with http:// or https:// — or leave it empty and use an icon.');
      return;
    }
    const limit = priceLimitFor(priceLimit, sell.currency);
    if (limit !== null && price > limit) {
      setSellError(`Price limit is ${fmtMoney(limit, sell.currency)} — lower your price to list this item.`);
      return;
    }
    setSellError('');
    setBusy('sell');
    try {
      const expiryDays = Number(sell.expiryDays);
      const expiresAt = expiryDays > 0 ? new Date(Date.now() + expiryDays * 86400000).toISOString() : null;
      await post('/marketplace', {
        title: sell.title.trim(),
        description: sell.description.trim(),
        category: sell.category,
        type: sell.category, // older backend reads `type`
        icon: sell.icon.trim() || categoryMeta(sell.category).icon,
        imageUrl: sell.imageUrl.trim() || undefined,
        price,
        currency: sell.currency,
        stock,
        quantity: stock,
        expiresAt,
        expiryDays: expiryDays > 0 ? expiryDays : undefined,
        featured: sell.featured,
        sellerId: myId || undefined,
        sellerName: me?.name || session?.name || undefined,
      });
      toastMsg(`🎉 "${sell.title.trim()}" is now listed${sell.featured ? ' as Featured ⭐' : ''}!`);
      setSell({ title: '', description: '', category: 'collectibles', icon: '📦', imageUrl: '', price: '', currency: 'goldenCoins', stock: '1', expiryDays: '7', featured: false });
      refreshUser();
      loadShop();
      setTab('myshop');
    } catch (e: any) {
      setSellError(e?.message || 'Could not create the listing. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleOfferAction = async (offer: any, action: 'accept' | 'reject') => {
    const id = String(offer.id ?? offer._id ?? '');
    if (!id || busy) return;
    setBusy(`offer-${action}-${id}`);
    try {
      const data = await post(`/marketplace/offers/${id}/${action}`, {});
      setOffers(prev => prev.map(o => String(o.id ?? o._id) === id
        ? { ...o, status: action === 'accept' ? 'accepted' : 'rejected' } : o));
      if (action === 'accept') {
        const earned = numOrNull(data?.earned ?? data?.paid ?? data?.total ?? data?.amount);
        const cur = offer.currency || offer.item?.currency || 'goldenCoins';
        toastMsg(`✅ Offer accepted!${earned !== null ? ` You earned ${fmtMoney(earned, cur)}.` : ''}`);
        refreshUser();
        loadMyShop();
        loadShop();
      } else {
        toastMsg('Offer rejected.');
      }
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || `Could not ${action} the offer.`}`);
    } finally {
      setBusy(null);
    }
  };

  const handleAdminAction = async (report: any, action: 'remove' | 'dismiss') => {
    const id = String(report.id ?? report._id ?? '');
    if (!id || busy) return;
    setBusy(`admin-${action}-${id}`);
    try {
      await post(`/marketplace/admin/reports/${id}/${action}`, {});
      setReports(prev => prev.map(r => String(r.id ?? r._id) === id
        ? { ...r, status: action === 'remove' ? 'removed' : 'dismissed' } : r));
      toastMsg(action === 'remove' ? '🗑️ Listing removed and report closed.' : 'Report dismissed.');
      setConfirmKey(null);
      if (action === 'remove') loadShop();
    } catch (e: any) {
      toastMsg(`❌ ${e?.message || 'Admin action failed.'}`);
    } finally {
      setBusy(null);
    }
  };

  // ── Render helpers ─────────────────────────────────────────────────────────

  const renderItemCard = (item: MpItem) => {
    const mine = !!item.sellerId && item.sellerId === myId;
    const unavailable = isSoldOut(item) || isExpired(item) || (item.status && item.status !== 'active');
    return (
      <article key={item.id}
        className={`mp-card overflow-hidden flex flex-col ${item.featured || isBoosted(item) ? 'ring-2 ring-amber-300' : ''}`}>
        <button type="button" onClick={() => openDetail(item)} className="text-left" aria-label={`View ${item.title}`}>
          <ItemVisual item={item} />
        </button>
        <div className="p-3 sm:p-4 flex flex-col gap-1.5 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-full truncate">
              {categoryMeta(item.category).icon} {categoryMeta(item.category).label}
            </span>
            {item.createdAt && <span className="text-[11px] text-slate-400 whitespace-nowrap">{dateLabel(item.createdAt)}</span>}
          </div>
          <button type="button" onClick={() => openDetail(item)} className="text-left">
            <h3 className="font-black text-[#1e3a8a] leading-snug line-clamp-2 hover:text-blue-700">{item.title}</h3>
          </button>
          {item.description && <div className="text-xs sm:text-sm text-slate-500 line-clamp-2 bbcode-render"><BBCodeParser rawText={item.description} /></div>}
          <SellerLine item={item} mine={mine} />
          <StockExpiryLine item={item} />
          <div className="mt-auto pt-2 flex items-end justify-between gap-2 flex-wrap">
            <p className="text-base sm:text-lg font-black text-blue-700 leading-none">
              {fmtMoney(item.price, item.currency)}
              <span className="block text-[10px] font-bold text-slate-400 mt-1">
                You have {fmtMoney(balanceOf(item.currency), item.currency)}
              </span>
            </p>
            {unavailable ? (
              <button type="button" disabled className="mp-btn bg-slate-100 text-slate-400 cursor-not-allowed">
                {isExpired(item) ? 'Expired' : 'Sold out'}
              </button>
            ) : mine ? (
              <button type="button" onClick={() => setTab('myshop')} className="mp-btn mp-btn-ghost">🏬 Manage</button>
            ) : (
              <button type="button" onClick={() => openDetail(item)} className="mp-btn mp-btn-primary">🛒 Buy</button>
            )}
          </div>
        </div>
      </article>
    );
  };

  const sellPreview: MpItem = normalizeItem({
    id: 'preview', title: sell.title.trim() || 'Your item title',
    description: sell.description.trim() || 'Your description will appear here…',
    price: Number(sell.price) || 0, currency: sell.currency, category: sell.category,
    icon: sell.icon, imageUrl: sell.imageUrl.trim(),
    sellerId: myId, sellerName: me?.name || session?.name || 'You',
    stock: Math.floor(Number(sell.stock)) || 0,
    expiresAt: Number(sell.expiryDays) > 0 ? Date.now() + Number(sell.expiryDays) * 86400000 : null,
    featured: sell.featured, createdAt: Date.now(),
  });
  const sellLimit = priceLimitFor(priceLimit, sell.currency);

  const tabs: { key: Tab; label: string; badge?: number }[] = [
    { key: 'shop', label: '🛍️ Shop' },
    { key: 'sell', label: '➕ Sell Item' },
    { key: 'myshop', label: '🏬 My Shop', badge: pendingOffers },
    ...(isAdmin ? [{ key: 'admin' as Tab, label: '🛡️ Admin', badge: pendingReports }] : []),
  ];

  return (
    <div className="min-h-screen bg-[#f0f7ff] pb-24 sm:pb-10 overflow-x-hidden">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 sm:pt-6">

        {/* ── Hero ── */}
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#0ea5e9] text-white p-5 sm:p-8 shadow-lg shadow-blue-900/20">
          <div className="absolute -top-16 -right-10 w-56 h-56 rounded-full bg-white/10" aria-hidden="true" />
          <div className="absolute -bottom-24 right-32 w-48 h-48 rounded-full bg-amber-300/20" aria-hidden="true" />
          <div className="relative">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-black uppercase tracking-[0.3em] text-blue-200">FriendsBD</p>
                <h1 className="text-2xl sm:text-4xl font-black leading-tight">🏪 Marketplace</h1>
                <p className="text-sm sm:text-base text-blue-100 mt-1 max-w-xl">
                  Buy &amp; sell with members — or grab official FriendsBD items. Make an offer, boost your listing, grow your shop.
                </p>
                <div className="flex flex-wrap gap-2 mt-4">
                  <button type="button" onClick={() => setTab('sell')}
                    className="mp-btn bg-amber-400 text-amber-950 hover:bg-amber-300 shadow">➕ Sell an item</button>
                  <button type="button" onClick={() => setTab('myshop')}
                    className="mp-btn bg-white/15 text-white border border-white/40 hover:bg-white/25">🏬 My Shop</button>
                  <Link to="/inventory" className="mp-btn bg-white/15 text-white border border-white/40 hover:bg-white/25 inline-flex items-center">🎒 Inventory</Link>
                </div>
              </div>
              <div className="flex gap-2 sm:gap-3 text-center">
                <div className="bg-white/15 border border-white/25 rounded-2xl px-3 sm:px-4 py-2.5 min-w-[72px]">
                  <p className="text-lg sm:text-2xl font-black leading-none">{items.length}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-blue-100 mt-1">Listings</p>
                </div>
                <div className="bg-white/15 border border-white/25 rounded-2xl px-3 sm:px-4 py-2.5 min-w-[72px]">
                  <p className="text-lg sm:text-2xl font-black leading-none">{featuredCount}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-blue-100 mt-1">⭐ Featured</p>
                </div>
                <div className="bg-white/15 border border-white/25 rounded-2xl px-3 sm:px-4 py-2.5 min-w-[72px]">
                  <p className="text-lg sm:text-2xl font-black leading-none">{officialCount}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-blue-100 mt-1">🏛️ Official</p>
                </div>
              </div>
            </div>

            {/* Balances */}
            <div className="mt-5">
              <p className="text-[11px] font-black uppercase tracking-widest text-blue-200 mb-2">
                💰 Your balances {me?.name ? `· ${me.name}` : ''}
              </p>
              <div className="grid grid-cols-3 lg:grid-cols-6 gap-2">
                {CURRENCIES.map(c => (
                  <div key={c.key} className="bg-white rounded-2xl px-3 py-2.5 text-center shadow-sm">
                    <p className="text-base sm:text-lg font-black text-[#1e3a8a] leading-none truncate">
                      {c.icon} {c.key === 'ap' ? formatAp(balanceOf(c.key)) : formatBalance(balanceOf(c.key))}
                    </p>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500 mt-1 truncate">{c.label}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </header>

        {/* ── Tabs ── */}
        <nav className="sticky top-2 z-30 mt-4 flex gap-1.5 overflow-x-auto rounded-2xl bg-white/95 backdrop-blur border border-[#cfe0f5] p-1.5 shadow-sm" aria-label="Marketplace tabs">
          {tabs.map(t => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)}
              className={`flex-1 min-w-[104px] whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-black transition ${
                tab === t.key ? 'bg-[#2563eb] text-white shadow shadow-blue-600/30' : 'text-slate-600 hover:bg-blue-50'}`}>
              {t.label}
              {!!t.badge && (
                <span className={`ml-1.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded-full text-[11px] font-black ${
                  tab === t.key ? 'bg-amber-400 text-amber-950' : 'bg-rose-500 text-white'}`}>{t.badge}</span>
              )}
            </button>
          ))}
        </nav>

        {/* ── SHOP ── */}
        {tab === 'shop' && (
          <section className="mt-4">
            <div className="flex flex-col sm:flex-row gap-2">
              <label className="relative flex-1">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
                <input value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="Search items, sellers, categories…"
                  className="mp-input w-full !pl-10 !py-3 !rounded-2xl" aria-label="Search marketplace" />
                {search && (
                  <button type="button" onClick={() => setSearch('')} aria-label="Clear search"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-black">✕</button>
                )}
              </label>
              <select value={sort} onChange={e => setSort(e.target.value)}
                className="mp-input sm:w-56 !py-3 !rounded-2xl font-bold" aria-label="Sort listings">
                {SORTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>

            <div className="flex gap-2 overflow-x-auto py-3 -mx-3 px-3 sm:mx-0 sm:px-0" role="tablist" aria-label="Categories">
              {CATEGORIES.map(c => (
                <button key={c.key} type="button" role="tab" aria-selected={category === c.key}
                  onClick={() => setCategory(c.key)}
                  className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-black border transition ${
                    category === c.key
                      ? 'bg-[#1e3a8a] text-white border-[#1e3a8a] shadow'
                      : 'bg-white text-slate-600 border-[#cfe0f5] hover:border-blue-400 hover:text-blue-700'}`}>
                  {c.icon} {c.label}
                </button>
              ))}
            </div>

            {shopError && <ErrorBanner message={shopError} onRetry={loadShop} />}

            {shopLoading && items.length === 0 ? (
              <SkeletonGrid />
            ) : visibleItems.length === 0 ? (
              <div className="mp-card">
                <EmptyState icon="🏪"
                  title={search || category !== 'all' ? 'No items match your search' : 'No items listed yet'}
                  hint={search || category !== 'all' ? 'Try a different search or category.' : 'Be the first to sell something!'}>
                  {(search || category !== 'all') && (
                    <button type="button" className="mp-btn mp-btn-ghost"
                      onClick={() => { setSearch(''); setCategory('all'); }}>Clear filters</button>
                  )}
                  <button type="button" className="mp-btn mp-btn-primary" onClick={() => setTab('sell')}>➕ Sell an item</button>
                </EmptyState>
              </div>
            ) : (
              <>
                <p className="text-xs font-bold text-slate-500 mb-2">
                  {visibleItems.length} item{visibleItems.length === 1 ? '' : 's'}
                  {category !== 'all' ? ` in ${categoryMeta(category).label}` : ''}
                  {search.trim() ? ` matching “${search.trim()}”` : ''}
                  {shopLoading ? ' · refreshing…' : ''}
                </p>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                  {visibleItems.map(renderItemCard)}
                </div>
              </>
            )}
          </section>
        )}

        {/* ── SELL ── */}
        {tab === 'sell' && (
          <section className="mt-4 grid lg:grid-cols-[1fr_340px] gap-4 items-start">
            <form className="mp-card p-4 sm:p-6 space-y-4" onSubmit={e => { e.preventDefault(); handleCreate(); }}>
              <div>
                <h2 className="text-lg sm:text-xl font-black text-[#1e3a8a]">➕ Sell an item</h2>
                <p className="text-sm text-slate-500">List it in your shop — buyers pay from their wallet, you earn on every sale.</p>
              </div>

              <div>
                <label className="mp-label" htmlFor="sell-title">Title *</label>
                <input id="sell-title" className="mp-input w-full" maxLength={90}
                  placeholder="e.g. Rare Golden Badge" value={sell.title}
                  onChange={e => setSell({ ...sell, title: e.target.value })} />
              </div>

              <div>
                <label className="mp-label" htmlFor="sell-desc">Description</label>
                <textarea id="sell-desc" className="mp-input w-full" rows={3} maxLength={600}
                  placeholder="What is it? Why is it special? Any conditions?"
                  value={sell.description} onChange={e => setSell({ ...sell, description: e.target.value })} />
              </div>

              <div>
                <span className="mp-label">Category</span>
                <div className="flex flex-wrap gap-2">
                  {CATEGORIES.filter(c => c.key !== 'all').map(c => (
                    <button key={c.key} type="button" onClick={() => setSell({ ...sell, category: c.key })}
                      className={`rounded-full px-3.5 py-2 text-sm font-black border transition ${
                        sell.category === c.key
                          ? 'bg-[#2563eb] text-white border-[#2563eb] shadow'
                          : 'bg-white text-slate-600 border-[#cfe0f5] hover:border-blue-400'}`}>
                      {c.icon} {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <span className="mp-label">Icon</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ICON_CHOICES.map(icon => (
                      <button key={icon} type="button" aria-label={`Use icon ${icon}`}
                        onClick={() => setSell({ ...sell, icon })}
                        className={`w-10 h-10 rounded-xl text-xl border transition ${
                          sell.icon === icon ? 'bg-blue-600 border-blue-600 scale-105 shadow' : 'bg-white border-[#cfe0f5] hover:border-blue-400'}`}>
                        {icon}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mp-label" htmlFor="sell-image">Image URL <span className="text-slate-400 font-semibold">(optional — replaces icon)</span></label>
                  <input id="sell-image" className="mp-input w-full" placeholder="https://…"
                    value={sell.imageUrl} onChange={e => setSell({ ...sell, imageUrl: e.target.value })} />
                  <p className="text-xs text-slate-400 mt-1.5">Paste a direct image link, or leave empty to use the icon.</p>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="mp-label" htmlFor="sell-price">Price *</label>
                  <input id="sell-price" type="number" min="0" step="any" inputMode="decimal"
                    className="mp-input w-full" placeholder="0" value={sell.price}
                    onChange={e => setSell({ ...sell, price: e.target.value })} />
                  {sellLimit !== null && (
                    <p className="text-[11px] font-bold text-slate-400 mt-1">Max {fmtMoney(sellLimit, sell.currency)}</p>
                  )}
                </div>
                <div>
                  <label className="mp-label" htmlFor="sell-currency">Currency</label>
                  <select id="sell-currency" className="mp-input w-full" value={sell.currency}
                    onChange={e => setSell({ ...sell, currency: e.target.value })}>
                    {CURRENCIES.map(c => <option key={c.key} value={c.key}>{c.icon} {c.label}</option>)}
                  </select>
                  <p className="text-[11px] font-bold text-slate-400 mt-1">You have {fmtMoney(balanceOf(sell.currency), sell.currency)}</p>
                </div>
                <div>
                  <label className="mp-label" htmlFor="sell-stock">Stock *</label>
                  <input id="sell-stock" type="number" min="1" step="1" inputMode="numeric"
                    className="mp-input w-full" value={sell.stock}
                    onChange={e => setSell({ ...sell, stock: e.target.value })} />
                </div>
                <div>
                  <label className="mp-label" htmlFor="sell-expiry">Expiry</label>
                  <select id="sell-expiry" className="mp-input w-full" value={sell.expiryDays}
                    onChange={e => setSell({ ...sell, expiryDays: e.target.value })}>
                    <option value="0">No expiry</option>
                    <option value="1">1 day</option>
                    <option value="3">3 days</option>
                    <option value="7">7 days</option>
                    <option value="14">14 days</option>
                    <option value="30">30 days</option>
                  </select>
                </div>
              </div>

              <button type="button" role="switch" aria-checked={sell.featured}
                onClick={() => setSell({ ...sell, featured: !sell.featured })}
                className={`w-full flex items-center justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                  sell.featured ? 'border-amber-300 bg-amber-50' : 'border-[#cfe0f5] bg-white hover:border-amber-300'}`}>
                <span>
                  <span className="block font-black text-[#1e3a8a]">⭐ Featured listing</span>
                  <span className="block text-xs text-slate-500 mt-0.5">Pinned first with a golden badge so more buyers see it. Any featured fee is charged by the server and shown in the result.</span>
                </span>
                <span className={`shrink-0 w-12 h-7 rounded-full p-1 transition ${sell.featured ? 'bg-amber-400' : 'bg-slate-200'}`}>
                  <span className={`block w-5 h-5 rounded-full bg-white shadow transition ${sell.featured ? 'translate-x-5' : ''}`} />
                </span>
              </button>

              {sellError && (
                <p className="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">⚠️ {sellError}</p>
              )}

              <button type="submit" disabled={busy === 'sell'}
                className="mp-btn mp-btn-primary w-full !py-3.5 !text-base disabled:opacity-50">
                {busy === 'sell' ? 'Listing…' : `🏪 List item${Number(sell.price) > 0 ? ` for ${fmtMoney(Number(sell.price), sell.currency)}` : ''}`}
              </button>
            </form>

            <aside className="lg:sticky lg:top-20">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500 mb-2">👀 Live preview</p>
              <div className="max-w-[340px] mx-auto lg:mx-0">{renderItemCard(sellPreview)}</div>
              <p className="text-xs text-slate-400 mt-3 max-w-[340px] mx-auto lg:mx-0">
                This is how buyers will see your listing in the shop grid.
              </p>
            </aside>
          </section>
        )}

        {/* ── MY SHOP ── */}
        {tab === 'myshop' && (
          <section className="mt-4 space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="mp-card p-4 text-center">
                <p className="text-2xl font-black text-[#1e3a8a]">{myListings.length}</p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🏬 My listings</p>
              </div>
              <div className="mp-card p-4 text-center">
                <p className="text-2xl font-black text-amber-600">{pendingOffers}</p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🤝 Pending offers</p>
              </div>
              <div className="mp-card p-4 text-center">
                <p className="text-2xl font-black text-emerald-600">{sales.length}</p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🛒 Sales</p>
              </div>
              <div className="mp-card p-4 text-center">
                <p className="text-base sm:text-lg font-black text-blue-700 leading-snug break-words">
                  {Object.keys(earnings).length
                    ? Object.entries(earnings).map(([cur, amt]) => fmtMoney(amt, cur)).join(' · ')
                    : fmtMoney(0, 'goldenCoins')}
                </p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">💰 Total earnings</p>
              </div>
            </div>

            {myError && <ErrorBanner message={myError} onRetry={loadMyShop} />}
            {myLoading && <p className="text-sm font-bold text-slate-500">Loading your shop…</p>}

            {/* Offers */}
            <div className="mp-card p-4 sm:p-6">
              <h2 className="text-lg font-black text-[#1e3a8a] mb-1">🤝 Offers</h2>
              <p className="text-sm text-slate-500 mb-4">Offers buyers made on your listings. Accept to complete the sale at the offered price.</p>
              {offers.length === 0 ? (
                <EmptyState icon="🤝" title="No offers yet" hint="When a buyer makes an offer on your listing, it will appear here." />
              ) : (
                <ul className="space-y-3">
                  {offers.map((offer: any, idx: number) => {
                    const id = String(offer.id ?? offer._id ?? idx);
                    const itemRaw = (offer.item && typeof offer.item === 'object') ? offer.item : (offer.listing || {});
                    const title = offer.itemTitle || offer.title || itemRaw.title || itemRaw.name || 'Item';
                    const cur = offer.currency || itemRaw.currency || 'goldenCoins';
                    const price = numOrNull(offer.price ?? offer.offerPrice ?? offer.amount) ?? 0;
                    const listPrice = numOrNull(offer.listPrice ?? itemRaw.price);
                    const quantity = numOrNull(offer.quantity) ?? 1;
                    const buyer = offer.buyerName || offer.buyer?.name || offer.buyer?.username || offer.fromName || 'Member';
                    const status = String(offer.status || 'pending').toLowerCase();
                    const mineOffer = !!myId && String(offer.buyerId ?? offer.buyer?.id ?? '') === myId &&
                      String(offer.sellerId ?? itemRaw.sellerId ?? '') !== myId;
                    const created = toTime(offer.createdAt);
                    return (
                      <li key={id} className="rounded-2xl border border-[#cfe0f5] bg-[#f8fbff] p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-black text-[#1e3a8a] break-words">
                              {mineOffer ? 'Your offer on ' : ''}“{title}”
                              <span className={`ml-2 text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full align-middle ${
                                status === 'pending' ? 'bg-amber-100 text-amber-800'
                                : status === 'accepted' ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-600'}`}>{status}</span>
                            </p>
                            <p className="text-sm text-slate-600 mt-1">
                              {mineOffer ? 'Waiting for the seller' : <>From <b>{buyer}</b></>}
                              {created ? ` · ${dateLabel(created)}` : ''}
                            </p>
                            <p className="text-sm mt-1">
                              <span className="font-black text-blue-700">{fmtMoney(price, cur)}</span>
                              <span className="text-slate-500"> × {quantity} = </span>
                              <span className="font-black text-[#1e3a8a]">{fmtMoney(price * quantity, cur)}</span>
                              {listPrice !== null && listPrice > 0 && (
                                <span className="text-slate-400"> (listed at {fmtMoney(listPrice, cur)})</span>
                              )}
                            </p>
                          </div>
                          {status === 'pending' && !mineOffer && (
                            <div className="flex gap-2 shrink-0">
                              <button type="button" disabled={!!busy}
                                onClick={() => handleOfferAction(offer, 'accept')}
                                className="mp-btn bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">
                                {busy === `offer-accept-${id}` ? 'Accepting…' : '✅ Accept'}
                              </button>
                              <button type="button" disabled={!!busy}
                                onClick={() => handleOfferAction(offer, 'reject')}
                                className="mp-btn bg-white text-rose-600 border border-rose-200 hover:bg-rose-50 disabled:opacity-50">
                                {busy === `offer-reject-${id}` ? 'Rejecting…' : '✕ Reject'}
                              </button>
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* My listings */}
            <div>
              <div className="flex items-center justify-between gap-3 mb-3">
                <h2 className="text-lg font-black text-[#1e3a8a]">🏬 My listings</h2>
                <button type="button" onClick={() => setTab('sell')} className="mp-btn mp-btn-primary">➕ New listing</button>
              </div>
              {myListings.length === 0 && !myLoading ? (
                <div className="mp-card">
                  <EmptyState icon="🏬" title="You have no listings yet" hint="Sell your first item and start earning.">
                    <button type="button" className="mp-btn mp-btn-primary" onClick={() => setTab('sell')}>➕ Sell an item</button>
                  </EmptyState>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
                  {myListings.map(item => (
                    <article key={item.id} className={`mp-card overflow-hidden flex flex-col ${item.featured || isBoosted(item) ? 'ring-2 ring-amber-300' : ''}`}>
                      <button type="button" onClick={() => openDetail(item)} className="text-left" aria-label={`View ${item.title}`}>
                        <ItemVisual item={item} />
                      </button>
                      <div className="p-4 flex flex-col gap-1.5 flex-1">
                        <h3 className="font-black text-[#1e3a8a] leading-snug line-clamp-2">{item.title}</h3>
                        <StockExpiryLine item={item} />
                        <p className="text-lg font-black text-blue-700">{fmtMoney(item.price, item.currency)}</p>
                        <div className="mt-auto pt-2 flex flex-wrap gap-2">
                          {isBoosted(item) ? (
                            <span className="mp-btn bg-amber-100 text-amber-800 border border-amber-200">🚀 Boosted · {timeLeft(item.boostUntil)}</span>
                          ) : (
                            <button type="button" disabled={!!busy} onClick={() => handleBoost(item)}
                              className="mp-btn bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50"
                              title="Boost this listing for 24 hours">
                              {busy === 'boost-' + item.id ? 'Boosting…' : '🚀 Boost 24h'}
                            </button>
                          )}
                          {confirmKey === 'remove-' + item.id ? (
                            <>
                              <button type="button" disabled={!!busy} onClick={() => handleRemoveListing(item)}
                                className="mp-btn bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50">
                                {busy === 'remove-' + item.id ? 'Removing…' : 'Confirm remove'}
                              </button>
                              <button type="button" onClick={() => setConfirmKey(null)} className="mp-btn mp-btn-ghost">Keep</button>
                            </>
                          ) : (
                            <button type="button" onClick={() => setConfirmKey('remove-' + item.id)}
                              className="mp-btn bg-white text-rose-600 border border-rose-200 hover:bg-rose-50">🗑️ Remove</button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            {/* Sales & earnings */}
            <div className="mp-card p-4 sm:p-6">
              <h2 className="text-lg font-black text-[#1e3a8a] mb-1">🛒 Sales &amp; earnings</h2>
              {Object.keys(earnings).length > 0 && (
                <div className="flex flex-wrap gap-2 my-3">
                  {Object.entries(earnings).map(([cur, amt]) => (
                    <span key={cur} className="rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-black px-3.5 py-1.5">
                      💰 {fmtMoney(amt, cur)} earned
                    </span>
                  ))}
                </div>
              )}
              {sales.length === 0 ? (
                <EmptyState icon="🛒" title="No sales yet" hint="Completed sales and what you earned will show here." />
              ) : (
                <ul className="divide-y divide-blue-50">
                  {sales.map((sale: any, idx: number) => {
                    const cur = sale.currency || sale.item?.currency || 'goldenCoins';
                    const quantity = numOrNull(sale.quantity) ?? 1;
                    const total = numOrNull(sale.total ?? sale.amount ?? sale.earned ??
                      ((numOrNull(sale.price) ?? 0) * quantity)) ?? 0;
                    const created = toTime(sale.createdAt ?? sale.soldAt);
                    return (
                      <li key={String(sale.id ?? sale._id ?? idx)} className="py-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-[#1e3a8a] break-words">
                            {sale.itemTitle || sale.title || sale.item?.title || sale.item?.name || 'Item'}
                            <span className="text-slate-400 font-semibold"> × {quantity}</span>
                          </p>
                          <p className="text-xs text-slate-500">
                            {sale.buyerName || sale.buyer?.name ? `Buyer: ${sale.buyerName || sale.buyer?.name}` : 'Sold'}
                            {created ? ` · ${dateLabel(created)}` : ''}
                          </p>
                        </div>
                        <p className="font-black text-emerald-600">+{fmtMoney(total, cur)}</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* ── ADMIN ── */}
        {tab === 'admin' && isAdmin && (
          <section className="mt-4 space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="mp-card p-4 text-center">
                <p className="text-2xl font-black text-rose-600">{pendingReports}</p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🚩 Pending reports</p>
              </div>
              <div className="mp-card p-4 text-center">
                <p className="text-2xl font-black text-[#1e3a8a]">{reports.length}</p>
                <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">📋 Total reports</p>
              </div>
              <div className="mp-card p-4 text-center">
                {priceLimit == null ? (
                  <>
                    <p className="text-base font-black text-slate-500 leading-snug">Server default</p>
                    <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🏷️ Price limit</p>
                    <p className="text-[11px] text-slate-400 mt-1">No limit returned by the server — listing prices are checked by server rules.</p>
                  </>
                ) : typeof priceLimit === 'object' ? (
                  <>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {Object.entries(priceLimit).map(([cur, v]) => (
                        <span key={cur} className="rounded-full bg-blue-50 border border-blue-100 text-blue-800 text-xs font-black px-2.5 py-1">
                          {fmtMoney(numOrNull(v) ?? 0, cur)}
                        </span>
                      ))}
                    </div>
                    <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-2">🏷️ Price limit per item</p>
                  </>
                ) : (
                  <>
                    <p className="text-2xl font-black text-blue-700">{formatBalance(numOrNull(priceLimit) ?? 0)}</p>
                    <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mt-1">🏷️ Price limit per item</p>
                  </>
                )}
              </div>
            </div>

            <div className="mp-card p-4 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-black text-[#1e3a8a]">🛡️ Listing reports</h2>
                  <p className="text-sm text-slate-500">Remove a reported listing, or dismiss the report if the listing is fine.</p>
                </div>
                <button type="button" onClick={loadAdmin} disabled={adminLoading}
                  className="mp-btn mp-btn-ghost disabled:opacity-50">{adminLoading ? 'Loading…' : '↻ Refresh'}</button>
              </div>

              {adminError && <ErrorBanner message={adminError} onRetry={loadAdmin} />}

              {adminLoading && reports.length === 0 ? (
                <p className="text-sm font-bold text-slate-500 py-6 text-center">Loading reports…</p>
              ) : reports.length === 0 ? (
                <EmptyState icon="✅" title="No reports" hint="Reported listings will appear here for review." />
              ) : (
                <ul className="space-y-3">
                  {reports.map((report: any, idx: number) => {
                    const id = String(report.id ?? report._id ?? idx);
                    const itemRaw = (report.item && typeof report.item === 'object') ? report.item : (report.listing || {});
                    const item = normalizeItem({ ...itemRaw, id: itemRaw.id ?? itemRaw._id ?? report.itemId ?? report.listingId ?? '' });
                    const title = report.itemTitle || itemRaw.title || itemRaw.name || 'Reported listing';
                    const reporter = report.reporterName || report.reporter?.name || report.reporter?.username || 'Member';
                    const status = String(report.status || 'pending').toLowerCase();
                    const created = toTime(report.createdAt);
                    const overLimit = (() => {
                      const limit = priceLimitFor(priceLimit, item.currency);
                      return limit !== null && item.price > limit;
                    })();
                    return (
                      <li key={id} className="rounded-2xl border border-[#cfe0f5] bg-[#f8fbff] p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="font-black text-[#1e3a8a] break-words">
                              🚩 “{title}”
                              <span className={`ml-2 text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full align-middle ${
                                status === 'pending' ? 'bg-rose-100 text-rose-800'
                                : status === 'removed' ? 'bg-slate-800 text-white'
                                : 'bg-slate-200 text-slate-600'}`}>{status}</span>
                            </p>
                            <p className="text-sm text-slate-600 mt-1">
                              Seller <b>{item.sellerName}</b>
                              {itemRaw.price != null && <> · {fmtMoney(item.price, item.currency)}</>}
                              {overLimit && <span className="text-rose-600 font-black"> · ⚠️ over price limit</span>}
                            </p>
                            <p className="text-sm mt-1.5">
                              <span className="font-bold text-slate-700">Reason:</span> {report.reason || '—'}
                              {report.details ? <span className="text-slate-600"> — {report.details}</span> : null}
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                              Reported by {reporter}{created ? ` · ${dateLabel(created)}` : ''}
                            </p>
                          </div>
                          {status === 'pending' && (
                            confirmKey === 'admin-' + id ? (
                              <div className="flex flex-wrap gap-2 shrink-0">
                                <button type="button" disabled={!!busy} onClick={() => handleAdminAction(report, 'remove')}
                                  className="mp-btn bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50">
                                  {busy === `admin-remove-${id}` ? 'Removing…' : 'Confirm remove listing'}
                                </button>
                                <button type="button" onClick={() => setConfirmKey(null)} className="mp-btn mp-btn-ghost">Cancel</button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-2 shrink-0">
                                <button type="button" disabled={!!busy} onClick={() => setConfirmKey('admin-' + id)}
                                  className="mp-btn bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50">🗑️ Remove listing</button>
                                <button type="button" disabled={!!busy} onClick={() => handleAdminAction(report, 'dismiss')}
                                  className="mp-btn bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 disabled:opacity-50">
                                  {busy === `admin-dismiss-${id}` ? 'Dismissing…' : 'Dismiss report'}
                                </button>
                              </div>
                            )
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        )}
      </div>

      {/* ── Detail modal ── */}
      {selected && (() => {
        const item = selected;
        const mine = !!item.sellerId && item.sellerId === myId;
        const unavailable = isSoldOut(item) || isExpired(item) || (!!item.status && item.status !== 'active');
        const maxQty = item.stock !== null ? Math.max(1, item.stock) : 99;
        const total = item.price * qty;
        const balance = balanceOf(item.currency);
        const insufficient = !mine && balance < total;
        const clampQty = (n: number) => setQty(Math.max(1, Math.min(maxQty, Math.floor(n) || 1)));
        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-0 sm:p-4"
            role="dialog" aria-modal="true" aria-label={item.title} onClick={closeDetail}>
            <div className="relative w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl"
              onClick={e => e.stopPropagation()}>
              <button type="button" onClick={closeDetail} aria-label="Close"
                className="absolute top-3 right-3 z-10 w-9 h-9 rounded-full bg-slate-900/55 text-white font-black hover:bg-slate-900/75">✕</button>
              <ItemVisual item={item} tall />

              <div className="p-4 sm:p-6 space-y-4">
                {purchase ? (
                  <div className="text-center space-y-3 py-2">
                    <p className="text-5xl" aria-hidden="true">🎉</p>
                    <h2 className="text-xl font-black text-[#1e3a8a]">Purchase complete!</h2>
                    <p className="text-sm text-slate-600">
                      “{purchase.title}” × {purchase.quantity} was added to your Inventory.
                    </p>
                    <div className="grid grid-cols-2 gap-3 text-left">
                      <div className="rounded-2xl bg-rose-50 border border-rose-100 p-3.5 text-center">
                        <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">Paid</p>
                        <p className="font-black text-rose-600 mt-1">{fmtMoney(purchase.paid, purchase.currency)}</p>
                      </div>
                      <div className="rounded-2xl bg-emerald-50 border border-emerald-100 p-3.5 text-center">
                        <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">Balance left</p>
                        <p className="font-black text-emerald-700 mt-1">
                          {purchase.balance !== null ? fmtMoney(purchase.balance, purchase.currency) : '—'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                      <Link to="/inventory" className="mp-btn mp-btn-primary !px-6 !py-3">🎒 Open Inventory</Link>
                      <button type="button" onClick={closeDetail} className="mp-btn mp-btn-ghost !px-6 !py-3">Continue shopping</button>
                      <SupportLink label="Order Support" category="Payment" subject={`Marketplace order problem: ${purchase.title}`} />
                    </div>
                  </div>
                ) : confirming ? (
                  <div className="space-y-4">
                    <h2 className="text-lg font-black text-[#1e3a8a]">Confirm purchase</h2>
                    <div className="rounded-2xl border border-[#cfe0f5] bg-[#f8fbff] p-4 space-y-2 text-sm">
                      <p className="flex justify-between gap-3"><span className="text-slate-500">Item</span><b className="text-right break-words">{item.title}</b></p>
                      <p className="flex justify-between gap-3"><span className="text-slate-500">Seller</span><b>{item.official ? '🏛️ FriendsBD Official' : item.sellerName}</b></p>
                      <p className="flex justify-between gap-3"><span className="text-slate-500">Price</span><b>{fmtMoney(item.price, item.currency)} × {qty}</b></p>
                      <p className="flex justify-between gap-3 border-t border-blue-100 pt-2"><span className="font-bold text-slate-600">Total to pay</span><b className="text-blue-700">{fmtMoney(total, item.currency)}</b></p>
                      <p className="flex justify-between gap-3"><span className="text-slate-500">Your balance</span><b>{fmtMoney(balance, item.currency)}</b></p>
                      <p className="flex justify-between gap-3"><span className="text-slate-500">Balance after</span>
                        <b className={insufficient ? 'text-rose-600' : 'text-emerald-700'}>{fmtMoney(balance - total, item.currency)}</b></p>
                    </div>
                    {insufficient && (
                      <p className="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                        ⚠️ Not enough {currencyMeta(item.currency).label}. You need {fmtMoney(total - balance, item.currency)} more —
                        earn more, convert currency, or make the seller an offer.
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button type="button" disabled={busy === 'buy' || insufficient} onClick={handleBuy}
                        className="mp-btn mp-btn-primary flex-1 !py-3.5 !text-base disabled:opacity-50">
                        {busy === 'buy' ? 'Buying…' : `✅ Confirm · Pay ${fmtMoney(total, item.currency)}`}
                      </button>
                      <button type="button" disabled={busy === 'buy'} onClick={() => setConfirming(false)}
                        className="mp-btn mp-btn-ghost !py-3.5">Back</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="text-[11px] font-black uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-100 px-2 py-0.5 rounded-full">
                          {categoryMeta(item.category).icon} {categoryMeta(item.category).label}
                        </span>
                        {item.createdAt && <span className="text-xs text-slate-400">Listed {dateLabel(item.createdAt)}</span>}
                      </div>
                      <h2 className="text-xl sm:text-2xl font-black text-[#1e3a8a] leading-tight break-words">{item.title}</h2>
                      <div className="mt-1.5"><SellerLine item={item} mine={mine} /></div>
                      <div className="mt-1"><StockExpiryLine item={item} /></div>
                      {item.description && <div className="text-sm text-slate-600 mt-3 break-words bbcode-render"><BBCodeParser rawText={item.description} /></div>}
                    </div>

                    <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-[#f8fbff] border border-[#cfe0f5] p-4">
                      <div>
                        <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">Price</p>
                        <p className="text-2xl font-black text-blue-700 leading-tight">{fmtMoney(item.price, item.currency)}</p>
                        <p className="text-xs font-bold text-slate-500">You have {fmtMoney(balance, item.currency)}</p>
                      </div>
                      {!mine && !unavailable && (
                        <div>
                          <p className="text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1.5 text-center">Quantity</p>
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label="Decrease quantity" onClick={() => clampQty(qty - 1)}
                              className="w-10 h-10 rounded-xl bg-white border border-[#cfe0f5] font-black text-lg text-blue-700 hover:border-blue-400 disabled:opacity-40"
                              disabled={qty <= 1}>−</button>
                            <input type="number" min="1" max={maxQty} value={qty} aria-label="Quantity"
                              onChange={e => clampQty(Number(e.target.value))}
                              className="mp-input !w-16 text-center font-black" />
                            <button type="button" aria-label="Increase quantity" onClick={() => clampQty(qty + 1)}
                              className="w-10 h-10 rounded-xl bg-white border border-[#cfe0f5] font-black text-lg text-blue-700 hover:border-blue-400 disabled:opacity-40"
                              disabled={qty >= maxQty}>+</button>
                          </div>
                          {item.stock !== null && <p className="text-[11px] text-slate-400 text-center mt-1">Max {item.stock}</p>}
                        </div>
                      )}
                    </div>

                    {mine ? (
                      <div className="space-y-2">
                        <p className="text-sm font-bold text-blue-800 bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                          🏬 This is your listing. Boost it to reach more buyers, or manage it in My Shop.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {isBoosted(item) ? (
                            <span className="mp-btn bg-amber-100 text-amber-800 border border-amber-200 !py-3">🚀 Boosted · {timeLeft(item.boostUntil)}</span>
                          ) : (
                            <button type="button" disabled={!!busy} onClick={() => handleBoost(item)}
                              className="mp-btn bg-amber-500 text-white hover:bg-amber-600 !py-3 disabled:opacity-50">
                              {busy === 'boost-' + item.id ? 'Boosting…' : '🚀 Boost 24h'}
                            </button>
                          )}
                          <button type="button" onClick={() => { closeDetail(); setTab('myshop'); }}
                            className="mp-btn mp-btn-primary !py-3">🏬 Open My Shop</button>
                          {confirmKey === 'remove-' + item.id ? (
                            <button type="button" disabled={!!busy} onClick={() => handleRemoveListing(item)}
                              className="mp-btn bg-rose-600 text-white hover:bg-rose-700 !py-3 disabled:opacity-50">
                              {busy === 'remove-' + item.id ? 'Removing…' : 'Confirm remove'}
                            </button>
                          ) : (
                            <button type="button" onClick={() => setConfirmKey('remove-' + item.id)}
                              className="mp-btn bg-white text-rose-600 border border-rose-200 hover:bg-rose-50 !py-3">🗑️ Remove listing</button>
                          )}
                        </div>
                      </div>
                    ) : unavailable ? (
                      <p className="text-sm font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-center">
                        {isExpired(item) ? '⏳ This listing has expired.' : 'This item is sold out.'}
                      </p>
                    ) : (
                      <>
                        <button type="button" onClick={() => setConfirming(true)}
                          className="mp-btn mp-btn-primary w-full !py-3.5 !text-base">
                          🛒 Buy now · {fmtMoney(total, item.currency)}{qty > 1 ? ` (${qty} items)` : ''}
                        </button>
                        {insufficient && (
                          <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                            ⚠️ Your {currencyMeta(item.currency).label} balance is short by {fmtMoney(total - balance, item.currency)} — you can still make an offer below.
                          </p>
                        )}
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setPanel(panel === 'offer' ? 'none' : 'offer')}
                            className={`mp-btn flex-1 !py-3 ${panel === 'offer' ? 'bg-[#1e3a8a] text-white' : 'mp-btn-ghost'}`}>
                            🤝 Make an offer
                          </button>
                          <button type="button" onClick={() => setPanel(panel === 'report' ? 'none' : 'report')}
                            className={`mp-btn !py-3 ${panel === 'report' ? 'bg-rose-600 text-white' : 'bg-white text-rose-600 border border-rose-200 hover:bg-rose-50'}`}>
                            🚩 Report
                          </button>
                        </div>

                        {panel === 'offer' && (
                          <form className="rounded-2xl border border-blue-100 bg-[#f8fbff] p-4 space-y-3"
                            onSubmit={e => { e.preventDefault(); handleOffer(); }}>
                            <p className="font-black text-[#1e3a8a]">🤝 Your offer</p>
                            <div className="flex items-end gap-2">
                              <div className="flex-1">
                                <label className="mp-label" htmlFor="offer-price">
                                  Offer price per item ({currencyMeta(item.currency).label})
                                </label>
                                <input id="offer-price" type="number" min="0" step="any" inputMode="decimal"
                                  className="mp-input w-full" placeholder={String(item.price)}
                                  value={offerPrice} onChange={e => setOfferPrice(e.target.value)} />
                              </div>
                              <p className="text-sm font-bold text-slate-500 pb-3 whitespace-nowrap">× {qty}</p>
                            </div>
                            <p className="text-xs text-slate-500">
                              Listed at {fmtMoney(item.price, item.currency)}.
                              {Number(offerPrice) > 0 && (
                                <> Total offer: <b className="text-blue-700">{fmtMoney(Number(offerPrice) * qty, item.currency)}</b>
                                {Number(offerPrice) < item.price && (
                                  <span className="text-emerald-600 font-bold"> ({Math.round((1 - Number(offerPrice) / item.price) * 100)}% below list)</span>
                                )}</>
                              )}
                            </p>
                            <button type="submit" disabled={busy === 'offer' || !(Number(offerPrice) > 0)}
                              className="mp-btn mp-btn-primary w-full !py-3 disabled:opacity-50">
                              {busy === 'offer' ? 'Sending offer…' : 'Send offer to seller'}
                            </button>
                          </form>
                        )}

                        {panel === 'report' && (
                          <form className="rounded-2xl border border-rose-100 bg-rose-50/60 p-4 space-y-3"
                            onSubmit={e => { e.preventDefault(); handleReport(); }}>
                            <p className="font-black text-rose-700">🚩 Report this listing</p>
                            <div>
                              <label className="mp-label" htmlFor="report-reason">Reason</label>
                              <select id="report-reason" className="mp-input w-full" value={reportReason}
                                onChange={e => setReportReason(e.target.value)}>
                                <option>Scam or fraud</option>
                                <option>Fake or misleading item</option>
                                <option>Price abuse</option>
                                <option>Spam listing</option>
                                <option>Offensive content</option>
                                <option>Other</option>
                              </select>
                            </div>
                            <div>
                              <label className="mp-label" htmlFor="report-details">Details <span className="text-slate-400 font-semibold">(optional)</span></label>
                              <textarea id="report-details" rows={2} maxLength={500} className="mp-input w-full"
                                placeholder="Tell the admin what is wrong…"
                                value={reportDetails} onChange={e => setReportDetails(e.target.value)} />
                            </div>
                            <button type="submit" disabled={busy === 'report'}
                              className="mp-btn bg-rose-600 text-white hover:bg-rose-700 w-full !py-3 disabled:opacity-50">
                              {busy === 'report' ? 'Sending report…' : 'Send report to admin'}
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <style>{mpStyles}</style>
    </div>
  );
};

const mpStyles = `
  .mp-card { background:#ffffff; border:1px solid #cfe0f5; border-radius:20px; box-shadow:0 1px 3px rgba(30,58,138,0.06); transition:all .25s; }
  .mp-card:hover { border-color:rgba(37,99,235,0.35); box-shadow:0 8px 20px rgba(37,99,235,0.10); }
  .mp-input { background:#ffffff; border:1px solid #cfe0f5; border-radius:12px; padding:10px 14px; color:#1e293b; font-size:0.9rem; outline:none; transition:border-color .2s, box-shadow .2s; }
  .mp-input:focus { border-color:#2563eb; box-shadow:0 0 0 3px rgba(37,99,235,0.15); }
  .mp-input option { background:#ffffff; color:#1e293b; }
  .mp-label { display:block; font-size:0.72rem; font-weight:800; text-transform:uppercase; letter-spacing:0.08em; color:#475569; margin-bottom:6px; }
  .mp-btn { padding:9px 18px; border-radius:12px; font-weight:800; font-size:0.82rem; border:none; cursor:pointer; transition:all .2s; display:inline-flex; align-items:center; justify-content:center; gap:6px; }
  .mp-btn-primary { background:linear-gradient(135deg,#2563eb,#1d4ed8); color:#fff; }
  .mp-btn-primary:hover:not(:disabled) { transform:translateY(-1px); box-shadow:0 8px 22px rgba(37,99,235,0.35); }
  .mp-btn-ghost { background:#eff6ff; color:#2563eb; border:1px solid #93c5fd; }
  .mp-btn-ghost:hover { background:#dbeafe; }
`;

export default Marketplace;
