/**
 * pushService.ts — DISABLED (M10)
 *
 * Web push is currently a safe no-op stub. The previous implementation
 * hardcoded a fabricated VAPID public key, and the server has no web-push
 * dependency and no send path, so no push notification could ever be
 * delivered. The fake key has been removed — do not re-add a hardcoded
 * VAPID key.
 *
 * TODO to re-enable push for real:
 *   1. Generate a real VAPID key pair (npx web-push generate-vapid-keys)
 *      and store the keys as server env vars (VAPID_PUBLIC_KEY /
 *      VAPID_PRIVATE_KEY) — never hardcode them in source.
 *   2. Add web-push to server/package.json and implement a send path in
 *      server/routes/push.js that delivers to stored PushSubscriptions.
 *   3. Restore subscription logic here, reading the public key from a
 *      build-time env var (e.g. VITE_VAPID_PUBLIC_KEY), and re-register
 *      the service worker for push in registerServiceWorker().
 *
 * The exported function names/signatures are kept unchanged so existing
 * callers (App.tsx) keep working while push is disabled.
 */

export async function registerServiceWorker(): Promise<void> {
  // Push disabled: intentionally do not register a service worker for push
  // or request notification permission. See the TODO above to re-enable.
  console.log('[PWA] Push notifications are disabled (no VAPID keys configured).');
}

export async function unregisterServiceWorker(): Promise<void> {
  // Push disabled: nothing was subscribed, so there is nothing to clean up.
  // Kept as a no-op so existing callers keep working.
}
