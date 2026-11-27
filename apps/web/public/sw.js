/* Void Terminal (虚空终端) Production Service Worker — zero-dependency, Turbopack-native.
 * Classification rules MUST remain 1:1 aligned with apps/web/src/lib/pwa-routing.ts.
 */

const SW_VERSION = "v1";
const SW_CACHE_PREFIX = "vt-";
const SHELL_CACHE = `${SW_CACHE_PREFIX}shell-${SW_VERSION}`;
const STATIC_CACHE = `${SW_CACHE_PREFIX}static-${SW_VERSION}`;
const ASSETS_CACHE = `${SW_CACHE_PREFIX}assets-${SW_VERSION}`;
const ACTIVE_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, ASSETS_CACHE]);

const ASSETS_MAX_ENTRIES = 80;
// Cap discovered /offline CSS/JS chunks so total install fetches stay <= 15 (<< nginx burst=20).
const OFFLINE_CHUNKS_MAX = 12;

// Keep minimal. NEVER bulk-precache public/assets/fonts/archive/*.woff2.
const PRECACHE_URLS = [
  "/offline",
  "/icons/icon-192.png",
  "/assets/brand-wordmark-v4.png",
];

const RSC_HEADERS = [
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-segment-prefetch",
  "next-router-state-tree",
];

function getHeader(headers, name) {
  if (!headers || typeof headers.get !== "function") return null;
  const value = headers.get(name);
  if (typeof value !== "string") return null;
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(", ") : null;
}

const MAX_DECODE_PASSES = 6;

function hasUnsafePathEncoding(pathname) {
  return (
    pathname.includes("..") ||
    pathname.includes("\\") ||
    pathname.includes("\0") ||
    /%(?:2e|2f|5c|00)/i.test(pathname)
  );
}

function decodePathSafely(pathname) {
  if (hasUnsafePathEncoding(pathname)) {
    return null;
  }
  let current = pathname;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass++) {
    if (!current.includes("%")) {
      break;
    }
    if (pass > 0 && !/%[0-9a-f]{2}/i.test(current)) {
      break;
    }
    let next;
    try {
      next = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (hasUnsafePathEncoding(next)) {
      return null;
    }
    if (next === current) {
      break;
    }
    current = next;
  }
  if (/%[0-9a-f]{2}/i.test(current)) {
    return null;
  }
  return current;
}

function isRscOrFlightRequest(parsedUrl, headers) {
  if (parsedUrl.searchParams.has("_rsc")) {
    return true;
  }
  for (let i = 0; i < RSC_HEADERS.length; i++) {
    if (getHeader(headers, RSC_HEADERS[i]) !== null) {
      return true;
    }
  }
  const accept = getHeader(headers, "accept");
  if (accept && accept.toLowerCase().includes("text/x-component")) {
    return true;
  }
  return false;
}

function classifyRequest(request) {
  // 1. Non-GET methods always bypass.
  if (!request || (request.method || "").toUpperCase() !== "GET") {
    return "bypass";
  }

  // 2. Malformed URLs, non-HTTP(S), and cross-origin requests always bypass.
  let parsed;
  try {
    parsed = new URL(request.url);
  } catch {
    return "bypass";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "bypass";
  }
  if (parsed.origin !== self.location.origin) {
    return "bypass";
  }

  const pathname = parsed.pathname;

  // Reject raw, single-/multi-encoded, excessively nested, or malformed path encodings BEFORE
  // control-path, prefix, cache, and navigate rules.
  const decodedPathname = decodePathSafely(pathname);
  if (decodedPathname === null) {
    return "bypass";
  }

  const rawNormalized = pathname.replace(/\/{2,}/g, "/").toLowerCase();
  const decodedNormalized = decodedPathname.replace(/\/{2,}/g, "/").toLowerCase();

  // 3. Exact SW & manifest control paths always bypass (raw & decoded).
  if (
    rawNormalized === "/sw.js" ||
    decodedNormalized === "/sw.js" ||
    rawNormalized === "/manifest.webmanifest" ||
    decodedNormalized === "/manifest.webmanifest"
  ) {
    return "bypass";
  }

  // 4. Sensitive API & hosted sponsorship QR prefixes always bypass (before navigate!).
  if (
    rawNormalized === "/api" ||
    rawNormalized.startsWith("/api/") ||
    decodedNormalized === "/api" ||
    decodedNormalized.startsWith("/api/") ||
    rawNormalized === "/support" ||
    rawNormalized.startsWith("/support/") ||
    decodedNormalized === "/support" ||
    decodedNormalized.startsWith("/support/")
  ) {
    return "bypass";
  }

  // 5. Next.js 16 RSC / Flight payloads MUST bypass before path rules and navigate mode.
  if (isRscOrFlightRequest(parsed, request.headers)) {
    return "bypass";
  }

  // 6. Immutable Next.js build static assets.
  if (pathname.startsWith("/_next/static/")) {
    return "cache-first-static";
  }

  // 7. Same-origin UI assets, PWA icons, and Next.js metadata icons.
  if (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/favicon.ico" ||
    pathname === "/apple-icon.png" ||
    pathname === "/icon.svg"
  ) {
    return "swr-asset";
  }

  // 8. Document navigations (Network-First, never caching dynamic SSR HTML).
  if (request.mode === "navigate") {
    return "network-first-navigate";
  }

  // 9. Catch-all same-origin GETs bypass.
  return "bypass";
}

