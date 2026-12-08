// Bewaart de app-bestanden zodat de app ook zonder internet opent.
// Verhoog VERSION bij elke nieuwe versie van de app.
const VERSION = "boodschappen-2";
const FILES = [
  "./", "index.html", "css/app.css", "js/app.js", "js/logic.js", "js/store.js", "js/ai.js", "js/homeassistant.js", "js/recipes.js",
  "vendor/anthropic.mjs", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Alleen eigen bestanden; AI-diensten en Open Food Facts gaan altijd rechtstreeks.
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Eerst het netwerk (altijd de nieuwste versie), zonder internet uit de cache.
  e.respondWith(fetch(e.request)
    .then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, clone));
      }
      return res;
    })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r ?? caches.match("index.html"))));
});
