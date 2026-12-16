/**
 * Service Worker แบบเบา (รองรับ GitHub Pages Subpath ด้วย Relative URLs)
 * - Static Assets (HTML / CSS / JS / Fonts / Icons): Cache-First + อัปเดตเบื้องหลัง
 * - Apps Script API (script.google.com / script.googleusercontent.com): Network-First + Fallback
 *
 * [วิธีอัปเดตเวอร์ชันเมื่อ Push โค้ดใหม่]
 * เปลี่ยนค่า CACHE_VERSION ด้านล่าง (เช่น v1.0.0 -> v1.0.1) แล้ว commit/push
 */
const CACHE_VERSION = "v1.0.0";
const STATIC_CACHE = `socialhub-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `socialhub-runtime-${CACHE_VERSION}`;

const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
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
      return cache.addAll(APP_SHELL_ASSETS);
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

  // 1. Apps Script API -> Network-First (ดึงข้อมูลล่าสุดก่อน หากออฟไลน์ใช้ข้อมูลจาก Runtime Cache)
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

  // 2. HTML Navigation -> Cache-First พร้อมอัปเดตแคชเบื้องหลัง (รองรับออฟไลน์บน subpath)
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

  // 3. Static Assets (Same-origin JS/CSS/Images + Google Fonts/Tailwind) -> Cache-First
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
        });
      })
    );
  }
});
