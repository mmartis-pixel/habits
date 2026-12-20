// Offline cache. Stale-while-revalidate: opens instantly from cache, fetches updates in the background.
// Bump CACHE on every release: the new worker installs fresh files and the page reloads once during the
// opening animation, so a new version shows on the first open.
importScripts('logic.js'); // HabitLogic — used to build the reminder text
const CACHE = 'olyx-v78';
const STATE = 'olyx-state'; // data snapshot written by the page (the worker can't read localStorage)
const FILES = ['./', 'index.html', 'logic.js', 'exercises.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-badge.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== STATE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  // only cache our own files — never GitHub API (sync must always see fresh data)
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const cached = await c.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => cached);
    return cached || fresh;
  }));
});

// ---- reminders: the server sends an empty push at 6 / 12 / 15 / 18 / 21:00 and at the habits' own times; the text is built here ----
async function reminderTexts() {
  const L = self.HabitLogic;
  let st = null;
  try { st = await (await (await caches.open(STATE)).match('state')).json(); } catch (e) {}
  let data = st && st.data;
  // signed in: use the freshest data (another device may have ticked things)
  if (st && st.sync && st.sync.session) {
    try {
      const r = await fetch('https://olyx-reminders.mmartis-99d.workers.dev/sync/pull', { method: 'POST', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + st.sync.session, 'Content-Type': 'application/json' }, body: '{}' });
      const remote = (await r.json()).data;
      if (remote && L.validate(remote)) data = data ? L.merge(data, remote) : remote;
    } catch (e) {}
  }
  // same texts as the Android app (logic.js). Pushes may arrive late: a slot counts for 20 minutes.
  const now = new Date(), out = [], late = (hh, mm) => { const at = new Date(now); at.setHours(hh, mm, 0, 0); return at <= now && now - at <= 20 * 60e3 && at; };
  for (const h of (data && data.habits) || []) {
    const m = /^(\d\d):(\d\d)$/.exec(h.remind || ''), at = m && late(+m[1], +m[2]), r = at && L.habitReminder(data, h, at);
    if (r) out.push({ ...r, tag: 'olyx-h-' + h.id });
  }
  // a push must always show something, so the daily text (skip ignored) also covers a habit that got ticked meanwhile
  // 12:00 and 18:00 come quietly (no sound or vibration)
  if (!out.length || L.REMIND_HOURS.some(hh => late(hh, 0))) { const { title, body } = L.reminderText(data, now); out.push({ title, body, tag: 'olyx-daily', silent: L.REMIND_QUIET.some(hh => late(hh, 0)) }); }
  return out;
}

self.addEventListener('push', e => {
  // never fail silently: if building the text breaks, still show a plain reminder
  e.waitUntil(reminderTexts().catch(() => [{ title: 'OLYX', body: 'Time for a quick check-in.', tag: 'olyx-daily' }]).then(list => Promise.all(list.map(({ title, body, tag, silent }) =>
    self.registration.showNotification(title, { body, icon: 'icon-192.png', badge: 'icon-badge.png', tag, renotify: !silent, silent: !!silent })))));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
