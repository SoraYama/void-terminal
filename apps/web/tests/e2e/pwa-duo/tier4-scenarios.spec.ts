import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  ALICE_ACCOUNT,
  BOB_ACCOUNT,
  DUO_VIEWPORTS,
  LONG_CHAT_SECTIONS,
  THEME_COLORS,
  awaitSwUpdateReload,
  buildLongConversation,
  chooseSelect,
  clickVisibleInlineCitation,
  closeSettings,
  configureByokKey,
  dispatchInstallPrompt,
  emulateNativePosture,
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
  getPlayedAudio,
  guardPwaDuoSuite,
  hostedBaseUrl,
  installAllModuleMocks,
  installControllableSseStream,
  installDetachedAudioSpy,
  listConversationIdsInIdb,
  navigateModule,
  openHostedContext,
  openIosDuoContext,
  openSettings,
  openSwUpdateContext,
  seedConversationInIdb,
  selectPostureInUi,
  selfHostedBaseUrl,
  setNativePosture,
  setThemeViaSettings,
  setVirtualKeyboard,
  triggerRscFlightProbe,
  waitForActiveAudio,
  waitForControlledSw,
  waitForSwWaiting,
} from './_helpers';

guardPwaDuoSuite();

const TABLETOP_SEGMENTS = [
  { left: 0, top: 0, width: 669, height: 468 },
  { left: 0, top: 483, width: 669, height: 468 },
];

function findDockedSourceDrawer(page: Page): Locator {
  return page
    .getByRole('complementary')
    .filter({ hasText: /须弥典籍|上下文|原文|source|context/i })
    .first();
}

async function openHistoryByTitle(page: Page, title: string): Promise<void> {
  const direct = page.getByRole('button', { name: title, exact: true }).first();
  if ((await direct.count()) > 0 && (await direct.isVisible())) {
    await direct.click();
    return;
  }
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if ((await menu.count()) > 0 && (await menu.isVisible())) {
    await menu.click();
    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: title, exact: true }).click();
    await expect(drawer).toHaveCount(0);
    return;
  }
  const expand = page.getByRole('button', { name: /^(展开菜单|Expand menu)$/ }).first();
  if ((await expand.count()) > 0 && (await expand.isVisible())) {
    await expand.click();
  }
  await expect(direct).toBeVisible();
  await direct.click();
}

async function fillAndVerifyOtpInDialog(dialog: Locator, email: string): Promise<void> {
  await dialog.getByLabel(/^(邮箱|Email)$/).fill(email);
  await dialog.getByRole('button', { name: /^(发送验证码|Send code)$/ }).click();
  await dialog.getByLabel(/^(验证码|Verification code|Code)$/).fill('123456');
  await dialog
    .getByRole('button', { name: /^(验证并登录|Verify and sign in|Verify & sign in)$/ })
    .click();
  await expect(dialog).toHaveCount(0);
}

// ============================================================================
// Tier 4 — Realistic End-to-End Multi-Feature User Journeys (12 tests)
// ============================================================================

