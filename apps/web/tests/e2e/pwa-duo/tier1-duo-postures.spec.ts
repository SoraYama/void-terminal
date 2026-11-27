import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  DUO_VIEWPORTS,
  REPO_ROOT,
  buildLongConversation,
  chooseSelect,
  configureByokKey,
  dragCanvasWithPen,
  emulateNativePosture,
  emulateStandalone,
  emulateVirtualKeyboard,
  expectNoHorizontalOverflow,
  expectSinglePaneDialog,
  flushMapCanvasFrames,
  getPlayedAudio,
  guardPwaDuoSuite,
  installAllModuleMocks,
  installDetachedAudioSpy,
  navigateModule,
  openSettings,
  seedConversationInIdb,
  selectPostureInUi,
  setNativePosture,
  setVirtualKeyboard,
  waitForActiveAudio,
} from './_helpers';

guardPwaDuoSuite();

// ============================================================================
// Area D — 3-Tier Posture Engine, Safe Areas, Virtual Keyboard & Switcher (6)
// ============================================================================

test.describe('Tier 1B · Area D: Posture Engine, Safe Areas, VK & Switcher', () => {
  test('T1-D1 (F9): 4-Edge safe-area shell coverage and Split View integrity', async ({ page }) => {
    await emulateStandalone(page);
    await installAllModuleMocks(page);

    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_PWA);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-standalone', 'true');
    await expectNoHorizontalOverflow(page, '466x678 standalone');

    const shellChecks = await page.evaluate(() => {
      const appHeight = getComputedStyle(document.documentElement)
        .getPropertyValue('--app-height')
        .trim();
      const cssRulesText: string[] = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules)) {
            cssRulesText.push(rule.cssText);
          }
        } catch {
          // ignore unreadable sheets
        }
      }
      const joined = cssRulesText.join('\n');
      return {
        appHeight,
        hasTop: joined.includes('safe-area-inset-top'),
        hasRight: joined.includes('safe-area-inset-right'),
        hasBottom: joined.includes('safe-area-inset-bottom'),
        hasLeft: joined.includes('safe-area-inset-left'),
      };
    });

    expect(parseFloat(shellChecks.appHeight)).toBeGreaterThan(0);
    expect(shellChecks.hasTop, 'CSS must cover safe-area-inset-top').toBe(true);
    expect(shellChecks.hasRight, 'CSS must cover safe-area-inset-right').toBe(true);
    expect(shellChecks.hasBottom, 'CSS must cover safe-area-inset-bottom').toBe(true);
    expect(shellChecks.hasLeft, 'CSS must cover safe-area-inset-left').toBe(true);

    // Split View (385x571): header, composer and drawer stay strictly inside viewport bounds.
    await page.setViewportSize(DUO_VIEWPORTS.SPLIT_VIEW_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expectNoHorizontalOverflow(page, '385x571 split view');

    const composerBox = await page.locator('#question').boundingBox();
    expect(composerBox).not.toBeNull();
    expect(composerBox!.x).toBeGreaterThanOrEqual(0);
    expect(composerBox!.x + composerBox!.width).toBeLessThanOrEqual(
      DUO_VIEWPORTS.SPLIT_VIEW_SAFARI.width + 1,
    );

    const menuBtn = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x + drawerBox!.width).toBeLessThanOrEqual(
      DUO_VIEWPORTS.SPLIT_VIEW_SAFARI.width + 1,
    );
    await drawer.getByRole('button', { name: /^(关闭|Close)$/ }).click();
    await expect(drawer).toHaveCount(0);
  });

  test('T1-D2 (F10): Tier 2 heuristic classification across primary Duo postures', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.goto('/');

    const coarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    expect(coarse, 'Primary pwa-duo project must emulate coarse touch pointer').toBe(true);

    const sequence = [
      { vp: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI, expected: 'compact-portrait' },
      { vp: DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI, expected: 'compact-landscape' },
      { vp: DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI, expected: 'inner-portrait' },
      { vp: DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI, expected: 'inner-landscape' },
    ] as const;

    for (const step of sequence) {
      await page.setViewportSize(step.vp);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', step.expected);
      await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
    }
  });

  test('T1-D3 (F10): Tier 1 Native W3C DevicePosture & ViewportSegments activation', async ({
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

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    const bookVars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        hingeGap: parseFloat(cs.getPropertyValue('--duo-hinge-gap')),
        segA: parseFloat(cs.getPropertyValue('--seg-a-size')),
        segB: parseFloat(cs.getPropertyValue('--seg-b-size')),
      };
    });
    expect(
      Math.abs(bookVars.hingeGap - 15),
      `Book --duo-hinge-gap must derive from segments (483 - 468 = 15px), got ${bookVars.hingeGap}`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(bookVars.segA - 468),
      `Book --seg-a-size expected ~468px, got ${bookVars.segA}`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(bookVars.segB - 468),
      `Book --seg-b-size expected ~468px, got ${bookVars.segB}`,
    ).toBeLessThanOrEqual(1);

    // Transition to native vertical segments -> tabletop-folded
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await setNativePosture(page, 'folded', [
      { left: 0, top: 0, width: 669, height: 468 },
      { left: 0, top: 483, width: 669, height: 468 },
    ]);

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'native');

    const tabletopVars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        hingeGap: parseFloat(cs.getPropertyValue('--duo-hinge-gap')),
        segA: parseFloat(cs.getPropertyValue('--seg-a-size')),
        segB: parseFloat(cs.getPropertyValue('--seg-b-size')),
      };
    });
    expect(
      Math.abs(tabletopVars.hingeGap - 15),
      `Tabletop --duo-hinge-gap must derive from segments (483 - 468 = 15px), got ${tabletopVars.hingeGap}`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(tabletopVars.segA - 468),
      `Tabletop --seg-a-size expected ~468px, got ${tabletopVars.segA}`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(tabletopVars.segB - 468),
      `Tabletop --seg-b-size expected ~468px, got ${tabletopVars.segB}`,
    ).toBeLessThanOrEqual(1);
  });

  test('T1-D4 (F11): Virtual keyboard visualViewport tracking (--vk-inset, --app-height, data-keyboard)', async ({
    page,
  }) => {
    await emulateVirtualKeyboard(page);
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'closed');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
        ),
      )
      .toBe('0px');

    await setVirtualKeyboard(page, 250);
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'open');
    await expect
      .poll(() =>
        page.evaluate(() => ({
          vkInset: getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
          appHeight: parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--app-height'),
          ),
        })),
      )
      .toEqual({ vkInset: '250px', appHeight: 330 });

    await expect(page.locator('#question')).toBeVisible();

    await setVirtualKeyboard(page, 0);
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', 'closed');
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--vk-inset').trim(),
        ),
      )
      .toBe('0px');
  });

  test('T1-D5 (F12): Manual Posture Switcher cycles book, tabletop, inner-portrait, compact and auto', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    await selectPostureInUi(page, 'book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await selectPostureInUi(page, 'tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await selectPostureInUi(page, 'inner-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await selectPostureInUi(page, 'compact');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', /^compact-/);
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');

    await selectPostureInUi(page, 'auto');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'heuristic');
  });

  test('T1-D6 (F12): ?duoPosture= URL query hook resolves all 4 preview overrides', async ({
    page,
  }) => {
    await installAllModuleMocks(page);

    const cases = [
      { query: 'book', expected: 'book-folded' },
      { query: 'tabletop', expected: 'tabletop-folded' },
      { query: 'inner-portrait', expected: 'inner-portrait' },
      { query: 'compact', expected: 'compact-portrait' },
    ] as const;

    for (const entry of cases) {
      await page.goto(`/?duoPosture=${entry.query}`);
      await expect(page.locator('html')).toHaveAttribute('data-duo-posture', entry.expected);
      await expect(page.locator('html')).toHaveAttribute('data-duo-source', 'manual');
    }
  });
});

