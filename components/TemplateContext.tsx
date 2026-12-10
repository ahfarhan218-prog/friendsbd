// ── Template Shop (2026-12-10) — TemplateContext ─────────────────────────
// Provides the site's ACTIVE templates (server-resolved: ownership and
// 30-day expiry already applied by GET /api/templates) plus a PREVIEW
// override. Preview is pure client state: it changes what the viewer
// sees, never what is stored, granted or deducted. Buying is what makes
// a template stick — through the server's atomic purchase endpoint.
// The provider renders <TemplateStyles/> (the variant CSS) and the
// floating preview bar, so any page under Layout gets templates for free.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { templateApi } from '../services/siteFeatures';
import {
  TEMPLATE_DEFAULTS,
  TemplateCatalog,
  TemplateCurrency,
  TemplatePurchasableCategory,
  TemplateSlot,
  UiTemplates,
  resolveActiveTemplates,
} from '../utils/templates';
import TemplateStyles from './TemplateStyles';
import { triggerToast } from './NotificationToast';

export interface TemplatePreview {
  slot: TemplateSlot;
  design: string;
  label: string;
}

interface TemplateContextValue {
  loaded: boolean;
  isElite: boolean;
  catalog: TemplateCatalog | null;
  /** Server-resolved active templates (ownership + expiry applied). */
  active: UiTemplates;
  /** What to render: preview override wins, then active. */
  effective: UiTemplates;
  preview: TemplatePreview | null;
  setPreview: (slot: TemplateSlot, design: string, label: string) => void;
  clearPreview: () => void;
  apply: (slot: TemplateSlot, design: string) => Promise<boolean>;
  purchase: (item: TemplatePurchasableCategory | 'all', currency: TemplateCurrency) => Promise<{ success: boolean; expiresAt?: number; error?: string }>;
  refresh: () => Promise<void>;
  balances: { rp: number; gc: number };
}

const TemplateContext = createContext<TemplateContextValue>({
  loaded: false,
  isElite: false,
  catalog: null,
  active: { ...TEMPLATE_DEFAULTS },
  effective: { ...TEMPLATE_DEFAULTS },
  preview: null,
  setPreview: () => {},
  clearPreview: () => {},
  apply: async () => false,
  purchase: async () => ({ success: false }),
  refresh: async () => {},
  balances: { rp: 0, gc: 0 },
});

export function useTemplates(): TemplateContextValue {
  return useContext(TemplateContext);
}

