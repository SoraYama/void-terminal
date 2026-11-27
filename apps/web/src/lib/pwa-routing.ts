export const SW_VERSION = "v1" as const;
export const SW_SCRIPT_URL = "/sw.js" as const;
export const SW_CACHE_PREFIX = "vt-" as const;

export const SW_CACHE_NAMES = {
  shell: `${SW_CACHE_PREFIX}shell-${SW_VERSION}`,
  static: `${SW_CACHE_PREFIX}static-${SW_VERSION}`,
  assets: `${SW_CACHE_PREFIX}assets-${SW_VERSION}`,
} as const;

export const SW_ASSETS_MAX_ENTRIES = 80;
export const SW_OFFLINE_CHUNKS_MAX = 12;

export const SW_PRECACHE_URLS = [
  "/offline",
  "/icons/icon-192.png",
  "/assets/brand-wordmark-v4.png",
] as const;

export const SW_EXACT_BYPASS_PATHS = [
  "/sw.js",
  "/manifest.webmanifest",
] as const;

export const SW_STATIC_BYPASS_PREFIXES = [
  "/api/",
  "/support/",
] as const;

export const SW_ASSET_EXACT_PATHS = [
  "/favicon.ico",
  "/apple-icon.png",
  "/icon.svg",
] as const;

export const SW_RSC_HEADERS = [
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-segment-prefetch",
  "next-router-state-tree",
] as const;

export type SwRouteAction =
  | "bypass"
  | "cache-first-static"
  | "swr-asset"
  | "network-first-navigate";

export interface SwRequestDescriptor {
  method: string;
  url: string;
  origin: string;
  mode?: string;
  headers?: Record<string, string | null | undefined>;
}

export interface SwResponseMeta {
  ok: boolean;
  status: number;
  type?: ResponseType | string;
  cacheControl?: string | null;
  vary?: string | null;
}

export type SwClientMessage =
  | { type: "SKIP_WAITING" }
  | { type: "GET_VERSION" };

export interface SwVersionMessage {
  type: "SW_VERSION";
  version: string;
  caches: readonly string[];
}

function readHeader(
  headers: Record<string, string | null | undefined> | undefined,
  targetName: string,
): string | null {
  if (!headers) return null;
  const target = targetName.toLowerCase();
  const values: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && typeof value === "string") {
      for (const part of value.split(",")) {
        const trimmed = part.trim();
        if (trimmed.length > 0) {
          values.push(trimmed);
        }
      }
    }
  }
  return values.length > 0 ? values.join(", ") : null;
}

function parseSameOriginUrl(url: string, origin: string): URL | null {
  if (!url || !origin) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    return null;
  }
  let parsed: URL;
  try {
    // Accept root-relative paths like "/_next/static/..." (excluding protocol-relative "//host")
    // while strictly rejecting bare malformed strings like "not a url".
    if (url.startsWith("/") && !url.startsWith("//")) {
      parsed = new URL(url, base.origin);
    } else {
      parsed = new URL(url);
    }
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.origin !== base.origin) {
    return null;
  }
  return parsed;
}

const MAX_DECODE_PASSES = 6;

function hasUnsafePathEncoding(pathname: string): boolean {
  return (
    pathname.includes("..") ||
    pathname.includes("\\") ||
    pathname.includes("\0") ||
    /%(?:2e|2f|5c|00)/i.test(pathname)
  );
}

function decodePathSafely(pathname: string): string | null {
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
    let next: string;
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

/**
 * Detect Next.js 16 App Router RSC / Flight / Server Action / Prefetch requests.
 * Must run before path-based cache rules and before `mode === 'navigate'`.
 */
export function isRscOrFlightRequest(
  parsedUrl: URL,
  headers?: Record<string, string | null | undefined>,
): boolean {
  if (parsedUrl.searchParams.has("_rsc")) {
    return true;
  }
  if (!headers) return false;
  for (const name of SW_RSC_HEADERS) {
    if (readHeader(headers, name) !== null) {
      return true;
    }
  }
  const accept = readHeader(headers, "accept");
  if (accept && accept.toLowerCase().includes("text/x-component")) {
    return true;
  }
  return false;
}

/**
 * Pure cacheability guard mirroring `isCacheableResponse` in `apps/web/public/sw.js`.
 * Strictly requires `ok && status === 200` so 206 Partial Content and non-200 responses
 * are never written to CacheStorage.
 */
export function isCacheableResponseMeta(
  meta: SwResponseMeta | null | undefined,
): boolean {
  if (!meta) return false;
  if (!meta.ok || meta.status !== 200) return false;
  if (
    meta.type === "opaque" ||
    meta.type === "opaqueredirect" ||
    meta.type === "error"
  ) {
    return false;
  }
  const cacheControl = (meta.cacheControl ?? "").toLowerCase();
  if (cacheControl.includes("no-store")) {
    return false;
  }
  const vary = meta.vary ?? "";
  if (vary.split(",").some((part) => part.trim() === "*")) {
    return false;
  }
  return true;
}

/**
 * Classify a Service Worker fetch request according to Interface Contract #1.
 * Must remain 1:1 identical with `classifyRequest()` in `apps/web/public/sw.js`.
 */
export function classifySwRequest(req: SwRequestDescriptor): SwRouteAction {
  // 1. Non-GET methods always bypass (POST /api/chat, /api/auth/*, /api/models/test, /api/maps/query, etc.).
  if ((req.method || "").toUpperCase() !== "GET") {
    return "bypass";
  }

  // 2. Malformed URLs, non-HTTP(S) schemes, and cross-origin requests always bypass.
  const parsed = parseSameOriginUrl(req.url, req.origin);
  if (!parsed) {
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

  // 3. Exact Service Worker & Web App Manifest control paths always bypass (raw & decoded).
  if (
    rawNormalized === "/sw.js" ||
    decodedNormalized === "/sw.js" ||
    rawNormalized === "/manifest.webmanifest" ||
    decodedNormalized === "/manifest.webmanifest"
  ) {
    return "bypass";
  }

  // 4. Sensitive API & hosted sponsorship QR prefixes always bypass (before navigate check!).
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
  if (isRscOrFlightRequest(parsed, req.headers)) {
    return "bypass";
  }

  // 6. Immutable Next.js build chunks.
  if (pathname.startsWith("/_next/static/")) {
    return "cache-first-static";
  }

  // 7. Same-origin UI assets, PWA icons, and Next.js metadata icons (bounded lazy SWR).
  if (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/favicon.ico" ||
    pathname === "/apple-icon.png" ||
    pathname === "/icon.svg"
  ) {
    return "swr-asset";
  }

  // 8. Document navigations (Network-First, never caching dynamic SSR HTML, /offline fallback).
  if (req.mode === "navigate") {
    return "network-first-navigate";
  }

  // 9. Catch-all: /_next/data/*, /_next/image, unknown same-origin GETs bypass.
  return "bypass";
}
