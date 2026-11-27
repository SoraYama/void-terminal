import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  ALICE_ACCOUNT,
  DEFAULT_BSC_ADDRESS,
  DUO_VIEWPORTS,
  LONG_CHAT_SECTIONS,
  THEME_COLORS,
  awaitSwUpdateReload,
  buildLongConversation,
  chooseSelect,
  clickVisibleInlineCitation,
  configureByokKey,
  emulateNativePosture,
  emulateVirtualKeyboard,
  expectNoHorizontalOverflow,
  expectNoInteractiveButtonsInCrease,
  findOfflineBanner,
  findUpdateActionButton,
  flushMapCanvasFrames,
  getActiveThemeColor,
  getAllCachedEntries,
  getPlayedAudio,
  guardPwaDuoSuite,
  hostedBaseUrl,
  installAllModuleMocks,
  installControllableSseStream,
  installDetachedAudioSpy,
  navigateModule,
  openHostedContext,
  openSwUpdateContext,
  seedConversationInIdb,
  selectPostureInUi,
  selfHostedBaseUrl,
  setLocaleViaSettings,
  setNativePosture,
  setThemeViaSettings,
  setVirtualKeyboard,
  waitForActiveAudio,
  waitForControlledSw,
  waitForSwWaiting,
} from './_helpers';

guardPwaDuoSuite();

const BOOK_SEGMENTS = [
  { left: 0, top: 0, width: 468, height: 585 },
  { left: 483, top: 0, width: 468, height: 585 },
];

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

async function signInHostedOtp(page: Page, email: string): Promise<void> {
  await navigateModule(page, 'account');
  const dialog = page.getByRole('dialog', { name: /^(账户与点数|Account & credits)$/ });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/^(邮箱|Email)$/).fill(email);
  await dialog.getByRole('button', { name: /^(发送验证码|Send code)$/ }).click();
  await dialog.getByLabel(/^(验证码|Verification code|Code)$/).fill('123456');
  await dialog.getByRole('button', { name: /^(验证并登录|Verify and sign in|Verify & sign in)$/ }).click();
  await expect(dialog).toHaveCount(0);
}

// ============================================================================
// Tier 3 — Pairwise Cross-Feature Combination Matrix (9 tests: T3-01..T3-09)
// ============================================================================

