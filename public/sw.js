/* Outsee Phase 1 Service Worker
 * Security-first caching policy:
 * - Precache ONLY the public offline fallback page and static brand assets.
 * - NEVER cache authenticated HTML, RSC payloads, Server Actions, API calls, or Supabase responses.
 * - Use stale-while-revalidate strictly for immutable static images/icons/fonts/hashed assets.
 */

const CACHE_VERSION = "outsee-static-v2";
const OFFLINE_URL = "/offline";
const PRECACHE_ASSETS = [
  OFFLINE_URL,
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

const PRIVATE_PREFIXES = [
  "/dashboard",
  "/groups",
  "/outings",
  "/assistant",
  "/settings",
  "/notifications",
  "/profile",
  "/auth",
  "/api",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isPrivateOrDynamicRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (request.headers.get("RSC") === "1") return true;
  if (request.headers.get("Next-Action")) return true;
  if (url.searchParams.has("_rsc")) return true;
  return PRIVATE_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: always network-first; fall back to offline page if unreachable.
  // Never store authenticated page HTML in shared Cache Storage.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_VERSION);
        const offline = await cache.match(OFFLINE_URL);
        return (
          offline ||
          new Response("You are currently offline. Please reconnect and try again.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          })
        );
      }),
    );
    return;
  }

  // Never cache private, auth, RSC, or API responses.
  if (isPrivateOrDynamicRequest(request, url)) {
    return;
  }

  // Hashed Next.js static bundles and public brand icons: safe cache-first / SWR.
  const isStaticAsset =
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:png|jpg|jpeg|svg|webp|woff2?|css|js)$/.test(url.pathname);

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cached = await cache.match(request);
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            cache.put(request, response.clone()).catch(() => undefined);
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    }),
  );
});

function isSafeRelativePath(value) {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\")
  );
}

// Privacy-preserving Web Push notification handler (never exposes private message text unless supplied)
self.addEventListener("push", (event) => {
  let payload = { title: "Outsee", body: "You have a new update.", href: "/notifications" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = {
        title: typeof parsed.title === "string" ? parsed.title.slice(0, 80) : "Outsee",
        body:
          typeof parsed.body === "string"
            ? parsed.body.slice(0, 140)
            : "You have a new update.",
        href: isSafeRelativePath(parsed.href) ? parsed.href : "/notifications",
      };
    }
  } catch {
    // Keep safe generic fallback
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { href: payload.href },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawHref = event.notification.data && event.notification.data.href;
  const targetPath = isSafeRelativePath(rawHref) ? rawHref : "/notifications";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.navigate(targetPath).catch(() => undefined);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetPath);
    }),
  );
});
