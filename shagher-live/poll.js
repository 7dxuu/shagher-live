// Shagher live-status poller.
// Run this on YOUR OWN server (not a student's browser). It makes ONE
// honest, identified request per cycle to the public university page,
// parses the results table, and writes the current status to status.json,
// which your own site then serves to students.
//
// NOT YET TESTED against the live university site — test step 1 below
// (a single request) from the real server you deploy this on before
// trusting it in production.

import fs from 'node:fs/promises';

const URL_ = 'https://eservices.ju.edu.jo/courseQuery/Default.aspx';
const INTERVAL_MS = 2 * 60 * 1000; // once every 2 minutes, be gentle
const OUT_FILE = new URL('./status.json', import.meta.url);

// Be honest about what this is. Do not spoof a browser User-Agent.
const HEADERS = {
  'User-Agent': 'ShagherStatusBot/1.0 (+contact: YOUR_EMAIL_HERE)',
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
  // Pull the #Grd table body rows; 14 <td> cells per row (matches the
  // shape already used in uj_all.json / the site's DATA array).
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

async function fetchFaculty(facCode) {
  // Step A: GET the page fresh, to get a live ViewState / hidden fields.
  const start = await fetch(URL_, { headers: HEADERS });
  const startHtml = await start.text();
  if (startHtml.includes('Request Rejected')) {
    throw new Error('Blocked by the university WAF (Request Rejected)');
  }
  const hidden = extractHiddenFields(startHtml);
  const button4 = parseButton4(startHtml);

  // Step B: POST the faculty + "all subjects" choice, reusing the fresh
  // hidden fields from step A (this mirrors the Payload captured earlier
  // in this project: fac / sec / deg / Button4 plus ASP.NET hidden state).
  const body = new URLSearchParams({
    ...hidden,
    fac: facCode,
    sec: '99',
    deg: '0',
    Button4: button4,
  });

  const res = await fetch(URL_, { method: 'POST', headers: HEADERS, body });
  const html = await res.text();
  if (html.includes('Request Rejected')) {
    throw new Error('Blocked by the university WAF (Request Rejected)');
  }
  return parseRows(html);
}

async function loadFacultyCodes() {
  const res = await fetch(URL_, { headers: HEADERS });
  const html = await res.text();
  const sel = html.match(/<select[^>]*name="fac"[\s\S]*?<\/select>/);
  if (!sel) return [];
  return [...sel[0].matchAll(/<option[^>]*value="([^"]*)"/g)]
    .map((m) => m[1])
    .filter(Boolean);
}

async function pollOnce() {
  const codes = await loadFacultyCodes();
  const all = [];
  for (const code of codes) {
    try {
      const rows = await fetchFaculty(code);
      all.push(...rows);
    } catch (e) {
      console.error(`faculty ${code} failed:`, e.message);
      if (String(e.message).includes('Blocked')) {
        console.error('Stopping this cycle — the site refused a request.');
        break;
      }
    }
    // space requests out between faculties too
    await new Promise((r) => setTimeout(r, 4000));
  }

  let prev = [];
  try {
    prev = JSON.parse(await fs.readFile(OUT_FILE, 'utf8')).rows ?? [];
  } catch {}

  const key = (r) => r[0] + '-' + r[2]; // subject number + section
  const prevOpen = new Map(prev.map((r) => [key(r), r[3] === 'مفتوحة']));
  const openedNow = all.filter((r) => {
    const wasOpen = prevOpen.get(key(r));
    return wasOpen === false && r[3] === 'مفتوحة';
  });

  await fs.writeFile(
    OUT_FILE,
    JSON.stringify({ updatedAt: new Date().toISOString(), rows: all }, null, 0)
  );

  if (openedNow.length) {
    console.log(
      'Opened this cycle:',
      openedNow.map((r) => `${r[0]} sec ${r[2]}`).join(', ')
    );
    // TODO: also append these to an "events.json" your frontend can poll
    // for "just opened" notifications, if you want more than the raw
    // status snapshot.
  }
}

async function main() {
  console.log('Shagher live poller starting. Ctrl+C to stop.');
  while (true) {
    try {
      await pollOnce();
    } catch (e) {
      console.error('Cycle failed:', e.message);
    }
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
}

main();
