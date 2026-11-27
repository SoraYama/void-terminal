import { expect, test } from '@playwright/test';
import {
  DUO_VIEWPORTS,
  THEME_COLORS,
  awaitSwUpdateReload,
  closeSettings,
  configureByokKey,
  dispatchInstallPrompt,
  emulateStandalone,
  expectNoHorizontalOverflow,
  findCheckUpdateButton,
  findClearCacheButton,
  findInstallActionButton,
  findIosA2hsTrigger,
  findOfflineBanner,
  findUpdateActionButton,
  flushAnimationFrames,
  getActiveThemeColor,
  getAllCachedEntries,
  getInstallPromptCalls,
  guardPwaDuoSuite,
  installAllModuleMocks,
  openIosDuoContext,
  openSettings,
  openSwUpdateContext,
  selfHostedBaseUrl,
  setThemeViaSettings,
  waitForControlledSw,
  waitForSwWaiting,
} from './_helpers';

guardPwaDuoSuite();

interface ManifestIconEntry {
  src: string;
  sizes?: string;
  type?: string;
  purpose?: string;
}

interface ManifestShortcutEntry {
  name?: string;
  short_name?: string;
  url?: string;
}

interface WebAppManifestPayload {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  display?: string;
  display_override?: string[];
  orientation?: string;
  theme_color?: string;
  background_color?: string;
  icons?: ManifestIconEntry[];
  shortcuts?: ManifestShortcutEntry[];
}

// ============================================================================
// Area A — Manifest, Icons, Metadata & HTTP Headers (6 tests: F1–F4)
// ============================================================================

