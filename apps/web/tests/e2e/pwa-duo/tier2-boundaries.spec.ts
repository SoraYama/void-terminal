import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  DEFAULT_BSC_ADDRESS,
  DESKTOP_VIEWPORT,
  DUO_VIEWPORTS,
  IPHONE_13,
  MASKABLE_BG_RGB,
  REPO_ROOT,
  SLAB_LANDSCAPE,
  THEME_COLORS,
  buildLongConversation,
  chooseSelect,
  configureByokKey,
  dispatchInstallPrompt,
  emulateNativePosture,
  emulateStaleScreen,
  emulateStandalone,
  emulateVirtualKeyboard,
  expectNoHorizontalOverflow,
  expectNoInteractiveButtonsInCrease,
  expectSinglePaneDialog,
  findClearCacheButton,
  findInstallActionButton,
  findIosA2hsTrigger,
  findOfflineBanner,
  findUpdateActionButton,
  flushAnimationFrames,
  flushMapCanvasFrames,
  getActiveThemeColor,
  getAllCachedEntries,
  getInstallPromptCalls,
  guardPwaDuoSuite,
  hostedBaseUrl,
  installAllModuleMocks,
  installControllableSseStream,
  listConversationIdsInIdb,
  navigateModule,
  openDesktopContext,
  openHostedContext,
  openIosDuoContext,
  openSettings,
  openSwUpdateContext,
  parsePngIhdr,
  sampleImageCorners,
  seedConversationInIdb,
  selectPostureInUi,
  selfHostedBaseUrl,
  setNativePosture,
  setThemeViaSettings,
  setVirtualKeyboard,
  triggerRscFlightProbe,
  waitForControlledSw,
  waitForSwWaiting,
} from './_helpers';

guardPwaDuoSuite();

interface ManifestIcon {
  src: string;
  sizes?: string;
  type?: string;
  purpose?: string;
}

interface ManifestShape {
  id?: string;
  scope?: string;
  start_url?: string;
  orientation?: string;
  icons?: ManifestIcon[];
  shortcuts?: Array<{ name?: string; url?: string }>;
}

// ============================================================================
// Area A — Manifest, Icons & Headers Boundaries (5 tests)
// ============================================================================

