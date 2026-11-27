import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

// Neutralize CSS side-effect imports from layout.tsx in Node Vitest environment.
vi.mock('../src/app/globals.css', () => ({}));
vi.mock('../src/app/archive-font.css', () => ({}));

import { metadata, viewport } from '../src/app/layout';
import manifest from '../src/app/manifest';
import nextConfig from '../next.config';
import {
  SW_ASSETS_MAX_ENTRIES,
  SW_CACHE_NAMES,
  SW_VERSION,
  classifySwRequest,
  isCacheableResponseMeta,
  type SwRequestDescriptor,
  type SwRouteAction,
} from '../src/lib/pwa-routing';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC_DIR = path.join(WEB_ROOT, 'public');
const APP_DIR = path.join(WEB_ROOT, 'src', 'app');
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const BRAND_BG_RGBA: [number, number, number, number] = [0x24, 0x3d, 0x52, 0xff];
const ORIGIN = 'https://void.example.com';

type SharpRaw = { data: Buffer; info: { width: number; height: number; channels: number } };
type SharpLoader = (input: Buffer) => {
  ensureAlpha(): { raw(): { toBuffer(options: { resolveWithObject: true }): Promise<SharpRaw> } };
};
const requireFromTest = createRequire(import.meta.url);
const sharp: SharpLoader = createRequire(requireFromTest.resolve('next/package.json'))('sharp');

function pixelAt(raw: SharpRaw, x: number, y: number): [number, number, number, number] {
  const offset = (y * raw.info.width + x) * raw.info.channels;
  return [raw.data[offset], raw.data[offset + 1], raw.data[offset + 2], raw.data[offset + 3]];
}

function makeRequest(
  pathOrUrl: string,
  options: { method?: string; mode?: string; headers?: Record<string, string | null | undefined> } = {},
): Request {
  const fullUrl =
    pathOrUrl.startsWith('/') && !pathOrUrl.startsWith('//')
      ? new URL(pathOrUrl, ORIGIN).href
      : pathOrUrl;
  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    if (typeof v === 'string') {
      normalizedHeaders[k] = v;
    }
  }
  const req = new Request(fullUrl, {
    method: options.method ?? 'GET',
    headers: normalizedHeaders,
  });
  Object.defineProperty(req, 'mode', {
    value: options.mode ?? 'cors',
    configurable: true,
  });
  return req;
}

function makeOpaqueResponse(): Response {
  const res = new Response(null, { status: 200 });
  Object.defineProperties(res, {
    type: { value: 'opaque', configurable: true },
    status: { value: 0, configurable: true },
    ok: { value: false, configurable: true },
    clone: { value: () => makeOpaqueResponse(), configurable: true },
  });
  return res;
}

type FetchMock = (input: RequestInfo | URL) => Promise<Response>;

interface SwRuntimeOptions {
  fetchImpl?: FetchMock;
  failPutWithQuotaError?: boolean;
  putDelayMs?: number;
  skipWaitingImpl?: () => Promise<void>;
  initialCaches?: Record<string, Record<string, Response>>;
}