test.describe('Tier 1A · Area A: Manifest, Icons, Metadata & Headers', () => {
  test('T1-A1 (F1): Web App Manifest contract, shortcuts and link tag', async ({
    page,
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const res = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(res.status()).toBe(200);

    const manifest = (await res.json()) as WebAppManifestPayload;
    const origin = new URL(baseURL).origin;
    expect(manifest.id).toBe('/');
    expect(typeof manifest.start_url).toBe('string');
    const resolvedStartUrl = new URL(manifest.start_url!, baseURL);
    expect(resolvedStartUrl.origin).toBe(origin);
    expect(resolvedStartUrl.pathname).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('any');
    expect(Array.isArray(manifest.display_override)).toBe(true);
    expect((manifest.display_override ?? []).length).toBeGreaterThan(0);
    expect(typeof manifest.name).toBe('string');
    expect((manifest.name ?? '').trim().length).toBeGreaterThan(0);
    expect(typeof manifest.short_name).toBe('string');
    expect((manifest.short_name ?? '').trim().length).toBeGreaterThan(0);
    expect(typeof manifest.theme_color).toBe('string');
    expect(typeof manifest.background_color).toBe('string');

    const shortcuts = manifest.shortcuts ?? [];
    expect(shortcuts.length).toBeGreaterThanOrEqual(4);
    for (const sc of shortcuts) {
      expect(typeof sc.name).toBe('string');
      expect((sc.name ?? '').trim().length).toBeGreaterThan(0);
      expect(typeof sc.url).toBe('string');
      const resolved = new URL(sc.url!, baseURL);
      expect(resolved.origin).toBe(origin);
      const scRes = await request.get(resolved.toString());
      expect(scRes.status(), `Shortcut ${sc.url} must return HTTP 200`).toBe(200);
    }

    await installAllModuleMocks(page);
    await page.goto('/');
    const manifestLink = page.locator('head link[rel="manifest"]');
    await expect(manifestLink).toHaveCount(1);
    await expect(manifestLink).toHaveAttribute('href', /\/manifest\.webmanifest$/);
  });

  test('T1-A2 (F2): Complete PWA icon suite availability (192/512 any + maskable + apple-icon)', async ({
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const manifestRes = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as WebAppManifestPayload;
    const icons = manifest.icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(4);

    const hasEntry = (size: string, purpose: 'any' | 'maskable') =>
      icons.some((icon) => {
        const sizes = (icon.sizes ?? '').split(/\s+/);
        const iconPurpose = (icon.purpose ?? 'any').trim().toLowerCase();
        return sizes.includes(size) && iconPurpose === purpose;
      });

    expect(hasEntry('192x192', 'any'), '192x192 any icon required').toBe(true);
    expect(hasEntry('512x512', 'any'), '512x512 any icon required').toBe(true);
    expect(hasEntry('192x192', 'maskable'), '192x192 maskable icon required').toBe(true);
    expect(hasEntry('512x512', 'maskable'), '512x512 maskable icon required').toBe(true);

    const urlsToVerify = [...new Set([...icons.map((i) => i.src), '/apple-icon.png'])];
    for (const iconPath of urlsToVerify) {
      const iconRes = await request.get(new URL(iconPath, baseURL).toString());
      expect(iconRes.status(), `Icon ${iconPath} must return HTTP 200`).toBe(200);
      expect(iconRes.headers()['content-type'] ?? '').toContain('image/png');
      const body = await iconRes.body();
      expect(body.length, `Icon ${iconPath} must be non-empty PNG`).toBeGreaterThan(100);
    }
  });

  test('T1-A3 (F3): Root viewport, viewport-fit=cover and Apple Web App metadata across all 4 routes', async ({
    page,
  }) => {
    await installAllModuleMocks(page);

    for (const route of ['/', '/museum', '/characters', '/map']) {
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();

      const meta = await page.evaluate(() => {
        const viewport =
          document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
        const capable =
          document
            .querySelector(
              'meta[name="apple-mobile-web-app-capable"], meta[name="mobile-web-app-capable"]',
            )
            ?.getAttribute('content') ?? '';
        const statusBar =
          document
            .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
            ?.getAttribute('content') ?? '';
        const themeColors = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          .map((m) => m.getAttribute('content') ?? '')
          .filter(Boolean);
        return { viewport, capable, statusBar, themeColors };
      });

      expect(meta.viewport, `${route} viewport-fit=cover`).toMatch(/viewport-fit\s*=\s*cover/i);
      expect(meta.capable.toLowerCase(), `${route} appleWebApp capable`).toBe('yes');
      expect(meta.statusBar.toLowerCase(), `${route} statusBarStyle`).toBe('black-translucent');
      expect(meta.themeColors.length, `${route} theme-color meta`).toBeGreaterThan(0);
    }
  });

  test('T1-A4 (F3): Dynamic theme-color meta synchronizes on light/dark theme toggle', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await installAllModuleMocks(page, { theme: 'light' });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.light);

    await setThemeViaSettings(page, 'dark');
    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.dark);

    await setThemeViaSettings(page, 'light');
    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.light);
  });

  test('T1-A5 (F4): Service Worker /sw.js serves required no-cache, scope and CSP headers', async ({
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const res = await request.get(`${baseURL}/sw.js`);
    expect(res.status()).toBe(200);

    const headers = res.headers();
    expect((headers['content-type'] ?? '').toLowerCase()).toContain('javascript');

    const cc = (headers['cache-control'] ?? '').toLowerCase();
    expect(cc).toContain('no-cache');
    expect(cc).toContain('no-store');
    expect(cc).toContain('must-revalidate');

    expect(headers['service-worker-allowed']).toBe('/');
    expect((headers['content-security-policy'] ?? '').toLowerCase()).toContain("default-src 'self'");

    const body = await res.text();
    expect(body.trim().length).toBeGreaterThan(50);
  });

  test('T1-A6 (F4): Manifest content-type and page security headers coexist cleanly', async ({
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const manifestRes = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    expect(manifestRes.headers()['content-type'] ?? '').toMatch(/application\/(manifest\+)?json/i);

    const homeRes = await request.get(`${baseURL}/`);
    expect(homeRes.status()).toBe(200);
    expect((homeRes.headers()['x-content-type-options'] ?? '').toLowerCase()).toBe('nosniff');
  });
});

// ============================================================================
// Area B — Service Worker Lifecycle, Caching, Bypass & Offline Page (6 tests)
// ============================================================================