test.describe('Tier 2 · Area A: Manifest, Icons & Headers Boundaries', () => {
  test('T2-A1: PNG binary IHDR exact pixel dimensions and strict separate any vs maskable purposes', async ({
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const manifestRes = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as ManifestShape;
    const icons = manifest.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(4);

    // Must NEVER conflate "any maskable" into a single icon entry.
    for (const icon of icons) {
      const purpose = (icon.purpose ?? 'any').toLowerCase();
      expect(
        purpose.includes('any') && purpose.includes('maskable'),
        `Icon ${icon.src} must not combine "any" and "maskable" in one purpose string`,
      ).toBe(false);
    }

    const findIcon = (size: string, purpose: 'any' | 'maskable'): ManifestIcon => {
      const match = icons.find(
        (i) =>
          (i.sizes ?? '').split(/\s+/).includes(size) &&
          (i.purpose ?? 'any').trim().toLowerCase() === purpose,
      );
      expect(match, `Missing ${size} ${purpose} icon in manifest`).toBeDefined();
      return match!;
    };

    const targets: Array<{ url: string; width: number; height: number; label: string }> = [
      { url: findIcon('192x192', 'any').src, width: 192, height: 192, label: '192 any' },
      { url: findIcon('512x512', 'any').src, width: 512, height: 512, label: '512 any' },
      { url: findIcon('192x192', 'maskable').src, width: 192, height: 192, label: '192 maskable' },
      { url: findIcon('512x512', 'maskable').src, width: 512, height: 512, label: '512 maskable' },
      { url: '/apple-icon.png', width: 180, height: 180, label: 'apple-icon 180' },
    ];

    for (const t of targets) {
      const res = await request.get(new URL(t.url, baseURL).toString());
      expect(res.status(), `${t.label} HTTP 200`).toBe(200);
      const ihdr = parsePngIhdr(await res.body());
      expect(ihdr.width, `${t.label} width`).toBe(t.width);
      expect(ihdr.height, `${t.label} height`).toBe(t.height);
    }
  });

  test('T2-A2: Manifest scope & distinct icon/shortcut routes, browser shortcut render, F3 format-detection/apple-touch-icon & F4 SW script-src CSP', async ({
    page,
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const res = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(res.status()).toBe(200);
    const manifest = (await res.json()) as ManifestShape;

    // 1. Manifest scope must strictly cover root '/'
    expect(manifest.scope, 'Manifest scope must be "/"').toBe('/');

    // 2. Distinct any vs maskable icon src URLs (zero duplicate/shared file paths)
    const icons = manifest.icons ?? [];
    const allIconSrcs = icons.map((i) => i.src);
    expect(
      new Set(allIconSrcs).size,
      `Every manifest icon entry must reference a unique file path; got ${JSON.stringify(allIconSrcs)}`,
    ).toBe(allIconSrcs.length);
    const anySrcs = icons
      .filter((i) => (i.purpose ?? 'any').trim().toLowerCase() === 'any')
      .map((i) => i.src);
    const maskableSrcSet = new Set(
      icons
        .filter((i) => (i.purpose ?? '').trim().toLowerCase() === 'maskable')
        .map((i) => i.src),
    );
    expect(anySrcs.length).toBeGreaterThanOrEqual(2);
    expect(maskableSrcSet.size).toBeGreaterThanOrEqual(2);
    expect(
      anySrcs.filter((s) => maskableSrcSet.has(s)),
      'any and maskable icons must never share identical src paths',
    ).toEqual([]);

    // 3. All >= 4 shortcuts resolve to distinct non-colliding targets and render cleanly
    //    in a real browser with zero redirect loops, zero pageerror, AND F3 metadata on every route.
    const shortcuts = manifest.shortcuts ?? [];
    expect(shortcuts.length).toBeGreaterThanOrEqual(4);
    const shortcutTargets = shortcuts.map((sc) => {
      const u = new URL(sc.url!, baseURL);
      return `${u.pathname}${u.search}`;
    });
    expect(
      new Set(shortcutTargets).size,
      `Shortcut URLs must map to distinct non-colliding targets; got ${JSON.stringify(shortcutTargets)}`,
    ).toBe(shortcuts.length);

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await installAllModuleMocks(page);

    for (const sc of shortcuts) {
      const target = new URL(sc.url!, baseURL);
      const navRes = await page.goto(target.toString());
      expect(navRes, `Shortcut ${sc.url} must return a document response`).not.toBeNull();
      expect(navRes!.status(), `Shortcut ${sc.url} browser navigation HTTP 200`).toBe(200);
      expect(
        navRes!.request().redirectedFrom(),
        `Shortcut ${sc.url} must resolve directly without redirect loops`,
      ).toBeNull();
      expect(new URL(page.url()).pathname).toBe(target.pathname);
      await expect(page.getByRole('main')).toBeVisible();

      // 4. F3 format-detection (telephone=no) and <link rel="apple-touch-icon"> across every shortcut route
      const headMeta = await page.evaluate(() => {
        const formatDetection =
          document.querySelector('meta[name="format-detection"]')?.getAttribute('content') ?? '';
        const appleTouchHref =
          document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') ?? '';
        return { formatDetection, appleTouchHref };
      });
      expect(
        headMeta.formatDetection,
        `${target.pathname} must declare <meta name="format-detection" content="telephone=no">`,
      ).toMatch(/telephone\s*=\s*no/i);
      expect(
        headMeta.appleTouchHref,
        `${target.pathname} must declare <link rel="apple-touch-icon">`,
      ).toMatch(/apple-icon/i);
    }
    expect(pageErrors).toEqual([]);

    // 5. F4 /sw.js strict script-src 'self' CSP directive (and negative check against unsafe-eval/unsafe-inline)
    const swRes = await request.get(`${baseURL}/sw.js`);
    expect(swRes.status()).toBe(200);
    const swCsp = (swRes.headers()['content-security-policy'] ?? '').toLowerCase();
    expect(swCsp, "/sw.js CSP must enforce script-src 'self'").toContain("script-src 'self'");
    expect(swCsp).not.toContain('unsafe-eval');
    expect(swCsp).not.toContain('unsafe-inline');
  });

  test('T2-A3: /sw.js header strictness boundary (zero immutable/max-age caching, CSP & coexistence)', async ({
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const swRes = await request.get(`${baseURL}/sw.js`);
    expect(swRes.status()).toBe(200);

    const cc = (swRes.headers()['cache-control'] ?? '').toLowerCase();
    expect(cc).toContain('no-cache');
    expect(cc).toContain('no-store');
    expect(cc).toContain('must-revalidate');
    expect(cc).not.toContain('immutable');
    expect(cc).not.toMatch(/max-age\s*=\s*[1-9]/);

    expect(swRes.headers()['service-worker-allowed']).toBe('/');
    expect((swRes.headers()['content-security-policy'] ?? '').toLowerCase()).toContain(
      "default-src 'self'",
    );

    for (const route of ['/', '/museum']) {
      const pageRes = await request.get(`${baseURL}${route}`);
      expect(pageRes.status()).toBe(200);
      expect((pageRes.headers()['x-content-type-options'] ?? '').toLowerCase()).toBe('nosniff');
    }
  });

  test('T2-A4: Viewport accessibility scaling (viewport-fit=cover, maximum-scale>=5) & tree-order theme-color convergence', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await installAllModuleMocks(page, { theme: 'light' });
    await page.goto('/');

    const viewportContent = await page.evaluate(
      () => document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
    );
    expect(viewportContent, 'viewport meta must include viewport-fit=cover').toMatch(
      /viewport-fit\s*=\s*cover/i,
    );
    expect(viewportContent).not.toMatch(/user-scalable\s*=\s*(no|0)/i);
    const maxScaleMatch = viewportContent.match(/maximum-scale\s*=\s*([0-9.]+)/i);
    expect(maxScaleMatch, 'F3 viewport meta must specify maximum-scale >= 5').not.toBeNull();
    expect(parseFloat(maxScaleMatch![1]!)).toBeGreaterThanOrEqual(5);

    // Rapid light -> dark -> light -> dark toggles via Settings must converge cleanly
    // under HTML Living Standard DOM tree-order first-match semantics (while OS prefers light!).
    await setThemeViaSettings(page, 'dark');
    await setThemeViaSettings(page, 'light');
    await setThemeViaSettings(page, 'dark');

    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.dark);

    const inspection = await getActiveThemeColor(page);
    expect(
      inspection.active,
      `First matching <meta name="theme-color"> in DOM tree order must equal ${THEME_COLORS.dark}; all=${JSON.stringify(inspection.all)}`,
    ).toBe(THEME_COLORS.dark);
  });

  test('T2-A5: Maskable icons fill all 4 corners with opaque #243d52 safe-zone background', async ({
    page,
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const manifestRes = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as ManifestShape;
    const maskableIcons = (manifest.icons ?? []).filter(
      (i) => (i.purpose ?? '').trim().toLowerCase() === 'maskable',
    );
    expect(maskableIcons.length).toBeGreaterThanOrEqual(2);

    await installAllModuleMocks(page);
    await page.goto('/');

    for (const icon of maskableIcons) {
      const sample = await sampleImageCorners(page, icon.src);
      expect(sample.width).toBeGreaterThanOrEqual(192);
      expect(sample.height).toBeGreaterThanOrEqual(192);
      for (const px of sample.corners) {
        expect(px.a, `${icon.src} corner (${px.x},${px.y}) must be fully opaque`).toBe(255);
        expect(Math.abs(px.r - MASKABLE_BG_RGB.r), `${icon.src} R channel`).toBeLessThanOrEqual(6);
        expect(Math.abs(px.g - MASKABLE_BG_RGB.g), `${icon.src} G channel`).toBeLessThanOrEqual(6);
        expect(Math.abs(px.b - MASKABLE_BG_RGB.b), `${icon.src} B channel`).toBeLessThanOrEqual(6);
      }
    }
  });
});

// ============================================================================
// Area B — SW Bypass, Caching, Offline & Update Boundaries (7 tests)
// ============================================================================

test.describe('Tier 2 · Area B: SW Bypass, Caching, Offline & Update Boundaries', () => {
  test('T2-B1: First-time SW install MUST NOT trigger reload loop', async ({ page }) => {
    await installAllModuleMocks(page);
    let documentLoads = 0;
    page.on('domcontentloaded', () => {
      documentLoads += 1;
    });

    await page.goto('/');
    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__vtInitialVisitToken = 'first-visit';
    });

    // Wait for SW ready + observe window after activation to prove zero automatic reload occurs.
    const result = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 1_500));
      return {
        state: reg.active?.state ?? null,
        navEntries: performance.getEntriesByType('navigation').length,
        token: (window as unknown as Record<string, unknown>).__vtInitialVisitToken,
      };
    });

    expect(result.state).toBe('activated');
    expect(result.token).toBe('first-visit');
    expect(result.navEntries).toBe(1);
    expect(documentLoads).toBe(1);
  });

  test('T2-B2: Zero sensitive/API/QR/SW/Manifest caching invariant across hosted (:3103) and self-hosted (:3102)', async ({
    browser,
    page,
  }, testInfo) => {
    const assertZeroForbiddenCachedUrls = (urls: string[], label: string) => {
      const forbidden = urls.filter((u) => {
        const pathname = new URL(u).pathname;
        return (
          pathname.startsWith('/api/') ||
          pathname.startsWith('/support/') ||
          pathname === '/sw.js' ||
          pathname === '/manifest.webmanifest'
        );
      });
      expect(forbidden, `Forbidden cached URLs in ${label}`).toEqual([]);
    };

    // 1. Hosted server (:3103) — live /api/support/bsc-qr MUST return HTTP 200 image/png and NEVER be cached.
    const hostedCtx = await openHostedContext(browser, hostedBaseUrl(testInfo));
    try {
      const hostedPage = await hostedCtx.newPage();
      await installAllModuleMocks(hostedPage, {
        mode: 'hosted',
        interceptBscQr: false,
      });
      await hostedPage.goto('/');
      await waitForControlledSw(hostedPage);

      const qrResult = await hostedPage.evaluate(async (addr) => {
        const qrRes = await fetch(`/api/support/bsc-qr?address=${encodeURIComponent(addr)}`);
        const qrBuf = await qrRes.arrayBuffer();
        await fetch('/api/account');
        await fetch('/api/auth/send-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'alice@example.test', signals: { browser: 'e2e' } }),
        });
        await fetch('/api/status');
        await fetch('/sw.js');
        await fetch('/manifest.webmanifest');
        return {
          status: qrRes.status,
          contentType: qrRes.headers.get('content-type') ?? '',
          byteLength: qrBuf.byteLength,
        };
      }, DEFAULT_BSC_ADDRESS);

      expect(qrResult.status, 'Hosted /api/support/bsc-qr must return HTTP 200').toBe(200);
      expect(qrResult.contentType).toContain('image/png');
      expect(qrResult.byteLength).toBeGreaterThan(100);

      const hostedCached = await getAllCachedEntries(hostedPage);
      assertZeroForbiddenCachedUrls(hostedCached.allUrls, 'hosted (:3103)');
    } finally {
      await hostedCtx.close();
    }

    // 2. Self-hosted server (:3102) — /api/chat POST, /api/status, voice WAV, /sw.js, /manifest.webmanifest
    await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    await page.evaluate(async () => {
      await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-model-api-key': 'never-cache-key' },
        body: JSON.stringify({
          mode: 'byok',
          messages: [{ role: 'user', content: 'probe' }],
          language: 'zh-CN',
          depth: 'standard',
        }),
      });
      await fetch('/api/status');
      await fetch('/api/characters/avatar%3A10000002/voices/3100?audioLanguage=zh-CN');
      await fetch('/sw.js');
      await fetch('/manifest.webmanifest');
    });

    const selfHostedCached = await getAllCachedEntries(page);
    assertZeroForbiddenCachedUrls(selfHostedCached.allUrls, 'self-hosted (:3102)');
  });

  test('T2-B3: RSC client soft-navigation across all 4 routes under active SW never hangs or caches ?_rsc=', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');
    await waitForControlledSw(page);

    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__vtSoftNavMarker = 'alive';
    });

    await navigateModule(page, 'museum');
    await expect(page.locator('.museum-workspace')).toBeVisible();

    await navigateModule(page, 'characters');
    await expect(page.locator('.character-workspace')).toBeVisible();

    await navigateModule(page, 'map');
    await expect(page.locator('[data-map-workspace]')).toBeVisible();

    await navigateModule(page, 'home');
    await expect(page.locator('#question')).toBeVisible();

    const softNavMarker = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__vtSoftNavMarker,
    );
    expect(softNavMarker, 'Soft RSC navigation must not fall back to hard reload').toBe('alive');

    // Issue genuine same-origin Next.js App Router RSC/Flight probes through controlling SW
    // (since Terminal module switching uses history.pushState and does not emit ?_rsc= requests).
    for (const routePath of ['/museum', '/characters', '/map']) {
      const probe = await triggerRscFlightProbe(page, routePath);
      expect(probe.ok, `RSC/Flight probe ${probe.url} must succeed`).toBe(true);
    }

    const { allUrls } = await getAllCachedEntries(page);
    const rscLeaks = allUrls.filter((u) => {
      const parsed = new URL(u);
      return (
        parsed.searchParams.has('_rsc') ||
        parsed.pathname === '/museum' ||
        parsed.pathname === '/characters' ||
        parsed.pathname === '/map'
      );
    });
    expect(rscLeaks, 'RSC/Flight probes and force-dynamic routes must NEVER enter CacheStorage').toEqual(
      [],
    );
  });

  test('T2-B4: Anti-precache-bloat boundary — <20 precached URLs and ZERO archive .woff2 fonts precached on install', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const active = reg.active;
      if (active && active.state !== 'activated' && active.state !== 'redundant') {
        await new Promise<void>((resolve) => {
          const onStateChange = () => {
            if (active.state === 'activated' || active.state === 'redundant') {
              active.removeEventListener('statechange', onStateChange);
              resolve();
            }
          };
          active.addEventListener('statechange', onStateChange);
          if (active.state === 'activated' || active.state === 'redundant') {
            active.removeEventListener('statechange', onStateChange);
            resolve();
          }
        });
      }
    });

    const { buckets } = await getAllCachedEntries(page);
    const vtBuckets = buckets.filter((b) => b.cacheName.startsWith('vt-'));
    const precacheBuckets = vtBuckets.filter(
      (b) => b.cacheName.startsWith('vt-shell') || b.cacheName.startsWith('vt-static'),
    );
    const precacheUrls = precacheBuckets.flatMap((b) => b.urls);
    const allVtUrls = vtBuckets.flatMap((b) => b.urls);

    const isArchiveWoff2 = (u: string) =>
      /\/assets\/fonts\/archive\/.*\.woff2$/i.test(new URL(u).pathname);

    // 1. Install precache buckets (vt-shell-* + vt-static-*): minimal shell (<20 URLs) and ZERO archive .woff2 fonts.
    expect(precacheUrls.length, 'Install precache buckets must not be empty').toBeGreaterThan(0);
    expect(
      precacheUrls.length,
      `Install precache buckets must stay < 20 URLs; got ${precacheUrls.length}`,
    ).toBeLessThan(20);
    const precachedArchiveFonts = precacheUrls.filter(isArchiveWoff2);
    expect(
      precachedArchiveFonts,
      'Install precache buckets must NEVER contain /assets/fonts/archive/*.woff2 fonts',
    ).toEqual([]);

    // 2. All vt-* buckets (including lazy runtime SWR vt-assets-*): never bulk-precaches the 101 archive fonts.
    const allCachedArchiveFonts = allVtUrls.filter(isArchiveWoff2);
    expect(
      allCachedArchiveFonts.length,
      `All vt-* caches must never bulk-cache the 101 archive fonts; got ${allCachedArchiveFonts.length}`,
    ).toBeLessThan(25);
  });

  test('T2-B5: Offline cold-start renders /offline fallback while existing tab preserves IDB history & blocks send without losing draft', async ({
    context,
    page,
  }) => {
    const mocks = await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    await seedConversationInIdb(
      page,
      'void-terminal',
      buildLongConversation('offline-idb-conv', '离线历史记录可读验证'),
    );
    await page.reload();
    await configureByokKey(page, 'offline-guard-key');
    await page.locator('#question').fill('地铁断网草稿必须完整保留');

    try {
      mocks.setOffline(true);
      await context.setOffline(true);

      await expect(findOfflineBanner(page)).toBeVisible();

      // Attempt sending while offline: must NOT clear draft or hit completed chat.
      const sendBtn = page.getByRole('button', { name: /^(发送|Send)$/ });
      await expect(sendBtn, 'Send button must remain visible while offline').toBeVisible();
      if (await sendBtn.isEnabled()) {
        await sendBtn.click();
      }
      await expect(page.locator('#question')).toHaveValue('地铁断网草稿必须完整保留');
      expect(mocks.counts.chat).toBe(0);

      // Existing IndexedDB conversation remains readable offline.
      const menuBtn = page.getByRole('button', { name: 'Menu', exact: true });
      if (await menuBtn.isVisible().catch(() => false)) {
        await menuBtn.click();
      }
      await page.getByRole('button', { name: '离线历史记录可读验证', exact: true }).click();
      await expect(page.locator('.markdown')).toContainText('旅途的第 1 幕');

      // Cold-start navigation in a fresh tab hits precached /offline fallback (NOT chrome-error://).
      const coldPage = await context.newPage();
      try {
        await coldPage.goto('/museum', { waitUntil: 'domcontentloaded' });
        expect(coldPage.url()).not.toContain('chrome-error://');
        await expect(coldPage.locator('body')).toContainText(/离线|网络|offline/i);
        await expect(
          coldPage
            .getByRole('button', {
              name: /重试|重新加载|重新连接|刷新|retry|reload|reconnect|try again/i,
            })
            .first(),
        ).toBeVisible();
      } finally {
        await coldPage.close();
      }
    } finally {
      mocks.setOffline(false);
      await context.setOffline(false);
    }
  });

  test('T2-B6: SW update deferred/warned while SSE stream is busy and while BYOK key + unsent draft are active', async ({
    browser,
  }, testInfo) => {
    const swSession = await openSwUpdateContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const { page } = swSession;
      const sse = await installControllableSseStream(page, {
        initialText: '流式考据起始段落正在传输中…\n\n',
      });
      await installAllModuleMocks(page, { enableChatRoute: false });

      await page.goto('/');
      await waitForControlledSw(page);
      await configureByokKey(page, 'sw-defer-byok-key');

      await page.evaluate(() => {
        (window as unknown as Record<string, unknown>).__vtDeferMarker = 'session-intact';
      });

      // Case 1: Active SSE stream (busy === true)
      await page.locator('#question').fill('测试流式传输中不自动刷新');
      await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
      await sse.waitForStreamStart();
      await expect(page.locator('.markdown')).toContainText('流式考据起始段落正在传输中');

      swSession.setVersion('e2e-v2-deferred');
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      await waitForSwWaiting(page);
      expect(
        await sse.isActive(),
        'SSE stream must still be open and active when staged v2 SW enters waiting state',
      ).toBe(true);

      // Push additional SSE chunk while v2 SW waits: stream must NOT be interrupted or reloaded.
      await sse.pushDelta('第二段流式内容安全抵达！\n\n');
      await expect(page.locator('.markdown')).toContainText('第二段流式内容安全抵达');
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtDeferMarker),
      ).toBe('session-intact');

      await sse.finish();

      // Case 2: BYOK apiKey + unsent draft active -> update prompt remains non-disruptive without wiping draft.
      await page.locator('#question').fill('未发送草稿不得被自动更新清空');
      await expect(findUpdateActionButton(page)).toBeVisible();
      await expect(page.locator('#question')).toHaveValue('未发送草稿不得被自动更新清空');
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtDeferMarker),
      ).toBe('session-intact');
    } finally {
      await swSession.close();
    }
  });

  test('T2-B7: Settings Clear Offline Cache removes only vt-* caches while preserving unrelated caches and IndexedDB', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    await seedConversationInIdb(
      page,
      'void-terminal',
      buildLongConversation('keep-idb-after-clear', '清理缓存后保留对话'),
    );
    await page.evaluate(async () => {
      const c = await caches.open('unrelated-origin-cache');
      await c.put(new Request('/unrelated-probe'), new Response('keep-me'));
    });

    const dialog = await openSettings(page);
    await findClearCacheButton(dialog).click();

    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        return buckets
          .filter((b) => b.cacheName.startsWith('vt-'))
          .reduce((acc, b) => acc + b.urls.length, 0);
      })
      .toBe(0);

    const { buckets } = await getAllCachedEntries(page);
    const unrelated = buckets.find((b) => b.cacheName === 'unrelated-origin-cache');
    expect(unrelated).toBeDefined();
    expect(unrelated!.urls.some((u) => new URL(u).pathname === '/unrelated-probe')).toBe(true);

    const idbIds = await listConversationIdsInIdb(page, 'void-terminal');
    expect(idbIds).toContain('keep-idb-after-clear');
  });
});

