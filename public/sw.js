/*
 * سرویس‌ورکر سبک شب‌بازی
 * استراتژی:
 *  - پیمایش (HTML): شبکه اول، در نبود شبکه نسخه‌ی کش‌شده (اپ باید آفلاین باز شود)
 *  - دارایی‌های نسخه‌بندی‌شده (/assets/*): کش اول، چون هش محتوا در نام فایل هست
 *  - بقیه: شبکه با fallback کش
 * نکته: درخواست‌های MQTT (wss) از اینجا رد نمی‌شوند و دست‌نخورده می‌مانند.
 */
const VERSION = "shabbazi-v1";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(CORE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // ناوبری: شبکه اول تا نسخه‌ی تازه دریافت شود، سپس کش
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put("./index.html", copy));
          return res;
        })
        .catch(() => caches.match("./index.html").then((r) => r || caches.match("./"))),
    );
    return;
  }

  // دارایی‌های هش‌دار: کش اول
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }

  // بقیه: شبکه با fallback کش
  event.respondWith(fetch(req).catch(() => caches.match(req)));
});