test.describe('Tier 1A · Area B: Service Worker Lifecycle, Caching & Offline', () => {
  test('T1-B1 (F5): Service Worker registers with updateViaCache=none, activates and replies to GET_VERSION', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page);
    await page.goto('/');

    const regInfo = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const active = reg.active;
      if (!active) return null;

      if (active.state !== 'activated' && active.state !== 'redundant') {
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

      const versionReply = await new Promise<{ type?: string; version?: string } | null>(
        (resolve) => {
          const channel = new MessageChannel();
          const timer = window.setTimeout(() => resolve(null), 3_000);
          channel.port1.onmessage = (event: MessageEvent) => {
            window.clearTimeout(timer);
            resolve((event.data ?? null) as { type?: string; version?: string } | null);
          };
          active.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
        },
      );

      return {
        scriptURL: active.scriptURL,
        scope: reg.scope,
        state: active.state,
        updateViaCache: reg.updateViaCache,
        versionReply,
      };
    });

    expect(regInfo).not.toBeNull();
    expect(regInfo!.scriptURL).toMatch(/\/sw\.js$/);
    expect(regInfo!.scope).toMatch(/\/$/);
    expect(regInfo!.updateViaCache).toBe('none');
    expect(regInfo!.state).toBe('activated');
    expect(regInfo!.versionReply, 'Active SW must reply to GET_VERSION with SW_VERSION').not.toBeNull();
    expect(regInfo!.versionReply!.type).toBe('SW_VERSION');
    expect(typeof regInfo!.versionReply!.version).toBe('string');
    expect((regInfo!.versionReply!.version ?? '').trim().length).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });

  test('T1-B2 (F5): /_next/static/* Cache-First and bounded /assets/* lazy SWR caches populate', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    // Navigate to /characters and open Ayaka so local /assets/genshin-ui/*.png sprites load through SW.
    await page.goto('/characters');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');

    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        const shellBucket = buckets.find((b) => b.cacheName.startsWith('vt-shell'));
        const staticBucket = buckets.find((b) => b.cacheName.startsWith('vt-static'));
        const assetsBucket = buckets.find((b) => b.cacheName.startsWith('vt-assets'));
        const hasStaticJsOrCss = (staticBucket?.urls ?? []).some((u) =>
          u.includes('/_next/static/'),
        );
        const hasLocalAssetOrIcon = (assetsBucket?.urls ?? []).some((u) => {
          const p = new URL(u).pathname;
          return p.startsWith('/assets/') || p.startsWith('/icons/');
        });
        return Boolean(
          shellBucket && staticBucket && hasStaticJsOrCss && assetsBucket && hasLocalAssetOrIcon,
        );
      })
      .toBe(true);

    const { buckets } = await getAllCachedEntries(page);
    const shellBucket = buckets.find((b) => b.cacheName.startsWith('vt-shell'));
    expect(shellBucket, 'vt-shell* precache bucket must exist').toBeDefined();
    expect(shellBucket!.urls.some((u) => new URL(u).pathname === '/offline')).toBe(true);

    const staticBucket = buckets.find((b) => b.cacheName.startsWith('vt-static'));
    expect(staticBucket, 'vt-static* Cache-First bucket must exist').toBeDefined();
    expect(staticBucket!.urls.some((u) => u.includes('/_next/static/'))).toBe(true);

    const assetsBucket = buckets.find((b) => b.cacheName.startsWith('vt-assets'));
    expect(assetsBucket, 'vt-assets* lazy SWR bucket must exist').toBeDefined();
    expect(
      assetsBucket!.urls.length,
      'vt-assets* must cache at least one local /assets/* or /icons/* resource',
    ).toBeGreaterThan(0);
    expect(
      assetsBucket!.urls.length,
      'vt-assets* must enforce bounded <= 80 entry cap',
    ).toBeLessThanOrEqual(80);
    expect(
      assetsBucket!.urls.some((u) => {
        const p = new URL(u).pathname;
        return p.startsWith('/assets/') || p.startsWith('/icons/');
      }),
      `vt-assets* must contain at least one /assets/ or /icons/ entry; got ${JSON.stringify(assetsBucket!.urls)}`,
    ).toBe(true);
  });

  test('T1-B3 (F5): API & POST requests bypass Service Worker transparently with zero /api/* caching', async ({
    page,
  }) => {
    const mocks = await installAllModuleMocks(page, {
      chatReplyText: '虚空终端已透过网络直连返回实时考据结果。[1]',
    });
    await page.goto('/');
    await waitForControlledSw(page);

    await configureByokKey(page, 'sw-bypass-test-key');
    await page.locator('#question').fill('测试 API 绕过 Service Worker');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();

    await expect(page.locator('.markdown')).toContainText('虚空终端已透过网络直连返回实时考据结果');
    expect(mocks.counts.status).toBeGreaterThanOrEqual(1);
    expect(mocks.counts.chat).toBe(1);

    const { allUrls } = await getAllCachedEntries(page);
    const leakedApiUrls = allUrls.filter((u) => new URL(u).pathname.startsWith('/api/'));
    expect(leakedApiUrls).toEqual([]);
  });

  test('T1-B4 (F6): Controlled SW update prompt waits for confirmation then executes single guarded SKIP_WAITING reload', async ({
    browser,
  }, testInfo) => {
    const swSession = await openSwUpdateContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const { page } = swSession;
      await installAllModuleMocks(page);
      await page.goto('/');
      await waitForControlledSw(page);

      await page.evaluate(() => {
        (window as unknown as Record<string, unknown>).__vtBeforeUpdateMarker = 'v1-alive';
      });

      swSession.setVersion('e2e-v2-prompt');
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      await waitForSwWaiting(page);

      const updateBtn = findUpdateActionButton(page);
      await expect(updateBtn).toBeVisible();

      // Must NOT auto-reload before the user explicitly confirms.
      const stillV1 = await page.evaluate(
        () => (window as unknown as Record<string, unknown>).__vtBeforeUpdateMarker,
      );
      expect(stillV1).toBe('v1-alive');

      const { reloadCount } = await awaitSwUpdateReload(page, updateBtn);

      const markerAfterReload = await page.evaluate(
        () => (window as unknown as Record<string, unknown>).__vtBeforeUpdateMarker,
      );
      expect(markerAfterReload).toBeUndefined();
      expect(reloadCount).toBe(1);
    } finally {
      await swSession.close();
    }
  });

  test('T1-B5 (F6): Settings manual "Check for updates" detects staged v2 SW cleanly', async ({
    browser,
  }, testInfo) => {
    const swSession = await openSwUpdateContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const { page } = swSession;
      await installAllModuleMocks(page);
      await page.goto('/');
      await waitForControlledSw(page);

      swSession.setVersion('e2e-v2-manual-check');
      const fetchesBefore = swSession.getFetchCount();

      const dialog = await openSettings(page);
      const checkBtn = findCheckUpdateButton(dialog);
      await expect(checkBtn).toBeVisible();
      await checkBtn.click();

      await expect.poll(() => swSession.getFetchCount()).toBeGreaterThan(fetchesBefore);
      await waitForSwWaiting(page);

      if (!(await findUpdateActionButton(page, dialog).isVisible().catch(() => false))) {
        await closeSettings(page, dialog);
      }
      await expect(findUpdateActionButton(page)).toBeVisible();
    } finally {
      await swSession.close();
    }
  });

  test('T1-B6 (F8): Dedicated /offline page returns HTTP 200 and renders bilingual Sumeru UI', async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);
    const res = await request.get(`${baseURL}/offline`);
    expect(res.status()).toBe(200);

    // Chinese (zh-CN) check
    await page.addInitScript(() => {
      localStorage.setItem(
        'void.preferences',
        JSON.stringify({ theme: 'light', locale: 'zh-CN', sourceLanguage: 'zh-CN', mode: 'byok' }),
      );
    });
    await page.goto('/offline');
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.locator('body')).toContainText(/离线|网络|断线/);
    await expect(
      page.getByRole('button', { name: /重试|重新加载|重新连接|刷新/ }).first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, '/offline zh-CN');

    // English (en) check in clean context
    const enCtx = await browser.newContext({
      baseURL,
      viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 3,
      locale: 'en-US',
    });
    try {
      const enPage = await enCtx.newPage();
      await enPage.addInitScript(() => {
        localStorage.setItem(
          'void.preferences',
          JSON.stringify({ theme: 'dark', locale: 'en', sourceLanguage: 'en', mode: 'byok' }),
        );
      });
      await enPage.goto('/offline');
      await expect(enPage.getByRole('heading').first()).toBeVisible();
      await expect(enPage.locator('body')).toContainText(/offline|network|connection|disconnected/i);
      await expect(
        enPage.getByRole('button', { name: /retry|reload|reconnect|try again/i }).first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(enPage, '/offline en');
    } finally {
      await enCtx.close();
    }
  });
});