// ============================================================================
// Area C — Install UX, Standalone & Connectivity Boundaries (5 tests)
// ============================================================================

test.describe('Tier 2 · Area C: Install UX, Standalone & Connectivity Boundaries', () => {
  test('T2-C1: Standalone mode suppresses ALL install and iOS A2HS banners even with iOS UA and beforeinstallprompt', async ({
    browser,
  }, testInfo) => {
    const ctx = await openIosDuoContext(browser, selfHostedBaseUrl(testInfo), {
      viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_PWA,
    });
    try {
      const page = await ctx.newPage();
      await emulateStandalone(page);
      await installAllModuleMocks(page);
      await page.goto('/');

      await expect(page.locator('html')).toHaveAttribute('data-standalone', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
      await dispatchInstallPrompt(page, 'accepted');
      await flushAnimationFrames(page);

      await expect(findInstallActionButton(page)).toBeHidden();
      await expect(findIosA2hsTrigger(page)).toBeHidden();
    } finally {
      await ctx.close();
    }
  });

  test('T2-C2: Install banner dismissal persists across reload while Settings still exposes manual install entry', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);

    await dispatchInstallPrompt(page, 'accepted');
    const installBtn = findInstallActionButton(page);
    await expect(installBtn).toBeVisible();

    // Locate the dismiss button inside the same banner/container as the install CTA.
    const bannerContainer = installBtn.locator(
      'xpath=ancestor::*[self::aside or self::section or @role="region" or @role="status" or @role="complementary" or @data-install-banner][1]',
    );
    const dismissBtn = (
      (await bannerContainer.count()) > 0 ? bannerContainer : installBtn.locator('..')
    )
      .getByRole('button', { name: /稍后|暂不|忽略|关闭|不再提示|later|dismiss|not now|close/i })
      .first();
    await expect(dismissBtn).toBeVisible();
    await dismissBtn.click();
    await expect(installBtn).toBeHidden();

    // After reload + new beforeinstallprompt, banner remains suppressed while Settings still offers install.
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
    await dispatchInstallPrompt(page, 'accepted');
    await flushAnimationFrames(page);
    await expect(findInstallActionButton(page)).toBeHidden();

    const dialog = await openSettings(page);
    await expect(
      dialog
        .getByRole('button', {
          name: /安装应用|安装到主屏幕|安装虚空终端|立即安装|install app|install pwa/i,
        })
        .first(),
    ).toBeVisible();
  });

  test('T2-C3: Chromium beforeinstallprompt dismissal settles cleanly with zero errors or stuck state', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page);
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);

    await dispatchInstallPrompt(page, 'dismissed');
    const installBtn = findInstallActionButton(page);
    await expect(installBtn).toBeVisible();
    await installBtn.click();

    await expect.poll(() => getInstallPromptCalls(page)).toBe(1);
    await expect(page.locator('#question')).toBeEditable();
    expect(pageErrors).toEqual([]);
  });

  test('T2-C4: Platform matrix negatives — frozen iOS Duo UA shows A2HS guide (not Chromium CTA) & desktop without prompt hides banner', async ({
    browser,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);

    // 1. Frozen iOS Duo Safari UA (iPhone OS 18_7 + Version/27.1)
    const iosCtx = await openIosDuoContext(browser, baseURL);
    try {
      const iosPage = await iosCtx.newPage();
      const iosErrors: string[] = [];
      iosPage.on('pageerror', (err) => iosErrors.push(err.message));

      await installAllModuleMocks(iosPage);
      await iosPage.goto('/');
      await expect(iosPage.getByRole('main')).toBeVisible();
      await expect(iosPage.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
      await flushAnimationFrames(iosPage);

      // Frozen iOS Duo Safari UA must NOT show Chromium install CTA, and MUST expose A2HS guide.
      await expect(findInstallActionButton(iosPage)).toBeHidden();
      const hasInlineA2hs = await findIosA2hsTrigger(iosPage).isVisible().catch(() => false);
      if (!hasInlineA2hs) {
        const dialog = await openSettings(iosPage);
        await expect(findIosA2hsTrigger(iosPage, dialog)).toBeVisible();
      }
      expect(iosErrors).toEqual([]);
    } finally {
      await iosCtx.close();
    }

    // 2. Desktop non-touch without beforeinstallprompt hides install banner cleanly
    const desktopCtx = await openDesktopContext(browser, baseURL);
    try {
      const desktopPage = await desktopCtx.newPage();
      const desktopErrors: string[] = [];
      desktopPage.on('pageerror', (err) => desktopErrors.push(err.message));

      await installAllModuleMocks(desktopPage);
      await desktopPage.goto('/');
      await expect(desktopPage.getByRole('main')).toBeVisible();
      await expect(desktopPage.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
      await flushAnimationFrames(desktopPage);
      await expect(findInstallActionButton(desktopPage)).toBeHidden();
      expect(desktopErrors).toEqual([]);
    } finally {
      await desktopCtx.close();
    }
  });

  test('T2-C5: Rapid offline -> online -> offline -> online flap settles cleanly to online', async ({
    context,
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const mocks = await installAllModuleMocks(page);
    await page.goto('/');
    await expect.poll(() => mocks.counts.status).toBeGreaterThanOrEqual(1);

    try {
      const statusBeforeFlap = mocks.counts.status;
      for (const state of [true, false, true, false]) {
        mocks.setOffline(state);
        await context.setOffline(state);
      }
      await expect(findOfflineBanner(page)).toBeHidden();
      await expect.poll(() => mocks.counts.status).toBeGreaterThan(statusBeforeFlap);
      expect(pageErrors).toEqual([]);
    } finally {
      mocks.setOffline(false);
      await context.setOffline(false);
    }
  });
});

// ============================================================================
// Area D — Posture Engine, Viewports, Keyboard & Switcher Boundaries (7 tests)
// ============================================================================

test.describe('Tier 2 · Area D: Posture Engine, Viewports, Keyboard & Switcher Boundaries', () => {
  test('T2-D1: All 9 verified iPhone Duo viewports + Slab Phone Negative (932x400 never dual-pane)', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');

    const duoCases = [
      { vp: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI, expected: 'compact-portrait' },
      { vp: DUO_VIEWPORTS.SPLIT_VIEW_SAFARI, expected: 'compact-portrait' },
      { vp: DUO_VIEWPORTS.OUTER_PORTRAIT_PWA, expected: 'compact-portrait' },
      { vp: DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI, expected: 'compact-landscape' },
      { vp: DUO_VIEWPORTS.OUTER_LANDSCAPE_PWA, expected: 'compact-landscape' },
      { vp: DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI, expected: 'inner-portrait' },
      { vp: DUO_VIEWPORTS.INNER_PORTRAIT_PWA, expected: 'inner-portrait' },
      { vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI, expected: 'inner-landscape' },
      { vp: DUO_VIEWPORTS.INNER_LANDSCAPE_PWA, expected: 'inner-landscape' },
    ] as const;

    for (const c of duoCases) {
      await page.setViewportSize(c.vp);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', c.expected);
      await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
    }

    // Negative: landscape slab phone (932x400, touch) MUST be compact-landscape, NEVER dual-pane!
    await page.setViewportSize(SLAB_LANDSCAPE);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');

    // Slab phone Chat SourceDrawer MUST remain modal Dialog (NOT docked complementary pane).
    await configureByokKey(page);
    await page.locator('#question').fill('直板横屏不启用双栏抽屉');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');
    const cite = page.locator('.inline-citation').first();
    if (await cite.isVisible().catch(() => false)) {
      await cite.click();
    } else {
      await page.locator('details.citations summary').click();
      await page.locator('[data-source-trigger]').first().click();
    }
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Slab phone Museum MUST open modal Dialog (NOT <aside role="complementary">).
    await page.goto('/museum');
    await expect(page.getByRole('complementary', { name: /^(道具详情|Item details)$/ })).toHaveCount(
      0,
    );
    await page.locator('[data-item-id="weapon:13501"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('T2-D2: Non-touch desktop (1440x900) classifies as desktop and narrow desktop (382x580) avoids overflow', async ({
    browser,
  }, testInfo) => {
    const ctx = await openDesktopContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const page = await ctx.newPage();
      await installAllModuleMocks(page);
      await page.goto('/');

      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'desktop');
      await expectNoHorizontalOverflow(page, 'desktop 1440x900');

      await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
      await expectNoHorizontalOverflow(page, 'narrow desktop 382x580');
      await expect(page.locator('#question')).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test('T2-D3: Stale window.screen.width (466x678) does NOT misclassify unfolded 951x585 viewport', async ({
    page,
  }) => {
    await emulateStaleScreen(page, 466, 678);
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    const dims = await page.evaluate(() => ({
      screenWidth: window.screen.width,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(dims.screenWidth).toBe(466);
    expect(dims.innerWidth).toBe(951);
    expect(dims.innerHeight).toBe(585);

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
  });

  test('T2-D4: Rapid resize thrash preserves unsent draft with zero pageerror and zero overflow', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    await page.locator('#question').fill('高频折展抖动草稿保护');

    for (const vp of [
      DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
      DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI,
      DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI,
      DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
      DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
    ]) {
      await page.setViewportSize(vp);
    }

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('#question')).toHaveValue('高频折展抖动草稿保护');
    await expectNoHorizontalOverflow(page, 'post-thrash 951x585');
    expect(pageErrors).toEqual([]);
  });

  test('T2-D5: ?duoPosture= session isolation never clobbers localStorage and invalid values safely fall back', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);

    await page.goto('/?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    // Navigating to clean '/' must revert to heuristic without having overwritten localStorage.
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');

    // Invalid ?duoPosture= value falls back gracefully with zero errors.
    await page.goto('/?duoPosture=invalid-xyz');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
    expect(pageErrors).toEqual([]);
  });

  test('T2-D6: visualViewport shrink (260px, split 190px) and negative overscroll bounce (-25px) clamp >= 0px', async ({
    page,
  }) => {
    await emulateVirtualKeyboard(page);
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    const readVk = () =>
      page.evaluate(() => ({
        inset: getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
        state: document.documentElement.getAttribute('data-keyboard'),
      }));

    await setVirtualKeyboard(page, 260);
    await expect.poll(readVk).toEqual({ inset: '260px', state: 'open' });

    await setVirtualKeyboard(page, 190);
    await expect.poll(readVk).toEqual({ inset: '190px', state: 'open' });

    // Negative overscroll bounce MUST clamp to 0px (NEVER negative) and report closed!
    await setVirtualKeyboard(page, -25);
    await expect.poll(readVk).toEqual({ inset: '0px', state: 'closed' });
  });

  test('T2-D7: 3-Tier precedence (manual > native > heuristic) and 180-deg continuous delegates to heuristic', async ({
    page,
  }) => {
    await emulateNativePosture(page, {
      type: 'folded',
      segments: [
        { left: 0, top: 0, width: 468, height: 585 },
        { left: 483, top: 0, width: 468, height: 585 },
      ],
    });
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    // Tier 1 native active
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    // Tier 3 manual overrides Tier 1 native
    await selectPostureInUi(page, 'tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    // Reset manual to auto -> Tier 1 native resumes
    await selectPostureInUi(page, 'auto');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    // 180° flat ('continuous' + 1 segment) delegates to Tier 2 heuristic
    await setNativePosture(page, 'continuous', [{ left: 0, top: 0, width: 951, height: 585 }]);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
  });
});

// ============================================================================
// Area E — Layout Geometry, Crease Avoidance, Thresholds & Ergonomics (7)
// ============================================================================

test.describe('Tier 2 · Area E: Layout Geometry, Crease Avoidance & Thresholds', () => {
  test('T2-E1: Zero horizontal overflow across 6 views x 5 Duo postures (30 matrix checks)', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await seedConversationInIdb(page, 'void-terminal', buildLongConversation());

    const postures = [
      { label: 'compact-portrait', vp: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI, query: '' },
      { label: 'compact-landscape', vp: DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI, query: '' },
      { label: 'inner-portrait', vp: DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI, query: '' },
      { label: 'inner-landscape', vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI, query: '' },
      { label: 'tabletop-folded', vp: DUO_VIEWPORTS.INNER_PORTRAIT_PWA, query: '?duoPosture=tabletop' },
    ] as const;

    for (const p of postures) {
      await page.setViewportSize(p.vp);

      // 1. Home
      await page.goto(`/${p.query}`);
      await expect(page.getByRole('main')).toBeVisible();
      await expectNoHorizontalOverflow(page, `${p.label} / Home`);

      // 2. Active Chat (open seeded history)
      const histBtn = page.getByRole('button', { name: '须弥典籍长对话记录', exact: true }).first();
      if (!(await histBtn.isVisible().catch(() => false))) {
        const menu = page.getByRole('button', { name: 'Menu', exact: true });
        if (await menu.isVisible().catch(() => false)) {
          await menu.click();
          await expect(page.locator('#mobile-navigation')).toBeVisible();
          await page
            .locator('#mobile-navigation')
            .getByRole('button', { name: '须弥典籍长对话记录', exact: true })
            .click();
          await expect(page.locator('#mobile-navigation')).toHaveCount(0);
        } else {
          const expand = page.getByRole('button', { name: /^(展开菜单|Expand menu)$/ }).first();
          if (await expand.isVisible().catch(() => false)) await expand.click();
          await histBtn.click();
        }
      } else {
        await histBtn.click();
      }
      await expect(page.locator('.chat-scroll')).toBeVisible();
      await expectNoHorizontalOverflow(page, `${p.label} / Active Chat`);

      // 3. Library view
      await navigateModule(page, 'library');
      await expect(page.locator('.document-card').first()).toBeVisible();
      await expectNoHorizontalOverflow(page, `${p.label} / Library`);

      // 4. Museum
      await page.goto(`/museum${p.query}`);
      await expect(page.locator('.museum-workspace')).toBeVisible();
      await expectNoHorizontalOverflow(page, `${p.label} / Museum`);

      // 5. Characters
      await page.goto(`/characters${p.query}`);
      await expect(page.locator('.character-workspace')).toBeVisible();
      await expectNoHorizontalOverflow(page, `${p.label} / Characters`);

      // 6. Map
      await page.goto(`/map${p.query}`);
      await flushMapCanvasFrames(page);
      await expectNoHorizontalOverflow(page, `${p.label} / Map`);
    }
  });

  test('T2-E2: Zero interactive buttons straddling center fold crease in Book and Tabletop modes', async ({
    page,
  }) => {
    await installAllModuleMocks(page);

    // ---- Book Pose (951x585, vertical crease strip x in [463, 488]) ----
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Home');

    // Book Settings Dialog
    const settingsDialog = await openSettings(page);
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Settings');
    await settingsDialog.getByRole('button', { name: /^(关闭|Close)$/ }).click();
    await expect(settingsDialog).toHaveCount(0);

    // Book Active Chat with docked SourceDrawer open
    await configureByokKey(page);
    await page.locator('#question').fill('书本模式折缝检测');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');
    const cite = page.locator('.inline-citation').first();
    if (await cite.isVisible().catch(() => false)) {
      await cite.click();
    } else {
      await page.locator('details.citations summary').click();
      await page.locator('[data-source-trigger]').first().click();
    }
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Chat + Drawer');

    // Book Library Reader
    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Library');

    // Book Museum
    await page.goto('/museum?duoPosture=book');
    await expect(page.locator('.museum-workspace')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Museum');

    // Book Characters (Ayaka detail)
    await page.goto('/characters?duoPosture=book');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail]')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Characters');

    // Book Map
    await page.goto('/map?duoPosture=book');
    await flushMapCanvasFrames(page);
    await expectNoInteractiveButtonsInCrease(page, 'vertical', 463, 488, 'Book / Map');

    // ---- Tabletop Flex Mode (669x951, horizontal crease strip y in [463.5, 487.5]) ----
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await page.goto('/?duoPosture=tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expectNoInteractiveButtonsInCrease(page, 'horizontal', 463.5, 487.5, 'Tabletop / Home');

    // Tabletop Active Chat (messages + citations above fold, composer deck below fold)
    await configureByokKey(page);
    await page.locator('#question').fill('书案悬停模式对话折缝检测');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.chat-scroll')).toBeVisible();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');
    await expectNoInteractiveButtonsInCrease(
      page,
      'horizontal',
      463.5,
      487.5,
      'Tabletop / Active Chat',
    );

    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(page, 'horizontal', 463.5, 487.5, 'Tabletop / Library');

    await page.goto('/museum?duoPosture=tabletop');
    await page.locator('[data-item-id="weapon:13501"]').click();
    await expect(page.locator('.museum-detail')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(page, 'horizontal', 463.5, 487.5, 'Tabletop / Museum');

    await page.goto('/characters?duoPosture=tabletop');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await page.getByRole('tab', { name: /^(资料|Profile)$/ }).click();
    await page.getByRole('tab', { name: /^(语音|Voice-overs)$/ }).click();
    await expect(page.locator('.character-audio-player')).toBeVisible();
    await expectNoInteractiveButtonsInCrease(
      page,
      'horizontal',
      463.5,
      487.5,
      'Tabletop / Characters Voices',
    );

    await page.goto('/map?duoPosture=tabletop');
    await flushMapCanvasFrames(page);
    await expectNoInteractiveButtonsInCrease(page, 'horizontal', 463.5, 487.5, 'Tabletop / Map');
  });

  test('T2-E3: Single-pane Dialog snapping across all 4 F19 dialogs (Settings & Corpus Status self-hosted, Account & Support hosted)', async ({
    browser,
    page,
  }, testInfo) => {
    // Self-hosted Settings & Corpus Status dialogs in inner-landscape and book-folded
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);

    for (const pathWithQuery of ['/', '/?duoPosture=book']) {
      await page.goto(pathWithQuery);
      const settingsDialog = await openSettings(page);
      await expectSinglePaneDialog(page, 475.5);
      await settingsDialog.getByRole('button', { name: /^(关闭|Close)$/ }).click();
      await expect(settingsDialog).toHaveCount(0);

      // Corpus Status dialog (4th literal F19 dialog alongside Settings, Account, Support)
      const corpusTrigger = page
        .locator('#desktop-navigation')
        .getByRole('button', { name: /^(数据状态|Corpus status)$/ })
        .first();
      await expect(corpusTrigger).toBeVisible();
      await corpusTrigger.click();
      const corpusDialog = page.getByRole('dialog', { name: /^(数据状态|Corpus status)$/ });
      await expect(corpusDialog).toBeVisible();
      await expectSinglePaneDialog(page, 475.5);
      await corpusDialog.getByRole('button', { name: /^(关闭|Close)$/ }).click();
      await expect(corpusDialog).toHaveCount(0);
    }

    // Hosted Account & Support dialogs in inner-landscape and book-folded
    const hostedCtx = await openHostedContext(browser, hostedBaseUrl(testInfo), {
      viewport: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
    });
    try {
      const hostedPage = await hostedCtx.newPage();
      await installAllModuleMocks(hostedPage, { mode: 'hosted' });
      for (const pathWithQuery of ['/', '/?duoPosture=book']) {
        await hostedPage.goto(pathWithQuery);
        await navigateModule(hostedPage, 'account');
        await expectSinglePaneDialog(hostedPage, 475.5);
        await hostedPage.keyboard.press('Escape');
        await expect(hostedPage.getByRole('dialog')).toHaveCount(0);

        await navigateModule(hostedPage, 'support');
        await expectSinglePaneDialog(hostedPage, 475.5);
        await hostedPage.keyboard.press('Escape');
        await expect(hostedPage.getByRole('dialog')).toHaveCount(0);
      }
    } finally {
      await hostedCtx.close();
    }
  });

  test('T2-E4: Museum <Dialog> vs <aside> exact viewport threshold matrix across 8 contexts', async ({
    browser,
    page,
  }, testInfo) => {
    await installAllModuleMocks(page);

    const dialogCases = [
      { label: 'Duo Outer Portrait 382x580', vp: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI },
      { label: 'iPhone 13 390x844', vp: IPHONE_13 },
      { label: 'Duo Inner Portrait 669x867', vp: DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI },
      { label: 'Slab Landscape Negative 932x400', vp: SLAB_LANDSCAPE },
    ] as const;

    for (const c of dialogCases) {
      await page.setViewportSize(c.vp);
      await page.goto('/museum');
      await expect(
        page.getByRole('complementary', { name: /^(道具详情|Item details)$/ }),
        `${c.label} must NOT render dual-pane aside`,
      ).toHaveCount(0);
      await page.locator('[data-item-id="weapon:13501"]').click();
      await expect(page.getByRole('dialog'), `${c.label} must open modal Dialog`).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }

    const asideCases = [
      { label: 'Duo Inner Landscape 951x585', vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI, url: '/museum' },
      { label: 'Duo Inner Landscape PWA 951x669', vp: DUO_VIEWPORTS.INNER_LANDSCAPE_PWA, url: '/museum' },
      { label: 'Duo Book 951x585?duoPosture=book', vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI, url: '/museum?duoPosture=book' },
    ] as const;

    for (const c of asideCases) {
      await page.setViewportSize(c.vp);
      await page.goto(c.url);
      await expect(
        page.getByRole('complementary', { name: /^(道具详情|Item details)$/ }),
        `${c.label} must render dual-pane aside`,
      ).toBeVisible();
      await expect(page.getByRole('dialog'), `${c.label} must NOT open modal Dialog`).toHaveCount(0);
    }

    // Desktop 1440x900 non-touch context
    const desktopCtx = await openDesktopContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const desktopPage = await desktopCtx.newPage();
      await installAllModuleMocks(desktopPage);
      await desktopPage.goto('/museum');
      await expect(
        desktopPage.getByRole('complementary', { name: /^(道具详情|Item details)$/ }),
      ).toBeVisible();
      await expect(desktopPage.getByRole('dialog')).toHaveCount(0);
    } finally {
      await desktopCtx.close();
    }
  });

  test('T2-E5: Character Attributes portrait column width >= 220px at 669x867 without stat clipping', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await page.goto('/characters');

    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');

    const portraitBox = await page.locator('.character-portrait-stage').boundingBox();
    expect(portraitBox).not.toBeNull();
    expect(portraitBox!.width).toBeGreaterThanOrEqual(220);

    const statsBox = await page.locator('.character-stat-list').boundingBox();
    expect(statsBox).not.toBeNull();
    expect(statsBox!.x + statsBox!.width).toBeLessThanOrEqual(
      DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI.width + 1,
    );
    await expectNoHorizontalOverflow(page, '669x867 character attributes');
  });

  test('T2-E6: Touch ergonomics & anti-zoom boundary (>=16px inputs, >=44px targets, hoverless delete)', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');
    await seedConversationInIdb(page, 'void-terminal', buildLongConversation('touch-erg', '触控尺寸验证'));
    await page.reload();

    const composerFont = await page
      .locator('#question')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(composerFont).toBeGreaterThanOrEqual(16);

    const menuBox = await page.getByRole('button', { name: 'Menu', exact: true }).boundingBox();
    const sendBox = await page.getByRole('button', { name: /^(发送|Send)$/ }).boundingBox();
    expect(menuBox!.height).toBeGreaterThanOrEqual(44);
    expect(sendBox!.height).toBeGreaterThanOrEqual(44);

    // Seeded history delete button visible without hover
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const delBtn = page
      .locator('#mobile-navigation .history-row')
      .getByRole('button', { name: /删除 触控尺寸验证|Delete 触控尺寸验证/ });
    await expect(delBtn).toBeVisible();
    const delOpacity = await delBtn.evaluate((el) => parseFloat(getComputedStyle(el).opacity));
    expect(delOpacity).toBeGreaterThan(0.5);
    await page.locator('#mobile-navigation').getByRole('button', { name: /^(关闭|Close)$/ }).click();
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);

    // Museum search input >= 16px anti-zoom
    await page.goto('/museum');
    const searchFont = await page
      .getByRole('searchbox', { name: /^(搜索道具|Search items)$/ })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(searchFont).toBeGreaterThanOrEqual(16);
  });

  test('T2-E7: Accessibility boundaries — prefers-reduced-motion disables transitions & forced-colors renders cleanly', async ({
    browser,
    page,
  }, testInfo) => {
    // 1. prefers-reduced-motion: reduce on desktop sidebar collapse
    const desktopCtx = await openDesktopContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const desktopPage = await desktopCtx.newPage();
      await desktopPage.emulateMedia({ reducedMotion: 'reduce' });
      await installAllModuleMocks(desktopPage);
      await desktopPage.goto('/');

      const sidebar = desktopPage.locator('#desktop-navigation');
      await desktopPage.getByRole('button', { name: /^(收起菜单|Collapse menu)$/ }).click();
      await expect(sidebar).toHaveAttribute('data-collapsed', 'true');

      const reducedStyle = await sidebar.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          transitionProperty: cs.transitionProperty,
          transitionDuration: cs.transitionDuration,
        };
      });
      const durations = reducedStyle.transitionDuration
        .split(',')
        .map((token) => parseFloat(token.trim()));
      const transitionsDisabled =
        reducedStyle.transitionProperty === 'none' ||
        durations.every((d) => Number.isFinite(d) && d === 0);
      expect(
        transitionsDisabled,
        `prefers-reduced-motion must disable sidebar transitions deterministically; got ${JSON.stringify(reducedStyle)}`,
      ).toBe(true);
    } finally {
      await desktopCtx.close();
    }

    // 2. forced-colors: active across all 4 routes
    await page.emulateMedia({ forcedColors: 'active' });
    await installAllModuleMocks(page);
    for (const route of ['/', '/museum', '/characters', '/map']) {
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();
      await expectNoHorizontalOverflow(page, `forced-colors ${route}`);
    }
  });
});

