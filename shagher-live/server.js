// Shagher live server.
// Serves the site, polls the public university page on its own schedule
// (see pollOnce below — same logic as the standalone poll.js, merged here
// so it can push notifications directly when a watched section opens),
// and delivers real push notifications via Web Push (works with the
// student's tab/app fully closed, once installed per the iOS/Android
// rules — see push-client.js).
//
// Setup:
//   npm init -y
//   npm install express web-push
//   npx web-push generate-vapid-keys          <- run once, save the output
//   Put the two keys in env vars (see bottom) or paste them below.
//   node server.js
//
// NOT YET TESTED against the live university site. Test with a single
// manual cycle (see "node server.js --poll-once") before leaving this
// running unattended or promising students anything.

import express from 'express';
import webpush from 'web-push';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'status.json');
const SUBS_FILE = path.join(__dirname, 'subscriptions.json');
const POLL_INTERVAL_MS = 2 * 60 * 1000;

const VAPID_PUBLIC = process.env.VAPID_PUBLIC || 'PASTE_YOUR_VAPID_PUBLIC_KEY_HERE';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || 'PASTE_YOUR_VAPID_PRIVATE_KEY_HERE';
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || 'mailto:you@example.com';

webpush.setVapidDetails(CONTACT_EMAIL, VAPID_PUBLIC, VAPID_PRIVATE);

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));
app.get('/status.json', async (req, res) => {
  try {
    res.sendFile(DATA_FILE);
  } catch {
    res.json({ updatedAt: null, rows: [] });
  }
});

app.get('/vapid-public-key', (req, res) => res.json({ publicKey: VAPID_PUBLIC }));

// --- subscription store: { endpoint -> { subscription, watching: [key,...] } } ---
async function loadSubs() {
  try {
    return JSON.parse(await fs.readFile(SUBS_FILE, 'utf8'));
  } catch {
    return {};
  }
}
async function saveSubs(subs) {
  await fs.writeFile(SUBS_FILE, JSON.stringify(subs));
}

app.post('/subscribe', async (req, res) => {
  const { subscription, watching } = req.body || {};
  if (!subscription?.endpoint) return res.status(400).json({ error: 'missing subscription' });
  const subs = await loadSubs();
  subs[subscription.endpoint] = { subscription, watching: Array.isArray(watching) ? watching : [] };
  await saveSubs(subs);
  res.json({ ok: true });
});

async function notifySubscribersFor(openedKeys, keyToLabel) {
  if (!openedKeys.length) return;
  const subs = await loadSubs();
  let pruned = false;
  for (const [endpoint, entry] of Object.entries(subs)) {
    const hits = entry.watching.filter((k) => openedKeys.includes(k));
    for (const k of hits) {
      const label = keyToLabel.get(k) || k;
      try {
        await webpush.sendNotification(
          entry.subscription,
          JSON.stringify({ title: `${label} is open`, body: 'Section watched on Shagher', tag: k })
        );
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          delete subs[endpoint]; // subscription expired/unsubscribed
          pruned = true;
        } else {
          console.error('push failed for', endpoint, e.statusCode, e.body);
        }
      }
    }
    // stop re-notifying for the same opening
    entry.watching = entry.watching.filter((k) => !openedKeys.includes(k));
  }
  if (pruned || true) await saveSubs(subs);
}

// ---------------- polling (same approach as the standalone poll.js) ----------------
const URL_ = 'https://eservices.ju.edu.jo/courseQuery/Default.aspx';
const HEADERS = {
  'User-Agent': `ShagherStatusBot/1.0 (+${CONTACT_EMAIL.replace('mailto:', '')})`,
  'Content-Type': 'application/x-www-form-urlencoded',
};

function extractHiddenFields(html) {
  const fields = {};
  const re = /<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) fields[m[1]] = m[2];
  return fields;
}
function parseButton4(html) {
  const m = html.match(/<input[^>]*name="Button4"[^>]*value="([^"]*)"/);
  return m ? m[1] : 'جميع المواد';
}
function parseRows(html) {
  const bodyStart = html.indexOf('id="Grd"');
  if (bodyStart === -1) return [];
  const tbodyStart = html.indexOf('<tbody>', bodyStart);
  const tbodyEnd = html.indexOf('</table>', bodyStart);
  if (tbodyStart === -1 || tbodyEnd === -1) return [];
  const chunk = html.slice(tbodyStart, tbodyEnd);
  const rows = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let rm;
  while ((rm = rowRe.exec(chunk))) {
    const cells = [...rm[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
      .map((c) => c[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim());
    if (cells.length === 14) rows.push(cells);
  }
  return rows;
}
async function loadFacultyCodes() {
  const res = await fetch(URL_, { headers: HEADERS });
  const html = await res.text();
  console.log('--- diagnostic: GET', URL_);
  console.log('status:', res.status, res.statusText);
  console.log('content-length:', html.length);
  console.log('contains "Request Rejected":', html.includes('Request Rejected'));
  console.log('contains "name=\\"fac\\"":', html.includes('name="fac"'));
  console.log('contains "<select":', html.includes('<select'));
  console.log('first 500 chars:', JSON.stringify(html.slice(0, 500)));
  console.log('--- end diagnostic ---');
  const sel = html.match(/<select[^>]*name="fac"[\s\S]*?<\/select>/);
  if (!sel) return [];
  return [...sel[0].matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
}
async function fetchFaculty(facCode) {
  const start = await fetch(URL_, { headers: HEADERS });
  const startHtml = await start.text();
  if (startHtml.includes('Request Rejected')) throw new Error('Blocked by the university WAF');
  const hidden = extractHiddenFields(startHtml);
  const button4 = parseButton4(startHtml);
  const body = new URLSearchParams({ ...hidden, fac: facCode, sec: '99', deg: '0', Button4: button4 });
  const res = await fetch(URL_, { method: 'POST', headers: HEADERS, body });
  const html = await res.text();
  if (html.includes('Request Rejected')) throw new Error('Blocked by the university WAF');
  return parseRows(html);
}

async function pollOnce() {
  const codes = await loadFacultyCodes();
  const all = [];
  for (const code of codes) {
    try {
      all.push(...(await fetchFaculty(code)));
    } catch (e) {
      console.error(`faculty ${code} failed:`, e.message);
      if (e.message.includes('Blocked')) {
        console.error('Stopping this cycle — the site refused a request.');
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 4000));
  }

  let prev = [];
  try {
    prev = JSON.parse(await fs.readFile(DATA_FILE, 'utf8')).rows ?? [];
  } catch {}

  const key = (r) => r[0] + '-' + r[2];
  const prevOpen = new Map(prev.map((r) => [key(r), r[3] === 'مفتوحة']));
  const openedNow = all.filter((r) => prevOpen.get(key(r)) === false && r[3] === 'مفتوحة');
  const keyToLabel = new Map(all.map((r) => [key(r), `${r[1]} — section ${r[2]}`]));

  await fs.writeFile(DATA_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), rows: all }));
  await notifySubscribersFor(openedNow.map(key), keyToLabel);

  console.log(`Poll done: ${all.length} sections, ${openedNow.length} opened this cycle.`);
}

async function pollLoop() {
  while (true) {
    try {
      await pollOnce();
    } catch (e) {
      console.error('Cycle failed:', e.message);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

if (process.argv.includes('--poll-once')) {
  // Run ONE cycle and exit — use this first, to test against the real site
  // before trusting the always-on loop.
  pollOnce().then(() => process.exit(0));
} else {
  app.listen(process.env.PORT || 3000, () => {
    console.log(`Shagher server running on port ${process.env.PORT || 3000}`);
  });
  pollLoop();
}
