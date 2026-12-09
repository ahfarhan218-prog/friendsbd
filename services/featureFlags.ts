// ── Feature flags (Elite Member Tools, Phase 4: SOCIAL) ─────────────
// Client for GET /api/feature-flags: the early-access mechanism.
// A flag is visible to everyone when enabledForAll, to active Elite
// members when enabledForElite, and to nobody otherwise (the server
// computes visibility per caller — this client only ever reads the
// server's answer, never decides it). useFeatureFlag(key) returns
// true/false once loaded, null while loading.
import { useEffect, useState } from 'react';
import { sfFetch } from './siteFeatures';

export interface FeatureFlagView {
  key: string;
  label?: string;
  description?: string;
  visible: boolean;
  enabledForElite?: boolean;
  enabledForAll?: boolean;
}

export const featureFlagsApi = {
  list: () => sfFetch<{ flags: FeatureFlagView[] }>('/feature-flags', { method: 'GET' }),
  get: (key: string) => sfFetch<FeatureFlagView>(`/feature-flags/${encodeURIComponent(key)}`, { method: 'GET' }),
};

export function useFeatureFlag(key: string): boolean | null {
  const [visible, setVisible] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    setVisible(null);
    featureFlagsApi.get(key)
      .then((f) => { if (!cancelled) setVisible(f.visible === true); })
      .catch(() => { if (!cancelled) setVisible(false); });
    return () => { cancelled = true; };
  }, [key]);
  return visible;
}