// ============================================================================
// Area F — Continuity & Doc Boundaries (5 tests)
// ============================================================================

test.describe('Tier 2 · Area F: Continuity & Documentation Boundaries', () => {
  test('T2-F1: Museum <aside> <-> <Dialog> preserves Cultivation tab, cumulative toggle and scrollTop', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/museum');

    await page.locator('[data-item-id="weapon:13501"]').click();
    const aside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await aside.getByRole('tab', { name: /^(培养|Ascension)$/ }).click();
    await chooseSelect(page, '突破阶段', '突破 2 · 50', aside);
    const cumulativeBtn = aside.getByRole('button', {
      name: /^(累计至此阶段|Cumulative to this stage)$/,
    });
    await cumulativeBtn.click();
    await expect(cumulativeBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');

    const initialScrollInfo = await page.locator('.museum-detail-scroll').evaluate((el) => {
      const target = Math.min(180, Math.max(0, el.scrollHeight - el.clientHeight));
      el.scrollTop = target;
      el.dispatchEvent(new Event('scroll'));
      return {
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrollable: el.scrollHeight > el.clientHeight + 20,
      };
    });
    expect(
      initialScrollInfo.scrollable,
      `Museum detail aside must overflow vertically to test scrollTop continuity; got ${JSON.stringify(initialScrollInfo)}`,
    ).toBe(true);
    expect(
      initialScrollInfo.scrollTop,
      'Initial Museum aside scrollTop before fold must exceed 20px',
    ).toBeGreaterThan(20);

    // Fold to 382x580 (<Dialog>)
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab', { name: /^(培养|Ascension)$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      dialog.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage)$/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('.museum-cost')).toContainText('20,000');
    await expect
      .poll(() => page.locator('.museum-mobile-detail').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);

    // Unfold back to 951x585 (<aside>)
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(aside).toBeVisible();
    await expect(aside.getByRole('tab', { name: /^(培养|Ascension)$/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      aside.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage)$/ }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');
    await expect
      .poll(() => page.locator('.museum-detail-scroll').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
  });

  test('T2-F2: Map Canvas scale-clamp and marker continuity across extreme resize cycle', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/map');

    const canvas = await flushMapCanvasFrames(page);
    const zoomInBtn = page.getByRole('button', { name: /^(放大地图|Zoom in map)$/ });
    await zoomInBtn.click();
    await zoomInBtn.click();
    await zoomInBtn.click();

    const pointsDetails = page.locator('details.resource-map-points');
    if ((await pointsDetails.getAttribute('open')) === null) {
      await pointsDetails.locator('summary').click();
    }
    await page.locator('[data-map-point="33877"]').click();
    await expect(canvas).toHaveAttribute('data-selected', '33877');

    for (const vp of [
      DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
      DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI,
      DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
    ]) {
      await page.setViewportSize(vp);
      await flushMapCanvasFrames(page);
      const metrics = await canvas.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        return {
          width: c.width,
          height: c.height,
          zoom: Number(c.getAttribute('data-zoom')),
          selected: c.getAttribute('data-selected'),
          failed: c.getAttribute('data-failed-tiles'),
        };
      });
      expect(metrics.width).toBeGreaterThan(0);
      expect(metrics.height).toBeGreaterThan(0);
      expect(Number.isFinite(metrics.zoom)).toBe(true);
      expect(metrics.zoom).toBeGreaterThanOrEqual(1);
      expect(metrics.selected).toBe('33877');
      expect(metrics.failed).toBe('0');
    }
  });

  test('T2-F3: Desktop sidebar collapse preference is NOT clobbered by temporary inner-portrait auto-collapse', async ({
    browser,
  }, testInfo) => {
    const ctx = await openDesktopContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const page = await ctx.newPage();
      await installAllModuleMocks(page);
      await page.goto('/');

      const sidebar = page.locator('#desktop-navigation');
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'desktop');
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
      const expandedBox = await sidebar.boundingBox();
      expect(expandedBox).not.toBeNull();
      expect(expandedBox!.width).toBeGreaterThan(180);

      // Engage inner-portrait via Posture Switcher + inner-portrait viewport so non-touch
      // desktop deterministically enters inner-portrait without violating pointer:coarse heuristics.
      await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
      await selectPostureInUi(page, 'inner-portrait');
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
      await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThanOrEqual(84);

      // Revert to auto + desktop 1440x900 -> must restore expanded sidebar & NOT persist sidebarCollapsed:true!
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await selectPostureInUi(page, 'auto');
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'desktop');
      await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
      await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(180);

      const stored = await page.evaluate(() => {
        const raw = localStorage.getItem('void.preferences');
        return raw ? (JSON.parse(raw) as { sidebarCollapsed?: boolean }) : {};
      });
      expect(stored.sidebarCollapsed).not.toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test('T2-F4: Composer multiline height sync (ResizeObserver) and chat reading scroll anchor across fold', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    await seedConversationInIdb(page, 'void-terminal', buildLongConversation());
    await page.reload();
    const histBtn = page.getByRole('button', { name: '须弥典籍长对话记录', exact: true }).first();
    if (!(await histBtn.isVisible().catch(() => false))) {
      const expand = page.getByRole('button', { name: /^(展开菜单|Expand menu)$/ }).first();
      if (await expand.isVisible().catch(() => false)) await expand.click();
    }
    await histBtn.click();

    const scroll = page.locator('.chat-scroll');
    await expect(scroll).toBeVisible();
    await scroll.evaluate((el) => {
      el.scrollTop = Math.min(600, Math.max(250, Math.floor(el.scrollHeight / 3)));
      el.dispatchEvent(new Event('scroll'));
    });

    const multilineDraft = '第一行考据笔记\n第二行对照原文\n第三行角色脉络\n第四行补充结论';
    const composerInput = page.locator('#question');
    const composerEl = page.locator('.chat-bottom .composer');
    const singleLineHeight = (await composerEl.boundingBox())!.height;
    await composerInput.fill(multilineDraft);

    await expect
      .poll(async () => (await composerEl.boundingBox())!.height)
      .toBeGreaterThan(singleLineHeight + 16);

    const [preFoldScrollBox, preFoldComposerBox] = await Promise.all([
      scroll.boundingBox(),
      composerEl.boundingBox(),
    ]);
    expect(preFoldScrollBox).not.toBeNull();
    expect(preFoldComposerBox).not.toBeNull();
    expect(
      preFoldComposerBox!.y,
      'Expanded multiline composer must not overlap .chat-scroll bottom',
    ).toBeGreaterThanOrEqual(preFoldScrollBox!.y + preFoldScrollBox!.height - 2);

    // Fold 951x585 -> 382x580 -> 951x585
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(composerInput).toHaveValue(multilineDraft);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(composerInput).toHaveValue(multilineDraft);

    const [scrollTopAfter, scrollBox, composerBox] = await Promise.all([
      scroll.evaluate((el) => el.scrollTop),
      scroll.boundingBox(),
      composerEl.boundingBox(),
    ]);
    expect(scrollTopAfter, 'Reading scroll anchor must not reset to top').toBeGreaterThan(100);
    expect(scrollBox).not.toBeNull();
    expect(composerBox).not.toBeNull();
    expect(scrollBox!.height).toBeGreaterThan(120);
    expect(
      composerBox!.height,
      'Multiline composer height must remain expanded after fold/unfold',
    ).toBeGreaterThan(singleLineHeight + 16);
    expect(
      composerBox!.y,
      'Post-fold composer must not overlap .chat-scroll bottom',
    ).toBeGreaterThanOrEqual(scrollBox!.y + scrollBox!.height - 2);
  });

  test('T2-F5: F21 research doc completeness boundary (>=3000 bytes & mandatory technical tables/caveats)', async () => {
    const docPath = path.join(REPO_ROOT, 'docs', 'agent', 'feature', '2026-11-26-pwa-iphone-duo.md');
    const content = await readFile(docPath, 'utf8');

    expect(Buffer.byteLength(content, 'utf8')).toBeGreaterThanOrEqual(3_000);

    // Mandatory verified viewport numbers
    for (const token of ['382', '580', '466', '678', '594', '368', '385', '571', '669', '867', '951', '585']) {
      expect(content, `Research doc must document viewport metric ${token}`).toContain(token);
    }

    // Safari 27.1/27.2 W3C API flag caveats & screen.width / frozen UA pitfalls
    expect(content).toMatch(/Safari\s*27/i);
    expect(content).toMatch(/screen\.width/i);
    expect(content).toMatch(/18_7|User-Agent|UA/i);
    expect(content).toMatch(/Device\s*Posture|Viewport\s*Segments/i);

    // All 5 posture schemes
    expect(content).toMatch(/compact-portrait/i);
    expect(content).toMatch(/compact-landscape/i);
    expect(content).toMatch(/inner-portrait/i);
    expect(content).toMatch(/inner-landscape|book-folded/i);
    expect(content).toMatch(/tabletop-folded/i);

    // Continuity & SW bypass/caching rules
    expect(content).toMatch(/\/api\//);
    expect(content).toMatch(/\/offline/);
    expect(content).toMatch(/woff2|font/i);
    expect(content).toMatch(/RSC|Flight/i);
  });
});