export const TemplateProvider: React.FC<{ children: React.ReactNode; user?: any }> = ({ children, user }) => {
  const [loaded, setLoaded] = useState(false);
  const [catalog, setCatalog] = useState<TemplateCatalog | null>(null);
  const [preview, setPreviewState] = useState<TemplatePreview | null>(null);
  const previewRef = useRef<TemplatePreview | null>(null);
  previewRef.current = preview;

  const refresh = useCallback(async () => {
    try {
      const data = await templateApi.get();
      setCatalog(data);
    } catch {
      // Templates are progressive enhancement: a failed fetch leaves the
      // built-in defaults in place and the site keeps working.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    // Only fetch for a signed-in session; guests see the defaults.
    if (typeof localStorage !== 'undefined' && localStorage.getItem('auth_token')) {
      refresh();
    } else {
      setLoaded(true);
    }
  }, [refresh]);

  const active = useMemo<UiTemplates>(
    () => resolveActiveTemplates(user, catalog?.active || null),
    [user, catalog]
  );

  const effective = useMemo<UiTemplates>(() => {
    if (!preview) return active;
    return { ...active, [preview.slot]: preview.design };
  }, [active, preview]);

  const setPreview = useCallback((slot: TemplateSlot, design: string, label: string) => {
    setPreviewState({ slot, design, label });
  }, []);
  const clearPreview = useCallback(() => setPreviewState(null), []);

  const apply = useCallback(async (slot: TemplateSlot, design: string): Promise<boolean> => {
    try {
      await templateApi.apply(slot, design);
      await refresh();
      setPreviewState(null);
      return true;
    } catch (err: any) {
      triggerToast({
        id: `tpl-apply-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: err?.message || 'Could not apply this template.',
        timestamp: Date.now(), isRead: false,
      });
      return false;
    }
  }, [refresh]);

  const purchase = useCallback(async (item: TemplatePurchasableCategory | 'all', currency: TemplateCurrency) => {
    try {
      // NOTE: services/siteFeatures templateApi.purchase still types item
      // as 'home' | 'nav' | 'all' — the server already accepts
      // 'profileCard' (POST /templates/purchase), so the cast is safe
      // until that wrapper's type is widened to match.
      const res = await templateApi.purchase(item as 'home' | 'nav' | 'all', currency);
      await refresh();
      return { success: true, expiresAt: res.expiresAt };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Purchase failed.' };
    }
  }, [refresh]);

  const value = useMemo<TemplateContextValue>(() => ({
    loaded,
    isElite: catalog?.isElite ?? false,
    catalog,
    active,
    effective,
    preview,
    setPreview,
    clearPreview,
    apply,
    purchase,
    refresh,
    balances: catalog?.balances || { rp: 0, gc: 0 },
  }), [loaded, catalog, active, effective, preview, setPreview, clearPreview, apply, purchase, refresh]);

  return (
    <TemplateContext.Provider value={value}>
      <TemplateStyles />
      {children}
      {preview && <TemplatePreviewBar />}
    </TemplateContext.Provider>
  );
};

// Floating bar shown while a template is being previewed. Preview never
// grants or deducts: Buy runs the server purchase (30 days), Apply only
// appears when the design's category is already owned, Exit just clears
// the preview.
const TemplatePreviewBar: React.FC = () => {
  const { preview, clearPreview, apply, purchase, catalog, isElite } = useTemplates();
  const [busy, setBusy] = useState<'buy-rp' | 'buy-gc' | 'apply' | null>(null);
  if (!preview) return null;
  // The slot's category comes from the catalog, and the category itself
  // must be one the catalog actually sells — no hardcoded list, so a new
  // category (e.g. profileCard) gets Buy buttons as soon as the server
  // lists it. Before the catalog loads there is nothing to buy yet.
  const slotCategory = catalog?.slotCategory?.[preview.slot] || '';
  const category = catalog?.categories?.find((c) => c.id === slotCategory)?.id ?? null;
  const owned = category
    ? (catalog?.purchases || []).some((p) => Date.now() < p.expiresAt && (p.item === category || p.item === 'all'))
    : false;
  const price = category ? catalog?.categories?.find((c) => c.id === category) : null;

  const doBuy = async (currency: TemplateCurrency) => {
    if (!category || !isElite) return;
    setBusy(currency === 'RP' ? 'buy-rp' : 'buy-gc');
    const res = await purchase(category, currency);
    setBusy(null);
    if (res.success) {
      triggerToast({
        id: `tpl-bought-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: `${price?.label || 'Template'} unlocked for 30 days! Applying your preview…`,
        timestamp: Date.now(), isRead: false,
      });
      await apply(preview.slot, preview.design);
    } else {
      triggerToast({
        id: `tpl-buy-fail-${Date.now()}`,
        senderId: 'system', senderName: 'Templates', senderAvatar: '',
        type: 'SYSTEM',
        message: res.error || 'Purchase failed.',
        timestamp: Date.now(), isRead: false,
      });
    }
  };

  return (
    <div className="tpl-preview-bar">
      <div className="tpl-preview-info">
        <span className="tpl-preview-eye">👁️</span>
        <span>
          Previewing <b>{preview.label}</b>
          <span className="tpl-preview-sub"> — not applied yet, nothing charged</span>
        </span>
      </div>
      <div className="tpl-preview-actions">
        {owned ? (
          <button className="tpl-preview-apply" disabled={busy === 'apply'} onClick={async () => { setBusy('apply'); await apply(preview.slot, preview.design); setBusy(null); }}>
            {busy === 'apply' ? 'Applying…' : 'Apply'}
          </button>
        ) : price ? (
          <>
            <button className="tpl-preview-buy" disabled={busy !== null} onClick={() => doBuy('RP')}>
              {busy === 'buy-rp' ? 'Buying…' : `Buy ${price.rp} RP`}
            </button>
            <button className="tpl-preview-buy tpl-preview-buy-gc" disabled={busy !== null} onClick={() => doBuy('GC')}>
              {busy === 'buy-gc' ? 'Buying…' : `Buy ${price.gc} GC`}
            </button>
          </>
        ) : null}
        <button className="tpl-preview-exit" onClick={clearPreview}>Exit preview</button>
      </div>
    </div>
  );
};

export default TemplateProvider;
