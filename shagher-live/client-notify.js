// Paste this into index.html (or load as a separate <script>), inside your
// existing Shagher site. It polls YOUR OWN status.json — never the
// university directly — and notifies the student when a section they are
// watching (the `follow` Set already in your site) flips open.

async function checkWatchedSections() {
  if (!follow.size) return;
  let data;
  try {
    const res = await fetch('/status.json', { cache: 'no-store' });
    data = await res.json();
  } catch {
    return; // offline or server down; just try again next cycle
  }

  const openNow = new Set(
    data.rows.filter((r) => r[3] === 'مفتوحة').map((r) => r[0] + '-' + r[2])
  );

  for (const k of follow) {
    if (openNow.has(k)) {
      const [num, sec] = k.split('-');
      const c = course(num);
      notifyOpened(c ? c[1] : num, sec);
      follow.delete(k); // stop pinging once notified; student re-watches if needed
    }
  }
  save();
}

function notifyOpened(subjectName, section) {
  const title = `${subjectName} — section ${section} is open`;
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title);
  } else {
    // fallback so it's visible even without permission
    $('alert').textContent = title;
  }
}

if ('Notification' in window && Notification.permission === 'default') {
  // ask once, at a moment the student is already engaging with Watch
  document.addEventListener(
    'click',
    (e) => {
      if (e.target.closest('button')?.dataset.f) Notification.requestPermission();
    },
    { once: true }
  );
}

setInterval(checkWatchedSections, 45000);
checkWatchedSections();