test.describe('Tier 3: Pairwise Cross-Feature Combinations', () => {
  test('T3-01: Theme x theme-color meta x all 5 Duo postures keep colors and layout synchronized', async ({
    page,
  }) => {
    await installAllModuleMocks(page, { theme: 'light' });

    const assertThemeColorSynced = async (expectedTheme: 'light' | 'dark', label: string) => {
      const expectedHex = THEME_COLORS[expectedTheme];
      await expect(page.locator('html')).toHaveAttribute('data-theme', expectedTheme);
      await expect
        .poll(async () => (await getActiveThemeColor(page)).active, {
          message: `${label}: <meta name="theme-color"> must sync to ${expectedHex}`,
        })
        .toBe(expectedHex);

      const inspection = await getActiveThemeColor(page);
      const unconditioned = inspection.all.filter((m) => !m.media && m.content);
      for (const meta of unconditioned) {
        expect(meta.content, `${label}: stale theme-color meta detected`).toBe(expectedHex);
      }
    };

    const matrix = [
      {
        label: 'compact-portrait (382x580)',
        vp: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
        url: '/',
        posture: 'compact-portrait',
      },
      {
        label: 'inner-portrait (669x867)',
        vp: DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI,
        url: '/',
        posture: 'inner-portrait',
      },
      {
        label: 'inner-landscape (951x585)',
        vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
        url: '/',
        posture: 'inner-landscape',
      },
      {
        label: 'book-folded (951x585?duoPosture=book)',
        vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
        url: '/?duoPosture=book',
        posture: 'book-folded',
      },
      {
        label: 'tabletop-folded (669x951?duoPosture=tabletop)',
        vp: DUO_VIEWPORTS.INNER_PORTRAIT_PWA,
        url: '/?duoPosture=tabletop',
        posture: 'tabletop-folded',
      },
    ] as const;

    let currentTheme: 'light' | 'dark' = 'light';

    for (const entry of matrix) {
      await page.setViewportSize(entry.vp);
      await page.goto(entry.url);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', entry.posture);
      await assertThemeColorSynced(currentTheme, `${entry.label} initial (${currentTheme})`);
      await expectNoHorizontalOverflow(page, `${entry.label} ${currentTheme}`);

      const toggledTheme: 'light' | 'dark' = currentTheme === 'light' ? 'dark' : 'light';
      await setThemeViaSettings(page, toggledTheme);
      currentTheme = toggledTheme;

      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', entry.posture);
      await assertThemeColorSynced(currentTheme, `${entry.label} toggled (${currentTheme})`);
      await expectNoHorizontalOverflow(page, `${entry.label} ${currentTheme}`);
    }
  });

  test('T3-02: Active SSE x fold/unfold x docked SourceDrawer x reading scroll anchor', async ({
    page,
  }) => {
    const sse = await installControllableSseStream(page, {
      initialText: LONG_CHAT_SECTIONS,
      includeSources: true,
    });
    await installAllModuleMocks(page, { enableChatRoute: false });

    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await configureByokKey(page, 't3-02-sse-fold-key');

    await page.locator('#question').fill('测试流式考据期间展开双卷与折合外屏连续性');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await sse.waitForStreamStart();
    await expect(page.locator('.markdown')).toContainText('旅途的第 32 幕');

    // Scroll up to pause auto-follow while stream remains open.
    const scroll = page.locator('.chat-scroll');
    const anchorTop = await scroll.evaluate((el) => {
      const target = Math.min(520, Math.max(200, Math.floor(el.scrollHeight / 3)));
      el.scrollTop = target;
      el.dispatchEvent(new Event('scroll'));
      return el.scrollTop;
    });
    expect(anchorTop).toBeGreaterThan(100);

    // Open a visible inline citation [1] -> inline docked complementary SourceDrawer beside .chat-scroll (zero modal dialog).
    await clickVisibleInlineCitation(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const dockedDrawer = findDockedSourceDrawer(page);
    await expect(dockedDrawer).toBeVisible();
    expect(
      await scroll.evaluate((el) => el.scrollTop),
      'Clicking visible inline citation must not reset .chat-scroll',
    ).toBeGreaterThan(80);

    const [chatBox, drawerBox] = await Promise.all([
      scroll.boundingBox(),
      dockedDrawer.boundingBox(),
    ]);
    expect(chatBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x).toBeGreaterThanOrEqual(chatBox!.x + chatBox!.width - 6);

    // Non-blocking: composer remains interactive while docked drawer is open and SSE is streaming.
    await expect(page.locator('#question')).toBeEditable();
    expect(await sse.isActive()).toBe(true);

    // Fold live to Outer Portrait (382x580) while SSE stream continues.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    expect(await sse.isActive()).toBe(true);

    await sse.pushDelta('\n\n### 旅途的第 33 幕 · 外屏折合增量\n\n折合至外屏时流式内容仍持续写入。\n\n');
    await expect(page.locator('.markdown')).toContainText('旅途的第 33 幕 · 外屏折合增量');

    const foldedScrollTop = await scroll.evaluate((el) => el.scrollTop);
    expect(foldedScrollTop, 'Fold transition must not reset paused reading scroll anchor to 0').toBeGreaterThan(
      80,
    );
    await expectNoHorizontalOverflow(page, 'T3-02 folded 382x580 active SSE');

    // Unfold live back to Inner Landscape (951x585) -> docked SourceDrawer returns & stream completes.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(dockedDrawer).toBeVisible();

    await sse.pushDelta('\n\n### 旅途的第 34 幕 · 展开双卷收尾\n\n完整考据答案无丢帧收束。\n');
    await sse.finish();

    await expect(page.locator('.markdown')).toContainText('旅途的第 1 幕');
    await expect(page.locator('.markdown')).toContainText('旅途的第 33 幕 · 外屏折合增量');
    await expect(page.locator('.markdown')).toContainText('旅途的第 34 幕 · 展开双卷收尾');
    expect(await sse.getRequestCount()).toBe(1);

    const unfoldedScrollTop = await scroll.evaluate((el) => el.scrollTop);
    expect(unfoldedScrollTop, 'Unfold transition must preserve reading scroll anchor').toBeGreaterThan(
      80,
    );
    await expectNoHorizontalOverflow(page, 'T3-02 unfolded 951x585 completed SSE');
  });

  test('T3-03: Museum customization x fold/unfold x zh-CN -> en language switch preserves state & localization', async ({
    page,
  }) => {
    await installAllModuleMocks(page, { locale: 'zh-CN' });
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/museum');

    // Dual-pane auto-selects weapon:13501 via replaceState; wait directly without pushing a duplicate history entry.
    const aside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('护摩之杖');
    await expect(page.locator('[data-item-id="weapon:13501"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Select NON-default level ('20 · 突破 1' -> 153 / 25.4%, not default 90 -> 608) & refinement 5.
    await chooseSelect(page, /^(等级与突破|Level and ascension)$/, '20 · 突破 1', aside);
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');

    await chooseSelect(page, /^(精炼|Refinement)$/, '精炼 5', aside);
    await expect(aside).toContainText('生命值提升40%');

    await aside.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i }).click();
    await chooseSelect(page, /^(突破阶段|Ascension stage)$/i, /突破 2|Phase 2/i, aside);
    const asideCumBtn = aside.getByRole('button', {
      name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i,
    });
    await asideCumBtn.click();
    await expect(asideCumBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');

    const initialScroll = await page.locator('.museum-detail-scroll').evaluate((el) => {
      const target = Math.min(180, Math.max(0, el.scrollHeight - el.clientHeight));
      el.scrollTop = target;
      el.dispatchEvent(new Event('scroll'));
      return { scrollTop: el.scrollTop, scrollable: el.scrollHeight > el.clientHeight + 20 };
    });
    expect(initialScroll.scrollable, 'Museum Cultivation detail must overflow at 951x585').toBe(
      true,
    );
    expect(
      initialScroll.scrollTop,
      'Museum detail scrollTop must exceed 20px before fold',
    ).toBeGreaterThan(20);

    // Fold live to 382x580 -> transitions to <Dialog> preserving non-default stats, tab, cumulative toggle & scrollTop.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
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
    await expect
      .poll(() => page.locator('.museum-mobile-detail').evaluate((el) => el.scrollTop), {
        message: 'Museum <Dialog> must preserve scrollTop > 0 after fold from <aside>',
      })
      .toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page, 'T3-03 folded 382x580 zh-CN');

    // Unfold live back to 951x585 (<aside>) in zh-CN -> preserves non-default level, refinement, Cultivation & scrollTop.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(dialog).toHaveCount(0);
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('护摩之杖');
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');
    await expect(aside.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      aside.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');
    await expect
      .poll(() => page.locator('.museum-detail-scroll').evaluate((el) => el.scrollTop), {
        message: 'Museum <aside> must preserve scrollTop > 0 after unfolding back from <Dialog>',
      })
      .toBeGreaterThan(0);

    await aside.getByRole('tab').first().click();
    await expect(aside).toContainText('生命值提升40%');
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');
    await expectNoHorizontalOverflow(page, 'T3-03 unfolded 951x585 zh-CN');

    // Switch language zh-CN -> en at 951x585 (selectedKey includes language per PROJECT.md contract).
    await setLocaleViaSettings(page, 'en');
    await expect(page.getByRole('heading', { name: 'Compendium', exact: true })).toBeVisible();
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('Staff of Homa');

    // Fold to 382x580 (<Dialog>) and customize Staff of Homa in English with non-default selections.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('Staff of Homa');

    await chooseSelect(page, /^(等级与突破|Level and ascension)$/, '20 · Ascension 1', dialog);
    await expect(dialog.locator('.museum-stats')).toContainText('153');
    await expect(dialog.locator('.museum-stats')).toContainText('25.4%');
    await expect(dialog.locator('.museum-stats')).not.toContainText('608');

    await chooseSelect(page, /^(精炼|Refinement)$/, 'Rank 5', dialog);
    await expect(dialog).toContainText('HP increased by 40%');

    await dialog.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i }).click();
    await chooseSelect(page, /^(突破阶段|Ascension stage)$/i, /突破 2|Phase 2/i, dialog);
    const enDialogCumBtn = dialog.getByRole('button', {
      name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i,
    });
    await enDialogCumBtn.click();
    await expect(enDialogCumBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('.museum-cost')).toContainText('20,000');
    await expect(dialog).toContainText('Grain of Aerosiderite');
    await expectNoHorizontalOverflow(page, 'T3-03 folded 382x580 en');

    // Resize live 382x580 -> Inner Portrait (669x867) -> stays <Dialog> with localized customizations intact.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
    await expect(aside).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('Staff of Homa');
    await expect(dialog.locator('.museum-stats')).toContainText('153');
    await expect(dialog.locator('.museum-stats')).not.toContainText('608');
    await expect(dialog.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      dialog.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('.museum-cost')).toContainText('20,000');
    await expect(dialog).toContainText('Grain of Aerosiderite');
    await expectNoHorizontalOverflow(page, 'T3-03 inner-portrait 669x867 en');

    // Resize live 669x867 -> Inner Landscape (951x585) -> transitions to <aside> with all en customizations intact.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(dialog).toHaveCount(0);
    await expect(aside).toBeVisible();
    await expect(aside.locator('h2')).toHaveText('Staff of Homa');
    await expect(aside.getByRole('tab', { name: /^(培养|Ascension|Cultivation)$/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(
      aside.getByRole('button', { name: /^(累计至此阶段|Cumulative to this stage|Cumulative)/i }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(aside.locator('.museum-cost')).toContainText('20,000');
    await expect(aside).toContainText('Grain of Aerosiderite');

    // Switch back to Details tab to verify non-default Lv.20 A1 + Rank 5 survived across 382 -> 669 -> 951 in en.
    await aside.getByRole('tab').first().click();
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');
    await expect(aside).toContainText('HP increased by 40%');
    await expectNoHorizontalOverflow(page, 'T3-03 unfolded 951x585 en');
  });

  test('T3-04: Character detached voice <audio> x Tabletop Voice Deck x fold/unfold x voice/tab stop contract', async ({
    page,
  }) => {
    await installDetachedAudioSpy(page);
    await emulateNativePosture(page, {
      type: 'continuous',
      segments: [{ left: 0, top: 0, width: 951, height: 585 }],
    });
    const mocks = await installAllModuleMocks(page);

    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/characters');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');

    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.getByRole('tab', { name: /^(资料|Profile)$/ }).click();
    await page.getByRole('tab', { name: /^(语音|Voice-overs)$/ }).click();
    await page.getByRole('button', { name: /^(播放语音|Play voice)$/ }).click();

    const started = await waitForActiveAudio(page);
    expect(mocks.counts.voices).toBe(1);

    // Half-fold into Tabletop (669x951 native vertical segments) WITHOUT reloading page.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await setNativePosture(page, 'folded', TABLETOP_SEGMENTS);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    // Verify same detached Audio instance continues playing uninterrupted with monotonic currentTime.
    let tabletopTime = started.currentTime;
    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        if (list.length !== 1 || list[0]!.paused || list[0]!.ended) return false;
        tabletopTime = list[0]!.currentTime;
        return tabletopTime > started.currentTime;
      })
      .toBe(true);
    expect(mocks.counts.voices).toBe(1);

    // Tabletop geometry: identity/portrait above midline (475.5), voice player deck below midline.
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
      'T3-04 Tabletop Voice Deck',
    );
    await expectNoHorizontalOverflow(page, 'T3-04 tabletop characters');

    // Fold to Outer Portrait (382x580) -> same audio instance STILL playing uninterrupted.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await setNativePosture(page, 'continuous', [{ left: 0, top: 0, width: 382, height: 580 }]);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');

    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        return (
          list.length === 1 &&
          !list[0]!.paused &&
          !list[0]!.ended &&
          list[0]!.currentTime > tabletopTime
        );
      })
      .toBe(true);
    expect(mocks.counts.voices).toBe(1);
    await expectNoHorizontalOverflow(page, 'T3-04 folded 382x580 characters');

    // Preserved stop contract: switching to voice 3101 stops previous audio, and switching tabs stops playback.
    await page.getByRole('button', { name: /^(闲聊·安定|Chat: Serenity)$/ }).click();
    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        return list.every((a) => a.paused && !a.src);
      })
      .toBe(true);

    await page.getByRole('button', { name: /^(播放语音|Play voice)$/ }).click();
    await waitForActiveAudio(page);
    expect(mocks.counts.voices).toBe(2);

    await page.getByRole('tab', { name: /^(属性|Attributes)$/ }).click();
    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        return list.every((a) => a.paused && !a.src);
      })
      .toBe(true);
  });

  test('T3-05: Map pan/zoom/pin x collapsible filters x fold/unfold x Book/Tabletop stages', async ({
    page,
  }) => {
    await emulateNativePosture(page, {
      type: 'continuous',
      segments: [{ left: 0, top: 0, width: 382, height: 580 }],
    });
    await installAllModuleMocks(page);

    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/map');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    const canvas = await flushMapCanvasFrames(page);
    await expectNoHorizontalOverflow(page, 'T3-05 382x580 initial map');

    // Interact with collapsible filter toggle on compact portrait (unconditional visibility + aria-expanded verification).
    const catalogAside = page.locator('aside.map-workspace-catalog');
    const filterToggleRe =
      /选择探索范围|筛选|地图目录|筛选面板|收起筛选|展开筛选|choose an area|filter|catalog/i;
    const filterToggle = catalogAside
      .locator('button, summary')
      .filter({ hasText: filterToggleRe })
      .or(catalogAside.getByRole('button', { name: filterToggleRe }))
      .first();
    await expect(filterToggle).toBeVisible();

    const filtersPanel = catalogAside.locator('.map-workspace-filters');
    const beforeFilterState = {
      expanded: await filterToggle.getAttribute('aria-expanded'),
      visible: await filtersPanel.isVisible(),
    };
    await filterToggle.click();

    const expectedVisibleAfterClick = !beforeFilterState.visible;
    if (expectedVisibleAfterClick) {
      await expect(filtersPanel).toBeVisible();
    } else {
      await expect(filtersPanel).toBeHidden();
    }
    if (beforeFilterState.expanded !== null) {
      const nextExpanded = beforeFilterState.expanded === 'true' ? 'false' : 'true';
      await expect(filterToggle).toHaveAttribute('aria-expanded', nextExpanded);
    }
    if (expectedVisibleAfterClick) {
      // Collapse back so map viewport stays spacious for pin interaction.
      await filterToggle.click();
      await expect(filtersPanel).toBeHidden();
      if (beforeFilterState.expanded !== null) {
        await expect(filterToggle).toHaveAttribute('aria-expanded', 'false');
      }
    }

    // Zoom in and select marker 33877.
    await page.getByRole('button', { name: /^(放大地图|Zoom in map)$/ }).click();
    await expect
      .poll(async () => Number(await canvas.getAttribute('data-zoom')))
      .toBeGreaterThan(1);

    const pointsDetails = page.locator('details.resource-map-points');
    if ((await pointsDetails.getAttribute('open')) === null) {
      await pointsDetails.locator('summary').click();
    }
    await page.locator('[data-map-point="33877"]').click();
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    await flushMapCanvasFrames(page);

    // Unfold live to Inner Landscape (951x585) -> full-height dual-pane preserves zoom & pin.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await setNativePosture(page, 'continuous', [{ left: 0, top: 0, width: 951, height: 585 }]);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await flushMapCanvasFrames(page);
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    expect(Number(await canvas.getAttribute('data-zoom'))).toBeGreaterThan(1);

    const [dualCatalogBox, dualCanvasBox] = await Promise.all([
      page.locator('aside.map-workspace-catalog').boundingBox(),
      canvas.boundingBox(),
    ]);
    expect(dualCatalogBox).not.toBeNull();
    expect(dualCanvasBox).not.toBeNull();
    expect(dualCanvasBox!.x).toBeGreaterThan(dualCatalogBox!.x + 100);
    await expectNoHorizontalOverflow(page, 'T3-05 unfolded 951x585 map');

    // Engage Book Pose (native horizontal segments) -> zoom & pin stay intact.
    await setNativePosture(page, 'folded', BOOK_SEGMENTS);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    expect(Number(await canvas.getAttribute('data-zoom'))).toBeGreaterThan(1);
    await expectNoHorizontalOverflow(page, 'T3-05 book-folded map');

    // Engage Tabletop Flex Mode (669x951 native vertical segments) -> canvas upper, filter/pin deck lower.
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await setNativePosture(page, 'folded', TABLETOP_SEGMENTS);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');
    await flushMapCanvasFrames(page);
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    expect(Number(await canvas.getAttribute('data-zoom'))).toBeGreaterThan(1);

    const [ttCanvasBox, ttCatalogBox] = await Promise.all([
      canvas.boundingBox(),
      page.locator('aside.map-workspace-catalog').boundingBox(),
    ]);
    expect(ttCanvasBox).not.toBeNull();
    expect(ttCatalogBox).not.toBeNull();
    expect(ttCanvasBox!.y).toBeGreaterThanOrEqual(0);
    expect(ttCanvasBox!.y + ttCanvasBox!.height).toBeLessThanOrEqual(472);
    expect(ttCatalogBox!.y).toBeGreaterThanOrEqual(479);
    expect(ttCatalogBox!.y + ttCatalogBox!.height).toBeLessThanOrEqual(953);
    await expectNoInteractiveButtonsInCrease(page, 'horizontal', 468, 483, 'T3-05 Tabletop Map');
    await expectNoHorizontalOverflow(page, 'T3-05 tabletop map');
  });

  test('T3-06: Hosted (:3103) vs Self-Hosted (:3102) x active SW x account isolation & offline banner', async ({
    browser,
    context,
    page,
  }, testInfo) => {
    const assertZeroSensitiveCaches = (urls: string[], label: string) => {
      const leaked = urls.filter((u) => {
        const pathname = new URL(u).pathname;
        return (
          pathname.startsWith('/api/account') ||
          pathname.startsWith('/api/auth/') ||
          pathname.startsWith('/api/support/bsc-qr') ||
          pathname.startsWith('/api/chat') ||
          pathname.startsWith('/api/')
        );
      });
      expect(leaked, `${label} must never cache sensitive/API responses`).toEqual([]);
    };

    // Part 1: Hosted mode (:3103)
    const hostedCtx = await openHostedContext(browser, hostedBaseUrl(testInfo));
    try {
      const hostedPage = await hostedCtx.newPage();
      const hostedMocks = await installAllModuleMocks(hostedPage, {
        mode: 'hosted',
        interceptBscQr: false,
      });
      await hostedPage.goto('/');
      await waitForControlledSw(hostedPage);

      // Alice OTP sign-in
      await signInHostedOtp(hostedPage, ALICE_ACCOUNT.email);
      expect(hostedMocks.counts.authSendCode).toBeGreaterThanOrEqual(1);
      expect(hostedMocks.counts.authVerifyCode).toBeGreaterThanOrEqual(1);
      expect(hostedMocks.counts.account).toBeGreaterThanOrEqual(1);

      // Live /api/support/bsc-qr?address=... returns real HTTP 200 PNG and is never cached by SW.
      const qr = await hostedPage.evaluate(async (addr) => {
        const res = await fetch(`/api/support/bsc-qr?address=${encodeURIComponent(addr)}`);
        const buf = await res.arrayBuffer();
        return {
          status: res.status,
          contentType: res.headers.get('content-type') ?? '',
          byteLength: buf.byteLength,
        };
      }, DEFAULT_BSC_ADDRESS);
      expect(qr.status).toBe(200);
      expect(qr.contentType).toContain('image/png');
      expect(qr.byteLength).toBeGreaterThan(100);

      const hostedCached = await getAllCachedEntries(hostedPage);
      assertZeroSensitiveCaches(hostedCached.allUrls, 'hosted (:3103)');

      // Seed Alice's isolated IndexedDB namespace and verify offline readability + recovery.
      await seedConversationInIdb(
        hostedPage,
        `void-terminal:account:${ALICE_ACCOUNT.id}`,
        buildLongConversation('alice-offline-record', 'Alice 离线私有记录'),
      );
      const readsBefore = hostedMocks.counts.account;
      await hostedPage.reload();
      await expect.poll(() => hostedMocks.counts.account).toBeGreaterThan(readsBefore);
      await expect(
        hostedPage.locator('.sidebar .history-row').filter({ hasText: 'Alice 离线私有记录' }),
      ).toHaveCount(1);

      try {
        hostedMocks.setOffline(true);
        await hostedCtx.setOffline(true);

        await expect(findOfflineBanner(hostedPage)).toBeVisible();
        await openHistoryByTitle(hostedPage, 'Alice 离线私有记录');
        await expect(hostedPage.locator('.markdown')).toContainText('旅途的第 1 幕');

        const statusBeforeOnline = hostedMocks.counts.status;
        hostedMocks.setOffline(false);
        await hostedCtx.setOffline(false);

        await expect(findOfflineBanner(hostedPage)).toBeHidden();
        await expect.poll(() => hostedMocks.counts.status).toBeGreaterThan(statusBeforeOnline);
      } finally {
        hostedMocks.setOffline(false);
        await hostedCtx.setOffline(false);
      }
    } finally {
      await hostedCtx.close();
    }

    // Part 2: Self-hosted mode (:3102)
    const selfMocks = await installAllModuleMocks(page, {
      mode: 'self-hosted',
      chatReplyText: '自托管模式 BYOK 实时考据回答。[1]',
    });
    await page.goto('/');
    await waitForControlledSw(page);

    await configureByokKey(page, 't3-06-byok-memory-only');
    await page.locator('#question').fill('自托管模式下验证零账户请求与零缓存');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('自托管模式 BYOK 实时考据回答');

    expect(selfMocks.counts.account, 'Self-hosted mode must make zero /api/account calls').toBe(0);
    expect(selfMocks.counts.chat).toBe(1);

    const selfCached = await getAllCachedEntries(page);
    assertZeroSensitiveCaches(selfCached.allUrls, 'self-hosted (:3102)');

    try {
      selfMocks.setOffline(true);
      await context.setOffline(true);
      await expect(findOfflineBanner(page)).toBeVisible();

      const statusBeforeOnline = selfMocks.counts.status;
      selfMocks.setOffline(false);
      await context.setOffline(false);

      await expect(findOfflineBanner(page)).toBeHidden();
      await expect.poll(() => selfMocks.counts.status).toBeGreaterThan(statusBeforeOnline);
    } finally {
      selfMocks.setOffline(false);
      await context.setOffline(false);
    }
  });

  test('T3-07: Manual Posture Switcher x reload persistence x non-clobbering ?duoPosture= x Auto reset', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');

    // Manual tabletop selection persists across reload.
    await selectPostureInUi(page, 'tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    // ?duoPosture=book previews book-folded temporarily WITHOUT overwriting stored tabletop preference.
    await page.goto('/?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    // Reset to auto in UI -> reverts to heuristic matching live viewport & tracks live resize.
    await selectPostureInUi(page, 'auto');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');

    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
  });

  test('T3-08: Library Book Spread x iOS touch selectionchange quote capture x fold to outer portrait', async ({
    page,
  }) => {
    await emulateNativePosture(page, { type: 'folded', segments: BOOK_SEGMENTS });
    await installAllModuleMocks(page);

    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toContainText('第60段');

    const bookSpread = await page.evaluate(() => {
      const reading = document.querySelector<HTMLElement>('.reading-text');
      const assistant = document.querySelector<HTMLElement>('aside.reading-assistant');
      if (!reading) return null;
      const cs = getComputedStyle(reading);
      const colCount = parseInt(cs.columnCount, 10);
      const colGap = parseFloat(cs.columnGap);
      const rr = reading.getBoundingClientRect();
      const ar = assistant ? assistant.getBoundingClientRect() : null;
      return {
        colCount: Number.isFinite(colCount) ? colCount : 1,
        colGap: Number.isFinite(colGap) ? colGap : 0,
        readingLeft: rr.left,
        readingRight: rr.right,
        readingWidth: rr.width,
        assistantLeft: ar ? ar.left : null,
        assistantTop: ar ? ar.top : null,
        assistantWidth: ar ? ar.width : 0,
        viewportHeight: window.innerHeight,
      };
    });
    expect(bookSpread).not.toBeNull();
    const isDualPaneBookSpread =
      bookSpread!.assistantLeft !== null &&
      bookSpread!.assistantWidth > 120 &&
      bookSpread!.readingLeft < 468 &&
      bookSpread!.assistantLeft >= 463 &&
      bookSpread!.assistantLeft >= bookSpread!.readingRight - 12 &&
      bookSpread!.assistantTop! < bookSpread!.viewportHeight;
    const isMultiColumnBookSpread =
      bookSpread!.colCount >= 2 &&
      bookSpread!.colGap >= 16 &&
      bookSpread!.readingWidth >= 600;
    expect(
      isDualPaneBookSpread || isMultiColumnBookSpread,
      `T3-08 Book Pose Library must render dual-pane or 2-column spread across vertical hinge; got ${JSON.stringify(bookSpread)}`,
    ).toBe(true);
    await expectNoInteractiveButtonsInCrease(
      page,
      'vertical',
      463,
      488,
      'T3-08 Book Spread Library',
    );
    await expectNoHorizontalOverflow(page, 'T3-08 book-folded library spread');

    // Select text and dispatch ONLY selectionchange (no mouseup / touchend, emulating iOS Safari touch selection).
    const firstPara = page.locator('.reading-text p').first();
    await expect(firstPara).toBeVisible();
    await firstPara.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });

    const selectionBar = page.locator('.selection-bar');
    await expect(selectionBar).toBeVisible();
    await expect(selectionBar).toContainText('第1段');

    const askSelectionBtn = selectionBar.getByRole('button', {
      name: /^(询问这段原文|Ask about selected text)$/,
    });
    await expect(askSelectionBtn).toBeVisible();
    await askSelectionBtn.click();

    // Fold live to Outer Portrait (382x580) immediately after triggering quote transfer.
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await setNativePosture(page, 'continuous', [{ left: 0, top: 0, width: 382, height: 580 }]);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');

    const question = page.locator('#question');
    await expect(question).toBeVisible();
    await expect(question).toHaveValue(/第1段/);
    await expectNoHorizontalOverflow(page, 'T3-08 folded 382x580 after quote capture');
  });

  test('T3-09: Active SW update x open virtual keyboard x unsent draft protection & guarded reload', async ({
    browser,
  }, testInfo) => {
    const swSession = await openSwUpdateContext(browser, selfHostedBaseUrl(testInfo), {
      viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
    });
    try {
      const { page } = swSession;
      await emulateVirtualKeyboard(page);
      await installAllModuleMocks(page);

      await page.goto('/');
      await waitForControlledSw(page);

      await page.evaluate(() => {
        (window as unknown as Record<string, unknown>).__vtVkUpdateMarker = 'v1-intact';
      });

      const draftText = '虚拟键盘开启时的未发送考据草稿必须受到保护';
      const question = page.locator('#question');
      await question.focus();
      await question.fill(draftText);

      await setVirtualKeyboard(page, 240);
      await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
          ),
        )
        .toBe('240px');

      // Stage bumped v2 /sw.js and trigger browser update check while keyboard & draft are active.
      swSession.setVersion('e2e-v2-vk-draft-guard');
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
      });
      await waitForSwWaiting(page);

      const updateBtn = findUpdateActionButton(page);
      await expect(updateBtn).toBeVisible();

      // Must NOT auto-reload or lose unsent draft.
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtVkUpdateMarker),
      ).toBe('v1-intact');
      await expect(question).toHaveValue(draftText);

      // Update control must NOT obscure #question or Send button while virtual keyboard is open.
      const sendBtn = page.getByRole('button', { name: /^(发送|Send)$/ });
      const [updateBox, questionBox, sendBox] = await Promise.all([
        updateBtn.boundingBox(),
        question.boundingBox(),
        sendBtn.boundingBox(),
      ]);
      expect(updateBox).not.toBeNull();
      expect(questionBox).not.toBeNull();
      expect(sendBox).not.toBeNull();

      const overlapsRect = (
        a: { x: number; y: number; width: number; height: number },
        b: { x: number; y: number; width: number; height: number },
      ) =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

      expect(
        overlapsRect(updateBox!, questionBox!),
        'Update CTA must not overlap #question input while virtual keyboard is open',
      ).toBe(false);
      expect(
        overlapsRect(updateBox!, sendBox!),
        'Update CTA must not overlap Send button while virtual keyboard is open',
      ).toBe(false);

      // Dismiss keyboard and confirm single guarded reload to v2 SW.
      await setVirtualKeyboard(page, 0);
      await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'closed');
      await expect
        .poll(() =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
          ),
        )
        .toBe('0px');

      const { reloadCount } = await awaitSwUpdateReload(page, updateBtn);
      expect(
        await page.evaluate(() => (window as unknown as Record<string, unknown>).__vtVkUpdateMarker),
      ).toBeUndefined();
      expect(reloadCount).toBe(1);
    } finally {
      await swSession.close();
    }
  });
});