// ============================================================================
// Area E — 5 Form-Factor UX Schemes Across All 6 Views, Hinge & Ergonomics (9)
// ============================================================================

test.describe('Tier 1B · Area E: 5 Form-Factor Schemes, Hinge Avoidance & Ergonomics', () => {
  test('T1-E1 (F14): Posture 1 — Outer Portrait (382x580) & Split View (385x571)', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expectNoHorizontalOverflow(page, 'outer-portrait home');

    const headerBox = await page.locator('header.mobile-header').boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeLessThanOrEqual(68);

    const menuBox = await page.getByRole('button', { name: 'Menu', exact: true }).boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.height).toBeGreaterThanOrEqual(44);

    const fontSize = await page
      .locator('#question')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);

    // Split View (385x571)
    await page.setViewportSize(DUO_VIEWPORTS.SPLIT_VIEW_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await expectNoHorizontalOverflow(page, 'split-view home');

    // Collapsible Map filters on /map at 382x580
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/map');
    await flushMapCanvasFrames(page);
    await expectNoHorizontalOverflow(page, 'outer-portrait map');

    const mapCatalog = page.locator('aside.map-workspace-catalog');
    const filterToggle = mapCatalog
      .getByRole('button', {
        name: /筛选|地图目录|筛选面板|收起筛选|展开筛选|选择探索范围|filter|catalog|choose an area/i,
      })
      .or(
        mapCatalog.locator('summary').filter({
          hasText: /筛选|地图目录|筛选面板|收起筛选|展开筛选|选择探索范围|filter|catalog|choose an area/i,
        }),
      )
      .first();
    await expect(
      filterToggle,
      'Compact-portrait Map must expose a collapsible filter toggle inside catalog',
    ).toBeVisible();

    const filtersEl = mapCatalog.locator('.map-workspace-filters');
    const readFilterState = async () => {
      const expanded = await filterToggle.getAttribute('aria-expanded');
      const visible = await filtersEl.isVisible().catch(() => false);
      const box = visible ? await filtersEl.boundingBox() : null;
      return { expanded, visible, height: box?.height ?? 0 };
    };

    const before = await readFilterState();
    await filterToggle.click();

    if (before.expanded !== null) {
      await expect(filterToggle).toHaveAttribute(
        'aria-expanded',
        before.expanded === 'true' ? 'false' : 'true',
      );
    }
    await expect
      .poll(
        async () => {
          const after = await readFilterState();
          return after.visible !== before.visible || Math.abs(after.height - before.height) > 20;
        },
        { message: 'Clicking Map filter toggle must visibly collapse or expand .map-workspace-filters' },
      )
      .toBe(true);
    await expectNoHorizontalOverflow(page, 'outer-portrait map toggled filters');
  });

  test('T1-E2 (F15): Posture 2 — Outer Landscape / Tent (594x368) across Home, Chat, Characters & Map', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_LANDSCAPE_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-landscape');
    await expectNoHorizontalOverflow(page, 'outer-landscape home');

    // F15 slim chrome: ultra-slim mobile header (<= 52px) OR ultra-slim left icon rail (<= 64px)
    const headerEl = page.locator('header.mobile-header');
    const railEl = page.locator('#desktop-navigation');
    const headerVisible = await headerEl.isVisible().catch(() => false);
    const railVisible = await railEl.isVisible().catch(() => false);
    expect(
      headerVisible || railVisible,
      'F15 compact-landscape must display slim header or left rail',
    ).toBe(true);
    if (headerVisible) {
      const headerBox = await headerEl.boundingBox();
      expect(headerBox).not.toBeNull();
      expect(headerBox!.height, 'F15 compact-landscape header height must be <= 52px').toBeLessThanOrEqual(
        52,
      );
    }
    if (railVisible) {
      const railBox = await railEl.boundingBox();
      expect(railBox).not.toBeNull();
      expect(railBox!.width, 'F15 compact-landscape left icon rail width must be <= 64px').toBeLessThanOrEqual(
        64,
      );
    }

    // Home composer visible inside compact 368px height
    const composerBox = await page.locator('#question').boundingBox();
    expect(composerBox).not.toBeNull();
    expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(368 + 2);

    // Active Chat fits cleanly
    await configureByokKey(page);
    await page.locator('#question').fill('外屏横置测试问题');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');
    await expectNoHorizontalOverflow(page, 'outer-landscape chat');

    // Characters horizontal portrait + stats split without clipping
    await page.goto('/characters');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await expect(page.locator('.character-stat-list')).toBeVisible();
    const [portraitBox, statsBox] = await Promise.all([
      page.locator('.character-portrait-stage').boundingBox(),
      page.locator('section.character-stats-panel').boundingBox(),
    ]);
    expect(portraitBox).not.toBeNull();
    expect(statsBox).not.toBeNull();
    expect(statsBox!.x, 'F15 Characters must place stats panel right of portrait').toBeGreaterThan(
      portraitBox!.x + 40,
    );
    expect(
      statsBox!.y,
      'F15 Characters stats panel must sit beside portrait rather than stacked below',
    ).toBeLessThan(portraitBox!.y + portraitBox!.height);
    await expectNoHorizontalOverflow(page, 'outer-landscape characters');

    // Map compact 2-col split
    await page.goto('/map');
    const canvas = await flushMapCanvasFrames(page);
    const [catalogBox, canvasBox] = await Promise.all([
      page.locator('aside.map-workspace-catalog').boundingBox(),
      canvas.boundingBox(),
    ]);
    expect(catalogBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox!.x, 'F15 Map must render 2-col split with canvas right of catalog').toBeGreaterThan(
      catalogBox!.x + 40,
    );
    expect(
      canvasBox!.y,
      'F15 Map canvas must sit beside catalog rather than stacked below',
    ).toBeLessThan(catalogBox!.y + catalogBox!.height);
    expect(canvasBox!.width).toBeGreaterThan(200);
    expect(canvasBox!.height).toBeGreaterThan(150);
    await expectNoHorizontalOverflow(page, 'outer-landscape map');
  });

  test('T1-E3 (F16): Posture 3 — Inner Portrait (669x867) rail, 55dvh SourceDrawer, Character portrait >=220px, 2-col Library & 4-col Museum', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
    await expectNoHorizontalOverflow(page, 'inner-portrait home');

    // Auto-collapsed 76px icon rail yielding wide ~593px main canvas
    const sidebar = page.locator('#desktop-navigation');
    await expect(sidebar).toBeVisible();
    const sidebarBox = await sidebar.boundingBox();
    const mainBox = await page.getByRole('main').boundingBox();
    expect(sidebarBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(sidebarBox!.width).toBeLessThanOrEqual(84);
    expect(mainBox!.width).toBeGreaterThanOrEqual(570);

    // F16: inner-portrait 55dvh bottom SourceDrawer (NOT desktop 410px full-height right panel)
    await configureByokKey(page);
    await page.locator('#question').fill('内屏竖卷底部引文抽屉高度验证');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');

    const cite = page.locator('.inline-citation').first();
    if (await cite.isVisible().catch(() => false)) {
      await cite.click();
    } else {
      await page.locator('details.citations summary').click();
      await page.locator('[data-source-trigger]').first().click();
    }

    const sourceDialog = page.getByRole('dialog');
    await expect(sourceDialog).toBeVisible();
    const drawerBox = await sourceDialog.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(
      drawerBox!.y,
      'F16 inner-portrait SourceDrawer must anchor to bottom half, not top=0',
    ).toBeGreaterThanOrEqual(200);
    expect(
      drawerBox!.y + drawerBox!.height,
      'F16 inner-portrait SourceDrawer must touch viewport bottom',
    ).toBeGreaterThanOrEqual(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI.height - 24);
    expect(
      drawerBox!.height,
      'F16 inner-portrait SourceDrawer height must stay within ~55dvh (~477px at 867px)',
    ).toBeLessThanOrEqual(Math.ceil(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI.height * 0.58));
    expect(
      drawerBox!.width,
      'F16 inner-portrait SourceDrawer must span bottom sheet width (not 410px side panel)',
    ).toBeGreaterThanOrEqual(550);
    await page.keyboard.press('Escape');
    await expect(sourceDialog).toHaveCount(0);

    // 2-column Library grid
    await navigateModule(page, 'library');
    await expect(page.locator('.document-card').nth(1)).toBeVisible();
    const [libCard0, libCard1] = await Promise.all([
      page.locator('.document-card').nth(0).boundingBox(),
      page.locator('.document-card').nth(1).boundingBox(),
    ]);
    expect(libCard0).not.toBeNull();
    expect(libCard1).not.toBeNull();
    expect(Math.abs(libCard0!.y - libCard1!.y)).toBeLessThan(8);
    expect(libCard1!.x).toBeGreaterThan(libCard0!.x + 20);

    // 4-column Museum grid
    await page.goto('/museum');
    await expect(page.locator('.museum-card').nth(3)).toBeVisible();
    const museumBoxes = await Promise.all(
      [0, 1, 2, 3].map((idx) => page.locator('.museum-card').nth(idx).boundingBox()),
    );
    for (const b of museumBoxes) expect(b).not.toBeNull();
    expect(Math.abs(museumBoxes[0]!.y - museumBoxes[3]!.y)).toBeLessThan(8);
    expect(museumBoxes[3]!.x).toBeGreaterThan(museumBoxes[2]!.x);

    // Character Attributes portrait column >= 220px (fixing 134px bug)
    await page.goto('/characters');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    const portraitBox = await page.locator('.character-portrait-stage').boundingBox();
    expect(portraitBox).not.toBeNull();
    expect(portraitBox!.width).toBeGreaterThanOrEqual(220);
  });

  test('T1-E4 (F17): Posture 4A — Inner Landscape (951x585) Chat docked SourceDrawer & dual-pane Museum', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    await configureByokKey(page);
    await page.locator('#question').fill('展开双卷左问右查测试');
    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');

    // Open citation [1] -> inline docked complementary drawer beside .chat-scroll (no modal dialog)
    const citation = page.locator('.inline-citation').first();
    if (await citation.isVisible().catch(() => false)) {
      await citation.click();
    } else {
      await page.locator('details.citations summary').click();
      await page.locator('[data-source-trigger]').first().click();
    }

    await expect(page.getByRole('dialog')).toHaveCount(0);
    const dockedDrawer = page
      .getByRole('complementary')
      .filter({ hasText: /须弥典籍|上下文|原文/ })
      .first();
    await expect(dockedDrawer).toBeVisible();

    const [chatBox, drawerBox] = await Promise.all([
      page.locator('.chat-scroll').boundingBox(),
      dockedDrawer.boundingBox(),
    ]);
    expect(chatBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x).toBeGreaterThanOrEqual(chatBox!.x + chatBox!.width - 6);

    // Non-blocking: user can still interact with #question while docked drawer stays open!
    await page.locator('#question').fill('右查同时左问');
    await expect(page.locator('#question')).toHaveValue('右查同时左问');
    await expect(dockedDrawer).toBeVisible();

    // Dual-pane Museum (<aside role="complementary">) side-by-side with item grid
    await page.goto('/museum');
    const detailAside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await expect(detailAside).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const [gridBox, asideBox] = await Promise.all([
      page.locator('.museum-grid-scroll').boundingBox(),
      detailAside.boundingBox(),
    ]);
    expect(gridBox).not.toBeNull();
    expect(asideBox).not.toBeNull();
    expect(asideBox!.x).toBeGreaterThanOrEqual(gridBox!.x + gridBox!.width - 6);
  });

  test('T1-E5 (F17): Posture 4B — Book Pose (951x585?duoPosture=book) Library spread, Character sheet & Map atlas', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);

    // Library Book Spread
    await page.goto('/?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toBeVisible();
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
        readingRight: rr.right,
        readingWidth: rr.width,
        assistantLeft: ar ? ar.left : null,
        assistantTop: ar ? ar.top : null,
        assistantWidth: ar ? ar.width : 0,
      };
    });
    expect(bookSpread).not.toBeNull();
    const isMultiColumnSpread =
      bookSpread!.colCount >= 2 && bookSpread!.readingWidth > 500 && bookSpread!.colGap >= 12;
    const isDualPaneCreaseSpread =
      bookSpread!.assistantLeft !== null &&
      bookSpread!.assistantWidth > 120 &&
      bookSpread!.readingRight <= 490 &&
      bookSpread!.assistantLeft >= 465 &&
      bookSpread!.assistantTop! < DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI.height;
    expect(
      isMultiColumnSpread || isDualPaneCreaseSpread,
      `Book Pose Library must render 2-page spread across vertical crease x=475.5; got ${JSON.stringify(bookSpread)}`,
    ).toBe(true);
    await expectNoHorizontalOverflow(page, 'book-folded library spread');

    // Character Sheet: left artwork / right dossier separated cleanly across vertical hinge
    await page.goto('/characters?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    const [portraitBox, statsBox] = await Promise.all([
      page.locator('.character-portrait-stage').boundingBox(),
      page.locator('section.character-stats-panel').boundingBox(),
    ]);
    expect(portraitBox).not.toBeNull();
    expect(statsBox).not.toBeNull();
    expect(portraitBox!.x + portraitBox!.width).toBeLessThanOrEqual(480);
    expect(statsBox!.x).toBeGreaterThanOrEqual(470);
    await expectNoHorizontalOverflow(page, 'book-folded character sheet');

    // Map Atlas: dual-pane catalog + full-height canvas
    await page.goto('/map?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    const canvas = await flushMapCanvasFrames(page);
    const [catalogBox, canvasBox] = await Promise.all([
      page.locator('aside.map-workspace-catalog').boundingBox(),
      canvas.boundingBox(),
    ]);
    expect(catalogBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    expect(Math.abs(catalogBox!.y - canvasBox!.y)).toBeLessThan(120);
    expect(canvasBox!.x).toBeGreaterThan(catalogBox!.x + 100);
    await expectNoHorizontalOverflow(page, 'book-folded map atlas');
  });

  test('T1-E6 (F18): Posture 5A — Tabletop Flex Mode (669x951?duoPosture=tabletop) Chat & Library', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);
    await page.goto('/?duoPosture=tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');

    // Active Chat: answers above fold (y <= 495), composer deck below fold (y >= 460)
    await seedConversationInIdb(page, 'void-terminal', buildLongConversation());
    await page.goto('/?duoPosture=tabletop');
    const historyBtn = page.getByRole('button', { name: '须弥典籍长对话记录', exact: true }).first();
    if (!(await historyBtn.isVisible().catch(() => false))) {
      const expand = page.getByRole('button', { name: /^(展开菜单|Expand menu|Menu)$/ }).first();
      if (await expand.isVisible().catch(() => false)) await expand.click();
    }
    await historyBtn.click();
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);
    await expect(page.locator('.chat-scroll')).toBeVisible();

    const [chatBox, composerBox] = await Promise.all([
      page.locator('.chat-scroll').boundingBox(),
      page.locator('#question').boundingBox(),
    ]);
    expect(chatBox).not.toBeNull();
    expect(composerBox).not.toBeNull();
    expect(chatBox!.y + chatBox!.height).toBeLessThanOrEqual(495);
    expect(composerBox!.y).toBeGreaterThanOrEqual(460);
    await expectNoHorizontalOverflow(page, 'tabletop chat');

    // Library Reader: reading stage bounded in upper half, assistant/controls deck in lower half
    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toBeVisible();

    const tabletopLib = await page.evaluate(() => {
      const reading = document.querySelector<HTMLElement>('.reading-text');
      const assistant = document.querySelector<HTMLElement>('aside.reading-assistant');
      if (!reading || !assistant) return null;
      const rr = reading.getBoundingClientRect();
      let visTop = Math.max(0, rr.top);
      let visBottom = Math.min(window.innerHeight, rr.bottom);
      let parent = reading.parentElement;
      while (parent && parent !== document.documentElement) {
        const ps = getComputedStyle(parent);
        if (ps.overflowY !== 'visible') {
          const pr = parent.getBoundingClientRect();
          visTop = Math.max(visTop, pr.top);
          visBottom = Math.min(visBottom, pr.bottom);
        }
        parent = parent.parentElement;
      }
      const ar = assistant.getBoundingClientRect();
      return {
        readingTop: visTop,
        readingVisibleBottom: visBottom,
        assistantTop: ar.top,
        assistantHeight: ar.height,
      };
    });
    expect(tabletopLib, 'Tabletop Library reading text and assistant deck must exist').not.toBeNull();
    expect(tabletopLib!.readingTop).toBeLessThan(475.5);
    expect(
      tabletopLib!.readingVisibleBottom,
      'Tabletop Library reading viewport must stay in upper stage <= 495px',
    ).toBeLessThanOrEqual(495);
    expect(
      tabletopLib!.assistantTop,
      'Tabletop Library lower deck must sit below fold >= 460px',
    ).toBeGreaterThanOrEqual(460);
    expect(
      tabletopLib!.assistantTop,
      'Tabletop Library lower deck must be visible inside 951px viewport',
    ).toBeLessThan(951);
    expect(tabletopLib!.assistantHeight).toBeGreaterThan(20);
    await expectNoHorizontalOverflow(page, 'tabletop library');
  });

  test('T1-E7 (F18): Posture 5B — Tabletop Flex Mode Museum, Character Voice Deck & Map', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_PWA);

    // Museum: upper artwork/stats stage & lower grid/filters deck with zero blocking modal Dialog
    await page.goto('/museum?duoPosture=tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await page.locator('[data-item-id="weapon:13501"]').click();
    await expect(page.locator('.museum-detail h2')).toContainText('护摩之杖');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const tabletopMuseum = await page.evaluate(() => {
      const detail = document.querySelector<HTMLElement>('.museum-detail');
      const grid = document.querySelector<HTMLElement>('.museum-grid-scroll');
      if (!detail || !grid) return null;
      const dr = detail.getBoundingClientRect();
      let visTop = Math.max(0, dr.top);
      let visBottom = Math.min(window.innerHeight, dr.bottom);
      let parent = detail.parentElement;
      while (parent && parent !== document.documentElement) {
        const ps = getComputedStyle(parent);
        if (ps.overflowY !== 'visible') {
          const pr = parent.getBoundingClientRect();
          visTop = Math.max(visTop, pr.top);
          visBottom = Math.min(visBottom, pr.bottom);
        }
        parent = parent.parentElement;
      }
      const gr = grid.getBoundingClientRect();
      return {
        detailTop: visTop,
        detailVisibleBottom: visBottom,
        gridTop: gr.top,
        gridHeight: gr.height,
      };
    });
    expect(tabletopMuseum, 'Tabletop Museum detail stage and lower grid must exist').not.toBeNull();
    expect(tabletopMuseum!.detailTop).toBeLessThan(475.5);
    expect(
      tabletopMuseum!.detailVisibleBottom,
      'Tabletop Museum detail stage must stay in upper half <= 495px',
    ).toBeLessThanOrEqual(495);
    expect(
      tabletopMuseum!.gridTop,
      'Tabletop Museum grid must sit in lower deck >= 460px',
    ).toBeGreaterThanOrEqual(460);
    expect(
      tabletopMuseum!.gridTop,
      'Tabletop Museum grid must be visible inside 951px viewport',
    ).toBeLessThan(951);
    expect(tabletopMuseum!.gridHeight).toBeGreaterThan(80);
    await expectNoHorizontalOverflow(page, 'tabletop museum');

    // Characters: upper portrait/subtitle & lower Voice Player deck
    await page.goto('/characters?duoPosture=tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.getByRole('tab', { name: /^(资料|Profile)$/ }).click();
    await page.getByRole('tab', { name: /^(语音|Voice-overs)$/ }).click();
    await expect(page.locator('.character-audio-player')).toBeVisible();

    const [identityBox, playerBox] = await Promise.all([
      page.locator('.character-identity').boundingBox(),
      page.locator('.character-audio-player').boundingBox(),
    ]);
    expect(identityBox).not.toBeNull();
    expect(playerBox).not.toBeNull();
    expect(identityBox!.y).toBeLessThan(475.5);
    expect(
      identityBox!.y + identityBox!.height,
      'Tabletop Characters identity header must remain in upper half <= 495px',
    ).toBeLessThanOrEqual(495);
    expect(playerBox!.y).toBeGreaterThanOrEqual(460);
    expect(
      playerBox!.y + playerBox!.height,
      'Tabletop Characters voice player deck must remain visible inside 951px viewport',
    ).toBeLessThanOrEqual(951 + 2);
    await expectNoHorizontalOverflow(page, 'tabletop characters voice deck');

    // Map: upper canvas stage & lower catalog/filters
    await page.goto('/map?duoPosture=tabletop');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'tabletop-folded');
    const canvas = await flushMapCanvasFrames(page);
    const [canvasBox, catalogBox] = await Promise.all([
      canvas.boundingBox(),
      page.locator('aside.map-workspace-catalog').boundingBox(),
    ]);
    expect(canvasBox).not.toBeNull();
    expect(catalogBox).not.toBeNull();
    expect(canvasBox!.y + canvasBox!.height).toBeLessThanOrEqual(495);
    expect(catalogBox!.y).toBeGreaterThanOrEqual(460);
    expect(catalogBox!.y, 'Tabletop Map catalog must be visible inside 951px viewport').toBeLessThan(
      951,
    );
    expect(catalogBox!.height).toBeGreaterThan(40);
    await expectNoHorizontalOverflow(page, 'tabletop map');
  });

  test('T1-E8 (F19): Single-pane Dialog snapping in Inner Landscape & Book Pose', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);

    // Inner Landscape
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');
    const settingsInner = await openSettings(page);
    await expectSinglePaneDialog(page, 475.5);
    await settingsInner.getByRole('button', { name: /^(关闭|Close)$/ }).click();
    await expect(settingsInner).toHaveCount(0);

    // Book Pose
    await page.goto('/?duoPosture=book');
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'book-folded');
    await openSettings(page);
    await expectSinglePaneDialog(page, 475.5);
  });

  test('T1-E9 (F20): Touch-visible history delete, iOS selectionchange quote bar & Apple Pencil Map pen input', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await page.goto('/');

    // 1. Touch-visible .history-row delete button without hover
    await seedConversationInIdb(page, 'void-terminal', buildLongConversation('touch-hist', '触控删除验证'));
    await page.reload();
    const menuBtn = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    const delBtn = page
      .locator('#mobile-navigation .history-row')
      .getByRole('button', { name: /删除 触控删除验证|Delete 触控删除验证/ });
    await expect(delBtn).toBeVisible();
    const delMetrics = await delBtn.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { opacity: parseFloat(getComputedStyle(el).opacity), w: r.width, h: r.height };
    });
    expect(delMetrics.opacity).toBeGreaterThan(0.5);
    expect(delMetrics.w).toBeGreaterThan(10);
    expect(delMetrics.h).toBeGreaterThan(10);
    await page.locator('#mobile-navigation').getByRole('button', { name: /^(关闭|Close)$/ }).click();
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);

    // 2. iOS selectionchange (WITHOUT mouseup) surfaces .selection-bar
    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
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
    await expect(page.locator('.selection-bar')).toBeVisible();
    await expect(page.locator('.selection-bar')).toContainText('第1段');

    // 3. Apple Pencil (CDP pointerType: 'pen') interaction on Map canvas
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto('/map');
    const canvas = await flushMapCanvasFrames(page);
    await canvas.scrollIntoViewIfNeeded();
    const initialCenter = await canvas.getAttribute('data-center');
    expect(initialCenter, 'Map canvas must expose data-center before pen pan').toBeTruthy();

    await dragCanvasWithPen(page, canvas, 36, 20);
    await flushMapCanvasFrames(page);
    await expect(canvas).not.toHaveAttribute('data-center', initialCenter!);
    expect(pageErrors).toEqual([]);
  });
});

