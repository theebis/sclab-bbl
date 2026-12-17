/* SC Lab BBL offline service worker */
const VERSION = "sclab-bbl-v19";
const SHELL = ["./", "manifest.webmanifest", "grain_bbl.js?v=5", "schedule_bbl.js?v=5", "importmatch_bbl.js?v=1", "importer_bbl.js?v=2", "tools_bbl.js?v=3", "trade_engine.js?v=6", "trade_advisor.js?v=6", "trade_advisor.css?v=1", "tools_bbl.css?v=4", "live_bbl.js?v=12", "squad_bbl.js?v=11", "model/bbl_player_history.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isData = (u) => /(bbl_data|bbl_player_history)\.json$/.test(u.pathname);
const isVersioned = (u) => u.origin === self.location.origin && u.searchParams.has("v");
const isPage = (req, u) => req.mode === "navigate" || (u.origin === self.location.origin && /\/$|index\.html$/.test(u.pathname));
const keyFor = (u) => (isData(u) ? u.origin + u.pathname : u.href);

async function networkFirst(req, u) {
  const cache = await caches.open(VERSION);
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 4000))]);
    if (res && res.ok) { cache.put(keyFor(u), res.clone()); return res; }
    const hit = await cache.match(keyFor(u));
    return hit || res;
  } catch (err) {
    const hit = await cache.match(keyFor(u));
    if (hit) return hit;
    if (req.mode === "navigate") { const sh = await cache.match("./"); if (sh) return sh; }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (isPage(req, u) || isData(u)) { e.respondWith(networkFirst(req, u)); return; }
  if (isVersioned(u)) { e.respondWith(cacheFirst(req)); return; }
});