function createSwRuntime(options: SwRuntimeOptions = {}) {
  const swPath = path.join(PUBLIC_DIR, 'sw.js');
  const swCode = readFileSync(swPath, 'utf8');

  // Verify classic Service Worker script (no ES module import/export).
  expect(swCode).not.toMatch(/^\s*(?:import|export)\s/m);

  const listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>();
  const store = new Map<string, Map<string, Response>>();
  const putSpy = vi.fn<(cacheName: string, key: string, status: number) => void>();
  const skipWaitingSpy = vi.fn<() => Promise<void>>(options.skipWaitingImpl ?? (async () => {}));
  const claimSpy = vi.fn<() => Promise<void>>(async () => {});
  const fetchSpy = vi.fn<FetchMock>(
    options.fetchImpl ??
      (async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (new URL(url).pathname === '/offline') {
          return new Response(
            '<!doctype html><html><head><link rel="stylesheet" href="/_next/static/chunks/offline.css"/></head><body><script src="/_next/static/chunks/offline.js"></script>Offline Page</body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response(`ok:${url}`, { status: 200 });
      }),
  );

  if (options.initialCaches) {
    for (const [cacheName, entries] of Object.entries(options.initialCaches)) {
      const bucket = new Map<string, Response>();
      for (const [rawKey, res] of Object.entries(entries)) {
        const key = rawKey.startsWith('/') ? new URL(rawKey, ORIGIN).href : rawKey;
        bucket.set(key, res);
      }
      store.set(cacheName, bucket);
    }
  }

  function normalizeCacheKey(req: RequestInfo | URL): string {
    const raw = typeof req === 'string' ? req : req instanceof URL ? req.href : req.url;
    return raw.startsWith('/') ? new URL(raw, ORIGIN).href : raw;
  }

  function wrapBucket(cacheName: string, bucket: Map<string, Response>) {
    return {
      async match(req: RequestInfo | URL) {
        const hit = bucket.get(normalizeCacheKey(req));
        return hit ? hit.clone() : undefined;
      },
      async put(req: RequestInfo | URL, res: Response) {
        const key = normalizeCacheKey(req);
        putSpy(cacheName, key, res.status);
        if (options.failPutWithQuotaError) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        if (res.status === 206) {
          throw new TypeError('Partial response (status code 206) is unsupported');
        }
        if (options.putDelayMs && options.putDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, options.putDelayMs));
        }
        bucket.set(key, res.clone());
      },
      async keys() {
        return Array.from(bucket.keys()).map((url) => new Request(url));
      },
      async delete(req: RequestInfo | URL) {
        return bucket.delete(normalizeCacheKey(req));
      },
    };
  }

  const cachesMock = {
    async open(cacheName: string) {
      let bucket = store.get(cacheName);
      if (!bucket) {
        bucket = new Map();
        store.set(cacheName, bucket);
      }
      return wrapBucket(cacheName, bucket);
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(cacheName: string) {
      return store.delete(cacheName);
    },
    async match(req: RequestInfo | URL, matchOptions?: { cacheName?: string }) {
      const key = normalizeCacheKey(req);
      if (matchOptions?.cacheName) {
        const bucket = store.get(matchOptions.cacheName);
        const hit = bucket?.get(key);
        return hit ? hit.clone() : undefined;
      }
      for (const bucket of store.values()) {
        const hit = bucket.get(key);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };

  const selfMock: Record<string, unknown> = {
    location: new URL(ORIGIN),
    skipWaiting: skipWaitingSpy,
    clients: { claim: claimSpy },
    addEventListener(type: string, fn: (event: Record<string, unknown>) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const context = vm.createContext({
    self: selfMock,
    caches: cachesMock,
    fetch: fetchSpy,
    URL,
    Request,
    Response,
    Headers,
    Set,
    Map,
    Promise,
    console,
  });

  const script = new vm.Script(swCode, { filename: 'sw.js' });
  script.runInContext(context);

  function assertSyncDispatch(active: boolean, apiName: string) {
    if (!active) {
      throw new DOMException(
        `Failed to execute '${apiName}' on ExtendableEvent: event handler has already finished.`,
        'InvalidStateError',
      );
    }
  }

  async function dispatchInstall(opts: {
    withAddRoutes?: boolean;
    addRoutesBehavior?: 'resolve' | 'throw' | 'reject';
  } = {}) {
    const waitPromises: Promise<unknown>[] = [];
    const addedRoutes: unknown[][] = [];
    let dispatching = true;
    const event: Record<string, unknown> = {
      waitUntil(p: Promise<unknown>) {
        assertSyncDispatch(dispatching, 'waitUntil');
        waitPromises.push(Promise.resolve(p));
      },
    };
    if (opts.withAddRoutes !== false) {
      event.addRoutes = vi.fn((rules: unknown[]) => {
        assertSyncDispatch(dispatching, 'addRoutes');
        addedRoutes.push(rules);
        if (opts.addRoutesBehavior === 'throw') {
          throw new Error('Static routing syntax unsupported');
        }
        if (opts.addRoutesBehavior === 'reject') {
          return Promise.reject(new Error('Static routing rejected'));
        }
        return Promise.resolve();
      });
    }
    try {
      for (const fn of listeners.get('install') ?? []) {
        fn(event);
      }
    } finally {
      dispatching = false;
    }
    await Promise.all(waitPromises);
    return { addedRoutes, addRoutesSpy: event.addRoutes as ReturnType<typeof vi.fn> | undefined };
  }

  async function dispatchActivate() {
    const waitPromises: Promise<unknown>[] = [];
    let dispatching = true;
    const event: Record<string, unknown> = {
      waitUntil(p: Promise<unknown>) {
        assertSyncDispatch(dispatching, 'waitUntil');
        waitPromises.push(Promise.resolve(p));
      },
    };
    try {
      for (const fn of listeners.get('activate') ?? []) {
        fn(event);
      }
    } finally {
      dispatching = false;
    }
    await Promise.all(waitPromises);
  }

  async function dispatchFetch(request: Request) {
    let responded = false;
    let responsePromise: Promise<Response> | undefined;
    const waitPromises: Promise<unknown>[] = [];
    let dispatching = true;
    const event: Record<string, unknown> = {
      request,
      respondWith(p: Promise<Response> | Response) {
        assertSyncDispatch(dispatching, 'respondWith');
        responded = true;
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p: Promise<unknown>) {
        assertSyncDispatch(dispatching, 'waitUntil');
        waitPromises.push(Promise.resolve(p));
      },
    };
    try {
      for (const fn of listeners.get('fetch') ?? []) {
        fn(event);
      }
    } finally {
      dispatching = false;
    }
    const response = responsePromise ? await responsePromise : undefined;
    const waitUntilDone = Promise.all(waitPromises).then(() => undefined);
    return { responded, response, waitUntilDone };
  }

  function dispatchMessage(
    data: unknown,
    opts: { usePort?: boolean; useSource?: boolean } = {},
  ) {
    const postMessage = vi.fn<(payload: unknown) => void>();
    const waitPromises: Promise<unknown>[] = [];
    let dispatching = true;
    const event: Record<string, unknown> = {
      data,
      ports: opts.usePort ? [{ postMessage }] : [],
      source: opts.useSource ? { postMessage } : undefined,
      waitUntil(p: Promise<unknown>) {
        assertSyncDispatch(dispatching, 'waitUntil');
        waitPromises.push(Promise.resolve(p));
      },
    };
    try {
      for (const fn of listeners.get('message') ?? []) {
        fn(event);
      }
    } finally {
      dispatching = false;
    }
    const waitUntilDone = Promise.all(waitPromises).then(() => undefined);
    return { postMessage, waitUntilCalled: waitPromises.length > 0, waitUntilDone };
  }

  return {
    store,
    caches: cachesMock,
    fetchSpy,
    putSpy,
    skipWaitingSpy,
    claimSpy,
    dispatchInstall,
    dispatchActivate,
    dispatchFetch,
    dispatchMessage,
  };
}

describe('Web App Manifest (manifest.ts)', () => {
  it('exposes complete typed PWA metadata matching iPhone Duo & Sumeru requirements', () => {
    const data = manifest();

    expect(data.id).toBe('/');
    expect(data.name).toBe('虚空终端 · void-terminal');
    expect(data.short_name).toBe('虚空终端');
    expect(data.description).toBe('循着原文，读懂故事与世界。非官方原神知识站。');
    expect(data.lang).toBe('zh-CN');
    expect(data.dir).toBe('ltr');
    expect(data.start_url).toBe('/?source=pwa');
    expect(data.scope).toBe('/');
    expect(data.display).toBe('standalone');
    expect(data.display_override).toEqual(['window-controls-overlay', 'standalone', 'minimal-ui']);
    expect(data.orientation).toBe('any');
    expect(data.background_color).toBe('#f7f4ed');
    expect(data.theme_color).toBe('#243d52');
    expect(data.categories).toEqual(['books', 'education', 'entertainment', 'reference']);
  });

  it('declares separate any and maskable 192/512 PNG icons that exist on disk with matching dimensions', () => {
    const data = manifest();
    const icons = data.icons ?? [];

    expect(icons).toHaveLength(4);
    expect(icons).toEqual(
      expect.arrayContaining([
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ]),
    );

    for (const icon of icons) {
      expect(String(icon.purpose ?? '')).not.toMatch(/any\s+maskable|maskable\s+any/i);
      expect(icon.src.startsWith('/')).toBe(true);
      const diskPath = path.join(PUBLIC_DIR, icon.src.replace(/^\/+/, ''));
      expect(existsSync(diskPath), `Missing icon on disk: ${diskPath}`).toBe(true);
      const bytes = readFileSync(diskPath);
      expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      const match = /^(\d+)x(\d+)$/.exec(String(icon.sizes));
      expect(match).not.toBeNull();
      expect(bytes.readUInt32BE(16)).toBe(Number(match![1]));
      expect(bytes.readUInt32BE(20)).toBe(Number(match![2]));
    }
  });

  it('declares 4 in-scope shortcuts targeting the 4 primary modules', () => {
    const data = manifest();
    const shortcuts = data.shortcuts ?? [];

    expect(shortcuts).toHaveLength(4);
    expect(shortcuts.map((s) => s.url)).toEqual(['/', '/characters', '/museum', '/map']);

    for (const shortcut of shortcuts) {
      expect(shortcut.name.trim().length).toBeGreaterThan(0);
      expect(shortcut.url.startsWith('/') && !shortcut.url.startsWith('//')).toBe(true);
      expect(shortcut.icons).toEqual([
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      ]);
    }
  });
});

describe('Root Layout PWA Metadata & Viewport (layout.tsx)', () => {
  it('exports viewport with cover fit, zoom accessibility, and dual light/dark themeColor', () => {
    expect(viewport.width).toBe('device-width');
    expect(viewport.initialScale).toBe(1);
    expect(viewport.maximumScale).toBe(5);
    expect(viewport.viewportFit).toBe('cover');
    expect(viewport.userScalable).not.toBe(false);
    expect(viewport.themeColor).toEqual([
      { media: '(prefers-color-scheme: light)', color: '#f7f4ed' },
      { media: '(prefers-color-scheme: dark)', color: '#202e3e' },
    ]);
  });

  it('preserves title/description and adds Apple Web App + formatDetection metadata', () => {
    expect(metadata.title).toBe('void-terminal · 虚空终端');
    expect(metadata.description).toBe('循着原文，读懂故事与世界。非官方原神知识站。');
    expect(metadata.applicationName).toBe('虚空终端');
    expect(metadata.appleWebApp).toEqual({
      capable: true,
      title: '虚空终端',
      statusBarStyle: 'black-translucent',
    });
    expect(metadata.formatDetection).toEqual({ telephone: false });
  });
});

describe('Next.js PWA & Security Headers (next.config.ts)', () => {
  it('preserves standalone output, existing security headers, and configures /sw.js and /manifest.webmanifest', async () => {
    expect(nextConfig.output).toBe('standalone');
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(typeof nextConfig.headers).toBe('function');

    const rules = await nextConfig.headers!();
    const headerMap = (source: string): Record<string, string> => {
      const rule = rules.find((entry) => entry.source === source);
      expect(rule, `Missing header rule for ${source}`).toBeDefined();
      return Object.fromEntries(
        rule!.headers.map((h) => [h.key.toLowerCase(), h.value]),
      );
    };

    const globalHeaders = headerMap('/:path*');
    expect(globalHeaders['x-content-type-options']).toBe('nosniff');
    expect(globalHeaders['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(globalHeaders['x-frame-options']).toBe('DENY');
    expect(globalHeaders['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');

    const swHeaders = headerMap('/sw.js');
    expect(swHeaders['content-type']).toBe('application/javascript; charset=utf-8');
    expect(swHeaders['cache-control']).toContain('no-cache');
    expect(swHeaders['cache-control']).toContain('no-store');
    expect(swHeaders['cache-control']).toContain('must-revalidate');
    expect(swHeaders['content-security-policy']).toContain("default-src 'self'");
    expect(swHeaders['content-security-policy']).toContain("script-src 'self'");
    expect(swHeaders['service-worker-allowed']).toBe('/');

    const manifestHeaders = headerMap('/manifest.webmanifest');
    expect(manifestHeaders['content-type']).toContain('application/manifest+json');
    expect(manifestHeaders['cache-control']).toBe('public, max-age=3600');
    expect(manifestHeaders['cache-control']).not.toContain('immutable');
  });
});

const CLASSIFICATION_MATRIX: Array<[string, SwRequestDescriptor, SwRouteAction]> = [
  // 1. Non-GET methods
  ['POST /api/chat', { method: 'POST', url: `${ORIGIN}/api/chat`, origin: ORIGIN }, 'bypass'],
  ['POST /', { method: 'POST', url: `${ORIGIN}/`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['PUT /assets/x.png', { method: 'PUT', url: `${ORIGIN}/assets/x.png`, origin: ORIGIN }, 'bypass'],
  ['DELETE /_next/static/chunks/a.js', { method: 'DELETE', url: `${ORIGIN}/_next/static/chunks/a.js`, origin: ORIGIN }, 'bypass'],
  ['PATCH /museum', { method: 'PATCH', url: `${ORIGIN}/museum`, origin: ORIGIN }, 'bypass'],
  ['HEAD /_next/static/chunks/a.js', { method: 'HEAD', url: `${ORIGIN}/_next/static/chunks/a.js`, origin: ORIGIN }, 'bypass'],
  ['OPTIONS /api/status', { method: 'OPTIONS', url: `${ORIGIN}/api/status`, origin: ORIGIN }, 'bypass'],

  // 2. Cross-origin & scheme/port mismatch
  ['Turnstile script', { method: 'GET', url: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', origin: ORIGIN }, 'bypass'],
  ['Yatta CDN asset', { method: 'GET', url: 'https://gi.yatta.moe/assets/UI/UI_EquipIcon_Pole_Homa.png', origin: ORIGIN }, 'bypass'],
  ['GitHub raw asset', { method: 'GET', url: 'https://raw.githubusercontent.com/PathOfGenshin/resources/main/x.png', origin: ORIGIN }, 'bypass'],
  ['Scheme downgrade', { method: 'GET', url: 'http://void.example.com/_next/static/chunks/a.js', origin: ORIGIN }, 'bypass'],
  ['Port mismatch', { method: 'GET', url: 'https://void.example.com:8443/_next/static/chunks/a.js', origin: ORIGIN }, 'bypass'],

  // 3. All /api & /api/* routes (including navigate mode and /assets/ substring)
  ['GET /api', { method: 'GET', url: `${ORIGIN}/api`, origin: ORIGIN }, 'bypass'],
  ['GET /api/status', { method: 'GET', url: `${ORIGIN}/api/status`, origin: ORIGIN }, 'bypass'],
  ['GET /api/status navigate', { method: 'GET', url: `${ORIGIN}/api/status`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['GET /api/account', { method: 'GET', url: `${ORIGIN}/api/account`, origin: ORIGIN }, 'bypass'],
  ['GET /api/auth/logout', { method: 'GET', url: `${ORIGIN}/api/auth/logout`, origin: ORIGIN }, 'bypass'],
  ['GET /api/support/bsc-qr download', { method: 'GET', url: `${ORIGIN}/api/support/bsc-qr?address=0xabc`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['GET /api/characters WAV voice', { method: 'GET', url: `${ORIGIN}/api/characters/10000073/voices/1001?language=zh-CN`, origin: ORIGIN }, 'bypass'],
  ['GET /api/library', { method: 'GET', url: `${ORIGIN}/api/library?q=irminsul`, origin: ORIGIN }, 'bypass'],
  ['GET /api/documents/doc-1', { method: 'GET', url: `${ORIGIN}/api/documents/doc-1`, origin: ORIGIN }, 'bypass'],
  ['GET /api/sources/src-1', { method: 'GET', url: `${ORIGIN}/api/sources/src-1`, origin: ORIGIN }, 'bypass'],
  ['GET /api/items/weapon:13501', { method: 'GET', url: `${ORIGIN}/api/items/weapon:13501`, origin: ORIGIN }, 'bypass'],
  ['GET /api/maps/catalog', { method: 'GET', url: `${ORIGIN}/api/maps/catalog`, origin: ORIGIN }, 'bypass'],
  ['GET /api/maps/assets tile', { method: 'GET', url: `${ORIGIN}/api/maps/assets/snap-1/tile.png`, origin: ORIGIN }, 'bypass'],

  // 4. Support & SW/manifest control paths
  ['GET /support', { method: 'GET', url: `${ORIGIN}/support`, origin: ORIGIN }, 'bypass'],
  ['GET /support/wechat.png', { method: 'GET', url: `${ORIGIN}/support/wechat.png`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['GET /sw.js', { method: 'GET', url: `${ORIGIN}/sw.js`, origin: ORIGIN }, 'bypass'],
  ['GET /sw.js?v=2', { method: 'GET', url: `${ORIGIN}/sw.js?v=2`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['GET /manifest.webmanifest', { method: 'GET', url: `${ORIGIN}/manifest.webmanifest`, origin: ORIGIN }, 'bypass'],

  // 5. Next.js 16 RSC / Flight / Server Action / Prefetch
  ['RSC uppercase header', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, mode: 'navigate', headers: { RSC: '1' } }, 'bypass'],
  ['RSC lowercase header', { method: 'GET', url: `${ORIGIN}/characters`, origin: ORIGIN, headers: { rsc: '1' } }, 'bypass'],
  ['Next-Action header', { method: 'GET', url: `${ORIGIN}/`, origin: ORIGIN, headers: { 'Next-Action': 'act123' } }, 'bypass'],
  ['Next-Router-Prefetch header', { method: 'GET', url: `${ORIGIN}/map`, origin: ORIGIN, headers: { 'Next-Router-Prefetch': '1' } }, 'bypass'],
  ['Next-Router-Segment-Prefetch header', { method: 'GET', url: `${ORIGIN}/map`, origin: ORIGIN, headers: { 'Next-Router-Segment-Prefetch': '/_tree' } }, 'bypass'],
  ['Next-Router-State-Tree header', { method: 'GET', url: `${ORIGIN}/`, origin: ORIGIN, headers: { 'Next-Router-State-Tree': '%5B%5D' } }, 'bypass'],
  ['Accept text/x-component', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, headers: { Accept: 'text/x-component, */*' } }, 'bypass'],
  ['Duplicate case headers { rsc: "", RSC: "1" }', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, mode: 'navigate', headers: { rsc: '', RSC: '1' } }, 'bypass'],
  ['Duplicate case headers { rsc: "   ", RSC: "1" }', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, mode: 'navigate', headers: { rsc: '   ', RSC: '1' } }, 'bypass'],
  ['Duplicate case headers { accept: "text/html", Accept: "text/x-component" }', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, mode: 'navigate', headers: { accept: 'text/html', Accept: 'text/x-component' } }, 'bypass'],
  ['Duplicate empty headers { rsc: "", RSC: "" }', { method: 'GET', url: `${ORIGIN}/museum`, origin: ORIGIN, mode: 'navigate', headers: { rsc: '', RSC: '' } }, 'network-first-navigate'],
  ['Query ?_rsc=', { method: 'GET', url: `${ORIGIN}/museum?category=weapon&_rsc=abc12`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Static URL with ?_rsc=', { method: 'GET', url: `${ORIGIN}/_next/static/chunks/app.js?_rsc=1`, origin: ORIGIN }, 'bypass'],

  // 6. Path traversal, percent-encoding, double-slash, double-encoding, & malformed percent bypass evasions
  ['Traversal /assets/../api/account', { method: 'GET', url: `${ORIGIN}/assets/../api/account`, origin: ORIGIN }, 'bypass'],
  ['Encoded traversal /assets/%2e%2e/api/account', { method: 'GET', url: `${ORIGIN}/assets/%2e%2e/api/account`, origin: ORIGIN }, 'bypass'],
  ['Encoded traversal /_next/static/%2e%2e/api/status', { method: 'GET', url: `${ORIGIN}/_next/static/%2e%2e/api/status`, origin: ORIGIN }, 'bypass'],
  ['Percent-encoded /%73w.js (navigate)', { method: 'GET', url: `${ORIGIN}/%73w.js`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Percent-encoded /%73w.js (cors)', { method: 'GET', url: `${ORIGIN}/%73w.js`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Percent-encoded /%73upport/alipay.png (navigate)', { method: 'GET', url: `${ORIGIN}/%73upport/alipay.png`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Percent-encoded /%61pi/account (navigate)', { method: 'GET', url: `${ORIGIN}/%61pi/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Encoded slash /api%2faccount (navigate)', { method: 'GET', url: `${ORIGIN}/api%2faccount`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-slash //api/account (navigate)', { method: 'GET', url: `${ORIGIN}//api/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-slash ///api/status (navigate)', { method: 'GET', url: `${ORIGIN}///api/status`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-slash //support/alipay.png (navigate)', { method: 'GET', url: `${ORIGIN}//support/alipay.png`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-slash //sw.js (navigate)', { method: 'GET', url: `${ORIGIN}//sw.js`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Encoded traversal navigate /assets/%2E%2E%2Fapi%2Fstatus', { method: 'GET', url: `${ORIGIN}/assets/%2E%2E%2Fapi%2Fstatus`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Mixed traversal navigate /icons/..%2f..%2fapi/account', { method: 'GET', url: `${ORIGIN}/icons/..%2f..%2fapi/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Null-byte navigate /_next/static/foo%00bar.js', { method: 'GET', url: `${ORIGIN}/_next/static/foo%00bar.js`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Backslash traversal navigate /assets/%5c..%5capi/account', { method: 'GET', url: `${ORIGIN}/assets/%5c..%5capi/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-encoded traversal /assets/%252e%252e/api/account (cors)', { method: 'GET', url: `${ORIGIN}/assets/%252e%252e/api/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Double-encoded traversal /assets/%252e%252e/api/account (navigate)', { method: 'GET', url: `${ORIGIN}/assets/%252e%252e/api/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-encoded /%2561pi/account (navigate)', { method: 'GET', url: `${ORIGIN}/%2561pi/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-encoded /%2573w.js (navigate)', { method: 'GET', url: `${ORIGIN}/%2573w.js`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-encoded /%2573upport/alipay.png (navigate)', { method: 'GET', url: `${ORIGIN}/%2573upport/alipay.png`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Double-encoded /%256danifest.webmanifest (navigate)', { method: 'GET', url: `${ORIGIN}/%256danifest.webmanifest`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-encoded /%252561pi/account (navigate)', { method: 'GET', url: `${ORIGIN}/%252561pi/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-encoded /%252573w.js (navigate)', { method: 'GET', url: `${ORIGIN}/%252573w.js`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-encoded /%252573upport/alipay.png (navigate)', { method: 'GET', url: `${ORIGIN}/%252573upport/alipay.png`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-encoded traversal /assets/%25252e%25252e/api/account (cors)', { method: 'GET', url: `${ORIGIN}/assets/%25252e%25252e/api/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Triple-encoded traversal /assets/%25252e%25252e/api/account (navigate)', { method: 'GET', url: `${ORIGIN}/assets/%25252e%25252e/api/account`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Triple-encoded traversal /icons/%25252e%25252e/api/account (cors)', { method: 'GET', url: `${ORIGIN}/icons/%25252e%25252e/api/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Triple-encoded traversal /_next/static/%25252e%25252e/api/account (cors)', { method: 'GET', url: `${ORIGIN}/_next/static/%25252e%25252e/api/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Triple-encoded slash /assets/%25252fapi/account (cors)', { method: 'GET', url: `${ORIGIN}/assets/%25252fapi/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Triple-encoded backslash /assets/%25255capi/account (cors)', { method: 'GET', url: `${ORIGIN}/assets/%25255capi/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Triple-encoded null byte /assets/a%252500b.png (cors)', { method: 'GET', url: `${ORIGIN}/assets/a%252500b.png`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['8x-nested traversal /assets/%252525252525252e%252525252525252e/api/account (cors)', { method: 'GET', url: `${ORIGIN}/assets/%252525252525252e%252525252525252e/api/account`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Malformed percent sequence /%ZZ (navigate)', { method: 'GET', url: `${ORIGIN}/%ZZ`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],
  ['Malformed percent sequence /%ZZ (cors)', { method: 'GET', url: `${ORIGIN}/%ZZ`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Malformed UTF-8 percent sequence /%E0%A4%A (navigate)', { method: 'GET', url: `${ORIGIN}/%E0%A4%A`, origin: ORIGIN, mode: 'navigate' }, 'bypass'],

  // 7. Immutable static build chunks
  ['JS build chunk', { method: 'GET', url: `${ORIGIN}/_next/static/chunks/main-123.js`, origin: ORIGIN }, 'cache-first-static'],
  ['CSS build chunk', { method: 'GET', url: `${ORIGIN}/_next/static/css/app-456.css`, origin: ORIGIN }, 'cache-first-static'],
  ['Media build chunk', { method: 'GET', url: `${ORIGIN}/_next/static/media/emblem.svg`, origin: ORIGIN }, 'cache-first-static'],

  // 8. Lazy SWR UI assets, PWA icons, metadata icons
  ['Public scenery asset', { method: 'GET', url: `${ORIGIN}/assets/scenery-sumeru-world.jpg`, origin: ORIGIN }, 'swr-asset'],
  ['Public wordmark asset', { method: 'GET', url: `${ORIGIN}/assets/brand-wordmark-v4.png`, origin: ORIGIN }, 'swr-asset'],
  ['Benign literal % asset filename /assets/100%25-clear.png', { method: 'GET', url: `${ORIGIN}/assets/100%25-clear.png`, origin: ORIGIN }, 'swr-asset'],
  ['On-demand archive font subset', { method: 'GET', url: `${ORIGIN}/assets/fonts/archive/noto-sans-sc-000-29634170d5.woff2`, origin: ORIGIN }, 'swr-asset'],
  ['PWA icon 192', { method: 'GET', url: `${ORIGIN}/icons/icon-192.png`, origin: ORIGIN }, 'swr-asset'],
  ['PWA maskable icon 512', { method: 'GET', url: `${ORIGIN}/icons/icon-512-maskable.png`, origin: ORIGIN }, 'swr-asset'],
  ['Metadata favicon.ico', { method: 'GET', url: `${ORIGIN}/favicon.ico`, origin: ORIGIN }, 'swr-asset'],
  ['Metadata apple-icon.png with hash', { method: 'GET', url: `${ORIGIN}/apple-icon.png?abc123`, origin: ORIGIN }, 'swr-asset'],
  ['Metadata icon.svg with hash', { method: 'GET', url: `${ORIGIN}/icon.svg?abc123`, origin: ORIGIN }, 'swr-asset'],

  // 9. Document navigations (including non-API sibling and valid UTF-8 encoded paths)
  ['Navigate /', { method: 'GET', url: `${ORIGIN}/`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /museum?category=weapon', { method: 'GET', url: `${ORIGIN}/museum?category=weapon`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /museum/%E6%8A%A4%E6%91%A9 (UTF-8 path)', { method: 'GET', url: `${ORIGIN}/museum/%E6%8A%A4%E6%91%A9`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /characters?q=%E7%BA%B3%E8%A5%BF%E5%A6%B2 (UTF-8 query)', { method: 'GET', url: `${ORIGIN}/characters?q=%E7%BA%B3%E8%A5%BF%E5%A6%B2`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /characters', { method: 'GET', url: `${ORIGIN}/characters`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /map', { method: 'GET', url: `${ORIGIN}/map`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /offline', { method: 'GET', url: `${ORIGIN}/offline`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],
  ['Navigate /api-guide (non-API sibling)', { method: 'GET', url: `${ORIGIN}/api-guide`, origin: ORIGIN, mode: 'navigate' }, 'network-first-navigate'],

  // 10. Non-navigate same-origin GET catch-all
  ['Fetch / with mode cors', { method: 'GET', url: `${ORIGIN}/`, origin: ORIGIN, mode: 'cors' }, 'bypass'],
  ['Fetch /_next/data JSON', { method: 'GET', url: `${ORIGIN}/_next/data/build/index.json`, origin: ORIGIN }, 'bypass'],
  ['Fetch /_next/image', { method: 'GET', url: `${ORIGIN}/_next/image?url=%2Fa.png&w=256&q=75`, origin: ORIGIN }, 'bypass'],
];

describe('Service Worker Request Classification & Cacheability (pwa-routing.ts)', () => {
  it.each(CLASSIFICATION_MATRIX)('classifies %s -> %s', (_label, descriptor, expected) => {
    expect(classifySwRequest(descriptor)).toBe(expected);
  });

  it('safely bypasses malformed URLs, bad origins, and non-HTTP(S) schemes without throwing', () => {
    const malformedCases: SwRequestDescriptor[] = [
      { method: 'GET', url: '', origin: ORIGIN },
      { method: 'GET', url: 'not-a-url', origin: ORIGIN },
      { method: 'GET', url: 'http://[::1', origin: ORIGIN },
      { method: 'GET', url: '//evil.example/assets/x.png', origin: ORIGIN },
      { method: 'GET', url: 'javascript:alert(1)', origin: ORIGIN },
      { method: 'GET', url: 'data:text/html,ok', origin: ORIGIN },
      { method: 'GET', url: `blob:${ORIGIN}/1`, origin: ORIGIN },
      { method: 'GET', url: `${ORIGIN}/assets/x.png`, origin: 'not-an-origin' },
    ];
    for (const descriptor of malformedCases) {
      expect(classifySwRequest(descriptor)).toBe('bypass');
    }
  });

  it('enforces strict HTTP 200 cacheability rules in isCacheableResponseMeta()', () => {
    expect(isCacheableResponseMeta({ ok: true, status: 200, type: 'basic' })).toBe(true);
    expect(
      isCacheableResponseMeta({
        ok: true,
        status: 200,
        type: 'default',
        cacheControl: 'public, max-age=3600',
        vary: 'Accept-Encoding',
      }),
    ).toBe(true);

    expect(isCacheableResponseMeta(null)).toBe(false);
    expect(isCacheableResponseMeta(undefined)).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 206, type: 'basic' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 204, type: 'basic' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: false, status: 404, type: 'basic' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: false, status: 500, type: 'basic' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 200, type: 'opaque' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 200, type: 'opaqueredirect' })).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 200, type: 'error' })).toBe(false);
    expect(
      isCacheableResponseMeta({ ok: true, status: 200, cacheControl: 'private, no-store' }),
    ).toBe(false);
    expect(isCacheableResponseMeta({ ok: true, status: 200, vary: '*' })).toBe(false);
    expect(
      isCacheableResponseMeta({ ok: true, status: 200, vary: 'Accept-Encoding, *' }),
    ).toBe(false);
  });
});

describe('Service Worker Runtime Simulation (public/sw.js via node:vm)', () => {
  it('install registers static addRoutes, precaches /offline + its static CSS/JS chunks without .woff2 fonts, and does NOT call skipWaiting()', async () => {
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const pathname = new URL(url).pathname;
        if (pathname === '/offline') {
          return new Response(
            [
              '<!doctype html><html><head>',
              '<link rel="stylesheet" href="/_next/static/chunks/offline-style.css"/>',
              '<link rel="preload" href="/assets/fonts/archive/noto-sans-sc-000.woff2" as="font"/>',
              '<link rel="preload" href="/_next/static/media/ignored.woff2" as="font"/>',
              '</head><body>',
              '<script src="/_next/static/chunks/offline-runtime.js"></script>',
              '<script src="/_next/static/chunks/offline-style.css"></script>',
              '</body></html>',
            ].join(''),
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
          );
        }
        return new Response(`asset:${pathname}`, { status: 200 });
      },
    });

    const { addedRoutes, addRoutesSpy } = await sw.dispatchInstall({ withAddRoutes: true });

    expect(addRoutesSpy).toHaveBeenCalledTimes(1);
    expect(addedRoutes[0]).toEqual(
      expect.arrayContaining([
        { condition: { urlPattern: { pathname: '/api/*' } }, source: 'network' },
        { condition: { urlPattern: { pathname: '/api' } }, source: 'network' },
        { condition: { urlPattern: { pathname: '/support/*' } }, source: 'network' },
        { condition: { requestMethod: 'POST' }, source: 'network' },
      ]),
    );
    expect(sw.skipWaitingSpy).not.toHaveBeenCalled();

    const fetchedUrls = sw.fetchSpy.mock.calls.map((call) => {
      const arg = call[0];
      return typeof arg === 'string' ? arg : arg instanceof URL ? arg.href : arg.url;
    });
    expect(fetchedUrls.length).toBeLessThanOrEqual(15);
    expect(fetchedUrls.some((u) => u.includes('.woff2') || u.includes('/assets/fonts/archive/'))).toBe(false);

    const shellKeys = Array.from(sw.store.get(SW_CACHE_NAMES.shell)?.keys() ?? []);
    expect(shellKeys).toEqual(
      expect.arrayContaining([
        `${ORIGIN}/offline`,
        `${ORIGIN}/icons/icon-192.png`,
        `${ORIGIN}/assets/brand-wordmark-v4.png`,
      ]),
    );

    const staticKeys = Array.from(sw.store.get(SW_CACHE_NAMES.static)?.keys() ?? []);
    expect(staticKeys).toEqual(
      expect.arrayContaining([
        `${ORIGIN}/_next/static/chunks/offline-style.css`,
        `${ORIGIN}/_next/static/chunks/offline-runtime.js`,
      ]),
    );
    expect(staticKeys.some((u) => u.includes('.woff2'))).toBe(false);
  });

  it('install completes cleanly when addRoutes is absent, throws, or rejects', async () => {
    const swNoApi = createSwRuntime();
    await expect(swNoApi.dispatchInstall({ withAddRoutes: false })).resolves.toBeDefined();

    const swThrow = createSwRuntime();
    await expect(
      swThrow.dispatchInstall({ withAddRoutes: true, addRoutesBehavior: 'throw' }),
    ).resolves.toBeDefined();

    const swReject = createSwRuntime();
    await expect(
      swReject.dispatchInstall({ withAddRoutes: true, addRoutesBehavior: 'reject' }),
    ).resolves.toBeDefined();
  });

  it('activate purges only stale vt-* caches, preserves current vt-* and unrelated caches, and calls clients.claim()', async () => {
    const sw = createSwRuntime({
      initialCaches: {
        'vt-old-v0': { '/a': new Response('old') },
        'vt-shell-v0': { '/offline': new Response('old-shell') },
        [SW_CACHE_NAMES.shell]: { '/offline': new Response('v1-shell') },
        [SW_CACHE_NAMES.static]: { '/_next/static/a.js': new Response('v1-static') },
        [SW_CACHE_NAMES.assets]: { '/icons/icon-192.png': new Response('v1-asset') },
        'other-app-v1': { '/keep': new Response('unrelated') },
      },
    });

    await sw.dispatchActivate();

    const remaining = await sw.caches.keys();
    expect(remaining).toContain(SW_CACHE_NAMES.shell);
    expect(remaining).toContain(SW_CACHE_NAMES.static);
    expect(remaining).toContain(SW_CACHE_NAMES.assets);
    expect(remaining).toContain('other-app-v1');
    expect(remaining).not.toContain('vt-old-v0');
    expect(remaining).not.toContain('vt-shell-v0');
    expect(sw.claimSpy).toHaveBeenCalledTimes(1);
  });

  it('maintains exact 1:1 fetch bypass/handling parity with classifySwRequest() across the full matrix', async () => {
    const sw = createSwRuntime();

    for (const [label, descriptor, expectedAction] of CLASSIFICATION_MATRIX) {
      const req = makeRequest(descriptor.url, {
        method: descriptor.method,
        mode: descriptor.mode,
        headers: descriptor.headers,
      });
      const { responded, waitUntilDone } = await sw.dispatchFetch(req);
      await waitUntilDone;

      expect(responded, `Parity mismatch on ${label} (${expectedAction})`).toBe(
        expectedAction !== 'bypass',
      );
    }
  });

  it('serves /_next/static/* Cache-First after first network fetch', async () => {
    let networkCalls = 0;
    const sw = createSwRuntime({
      fetchImpl: async () => {
        networkCalls++;
        return new Response(`chunk-body-${networkCalls}`, {
          status: 200,
          headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
        });
      },
    });

    const req1 = makeRequest('/_next/static/chunks/app-abc.js');
    const first = await sw.dispatchFetch(req1);
    await first.waitUntilDone;
    expect(first.responded).toBe(true);
    expect(await first.response!.text()).toBe('chunk-body-1');
    expect(networkCalls).toBe(1);

    const req2 = makeRequest('/_next/static/chunks/app-abc.js');
    const second = await sw.dispatchFetch(req2);
    await second.waitUntilDone;
    expect(second.responded).toBe(true);
    expect(await second.response!.text()).toBe('chunk-body-1');
    expect(networkCalls).toBe(1);
  });

  it('bounds vt-assets-v1 SWR cache to <= 80 entries, evicting oldest entries first', async () => {
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return new Response(`body:${url}`, { status: 200 });
      },
    });

    for (let i = 0; i < SW_ASSETS_MAX_ENTRIES + 5; i++) {
      const { responded, response, waitUntilDone } = await sw.dispatchFetch(
        makeRequest(`/assets/tile-${i}.png`),
      );
      expect(responded).toBe(true);
      expect(response?.status).toBe(200);
      await waitUntilDone;
    }

    const assetCache = await sw.caches.open(SW_CACHE_NAMES.assets);
    const keys = (await assetCache.keys()).map((r) => new URL(r.url).pathname);
    expect(keys.length).toBeLessThanOrEqual(SW_ASSETS_MAX_ENTRIES);
    expect(keys.length).toBe(SW_ASSETS_MAX_ENTRIES);
    expect(keys).not.toContain('/assets/tile-0.png');
    expect(keys).not.toContain('/assets/tile-4.png');
    expect(keys).toContain('/assets/tile-5.png');
    expect(keys).toContain(`/assets/tile-${SW_ASSETS_MAX_ENTRIES + 4}.png`);
  });

  it('handles Network-First navigation without caching dynamic HTML and falls back to /offline or inline 503', async () => {
    let networkMode: 'ok' | 'server-error' | 'offline' = 'ok';
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (new URL(url).pathname === '/offline' && networkMode === 'ok') {
          return new Response('<html><body>Precached Offline Shell</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        if (networkMode === 'offline') {
          throw new TypeError('Failed to fetch');
        }
        if (networkMode === 'server-error') {
          return new Response('Server Error Page', { status: 500 });
        }
        return new Response('Live Dynamic SSR Page', { status: 200 });
      },
    });

    await sw.dispatchInstall({ withAddRoutes: true });

    // 1. Online 200 navigation returns live HTML and NEVER writes it to CacheStorage.
    const onlineNav = await sw.dispatchFetch(makeRequest('/characters', { mode: 'navigate' }));
    await onlineNav.waitUntilDone;
    expect(onlineNav.responded).toBe(true);
    expect(onlineNav.response?.status).toBe(200);
    expect(await onlineNav.response!.text()).toBe('Live Dynamic SSR Page');
    for (const bucket of sw.store.values()) {
      expect(bucket.has(`${ORIGIN}/characters`)).toBe(false);
    }

    // 2. Online 500 returns server's 500 without masking as offline.
    networkMode = 'server-error';
    const errorNav = await sw.dispatchFetch(makeRequest('/museum', { mode: 'navigate' }));
    await errorNav.waitUntilDone;
    expect(errorNav.response?.status).toBe(500);
    expect(await errorNav.response!.text()).toBe('Server Error Page');

    // 3. Offline network rejection returns precached /offline HTML from vt-shell-v1.
    networkMode = 'offline';
    const offlineNav = await sw.dispatchFetch(makeRequest('/characters', { mode: 'navigate' }));
    await offlineNav.waitUntilDone;
    expect(offlineNav.response?.status).toBe(200);
    expect(await offlineNav.response!.text()).toContain('Precached Offline Shell');

    // 4. Offline rejection after shell cache cleared returns inline 503 HTML fallback (no inline script).
    await sw.caches.delete(SW_CACHE_NAMES.shell);
    const inlineNav = await sw.dispatchFetch(makeRequest('/map', { mode: 'navigate' }));
    await inlineNav.waitUntilDone;
    expect(inlineNav.response?.status).toBe(503);
    const inlineHtml = await inlineNav.response!.text();
    expect(inlineHtml).toContain('网络连接已断开');
    expect(inlineHtml).toContain('Offline');
    expect(inlineHtml).toContain('--muted:#4a607a');
    expect(inlineHtml).toContain('--muted:#a8b7c7');
    expect(inlineHtml).not.toMatch(/<script\b/i);
  });

  it('refuses to cache 206, 500, opaque, Cache-Control: no-store, and Vary: * responses', async () => {
    const cases: Array<[string, () => Response]> = [
      ['206 Partial Content', () => new Response('partial', { status: 206 })],
      ['500 Server Error', () => new Response('error', { status: 500 })],
      ['opaque response', () => makeOpaqueResponse()],
      [
        'Cache-Control: no-store',
        () => new Response('secret', { status: 200, headers: { 'Cache-Control': 'private, no-store' } }),
      ],
      ['Vary: *', () => new Response('varies', { status: 200, headers: { Vary: '*' } })],
    ];

    for (const [label, makeRes] of cases) {
      const sw = createSwRuntime({ fetchImpl: async () => makeRes() });

      const assetRes = await sw.dispatchFetch(makeRequest('/assets/test.png'));
      await assetRes.waitUntilDone;
      expect(assetRes.responded, `Asset case ${label}`).toBe(true);
      expect(assetRes.response, `Asset response ${label}`).toBeDefined();

      const staticRes = await sw.dispatchFetch(makeRequest('/_next/static/chunks/test.js'));
      await staticRes.waitUntilDone;
      expect(staticRes.responded, `Static case ${label}`).toBe(true);
      expect(staticRes.response, `Static response ${label}`).toBeDefined();

      expect(sw.putSpy, `Should not call cache.put for ${label}`).not.toHaveBeenCalled();
    }
  });

  it('survives QuotaExceededError during cache writes without failing network responses', async () => {
    const sw = createSwRuntime({
      failPutWithQuotaError: true,
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return new Response(`live:${new URL(url).pathname}`, { status: 200 });
      },
    });

    const staticRes = await sw.dispatchFetch(makeRequest('/_next/static/chunks/quota.js'));
    await staticRes.waitUntilDone;
    expect(staticRes.response?.status).toBe(200);
    expect(await staticRes.response!.text()).toBe('live:/_next/static/chunks/quota.js');

    const assetRes = await sw.dispatchFetch(makeRequest('/assets/quota.png'));
    await assetRes.waitUntilDone;
    expect(assetRes.response?.status).toBe(200);
    expect(await assetRes.response!.text()).toBe('live:/assets/quota.png');
  });

  it('serves precached /icons/icon-192.png and /assets/brand-wordmark-v4.png cold-offline and stays eviction-proof', async () => {
    let offline = false;
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        if (offline) {
          throw new TypeError('Failed to fetch (offline)');
        }
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const pathname = new URL(url).pathname;
        if (pathname === '/offline') {
          return new Response('<html><body>Offline Shell</body></html>', { status: 200 });
        }
        if (pathname === '/icons/icon-192.png') {
          return new Response('precached-icon-192', { status: 200 });
        }
        if (pathname === '/assets/brand-wordmark-v4.png') {
          return new Response('precached-brand-wordmark', { status: 200 });
        }
        return new Response(`online:${pathname}`, { status: 200 });
      },
    });

    await sw.dispatchInstall({ withAddRoutes: true });
    offline = true;

    const iconRes = await sw.dispatchFetch(makeRequest('/icons/icon-192.png'));
    await iconRes.waitUntilDone;
    expect(iconRes.responded).toBe(true);
    expect(iconRes.response?.status).toBe(200);
    expect(await iconRes.response!.text()).toBe('precached-icon-192');

    const wordmarkRes = await sw.dispatchFetch(makeRequest('/assets/brand-wordmark-v4.png'));
    await wordmarkRes.waitUntilDone;
    expect(wordmarkRes.responded).toBe(true);
    expect(wordmarkRes.response?.status).toBe(200);
    expect(await wordmarkRes.response!.text()).toBe('precached-brand-wordmark');

    // Fill vt-assets-v1 past the 80-entry cap online, then go offline again:
    // precached shell entries in vt-shell-v1 remain eviction-proof.
    offline = false;
    for (let i = 0; i < SW_ASSETS_MAX_ENTRIES + 5; i++) {
      const res = await sw.dispatchFetch(makeRequest(`/assets/other-${i}.png`));
      await res.waitUntilDone;
    }
    offline = true;

    const iconAfterEviction = await sw.dispatchFetch(makeRequest('/icons/icon-192.png'));
    await iconAfterEviction.waitUntilDone;
    expect(iconAfterEviction.response?.status).toBe(200);
    expect(await iconAfterEviction.response!.text()).toBe('precached-icon-192');
  });

  it('keeps event.waitUntil() alive until delayed SWR cache-HIT cache.put and pruneCache complete', async () => {
    // 1. Direct vt-assets-v1 cache hit: immediate stale v1 response, and v2 is already stored once waitUntilDone resolves.
    const sw = createSwRuntime({
      putDelayMs: 35,
      initialCaches: {
        [SW_CACHE_NAMES.assets]: {
          '/assets/hero.png': new Response('v1', { status: 200 }),
        },
      },
      fetchImpl: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response('v2', { status: 200 });
      },
    });

    const hit = await sw.dispatchFetch(makeRequest('/assets/hero.png'));
    expect(hit.responded).toBe(true);
    expect(hit.response?.status).toBe(200);
    expect(await hit.response!.text()).toBe('v1');

    await hit.waitUntilDone;

    // Immediately after waitUntilDone resolves (with zero extra delay), vt-assets-v1 MUST already hold v2.
    const assetCache = await sw.caches.open(SW_CACHE_NAMES.assets);
    const updated = await assetCache.match(makeRequest('/assets/hero.png'));
    expect(updated).toBeDefined();
    expect(await updated!.text()).toBe('v2');

    // 2. Full vt-assets-v1 (80 entries) + vt-shell-v1 fallback HIT: pruneCache MUST also finish before waitUntilDone resolves.
    const fullAssets: Record<string, Response> = {};
    for (let i = 0; i < SW_ASSETS_MAX_ENTRIES; i++) {
      fullAssets[`/assets/seeded-${i}.png`] = new Response(`seeded-${i}`, { status: 200 });
    }
    const swPrune = createSwRuntime({
      putDelayMs: 30,
      initialCaches: {
        [SW_CACHE_NAMES.shell]: {
          '/icons/icon-192.png': new Response('shell-v1', { status: 200 }),
        },
        [SW_CACHE_NAMES.assets]: fullAssets,
      },
      fetchImpl: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response('network-v2', { status: 200 });
      },
    });

    const shellHit = await swPrune.dispatchFetch(makeRequest('/icons/icon-192.png'));
    expect(shellHit.responded).toBe(true);
    expect(await shellHit.response!.text()).toBe('shell-v1');
    await shellHit.waitUntilDone;

    const prunedAssets = await swPrune.caches.open(SW_CACHE_NAMES.assets);
    const prunedKeys = (await prunedAssets.keys()).map((r) => new URL(r.url).pathname);
    expect(prunedKeys.length).toBe(SW_ASSETS_MAX_ENTRIES);
    expect(prunedKeys).not.toContain('/assets/seeded-0.png');
    expect(prunedKeys).toContain('/icons/icon-192.png');
    const cachedV2 = await prunedAssets.match(makeRequest('/icons/icon-192.png'));
    expect(await cachedV2!.text()).toBe('network-v2');
  });

  it('rejects Vary: * responses even during precacheShell() (allowNoStore: true)', async () => {
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const pathname = new URL(url).pathname;
        if (pathname === '/offline') {
          return new Response('<html><body>Offline No-Store OK</body></html>', {
            status: 200,
            headers: { 'Cache-Control': 'no-store' },
          });
        }
        if (pathname === '/icons/icon-192.png') {
          return new Response('vary-star-icon', {
            status: 200,
            headers: { Vary: '*' },
          });
        }
        return new Response('vary-star-wordmark', {
          status: 200,
          headers: { Vary: 'Accept-Encoding, *' },
        });
      },
    });

    await sw.dispatchInstall({ withAddRoutes: true });

    const shellBucket = sw.store.get(SW_CACHE_NAMES.shell);
    expect(shellBucket?.has(`${ORIGIN}/offline`)).toBe(true);
    expect(shellBucket?.has(`${ORIGIN}/icons/icon-192.png`)).toBe(false);
    expect(shellBucket?.has(`${ORIGIN}/assets/brand-wordmark-v4.png`)).toBe(false);
  });

  it('extractOfflineStaticAssets() rejects mismatched quotes, internal dot-traversal, backslashes, double-/triple-/8x-encoding, and malformed percents while keeping valid query-string chunks', async () => {
    const sw = createSwRuntime({
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const pathname = new URL(url).pathname;
        if (pathname === '/offline') {
          return new Response(
            [
              '<!doctype html><html><head>',
              '<link rel="stylesheet" href="/_next/static/css/valid-dq.css"/>',
              '<link rel="stylesheet" href="/_next/static/chunks/valid-01.css?dpl=v2"/>',
              "<script src='/_next/static/chunks/valid-sq.js?dpl=42'></script>",
              `<script src="/_next/static/chunks/mismatched.js'></script>`,
              '<script src="/_next/static/chunks/sub/../inside-traversal.js"></script>',
              '<script src="/_next/static/chunks/sub\\..\\inside-backslash.js"></script>',
              '<script src="/_next/static/chunks/%252e%252e/double-encoded.js"></script>',
              '<script src="/_next/static/%25252e%25252e/api/secret.js"></script>',
              '<script src="/_next/static/%252525252525252e%252525252525252e/api/secret.js"></script>',
              '<script src="/_next/static/chunks/%ZZ-malformed.js"></script>',
              '</head><body>Offline</body></html>',
            ].join(''),
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response(`body:${pathname}`, { status: 200 });
      },
    });

    await sw.dispatchInstall({ withAddRoutes: true });

    const staticKeys = Array.from(sw.store.get(SW_CACHE_NAMES.static)?.keys() ?? []);
    expect(staticKeys).toEqual([
      `${ORIGIN}/_next/static/css/valid-dq.css`,
      `${ORIGIN}/_next/static/chunks/valid-01.css?dpl=v2`,
      `${ORIGIN}/_next/static/chunks/valid-sq.js?dpl=42`,
    ]);
  });

  it('handles SKIP_WAITING, GET_VERSION (port and source), ignores malformed messages, and safely catches skipWaiting() rejections via event.waitUntil()', async () => {
    const sw = createSwRuntime();

    const skipMsg = sw.dispatchMessage({ type: 'SKIP_WAITING' });
    expect(skipMsg.waitUntilCalled).toBe(true);
    await skipMsg.waitUntilDone;
    expect(sw.skipWaitingSpy).toHaveBeenCalledTimes(1);

    const viaPort = sw.dispatchMessage({ type: 'GET_VERSION' }, { usePort: true });
    expect(viaPort.postMessage).toHaveBeenCalledWith({
      type: 'SW_VERSION',
      version: SW_VERSION,
      caches: [SW_CACHE_NAMES.shell, SW_CACHE_NAMES.static, SW_CACHE_NAMES.assets],
    });

    const viaSource = sw.dispatchMessage({ type: 'GET_VERSION' }, { useSource: true });
    expect(viaSource.postMessage).toHaveBeenCalledWith({
      type: 'SW_VERSION',
      version: SW_VERSION,
      caches: [SW_CACHE_NAMES.shell, SW_CACHE_NAMES.static, SW_CACHE_NAMES.assets],
    });

    sw.dispatchMessage(null);
    sw.dispatchMessage('invalid');
    sw.dispatchMessage({ type: 'UNKNOWN' });
    expect(sw.skipWaitingSpy).toHaveBeenCalledTimes(1);

    // Verify rejected skipWaiting() never produces an unhandledRejection and settles cleanly in waitUntil.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const rejectingSw = createSwRuntime({
        skipWaitingImpl: () => Promise.reject(new Error('skipWaiting rejected')),
      });
      const res = rejectingSw.dispatchMessage({ type: 'SKIP_WAITING' });
      expect(res.waitUntilCalled).toBe(true);
      await expect(res.waitUntilDone).resolves.toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('Generated PWA Icon Binaries', () => {
  it('verifies PNG signatures and dimensions for all generated PWA and Apple icons', () => {
    const expectedFiles: Array<[string, number]> = [
      [path.join(PUBLIC_DIR, 'icons', 'icon-192.png'), 192],
      [path.join(PUBLIC_DIR, 'icons', 'icon-512.png'), 512],
      [path.join(PUBLIC_DIR, 'icons', 'icon-192-maskable.png'), 192],
      [path.join(PUBLIC_DIR, 'icons', 'icon-512-maskable.png'), 512],
      [path.join(APP_DIR, 'apple-icon.png'), 180],
    ];

    for (const [filePath, size] of expectedFiles) {
      expect(existsSync(filePath), `Missing icon binary: ${filePath}`).toBe(true);
      const bytes = readFileSync(filePath);
      expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
  });

  it('proves maskable icons are opaque RGB (#243d52 corners), non-blank, and keep 100% of emblem pixels inside the 80% safe circle', async () => {
    const maskableFiles: Array<[string, number]> = [
      [path.join(PUBLIC_DIR, 'icons', 'icon-192-maskable.png'), 192],
      [path.join(PUBLIC_DIR, 'icons', 'icon-512-maskable.png'), 512],
    ];

    for (const [filePath, size] of maskableFiles) {
      const bytes = readFileSync(filePath);
      // PNG IHDR colorType byte (offset 25) === 2 guarantees 8-bit truecolor RGB with zero alpha channel.
      expect(bytes[25], `Expected opaque RGB colorType=2 on ${filePath}`).toBe(2);

      const raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      expect(raw.info.width).toBe(size);
      expect(raw.info.height).toBe(size);

      // 4 corners must be exact opaque #243d52.
      for (const [x, y] of [
        [0, 0],
        [size - 1, 0],
        [0, size - 1],
        [size - 1, size - 1],
      ] as const) {
        expect(pixelAt(raw, x, y), `Corner (${x},${y}) on ${filePath}`).toEqual(BRAND_BG_RGBA);
      }

      // Pixel-level 80% safe-zone proof: every pixel outside radius 0.40 * size must be pure #243d52.
      const center = size / 2;
      const safeRadiusSq = (0.4 * size) ** 2;
      let bleedPixels = 0;
      let emblemPixels = 0;

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = x + 0.5 - center;
          const dy = y + 0.5 - center;
          const distSq = dx * dx + dy * dy;
          const px = pixelAt(raw, x, y);
          const isBg =
            px[0] === BRAND_BG_RGBA[0] &&
            px[1] === BRAND_BG_RGBA[1] &&
            px[2] === BRAND_BG_RGBA[2] &&
            px[3] === BRAND_BG_RGBA[3];

          if (distSq > safeRadiusSq) {
            if (!isBg) bleedPixels++;
          } else if (!isBg) {
            emblemPixels++;
          }
        }
      }

      expect(bleedPixels, `Emblem bleed outside 80% safe circle in ${filePath}`).toBe(0);
      expect(emblemPixels, `Expected non-blank emblem artwork inside safe zone in ${filePath}`).toBeGreaterThan(
        Math.floor(size * size * 0.05),
      );
    }

    // Verify apple-icon.png remains opaque RGB #243d52 at 180x180.
    const appleBytes = readFileSync(path.join(APP_DIR, 'apple-icon.png'));
    expect(appleBytes[25]).toBe(2);
    const appleRaw = await sharp(appleBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(pixelAt(appleRaw, 0, 0)).toEqual(BRAND_BG_RGBA);
    expect(pixelAt(appleRaw, 179, 179)).toEqual(BRAND_BG_RGBA);
  });

  it('preserves favicon.ico with valid 16/32/48px embedded PNG images', () => {
    const icoPath = path.join(APP_DIR, 'favicon.ico');
    const bytes = readFileSync(icoPath);

    expect(bytes.readUInt16LE(0)).toBe(0);
    expect(bytes.readUInt16LE(2)).toBe(1);
    expect(bytes.readUInt16LE(4)).toBe(3);

    const expectedSizes = [16, 32, 48];
    for (let i = 0; i < expectedSizes.length; i++) {
      const entry = 6 + i * 16;
      const w = bytes[entry];
      const h = bytes[entry + 1];
      const sizeInBytes = bytes.readUInt32LE(entry + 8);
      const imageOffset = bytes.readUInt32LE(entry + 12);

      expect(w).toBe(expectedSizes[i]);
      expect(h).toBe(expectedSizes[i]);

      const png = bytes.subarray(imageOffset, imageOffset + sizeInBytes);
      expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      expect(png.readUInt32BE(16)).toBe(expectedSizes[i]);
      expect(png.readUInt32BE(20)).toBe(expectedSizes[i]);
    }
  });
});