// ============================================================================
// Area C — Cross-Platform Install UX, Standalone & Connectivity (5 tests)
// ============================================================================

test.describe('Tier 1A · Area C: Install UX, Standalone Mode & Connectivity', () => {
  test('T1-C1 (F7): Chromium beforeinstallprompt CTA triggers prompt() and hides on appinstalled', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);

    const dispatched = await dispatchInstallPrompt(page, 'accepted');
    expect(dispatched.dispatched).toBe(true);
    expect(dispatched.defaultPrevented).toBe(true);

    const installBtn = findInstallActionButton(page);
    await expect(installBtn).toBeVisible();
    await installBtn.click();

    await expect.poll(() => getInstallPromptCalls(page)).toBe(1);
    await expect(installBtn).toBeHidden();
  });

  test('T1-C2 (F7): iOS / iPhone Duo Safari 2-step A2HS guide renders cleanly', async ({
    browser,
  }, testInfo) => {
    const ctx = await openIosDuoContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const page = await ctx.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await installAllModuleMocks(page);
      await page.goto('/');
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
      await flushAnimationFrames(page);

      const inlineTrigger = findIosA2hsTrigger(page);
      if (await inlineTrigger.isVisible().catch(() => false)) {
        await inlineTrigger.click();
      } else {
        const dialog = await openSettings(page);
        const settingsTrigger = findIosA2hsTrigger(page, dialog);
        if (await settingsTrigger.isVisible().catch(() => false)) {
          await settingsTrigger.click();
        }
      }

      // Guide may appear in an expanded section, banner, or dialog.
      await expect(page.locator('body')).toContainText(/共享|分享|Share/i);
      await expect(page.locator('body')).toContainText(/添加到主屏幕|主屏幕|Add to Home Screen/i);
      expect(pageErrors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('T1-C3 (F7): Standalone PWA mode sets data-standalone="true" and suppresses install banner', async ({
    page,
  }) => {
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_PWA);
    await emulateStandalone(page);
    await installAllModuleMocks(page);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-standalone', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /.+/);
    await dispatchInstallPrompt(page, 'accepted');
    await flushAnimationFrames(page);
    await expect(findInstallActionButton(page)).toBeHidden();
    await expect(findIosA2hsTrigger(page)).toBeHidden();
  });

  test('T1-C4 (F8): Live in-app offline banner appears on disconnect and refreshes /api/status on reconnect', async ({
    context,
    page,
  }) => {
    const mocks = await installAllModuleMocks(page);
    await page.goto('/');
    await expect.poll(() => mocks.counts.status).toBeGreaterThanOrEqual(1);

    try {
      mocks.setOffline(true);
      await context.setOffline(true);

      await expect(findOfflineBanner(page)).toBeVisible();

      const statusBeforeOnline = mocks.counts.status;
      mocks.setOffline(false);
      await context.setOffline(false);

      await expect(findOfflineBanner(page)).toBeHidden();
      await expect.poll(() => mocks.counts.status).toBeGreaterThan(statusBeforeOnline);
    } finally {
      mocks.setOffline(false);
      await context.setOffline(false);
    }
  });

  test('T1-C5 (F8): Settings "App & Offline" clears vt-* caches and shows confirmation feedback', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        return buckets.filter((b) => b.cacheName.startsWith('vt-')).length;
      })
      .toBeGreaterThan(0);

    const dialog = await openSettings(page);
    const clearBtn = findClearCacheButton(dialog);
    await expect(clearBtn).toBeVisible();
    await clearBtn.click();

    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        return buckets
          .filter((b) => b.cacheName.startsWith('vt-'))
          .reduce((acc, b) => acc + b.urls.length, 0);
      })
      .toBe(0);

    await expect(dialog).toContainText(/已清除|缓存已清|清理完成|cleared|removed/i);
  });
});
