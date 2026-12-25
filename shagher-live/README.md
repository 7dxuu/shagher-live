# Shagher — real push notifications (iOS + Android)

This folder is a server-side add-on to your existing Shagher site, so watched
sections can send a real notification even when the student's phone or
browser is closed. It replaces the earlier "poll in one tab" approach with
proper Web Push.

## Why this exists

- **Android (Chrome):** push already works from a normal browser tab — "install"
  just makes it feel more like an app.
- **iOS (Safari):** push notifications are blocked entirely unless the student
  has added the site to their Home Screen first. There is no way around this;
  it's an Apple/WebKit platform rule, not something code can change.

So this package adds: a web app manifest + icons (installable), a service
worker (required for push on every platform), an install-prompt banner that
explains the Home Screen step on iOS, and a server that both polls the
university page and sends the actual push messages.

## What's NOT tested yet

The polling logic (`fetchFaculty` / `loadFacultyCodes` in `server.js`) has
**not been run against the live university site from this environment** — only
syntax-checked. Test it first, before anything else:

```
npm install
node server.js --poll-once
```

Watch the console. If you see "Blocked by the university WAF", the request is
being rejected the same way earlier cloud attempts were, and the honest next
step is testing from a different real server location or contacting the
university — not trying to disguise the request.

## One-time setup

```
npm install
npx web-push generate-vapid-keys
```

That prints a public and private key. Put them where `server.js` reads them:

```
export VAPID_PUBLIC="..."
export VAPID_PRIVATE="..."
export CONTACT_EMAIL="mailto:you@yourdomain.com"
node server.js
```

(Or hardcode them directly in `server.js` for a quick test — just don't commit
the private key anywhere public.)

## Wiring this into your existing site

1. Copy `public/manifest.json`, `public/sw.js`, `public/icons/*` and
   `public/push-client.js` into the same folder as your `index.html`
   (they must be served from the site's root, e.g. `/sw.js`, `/manifest.json`).
2. Replace the placeholder icons in `public/icons/` with your real logo at
   192×192 and 512×512 — the ones here are plain placeholders.
3. In `index.html`'s `<head>`, add:
   ```html
   <link rel="manifest" href="/manifest.json">
   <meta name="apple-mobile-web-app-capable" content="yes">
   <meta name="theme-color" content="#3525d3">
   ```
4. Before `</body>`, add:
   ```html
   <script src="/push-client.js"></script>
   ```
5. Find where your site's existing `document.onclick` handles the `data-f`
   (Watch) button, and after it toggles `follow`, call:
   ```js
   window.shEnablePush();       // first time a student watches anything
   window.shSyncWatchlist();    // keeps the server's list in sync after that
   ```
   `shEnablePush()` is the one that asks for permission and subscribes; on iOS,
   if the site isn't installed yet it shows the "Add to Home Screen" banner
   instead and returns `{ ok:false, reason:'ios-needs-install' }` — handle that
   by just leaving the banner up; the student can press Watch again once
   installed.
6. Replace the old `client-notify.js` / tab-polling approach — this supersedes
   it (no need to keep a tab open at all anymore).
7. Serve everything over **HTTPS** (push and service workers require it; only
   `localhost` is exempt, for local testing).

## Student flow, end to end

**Android:** open site → press Watch → allow notification → done. Installing
is optional (makes the icon nicer) but not required for push to work.

**iOS:** open site → sees "Add to Home Screen" banner → taps Share → Add to
Home Screen → opens the app from the new icon → presses Watch → allow
notification → done. The Home Screen step genuinely can't be skipped on iOS.

## Still outstanding

- Real icons (replace the placeholders).
- Test the polling against the live site (above) before relying on it.
- Decide hosting for `server.js` (needs to run continuously — a $2–5/month
  VPS, Render, Railway, Fly.io, etc. all work; just confirm the polling isn't
  blocked from wherever you deploy it).
- Accounts/payment for the paid plan — not part of this package.
