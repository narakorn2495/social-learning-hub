const CACHE_VERSION = "v1.0.3";
const STATIC_CACHE = `socialhub-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `socialhub-runtime-${CACHE_VERSION}`;

const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./assets/home-welcome.svg",
  "./config.js",
  "./store.js",
  "./ui.js",
  "./preview.js",
  "./flashcard.js",
  "./quiz.js",
  "./router.js",
  "./app.js"
];

function isGasEndpoint(urlObj) {
  return (
    urlObj.hostname === "script.google.com" ||
    urlObj.hostname === "script.googleusercontent.com"
  );
}

function isFontOrCdnAsset(urlObj) {
  return (
    urlObj.hostname === "fonts.googleapis.com" ||
    urlObj.hostname === "fonts.gstatic.com" ||
    urlObj.hostname === "cdn.tailwindcss.com"
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return Promise.allSettled(
        APP_SHELL_ASSETS.map((asset) => cache.add(asset))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((k) => k !== STATIC_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  if (isGasEndpoint(url)) {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(req, copy));
          }
          return networkRes;
        })
        .catch(() => {
          return caches.match(req).then((cached) => {
            if (cached) return cached;
            return new Response(
              JSON.stringify({ ok: false, offline: true, message: "ออฟไลน์และยังไม่มีข้อมูลแคช" }),
              { status: 503, headers: { "Content-Type": "application/json;charset=utf-8" } }
            );
          });
        })
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then((cachedHtml) => {
        const fetchPromise = fetch(req)
          .then((networkRes) => {
            if (networkRes && networkRes.ok) {
              const copy = networkRes.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put("./index.html", copy));
            }
            return networkRes;
          })
          .catch(() => cachedHtml);

        return cachedHtml || fetchPromise;
      })
    );
    return;
  }

  if (url.origin === self.location.origin || isFontOrCdnAsset(url)) {
    event.respondWith(
      caches.match(req).then((cachedRes) => {
        if (cachedRes) return cachedRes;
        return fetch(req).then((networkRes) => {
          if (networkRes && (networkRes.ok || networkRes.type === "opaque")) {
            const copy = networkRes.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy));
          }
          return networkRes;
        }).catch(() => cachedRes);
      })
    );
  }
});