function isCacheableResponse(response, options) {
  if (!response || !response.ok || response.status !== 200) return false;
  if (
    response.type === "opaque" ||
    response.type === "opaqueredirect" ||
    response.type === "error"
  ) {
    return false;
  }
  const allowNoStore = Boolean(options && options.allowNoStore);
  if (response.headers && typeof response.headers.get === "function") {
    const vary = response.headers.get("vary") || "";
    if (vary.split(",").some((part) => part.trim() === "*")) return false;
    if (!allowNoStore) {
      const cc = (response.headers.get("cache-control") || "").toLowerCase();
      if (cc.includes("no-store")) return false;
    }
  }
  return true;
}

/**
 * Quota-safe cache writer. Clones synchronously BEFORE the first `await` so
 * callers may pass the returned Promise to `event.waitUntil(...)` while
 * returning the live `response` without triggering "Response body is already used".
 */
function safeCachePut(cacheName, request, response, options) {
  if (!isCacheableResponse(response, options)) {
    return Promise.resolve(false);
  }
  let cloned;
  try {
    cloned = response.clone();
  } catch {
    return Promise.resolve(false);
  }
  return (async () => {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(request, cloned);
      return true;
    } catch {
      // Survives QuotaExceededError and restricted storage modes.
      return false;
    }
  })();
}

async function pruneCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const overflow = keys.length - maxEntries;
    for (let i = 0; i < overflow; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // Ignore storage eviction errors.
  }
}

function resolveOriginUrl(pathOrUrl) {
  return new URL(pathOrUrl, self.location.origin).href;
}

/**
 * Extract same-origin `/_next/static/*.{css,js}` asset references from `/offline` HTML
 * so a cold-offline fallback renders fully styled and interactive without ever touching `.woff2` fonts.
 */
function extractOfflineStaticAssets(html) {
  if (typeof html !== "string" || !html) return [];
  const seen = new Set();
  const urls = [];
  const regex = /(?:href|src)=(["'])(\/_next\/static\/[^"'?#]+\.(?:css|js)(?:\?[^"']*)?)\1/g;
  let match;
  while ((match = regex.exec(html)) !== null) {
    const candidate = match[2];
    if (!candidate || decodePathSafely(candidate) === null) continue;
    let parsed;
    try {
      parsed = new URL(candidate, self.location.origin);
    } catch {
      continue;
    }
    if (parsed.origin !== self.location.origin) continue;
    const pathname = parsed.pathname;
    const decodedPathname = decodePathSafely(pathname);
    if (
      !pathname.startsWith("/_next/static/") ||
      decodedPathname === null ||
      !decodedPathname.startsWith("/_next/static/") ||
      pathname.toLowerCase().endsWith(".woff2") ||
      decodedPathname.toLowerCase().endsWith(".woff2") ||
      pathname.toLowerCase().includes("/assets/fonts/") ||
      decodedPathname.toLowerCase().includes("/assets/fonts/")
    ) {
      continue;
    }
    const href = parsed.href;
    if (!seen.has(href)) {
      seen.add(href);
      urls.push(href);
      if (urls.length >= OFFLINE_CHUNKS_MAX) break;
    }
  }
  return urls;
}