// ============================================================================
// Area F — Zero-Drop Mid-Session Continuity & Research Documentation (6 tests)
// ============================================================================

test.describe('Tier 1B · Area F: Zero-Drop Mid-Session Continuity & Research Doc', () => {
  test('T1-F1 (F13): Chat draft, BYOK apiKey and React shell mount survive fold/unfold cycle', async ({
    page,
  }) => {
    const mocks = await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    await page.evaluate(() => {
      (window as unknown as Record<string, unknown>).__vtShellAlive = 'preserved';
    });
    await configureByokKey(page, 'duo-fold-byok-secret');
    await page.locator('#question').fill('折展切换时草稿与密钥必须保持');

    for (const vp of [
      DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
      DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI,
      DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI,
    ]) {
      await page.setViewportSize(vp);
      await expect(page.locator('#question')).toHaveValue('折展切换时草稿与密钥必须保持');
    }

    const alive = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__vtShellAlive,
    );
    expect(alive).toBe('preserved');

    await page.getByRole('button', { name: /^(发送|Send)$/ }).click();
    await expect(page.locator('.markdown')).toContainText('须弥教令院');
    expect(mocks.lastChatHeaders?.['x-model-api-key']).toBe('duo-fold-byok-secret');
  });

  test('T1-F2 (F13): Museum ItemRecord interactive state survives <aside> <-> <Dialog> fold transition', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/museum');

    await page.locator('[data-item-id="weapon:13501"]').click();
    const aside = page.getByRole('complementary', { name: /^(道具详情|Item details)$/ });
    await expect(aside.locator('h2')).toHaveText('护摩之杖');

    // Select NON-default level (default is '90 · 突破 6' -> 608 ATK) and NON-default refinement (default is 1 -> 20%)
    await chooseSelect(page, '等级与突破', '20 · 突破 1', aside);
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');

    await chooseSelect(page, '精炼', '精炼 5', aside);
    await expect(aside).toContainText('生命值提升40%');

    // Fold to Outer Portrait (382x580) -> switches from <aside> to <Dialog> preserving exact state
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('护摩之杖');
    await expect(dialog.locator('.museum-stats')).toContainText('153');
    await expect(dialog.locator('.museum-stats')).toContainText('25.4%');
    await expect(dialog.locator('.museum-stats')).not.toContainText('608');
    await expect(dialog).toContainText('生命值提升40%');

    // Unfold back to Inner Landscape (951x585) -> returns to <aside> preserving exact state
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(aside).toBeVisible();
    await expect(aside.locator('.museum-stats')).toContainText('153');
    await expect(aside.locator('.museum-stats')).toContainText('25.4%');
    await expect(aside.locator('.museum-stats')).not.toContainText('608');
    await expect(aside).toContainText('生命值提升40%');
  });

  test('T1-F3 (F13): Character detail tab and detached <audio> keep playing uninterrupted across folds', async ({
    page,
  }) => {
    await installDetachedAudioSpy(page);
    const mocks = await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/characters');

    await page.locator('.character-card[data-character-id="avatar:10000002"]').click();
    await expect(page.locator('[data-character-detail] h1')).toContainText('神里绫华');
    await page.getByRole('tab', { name: /^(资料|Profile)$/ }).click();
    await page.getByRole('tab', { name: /^(语音|Voice-overs)$/ }).click();
    await page.getByRole('button', { name: /^(播放语音|Play voice)$/ }).click();

    const started = await waitForActiveAudio(page);
    expect(mocks.counts.voices).toBe(1);

    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-portrait');
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');

    await expect
      .poll(async () => {
        const list = await getPlayedAudio(page);
        return (
          list.length === 1 &&
          !list[0]!.paused &&
          !list[0]!.ended &&
          list[0]!.currentTime > started.currentTime
        );
      })
      .toBe(true);

    expect(mocks.counts.voices).toBe(1);
    await expect(page.locator('.character-audio-player')).toBeVisible();
  });

  test('T1-F4 (F13): Map Canvas zoom, center and selected marker survive fold/unfold resize', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/map');

    const canvas = await flushMapCanvasFrames(page);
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

    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'compact-portrait');
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await expect(page.locator('html')).toHaveAttribute('data-duo-posture', 'inner-landscape');

    await flushMapCanvasFrames(page);
    await expect(canvas).toHaveAttribute('data-selected', '33877');
    expect(Number(await canvas.getAttribute('data-zoom'))).toBeGreaterThan(1);
  });

  test('T1-F5 (F13): Library reader document, raw/reading mode and scroll position survive fold/unfold', async ({
    page,
  }) => {
    await installAllModuleMocks(page);
    await page.setViewportSize(DUO_VIEWPORTS.INNER_LANDSCAPE_SAFARI);
    await page.goto('/');

    await navigateModule(page, 'library');
    await page.locator('.document-card[data-document-id="reading-book"]').click();
    await expect(page.locator('.reading-text')).toContainText('第60段');

    const rawBtn = page.getByRole('button', { name: /^(原始文本|Raw text)$/ });
    await rawBtn.click();
    await expect(rawBtn).toHaveAttribute('aria-pressed', 'true');

    const scroll = page.locator('.library-scroll');
    await scroll.evaluate((el) => {
      el.scrollTop = 450;
      el.dispatchEvent(new Event('scroll'));
    });

    await page.setViewportSize(DUO_VIEWPORTS.INNER_PORTRAIT_SAFARI);
    await page.setViewportSize(DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI);

    await expect(page.locator('.reading-text')).toBeVisible();
    await expect(rawBtn).toHaveAttribute('aria-pressed', 'true');
    const afterTop = await scroll.evaluate((el) => el.scrollTop);
    expect(afterTop).toBeGreaterThan(100);
  });

  test('T1-F6 (F21): iPhone Duo research & architecture documentation exists with core verified specs', async () => {
    const docPath = path.join(REPO_ROOT, 'docs', 'agent', 'feature', '2026-11-26-pwa-iphone-duo.md');
    const content = await readFile(docPath, 'utf8');

    expect(content.trim().length).toBeGreaterThan(1_000);
    // Verified iPhone Duo viewport specs
    expect(content).toContain('382');
    expect(content).toContain('580');
    expect(content).toContain('669');
    expect(content).toContain('867');
    expect(content).toContain('951');
    expect(content).toContain('585');
    // Safari 27.1/27.2 posture API flag status, 5 postures, continuity & PWA/SW architecture
    expect(content).toMatch(/Safari\s*27/i);
    expect(content).toMatch(/Device\s*Posture|Viewport\s*Segments/i);
    expect(content).toMatch(/tabletop|书案|悬停/i);
    expect(content).toMatch(/book|双卷|典籍/i);
    expect(content).toMatch(/Service\s*Worker|sw\.js/i);
    expect(content).toMatch(/continuity|连续/i);
  });
});