test.describe('Tier 4: Realistic End-to-End User Journeys', () => {
  test('T4-01: Commute-to-Desk lore research flow (382x580 -> 669x867 -> 951x585) with live SSE & docked drawer', async ({
    page,
  }) => {
    const sse = await installControllableSseStream(page, {
      initialText: LONG_CHAT_SECTIONS,
      includeSources: true,
    });
    await installAllModuleMocks(page, { enableChatRoute: false });

    // Stage 1: Outer Portrait (382x580) subway commute start.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expectNoHorizontalOverflow(page, 'T4-01 stage 1 outer portrait');

    await configureByokKey(page, 'commute-to-desk-byok');
    await page.locator('#question').fill('通勤开始：考据须弥世界树与教令院典籍');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await sse.waitForStreamStart();
    await expect(page.locator('.markdown')).toContainText('旅途的第 32 幕');

    // Stage 2: Unfold to Inner Portrait (669x867) with 76px auto-collapsed rail while SSE streams.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
    expect(await sse.isActive()).toBe(true);

    const railBox = await page.locator('#desktop-navigation').boundingBox();
    const mainBox = await page.getByRole('main').boundingBox();
    expect(railBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(railBox!.width).toBeLessThanOrEqual(84);
    expect(mainBox!.width).toBeGreaterThanOrEqual(570);

    const scroll = page.locator('.chat-scroll');
    const midScrollTop = await scroll.evaluate((el) => {
      const target = Math.min(500, Math.max(200, Math.floor(el.scrollHeight / 3)));
      el.scrollTop = target;
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    });
    expect(midScrollTop).toBeGreaterThan(100);

    await sse.pushDelta('\n\n### 竖卷通勤阅读新增段落\n\n内屏竖卷阅读期间流式回答平稳持续。\n\n');
    await expect(page.locator('.markdown')).toContainText('竖卷通勤阅读新增段落');
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(80);
    await expectNoHorizontalOverflow(page, 'T4-01 stage 2 inner portrait');

    // Stage 3: Unfold to Inner Landscape (951x585) desk mode, finish stream, open docked SourceDrawer.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    expect(await sse.isActive()).toBe(true);

    await sse.pushDelta('\n\n### 桌面双卷收束段落\n\n抵达桌面后展开双卷进行原文对照。\n');
    await sse.finish();

    await expect(page.locator('.markdown')).toContainText('桌面双卷收束段落');
    expect(await sse.getRequestCount()).toBe(1);

    await clickVisibleInlineCitation(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const dockedDrawer = findDockedSourceDrawer(page);
    await expect(dockedDrawer).toBeVisible();

    const [chatBox, drawerBox] = await Promise.all([
      scroll.boundingBox(),
      dockedDrawer.boundingBox(),
    ]);
    expect(chatBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x).toBeGreaterThanOrEqual(chatBox!.x + chatBox!.width - 6);
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(80);
    await expectNoHorizontalOverflow(page, 'T4-01 stage 3 inner landscape desk');
  });

  test('T4-02: Cross-module archive journey under active SW preserves soft RSC navigation with zero ?_rsc= caching', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');
    await waitForControlledSw(page);

    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__vtJourneyAlive = true;
    });
    await expectNoHorizontalOverflow(page, 'T4-02 start home');

    // 1. Library in Book Spread posture
    await navigateModule(page, 'library');
    await selectPostureInUi(page, 'book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toContainText('第60段');
    await expectNoHorizontalOverflow(page, 'T4-02 library book spread');
    await selectPostureInUi(page, 'auto');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');

    // 2. Museum -> auto-selected Homa non-default stats + Source tab
    await navigateModule(page, 'museum');
    await expect(page.locator('.museum-workspace')).toBeVisible();
    const detailAside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await expect(detailAside).toBeVisible();
    await expect(detailAside.locator('h2')).toHaveText('护摩之杖');
    await expect(page.locator('[data-item-id="weapon:13501"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await chooseSelect(page, /^(等级与突破|Level and ascension)$/, '20 · 突破 1', detailAside);
    await expect(detailAside.locator('.museum-stats')).toContainText('153');
    await expect(detailAside.locator('.museum-stats')).toContainText('25.4%');
    await expect(detailAside.locator('.museum-stats')).not.toContainText('608');
    await detailAside.getByRole('tab', { name: /^(来源|Source|Sources)$/i }).click();
    await expect(
      detailAside.getByRole('button', { name: /^(查看原始文献|Read original document)$/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, 'T4-02 museum');

    // 3. Characters -> Ayaka Cultivation tab
    await navigateModule(page, 'characters');
    await expect(page.locator('.character-workspace')).toBeVisible();
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i }).click();
    await expect(page.locator('.character-material-list').first()).toContainText('哀叙冰玉碎屑');
    await expectNoHorizontalOverflow(page, 'T4-02 characters cultivation');

    // 4. Map -> Port Ormos markers
    await navigateModule(page, 'map');
    const canvas = await flushMapCanvasFrames(page);
    const pointsDetails = page.locator('details.resource-map-points');
    if ((await pointsDetails.getAttribute('open')) === null) {
      await pointsDetails.locator('summary').click();
    }
    await page.locator('[data-map-point="33877"]').click();
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    await expectNoHorizontalOverflow(page, 'T4-02 map port ormos');

    // 5. Return to Home '/'
    await navigateModule(page, 'home');
    await expect(page.locator('#question')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'T4-02 return home');

    // Soft RSC navigation never fell back to a hard reload and never cached ?_rsc= Flight payloads.
    const journeyAlive = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__vtJourneyAlive,
    );
    expect(journeyAlive, 'Full cross-module journey must preserve SPA window without hard reload').toBe(
      true,
    );

    // Issue real same-origin RSC/Flight probe under active SW so zero ?_rsc= caching assertion is non-vacuous.
    await triggerRscFlightProbe(page, '/museum');
    const { allUrls } = await getAllCachedEntries(page);
    const rscLeaks = allUrls.filter((u) => new URL(u).searchParams.has('_rsc'));
    expect(rscLeaks).toEqual([]);
  });

  test('T4-03: Subway tunnel offline disconnect, precached /offline cold tab & full online reconnect recovery', async ({
    context,
    page,
  }) => {
    const mocks = await installAllModuleMocks(page, {
      chatReplyText: '离开地铁隧道恢复联网后，虚空终端已返回完整考据结论。[1]',
    });

    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');
    await waitForControlledSw(page);

    await seedConversationInIdb(
      page,
      'void-terminal',
      buildLongConversation('tunnel-saved-conv', '隧道前的历史考据'),
    );
    await page.reload();
    await expect(
      page.locator('.sidebar .history-row').filter({ hasText: '隧道前的历史考据' }),
    ).toHaveCount(1);
    await configureByokKey(page, 'subway-tunnel-key');

    const draftText = '地铁隧道断网期间写下的追问草稿';
    const coldPage = await context.newPage();
    try {
      // Enter tunnel: go offline.
      mocks.setOffline(true);
      await context.setOffline(true);

      await expect(findOfflineBanner(page)).toBeVisible();

      // Saved IndexedDB conversation remains readable offline.
      await openHistoryByTitle(page, '隧道前的历史考据');
      await expect(page.locator('.markdown')).toContainText('旅途的第 1 幕');

      // Type follow-up draft while offline and attempt to send -> blocked while draft stays intact.
      const question = page.locator('#question');
      await question.fill(draftText);
      const sendBtn = page.getByRole('button', { name: /^(发送|Send)$/ });
      await expect(sendBtn).toBeVisible();
      if (await sendBtn.isEnabled()) {
        await sendBtn.click();
      }
      await expect(question).toHaveValue(draftText);
      expect(mocks.counts.chat).toBe(0);

      // Fresh cold tab navigating to /museum renders precached /offline fallback with Retry button.
      await coldPage.goto('/museum', { waitUntil: 'domcontentloaded' });
      expect(coldPage.url()).not.toContain('chrome-error://');
      await expect(coldPage.locator('body')).toContainText(/离线|网络|offline/i);
      const retryBtn = coldPage
        .getByRole('button', { name: /重试|重新加载|重新连接|刷新|retry|reload|reconnect/i })
        .first();
      await expect(retryBtn).toBeVisible();

      // Exit tunnel: restore network connectivity.
      const statusBeforeReconnect = mocks.counts.status;
      await installAllModuleMocks(coldPage);
      mocks.setOffline(false);
      await context.setOffline(false);

      // Cold tab Retry recovers /museum cleanly.
      await retryBtn.click();
      await expect(coldPage.locator('.museum-workspace')).toBeVisible();

      // Main tab clears offline banner, refreshes /api/status, and sends preserved draft!
      await expect(findOfflineBanner(page)).toBeHidden();
      await expect.poll(() => mocks.counts.status).toBeGreaterThan(statusBeforeReconnect);
      await expect(question).toHaveValue(draftText);

      await expect(sendBtn).toBeEnabled();
      await sendBtn.click();
      await expect.poll(() => mocks.counts.chat).toBe(1);
      await expect(page.locator('.markdown').last()).toContainText(
        '离开地铁隧道恢复联网后，虚空终端已返回完整考据结论',
      );
    } finally {
      mocks.setOffline(false);
      await context.setOffline(false);
      await coldPage.close();
    }
  });

  test('T4-04: First-time iPhone Duo Safari A2HS discovery & dismissal -> fresh standalone PWA launch', async ({
    browser,
    request,
  }, testInfo) => {
    const baseURL = selfHostedBaseUrl(testInfo);

    // Verify manifest & Apple Touch Icon endpoints before Safari A2HS flow.
    const manifestRes = await request.get(`${baseURL}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display?: string;
      icons?: Array<{ src: string; sizes?: string }>;
    };
    expect(manifest.display).toBe('standalone');
    expect((manifest.icons ?? []).length).toBeGreaterThanOrEqual(4);

    const appleIconRes = await request.get(`${baseURL}/apple-icon.png`);
    expect(appleIconRes.status()).toBe(200);
    expect(appleIconRes.headers()['content-type'] ?? '').toContain('image/png');

    // Stage 1: Non-standalone iPhone Duo Safari (382x580)
    const safariCtx = await openIosDuoContext(browser, baseURL);
    try {
      const safariPage = await safariCtx.newPage();
      await installAllModuleMocks(safariPage, { theme: 'light' });
      await safariPage.goto('/');
      await expect(safariPage.getByRole('main')).toBeVisible();
      await expect(safariPage.locator('html')).toHaveAttribute(
        'data-duo-posture',
        'compact-portrait',
      );
      await expect(safariPage.locator('html')).toHaveAttribute('data-standalone', 'false');
      await expectNoHorizontalOverflow(safariPage, 'T4-04 non-standalone Safari');

      const inlineTrigger = findIosA2hsTrigger(safariPage);
      const inlineVisible = await inlineTrigger
        .waitFor({ state: 'visible', timeout: 2_000 })
        .then(() => true)
        .catch(() => false);
      if (inlineVisible) {
        await inlineTrigger.click();
        await expect(safariPage.locator('body')).toContainText(/共享|分享|Share/i);
        await expect(safariPage.locator('body')).toContainText(/添加到主屏幕|主屏幕|Add to Home Screen/i);

        // Close A2HS modal if clicking the trigger opened a dialog.
        const a2hsDialog = safariPage.getByRole('dialog');
        if ((await a2hsDialog.count()) > 0 && (await a2hsDialog.first().isVisible())) {
          await safariPage.keyboard.press('Escape');
          await expect(a2hsDialog).toHaveCount(0);
        }

        // Dismiss the inline A2HS banner and verify dismissal persists across reload.
        const banner = inlineTrigger.locator(
          'xpath=ancestor::*[self::aside or self::section or @role="region" or @role="status" or @role="complementary" or @data-install-banner][1]',
        );
        const dismissScope = (await banner.count()) > 0 ? banner : inlineTrigger.locator('..');
        const dismissBtn = dismissScope
          .getByRole('button', { name: /稍后|暂不|忽略|关闭|不再提示|later|dismiss|not now|close/i })
          .first();
        await expect(dismissBtn).toBeVisible();
        await dismissBtn.click();
        await expect(inlineTrigger).toBeHidden();

        await safariPage.reload();
        await expect(safariPage.getByRole('main')).toBeVisible();
        await expect(safariPage.locator('html')).toHaveAttribute(
          'data-duo-posture',
          'compact-portrait',
        );
        await expect(safariPage.locator('html')).toHaveAttribute('data-standalone', 'false');
        await flushAnimationFrames(safariPage);
        await expect(findIosA2hsTrigger(safariPage)).toBeHidden();
      } else {
        // Fallback when iOS A2HS guide entry lives inside Settings.
        const settingsDialog = await openSettings(safariPage);
        const settingsTrigger = findIosA2hsTrigger(safariPage, settingsDialog);
        if ((await settingsTrigger.count()) > 0 && (await settingsTrigger.isVisible())) {
          await settingsTrigger.click();
        }
        await expect(safariPage.locator('body')).toContainText(/共享|分享|Share/i);
        await expect(safariPage.locator('body')).toContainText(/添加到主屏幕|主屏幕|Add to Home Screen/i);
      }
    } finally {
      await safariCtx.close();
    }

    // Stage 2: Fresh Standalone PWA Launch (466x678, display-mode: standalone)
    const standaloneCtx = await openIosDuoContext(browser, baseURL, {
      viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_PWA,
    });
    try {
      const standalonePage = await standaloneCtx.newPage();
      await emulateStandalone(standalonePage);
      await installAllModuleMocks(standalonePage, { theme: 'light' });
      await standalonePage.goto('/');

      await expect(standalonePage.locator('html')).toHaveAttribute('data-standalone', 'true');
      await expect(standalonePage.locator('html')).toHaveAttribute(
        'data-duo-posture',
        'compact-portrait',
      );
      await dispatchInstallPrompt(standalonePage, 'accepted');
      await flushAnimationFrames(standalonePage);
      await expect(findInstallActionButton(standalonePage)).toBeHidden();
      await expect(findIosA2hsTrigger(standalonePage)).toBeHidden();

      // Dynamic theme-color sync in standalone launch (light <-> dark).
      await expect
        .poll(async () => (await getActiveThemeColor(standalonePage)).active)
        .toBe(THEME_COLORS.light);
      await setThemeViaSettings(standalonePage, 'dark');
      await expect
        .poll(async () => (await getActiveThemeColor(standalonePage)).active)
        .toBe(THEME_COLORS.dark);
      await setThemeViaSettings(standalonePage, 'light');
      await expect
        .poll(async () => (await getActiveThemeColor(standalonePage)).active)
        .toBe(THEME_COLORS.light);
      await expectNoHorizontalOverflow(standalonePage, 'T4-04 standalone 466x678');
    } finally {
      await standaloneCtx.close();
    }
  });

  test('T4-05: Chromium one-click PWA install, appinstalled lifecycle & post-reload usability', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page, {
      chatReplyText: '安装完成后虚空终端依然保持完整交互响应。[1]',
    });
    await page.goto('/');
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-standalone', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');

    const dispatched = await dispatchInstallPrompt(page, 'accepted');
    expect(dispatched.dispatched).toBe(true);
    expect(dispatched.defaultPrevented).toBe(true);

    const installBtn = findInstallActionButton(page);
    await expect(installBtn).toBeVisible();
    await installBtn.click();

    await expect.poll(() => getInstallPromptCalls(page)).toBe(1);
    await expect(installBtn).toBeHidden();

    // Reload and verify clean ongoing app interactivity.
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-standalone', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await flushAnimationFrames(page);
    await expect(findInstallActionButton(page)).toBeHidden();

    await configureByokKey(page, 'post-install-key');
    await page.locator('#question').fill('安装完成后测试对话交互');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('安装完成后虚空终端依然保持完整交互响应');
    await expectNoHorizontalOverflow(page, 'T4-05 post-install reload');
    expect(pageErrors).toEqual([]);
  });

  test('T4-06: Tabletop desk character voice & lore evening session (dark theme, 3100 -> 3101 -> unfold flat)', async ({
    page,
  }) => {
    await installDetachedAudioSpy(page);
    await emulateNativePosture(page, { type: 'folded', segments: TABLETOP_SEGMENTS });
    const mocks = await installAllModuleMocks(page, { theme: 'dark' });

    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await page.goto('/characters');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.dark);

    // Open Ayaka -> Profile -> Voices -> play voice 3100.
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.getByRole('tab', { name: /^(资料|Profile)$/ }).click();
    await page.getByRole('tab', { name: /^(语音|Voice-overs)$/ }).click();
    await page.getByRole('button', { name: /^(播放语音|Play voice)$/ }).click();

    await waitForActiveAudio(page);
    expect(mocks.counts.voices).toBe(1);

    // Artwork/identity above horizontal midline (475.5), voice player deck below midline, zero crease overlap.
    const [identityBox, playerBox] = await Promise.all([
      page.locator('.character-identity').boundingBox(),
      page.locator('.character-audio-player').boundingBox(),
    ]);
    expect(identityBox).not.toBeNull();
    expect(playerBox).not.toBeNull();
    expect(identityBox!.y).toBeGreaterThanOrEqual(0);
    expect(identityBox!.y + identityBox!.height).toBeLessThanOrEqual(472);
    expect(playerBox!.y).toBeGreaterThanOrEqual(479);
    expect(playerBox!.y + playerBox!.height).toBeLessThanOrEqual(953);
    await expectNoInteractiveButtonsInCrease(
      page,
      'horizontal',
      468,
      483,
      'T4-06 Tabletop Evening Voices',
    );
    await expectNoHorizontalOverflow(page, 'T4-06 tabletop dark voices');

    // Switch to voice 3101 -> verifies 3100 stops and 3101 plays.
    await page.getByRole('button', { name: /^(闲聊·安定|Chat: Serenity)$/ }).click();
    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        return list.every((a) => a.paused && !a.src);
      })
      .toBe(true);

    await page.getByRole('button', { name: /^(播放语音|Play voice)$/ }).click();
    const voice3101Start = await waitForActiveAudio(page);
    expect(mocks.counts.voices).toBe(2);

    // Unfold flat 180° to Inner Landscape (951x585) -> voice 3101 continues playing uninterrupted!
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await setNativePosture(page, 'continuous', [{ left: 0, top: 0, width: 951, height: 585 }]);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
    await expect
      .poll(async () => (await getActiveThemeColor(page)).active)
      .toBe(THEME_COLORS.dark);

    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        const playing = list.find((a) => !a.paused && !a.ended);
        return Boolean(playing && playing.index === voice3101Start.index && playing.currentTime > voice3101Start.currentTime);
      })
      .toBe(true);
    expect(mocks.counts.voices).toBe(2);
    await expectNoHorizontalOverflow(page, 'T4-06 unfolded flat 951x585');
  });

  test('T4-07: Tent mode coffee-shop quick reference (594x368) across Home, Characters & Map with zero clipping', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI);

    // 1. Compact Home Hero fits cleanly inside 368px height
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-landscape');
    await expectNoHorizontalOverflow(page, 'T4-07 tent home');

    const questionBox = await page.locator('#question').boundingBox();
    expect(questionBox).not.toBeNull();
    expect(questionBox!.y).toBeGreaterThanOrEqual(0);
    expect(questionBox!.y + questionBox!.height).toBeLessThanOrEqual(368 + 2);

    // 2. Characters horizontal portrait + stats split
    await page.goto('/characters');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-landscape');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await expect(page.locator('.character-stat-list')).toBeVisible();

    const [portraitBox, statsBox] = await Promise.all([
      page.locator('.character-portrait-stage').boundingBox(),
      page.locator('.character-stat-list').boundingBox(),
    ]);
    expect(portraitBox).not.toBeNull();
    expect(statsBox).not.toBeNull();
    expect(portraitBox!.width).toBeGreaterThan(80);
    expect(statsBox!.x).toBeGreaterThan(portraitBox!.x + 40);
    expect(statsBox!.x + statsBox!.width).toBeLessThanOrEqual(594 + 2);
    await expectNoHorizontalOverflow(page, 'T4-07 tent characters');

    // 3. Map compact 2-column split with ready tiles
    await page.goto('/map');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-landscape');
    const canvas = await flushMapCanvasFrames(page);
    const [catalogBox, canvasBox] = await Promise.all([
      page.locator('aside.map-workspace-catalog').boundingBox(),
      canvas.boundingBox(),
    ]);
    expect(catalogBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox!.x).toBeGreaterThan(catalogBox!.x + 80);
    expect(canvasBox!.width).toBeGreaterThan(200);
    expect(canvasBox!.height).toBeGreaterThan(150);
    expect(canvasBox!.x + canvasBox!.width).toBeLessThanOrEqual(594 + 2);
    await expectNoHorizontalOverflow(page, 'T4-07 tent map');
  });

  test('T4-08: Museum weapon build comparison across fold/unfold -> Artifact check -> Ask Terminal draft handoff', async ({
    page,
  }) => {
    const mocks = await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    // Seed an existing unsent chat draft to verify Ask Terminal preserves and allows restoring it.
    await page.locator('#question').fill('保留原有考据草稿');
    await navigateModule(page, 'museum');
    await expect(page.locator('.museum-workspace')).toBeVisible();

    // Customize auto-selected Homa with NON-default Lv.20 A1 + R5 + Cultivation cumulative at 951x585 (<aside>).
    const aside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('护摩之杖');
    await expect(page.locator('[data-item-id="weapon:13501"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await chooseSelect(page, /^(等级与突破|Level and ascension)$/, '20 · 突破 1', aside);
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');
    await chooseSelect(page, /^(精炼|Refinement)$/, '精炼 5', aside);
    await expect(aside).toContainText('生命值提升40%');

    await aside.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i }).click();
    await chooseSelect(page, /^(突破阶段|Ascension stage)$/i, /突破 2|Phase 2/i, aside);
    const cumBtn = aside.getByRole('button', {
      name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i,
    });
    await cumBtn.click();
    await expect(cumBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');

    // Fold to 382x580 (<Dialog>) -> exact non-default Homa build state preserved
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('护摩之杖');
    await expect(dialog.locator('.museum-stats')).toContainText('153');
    await expect(dialog.locator('.museum-stats')).toContainText('25.4%');
    await expect(dialog.locator('.museum-stats')).not.toContainText('608');
    await expect(dialog.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      dialog.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('.museum-cost')).toContainText('20,000');
    await expectNoHorizontalOverflow(page, 'T4-08 folded homa dialog');

    // Close dialog & inspect Artifact item on outer portrait with NON-default '+0' level (717, not default +20 4,780)
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: /^(圣遗物|Artifacts)$/ }).click();
    await page.locator('[data-item-id="artifact:15001:flower"]').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('角斗士的留恋');
    await chooseSelect(page, /^(圣遗物等级|Artifact level)$/, '+0', dialog);
    await expect(dialog.locator('.museum-stats')).toContainText('717');
    await expect(dialog.locator('.museum-stats')).not.toContainText('4,780');

    // Unfold back to 951x585 (<aside>) -> non-default Artifact state carries over seamlessly
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(dialog).toHaveCount(0);
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('角斗士的留恋');
    await expect(aside.locator('.museum-stats')).toContainText('717');
    await expect(aside.locator('.museum-stats')).not.toContainText('4,780');

    // Click "向终端询问此道具" -> lands on '/' with prefilled unsent prompt & working draft restore
    await aside
      .getByRole('button', { name: /^(向终端询问此道具|Ask the terminal about this item)$/ })
      .click();
    const question = page.locator('#question');
    await expect(question).toBeVisible();
    await expect(question).toHaveValue(/角斗士的留恋/);
    expect(mocks.counts.chat, 'Ask terminal must prefill an unsent draft without auto-sending').toBe(
      0,
    );

    const restoreBtn = page.getByRole('button', { name: /^(恢复之前的草稿|Restore previous draft)$/ });
    await expect(restoreBtn).toBeVisible();
    await restoreBtn.click();
    await expect(question).toHaveValue('保留原有考据草稿');
    await expectNoHorizontalOverflow(page, 'T4-08 back on home');
  });

  test('T4-09: Active SW seamless production rollout defers during live SSE then reloads once and purges stale vt-static-v0', async ({
    browser,
  }, testInfo) => {
    const swSession = await openSwUpdateContext(browser, selfHostedBaseUrl(testInfo));
    try {
      const { page } = swSession;
      const sse = await installControllableSseStream(page, {
        initialText: '线上灰度发布期间，第一段流式回答正在抵达…\n\n',
      });
      await installAllModuleMocks(page, { enableChatRoute: false });

      await page.goto('/');
      await waitForControlledSw(page);

      // Pre-seed stale versioned cache vt-static-v0 to prove v2 SW activate purges old vt-* caches.
      await page.evaluate(async () => {
        const stale = await caches.open('vt-static-v0');
        await stale.put(new Request('/stale-v0-probe'), new Response('stale-v0'));
        (window as unknown as Record<string, unknown>).__vtRolloutSession = 'v1-active';
      });

      await configureByokKey(page, 'prod-rollout-byok-key');
      await page.locator('#question').fill('验证线上发版时流式输出不被打断');
      await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
      await sse.waitForStreamStart();
      await expect(page.locator('.markdown')).toContainText(
        '线上灰度发布期间，第一段流式回答正在抵达',
      );

      // Server deploys v2 /sw.js while SSE stream is active.
      swSession.setVersion('e2e-v2-prod-rollout');
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      await waitForSwWaiting(page);
      expect(await sse.isActive()).toBe(true);

      // Stream MUST keep receiving chunks without any automatic reload!
      await sse.pushDelta('第二段流式内容在等待更新期间安全送达！\n\n');
      await expect(page.locator('.markdown')).toContainText('第二段流式内容在等待更新期间安全送达');
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtRolloutSession),
      ).toBe('v1-active');

      await sse.finish();

      const updateBtn = findUpdateActionButton(page);
      await expect(updateBtn).toBeVisible();

      const { reloadCount } = await awaitSwUpdateReload(page, updateBtn);
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtRolloutSession),
      ).toBeUndefined();
      expect(reloadCount).toBe(1);

      // Stale vt-static-v0 cache MUST be purged by v2 SW activation.
      await expect
        .poll(async () => {
          const { buckets } = await getAllCachedEntries(page);
          return buckets.some((b) => b.cacheName === 'vt-static-v0');
        })
        .toBe(false);
    } finally {
      await swSession.close();
    }
  });

  test('T4-10: Hosted (:3103) multi-user Duo commute (Alice -> Bob isolation, single-pane dialog & zero auth caching)', async ({
    browser,
  }, testInfo) => {
    const hostedCtx = await openHostedContext(browser, hostedBaseUrl(testInfo));
    try {
      const page = await hostedCtx.newPage();
      const mocks = await installAllModuleMocks(page, {
        mode: 'hosted',
        interceptBscQr: false,
        chatReplyText: 'Alice 专属通勤共享考据回复。',
      });

      await page.goto('/');
      await waitForControlledSw(page);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');

      // Alice signs in at 382x580 and sends a shared conversation.
      await navigateModule(page, 'account');
      const accountDialog = page.getByRole('dialog', { name: /^(账户与点数|Account & credits)$/ });
      await expect(accountDialog).toBeVisible();
      await fillAndVerifyOtpInDialog(accountDialog, ALICE_ACCOUNT.email);

      await page.locator('#question').fill('Alice 通勤共享考据问题');
      await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
      await expect(page.locator('.markdown')).toContainText('Alice 专属通勤共享考据回复');
      expect(mocks.counts.chat).toBe(1);

      const aliceDb = `void-terminal:account:${ALICE_ACCOUNT.id}`;
      const bobDb = `void-terminal:account:${BOB_ACCOUNT.id}`;
      await expect.poll(() => listConversationIdsInIdb(page, aliceDb)).not.toEqual([]);
      const aliceIds = await listConversationIdsInIdb(page, aliceDb);

      // Unfold live to Inner Landscape (951x585), open single-pane Account dialog, and sign out.
      await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
      await navigateModule(page, 'account');
      await expect(accountDialog).toBeVisible();
      await expect(accountDialog).toContainText(ALICE_ACCOUNT.email);
      await expectSinglePaneDialog(page, 475.5);

      await accountDialog.getByRole('button', { name: /^(登出|Sign out|Log out)$/ }).click();
      await expect(accountDialog.getByLabel(/^(邮箱|Email)$/)).toBeVisible();
      await expect(page.locator('.markdown')).toHaveCount(0);

      // Bob signs in -> Alice's conversation MUST NOT leak into Bob's UI or IndexedDB namespace.
      await fillAndVerifyOtpInDialog(accountDialog, BOB_ACCOUNT.email);
      await expect(page.locator('.markdown')).toHaveCount(0);

      const expandBtn = page.getByRole('button', { name: /^(展开菜单|Expand menu)$/ }).first();
      if ((await expandBtn.count()) > 0 && (await expandBtn.isVisible())) {
        await expandBtn.click();
      }
      await expect(
        page.locator('.history-row').filter({ hasText: /Alice/ }),
        'Alice history must never appear in Bob sidebar',
      ).toHaveCount(0);

      const bobIds = await listConversationIdsInIdb(page, bobDb);
      expect(bobIds).toEqual([]);
      expect(await listConversationIdsInIdb(page, aliceDb)).toEqual(aliceIds);

      // Zero /api/account, /api/auth/*, or /api/chat entries in CacheStorage.
      const { allUrls } = await getAllCachedEntries(page);
      const leakedSensitive = allUrls.filter((u) => {
        const pathname = new URL(u).pathname;
        return (
          pathname.startsWith('/api/account') ||
          pathname.startsWith('/api/auth/') ||
          pathname.startsWith('/api/chat') ||
          pathname.startsWith('/api/support/bsc-qr')
        );
      });
      expect(leakedSensitive).toEqual([]);
      await expectNoHorizontalOverflow(page, 'T4-10 hosted multi-user 951x585');
    } finally {
      await hostedCtx.close();
    }
  });

  test('T4-11: Split View (385x571) multitasking + virtual keyboard multiline note-taking & send', async ({
    page,
  }) => {
    await emulateVirtualKeyboard(page);
    await installAllModuleMocks(page, {
      chatReplyText: '分屏笔记考据回复已完整呈现，无溢出且无自动缩放。[1]',
    });

    await page.setViewportSize(DUO_VIEWPORTS.SPLIT_VIEW_SAFARI);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expectNoHorizontalOverflow(page, 'T4-11 split view initial');

    await configureByokKey(page, 'split-view-vk-key');

    const question = page.locator('#question');
    await question.focus();
    const fontSize = await question.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize, 'Split view composer input must be >= 16px to prevent iOS Safari zoom').toBeGreaterThanOrEqual(
      16,
    );

    // Open virtual keyboard (240px inset) and type multiline lore question.
    await setVirtualKeyboard(page, 240);
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
        ),
      )
      .toBe('240px');

    const multilineNote = '分屏笔记第一行：记录草神与大慈树王线索\n分屏笔记第二行：核对须弥典籍出处\n分屏笔记第三行：请给出考据总结';
    await question.fill(multilineNote);
    await expect(question).toHaveValue(multilineNote);
    await expectNoHorizontalOverflow(page, 'T4-11 split view keyboard open');

    // Dismiss virtual keyboard and send question.
    await setVirtualKeyboard(page, 0);
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'closed');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
        ),
      )
      .toBe('0px');

    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText(
      '分屏笔记考据回复已完整呈现，无溢出且无自动缩放',
    );
    await expectNoHorizontalOverflow(page, 'T4-11 split view answer rendered');
  });

  test('T4-12: Settings offline cache clear preserves IndexedDB, preferences & unrelated caches then cleanly re-warms', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installAllModuleMocks(page);
    await page.goto('/');
    await waitForControlledSw(page);

    // Populate vt-* static and asset caches across modules.
    await page.goto('/museum');
    await expect(page.locator('.museum-workspace')).toBeVisible();
    await page.goto('/characters');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.goto('/');

    // Seed IndexedDB conversation and unrelated origin cache bucket.
    await seedConversationInIdb(
      page,
      'void-terminal',
      buildLongConversation('t4-12-survive-conv', '缓存清理保留对话'),
    );
    await page.evaluate(async () => {
      const other = await caches.open('unrelated-origin-cache');
      await other.put(new Request('/unrelated-keep'), new Response('keep-intact'));
    });

    const prefsBefore = await page.evaluate(() => localStorage.getItem('void.preferences'));
    expect(prefsBefore).not.toBeNull();

    // Confirm vt-* caches are populated before clearing.
    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        return buckets
          .filter((b) => b.cacheName.startsWith('vt-'))
          .reduce((acc, b) => acc + b.urls.length, 0);
      })
      .toBeGreaterThan(0);

    // Open Settings -> Clear Offline Cache.
    const settingsDialog = await openSettings(page);
    const clearBtn = findClearCacheButton(settingsDialog);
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

    // Verify IndexedDB conversation, void.preferences, and unrelated-origin-cache all survived.
    expect(await listConversationIdsInIdb(page, 'void-terminal')).toContain('t4-12-survive-conv');
    expect(await page.evaluate(() => localStorage.getItem('void.preferences'))).toBe(prefsBefore);
    const { buckets: afterClearBuckets } = await getAllCachedEntries(page);
    const unrelatedBucket = afterClearBuckets.find((b) => b.cacheName === 'unrelated-origin-cache');
    expect(unrelatedBucket).toBeDefined();
    expect(unrelatedBucket!.urls.some((u) => new URL(u).pathname === '/unrelated-keep')).toBe(true);

    await closeSettings(page, settingsDialog);

    // Navigate again and confirm controlling SW cleanly re-warms static cache.
    await page.goto('/characters');
    await expect(page.locator('.character-workspace')).toBeVisible();
    await page.goto('/museum');
    await expect(page.locator('.museum-workspace')).toBeVisible();

    await expect
      .poll(async () => {
        const { buckets } = await getAllCachedEntries(page);
        const staticUrls = buckets
          .filter((b) => b.cacheName.startsWith('vt-static'))
          .flatMap((b) => b.urls);
        return staticUrls.filter((u) => u.includes('/_next/static/')).length;
      })
      .toBeGreaterThan(0);

    await expectNoHorizontalOverflow(page, 'T4-12 post re-warm museum');
    expect(pageErrors).toEqual([]);
  });
});
