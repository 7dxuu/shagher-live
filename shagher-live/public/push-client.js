// Paste this <script> into index.html (after your existing site script,
// or as a separate file) to turn Shagher into a real installable app with
// push notifications on both iOS and Android.
//
// Needs: /manifest.json, /sw.js, /icons/icon-192.png, /icons/icon-512.png
// at the site root, and the server's /vapid-public-key + /subscribe
// endpoints (see server.js).

(function () {
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  // --- 1. Add-to-Home-Screen banner (iOS needs this before ANYTHING push-related works) ---
  function showInstallBanner() {
    if (isStandalone) return; // already installed, nothing to prompt
    if (localStorage.getItem('sh_install_dismissed')) return;

    const bar = document.createElement('div');
    bar.style.cssText =
      'position:fixed;left:0;right:0;bottom:0;z-index:9999;background:#17174a;color:#fff;' +
      'padding:12px 16px;display:flex;gap:10px;align-items:center;font:14px/1.4 system-ui,sans-serif;' +
      'box-shadow:0 -4px 14px #0004;';
    bar.innerHTML = isIOS
      ? `<span style="flex:1">Add Shagher to your Home Screen to get section alerts: tap <b>Share</b> ⬆️ then <b>Add to Home Screen</b>.</span>
         <button id="sh-dismiss" style="background:#ffcc33;border:none;border-radius:8px;padding:8px 12px;font-weight:600">Got it</button>`
      : `<span style="flex:1">Install Shagher for faster access and section alerts.</span>
         <button id="sh-install" style="background:#ffcc33;border:none;border-radius:8px;padding:8px 12px;font-weight:600">Install</button>
         <button id="sh-dismiss" style="background:transparent;border:1px solid #fff6;color:#fff;border-radius:8px;padding:8px 12px">Not now</button>`;
    document.body.appendChild(bar);
    bar.querySelector('#sh-dismiss').onclick = () => {
      localStorage.setItem('sh_install_dismissed', '1');
      bar.remove();
    };
    const installBtn = bar.querySelector('#sh-install');
    if (installBtn) {
      installBtn.onclick = async () => {
        if (window.__deferredInstallPrompt) {
          window.__deferredInstallPrompt.prompt();
          await window.__deferredInstallPrompt.userChoice;
          window.__deferredInstallPrompt = null;
        }
        bar.remove();
      };
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__deferredInstallPrompt = e; // Android/Chrome real install prompt
  });

  // --- 2. Register the service worker (required everywhere for push) ---
  async function registerSW() {
    if (!('serviceWorker' in navigator)) return null;
    return navigator.serviceWorker.register('/sw.js');
  }

  function urlBase64ToUint8Array(base64) {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const base64Safe = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64Safe);
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }

  // --- 3. Ask for permission and subscribe to push ---
  // Call this from a real user click (e.g. your existing "Watch" button),
  // not automatically on load — browsers require a user gesture, and iOS
  // additionally requires the site to already be installed (isStandalone).
  async function enablePush() {
    if (isIOS && !isStandalone) {
      showInstallBanner();
      return { ok: false, reason: 'ios-needs-install' };
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      return { ok: false, reason: 'unsupported' };
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return { ok: false, reason: 'denied' };

    const reg = await registerSW();
    const { publicKey } = await fetch('/vapid-public-key').then((r) => r.json());
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await fetch('/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub, watching: [...follow] }),
    });
    return { ok: true };
  }

  // Keep the server's record of "what this subscription is watching" in
  // sync whenever the student presses Watch/unwatch. Call this right
  // after you mutate the `follow` Set in your existing code.
  window.shSyncWatchlist = async function () {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && (await reg.pushManager.getSubscription());
    if (!sub) return;
    await fetch('/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub, watching: [...follow] }),
    });
  };

  window.shEnablePush = enablePush;
  registerSW();
  if (document.readyState === 'complete') showInstallBanner();
  else window.addEventListener('load', showInstallBanner);
})();