function createInlineOfflineResponse() {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<title>离线模式 · Offline — void-terminal</title>
<style>
:root{color-scheme:light dark;--bg:#f7f4ed;--card:#fffdf8;--fg:#385371;--muted:#4a607a;--accent:#476e90;--line:#d6c9b54f}
@media(prefers-color-scheme:dark){:root{--bg:#202e3e;--card:#28384a;--fg:#f1eee5;--muted:#a8b7c7;--accent:#d9c6a2;--line:#b9ab8b40}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,sans-serif}
main{max-width:440px;width:100%;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px 24px;text-align:center}
h1{margin:0 0 12px;font-size:20px}p{margin:0 0 16px;color:var(--muted);font-size:14px}
button{min-height:44px;padding:10px 20px;border:0;border-radius:10px;background:var(--accent);color:var(--card);font:inherit;font-weight:600;cursor:pointer}
</style>
</head>
<body>
<main>
<h1>网络连接已断开 · Offline</h1>
<p>当前无法连接虚空终端服务器，请检查网络后重试。<br/>Unable to reach Void Terminal. Check your connection and retry.</p>
<form method="GET"><button type="submit">重新加载 / Reload</button></form>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    statusText: "Service Unavailable",
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function precacheShell() {
  let offlineHtmlForChunks = null;
  try {
    await Promise.allSettled(
      PRECACHE_URLS.map(async (url) => {
        const resolvedUrl = resolveOriginUrl(url);
        const response = await fetch(new Request(resolvedUrl, { cache: "reload" }));
        let htmlClone = null;
        if (url === "/offline" && isCacheableResponse(response, { allowNoStore: true })) {
          try {
            htmlClone = response.clone();
          } catch {
            htmlClone = null;
          }
        }
        // Explicit static shell entries (including /offline in `next dev`) allow caching even if dev adds no-store.
        await safeCachePut(SHELL_CACHE, resolvedUrl, response, { allowNoStore: true });
        if (htmlClone) {
          try {
            offlineHtmlForChunks = await htmlClone.text();
          } catch {
            offlineHtmlForChunks = null;
          }
        }
      }),
    );

    if (offlineHtmlForChunks) {
      const staticChunks = extractOfflineStaticAssets(offlineHtmlForChunks);
      if (staticChunks.length > 0) {
        await Promise.allSettled(
          staticChunks.map(async (chunkUrl) => {
            const response = await fetch(new Request(chunkUrl, { cache: "reload" }));
            await safeCachePut(STATIC_CACHE, chunkUrl, response);
          }),
        );
      }
    }
  } catch {
    // Never abort SW installation on transient precache failures.
  }
}

self.addEventListener("install", (event) => {
  const tasks = [];

  // Guarded Service Worker Static Routing API (Safari 27+ / Chrome 123+).
  // MUST be called synchronously during `install` dispatch; catch both sync throw & async rejection.
  if (typeof event.addRoutes === "function") {
    try {
      const routeResult = event.addRoutes([
        { condition: { urlPattern: { pathname: "/api/*" } }, source: "network" },
        { condition: { urlPattern: { pathname: "/api" } }, source: "network" },
        { condition: { urlPattern: { pathname: "/support/*" } }, source: "network" },
        { condition: { urlPattern: { pathname: "/support" } }, source: "network" },
        { condition: { requestMethod: "POST" }, source: "network" },
      ]);
      if (routeResult && typeof routeResult.then === "function") {
        tasks.push(routeResult.catch(() => {}));
      }
    } catch {
      // Fall back silently to the fetch handler's identical bypass rules.
    }
  }

  tasks.push(precacheShell());

  // Intentionally do NOT call self.skipWaiting() here so updates stay non-disruptive
  // during active SSE /api/chat streams, unsent drafts, or in-memory BYOK keys.
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter(
              (key) => key.startsWith(SW_CACHE_PREFIX) && !ACTIVE_CACHES.has(key),
            )
            .map((key) => caches.delete(key)),
        );
      } catch {
        // Ignore cache cleanup errors.
      }
      if (self.clients && typeof self.clients.claim === "function") {
        await self.clients.claim();
      }
    })(),
  );
});

