// ─────────────────────────────────────────────────────────────────────────────
//  MonthWise native bridge — only active inside the iPhone/iPad app (Capacitor).
//  On the web this file does nothing.
//    • Deep links: invite / password-reset links open inside the app
//    • Excel export: saves the file and opens the iOS share sheet
//    • Billing: Apple In-App Purchase through RevenueCat
// ─────────────────────────────────────────────────────────────────────────────
(function () {
  const Cap = window.Capacitor;
  if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return;
  const P = Cap.Plugins || {};
  const CFG = window.MONTHWISE_CONFIG || {};
  document.documentElement.classList.add('native');

  // ── Deep links (universal links to CFG.appUrl) ──────────────────────────────
  // Reload the bundled page with the link's ?invite=… or #access_token=… so the
  // app handles it exactly like the website does.
  if (P.App) {
    P.App.addListener('appUrlOpen', ({ url }) => {
      try {
        const u = new URL(url);
        if (u.search || u.hash) location.replace(location.pathname + u.search + u.hash);
      } catch (e) { console.warn('Unhandled app link', url); }
    });
  }

  // ── Files ───────────────────────────────────────────────────────────────────
  window.MonthWiseNative = {
    async shareFile(fileName, base64) {
      if (!P.Filesystem || !P.Share) throw new Error('Sharing is not available in this build.');
      const saved = await P.Filesystem.writeFile({ path: fileName, data: base64, directory: 'CACHE' });
      await P.Share.share({ title: fileName, url: saved.uri, dialogTitle: 'Export' });
    },
  };

  // ── Billing (RevenueCat) ────────────────────────────────────────────────────
  // The RevenueCat "app user" is the workspace id, so a subscription belongs to the
  // workspace (same as on the web). RevenueCat's webhook updates Supabase
  // (supabase/functions/revenuecat-webhook).
  const rc = CFG.revenuecat || {};
  if (!P.Purchases || !rc.iosApiKey) return;
  let configuredFor = null;
  async function ensure(orgId) {
    if (configuredFor === orgId) return;
    if (!configuredFor) await P.Purchases.configure({ apiKey: rc.iosApiKey, appUserID: orgId });
    else await P.Purchases.logIn({ appUserID: orgId });
    configuredFor = orgId;
  }
  async function findPackage(productId) {
    const offerings = await P.Purchases.getOfferings();
    const all = Object.values(offerings.all || {}).flatMap(o => o.availablePackages || []);
    return all.find(p => p.product && p.product.identifier === productId);
  }
  window.MonthWiseNativeBilling = {
    async purchase({ orgId, planId, interval }) {
      await ensure(orgId);
      const productId = (rc.products || {})[`${planId}_${interval}`];
      const pkg = productId && await findPackage(productId);
      if (!pkg) throw new Error('This plan is not available in the App Store yet.');
      try {
        await P.Purchases.purchasePackage({ aPackage: pkg });
      } catch (e) {
        if (e && (e.userCancelled || /cancel/i.test(e.message || ''))) return { cancelled: true };
        throw e;
      }
      return { purchased: true };
    },
    async restore({ orgId }) {
      await ensure(orgId);
      await P.Purchases.restorePurchases();
      return { restored: true };
    },
    manageUrl: 'https://apps.apple.com/account/subscriptions',
  };
})();