async function handleCacheFirstStatic(request, bgTasks) {
  try {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
  } catch {
    // Fall through to network if CacheStorage is unavailable.
  }

  try {
    const networkResponse = await fetch(request);
    bgTasks.push(safeCachePut(STATIC_CACHE, request, networkResponse));
    return networkResponse;
  } catch {
    return Response.error();
  }
}

async function handleSwrAsset(request, bgTasks) {
  let cached;
  try {
    const assetsCache = await caches.open(ASSETS_CACHE);
    cached =
      (await assetsCache.match(request)) ||
      (await caches.match(request, { cacheName: SHELL_CACHE, ignoreVary: true }));
  } catch {
    cached = undefined;
  }

  const revalidate = async (awaitWrite) => {
    try {
      const networkResponse = await fetch(request);
      const writePromise = safeCachePut(ASSETS_CACHE, request, networkResponse).then(
        (stored) => (stored ? pruneCache(ASSETS_CACHE, ASSETS_MAX_ENTRIES) : undefined),
      );
      if (awaitWrite) {
        await writePromise;
      } else {
        bgTasks.push(writePromise);
      }
      return networkResponse;
    } catch {
      return null;
    }
  };

  if (cached) {
    bgTasks.push(revalidate(true));
    return cached;
  }

  const networkResponse = await revalidate(false);
  if (networkResponse) {
    return networkResponse;
  }
  return Response.error();
}

async function handleNavigate(request) {
  try {
    // Network-First and NEVER cache force-dynamic HTML to preserve hosted/self-hosted isolation.
    return await fetch(request);
  } catch {
    try {
      const offlineUrl = resolveOriginUrl("/offline");
      const offline =
        (await caches.match(offlineUrl, {
          cacheName: SHELL_CACHE,
          ignoreVary: true,
        })) ||
        (await caches.match("/offline", {
          cacheName: SHELL_CACHE,
          ignoreVary: true,
        }));
      if (offline) return offline;
    } catch {
      // Fall through to inline HTML fallback.
    }
    return createInlineOfflineResponse();
  }
}

self.addEventListener("fetch", (event) => {
  const action = classifyRequest(event.request);
  // CRITICAL: Return without calling event.respondWith() on bypass routes so the browser's
  // native network path (and Playwright page.route mocks / SSE abort signals) owns the request.
  if (action === "bypass") {
    return;
  }
  if (action === "cache-first-static") {
    const bgTasks = [];
    const responsePromise = handleCacheFirstStatic(event.request, bgTasks);
    event.respondWith(responsePromise);
    event.waitUntil(
      responsePromise
        .catch(() => {})
        .then(() => Promise.allSettled(bgTasks)),
    );
    return;
  }
  if (action === "swr-asset") {
    const bgTasks = [];
    const responsePromise = handleSwrAsset(event.request, bgTasks);
    event.respondWith(responsePromise);
    event.waitUntil(
      responsePromise
        .catch(() => {})
        .then(() => Promise.allSettled(bgTasks)),
    );
    return;
  }
  if (action === "network-first-navigate") {
    event.respondWith(handleNavigate(event.request));
  }
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "SKIP_WAITING") {
    if (typeof self.skipWaiting === "function") {
      const skipPromise = Promise.resolve()
        .then(() => self.skipWaiting())
        .catch(() => {});
      if (typeof event.waitUntil === "function") {
        event.waitUntil(skipPromise);
      }
    }
    return;
  }
  if (data.type === "GET_VERSION") {
    const reply = {
      type: "SW_VERSION",
      version: SW_VERSION,
      caches: [SHELL_CACHE, STATIC_CACHE, ASSETS_CACHE],
    };
    if (event.ports && event.ports[0] && typeof event.ports[0].postMessage === "function") {
      event.ports[0].postMessage(reply);
    } else if (event.source && typeof event.source.postMessage === "function") {
      event.source.postMessage(reply);
    }
  }
});
