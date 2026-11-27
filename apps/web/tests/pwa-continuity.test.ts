import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.mock('../src/app/pwa-ui.css', () => ({}));
vi.mock('../src/components/archive-skeleton.css', () => ({}));
vi.mock('../src/components/maps/map-workspace.css', () => ({}));
vi.mock('../src/components/museum/museum.css', () => ({}));
vi.mock('../src/components/resource-map-card.css', () => ({}));

import {
  AppStatusToasts,
  COMPOSER_MAX_HEIGHT_PX,
  OFFLINE_ERROR_SENTINEL,
  PostureSwitcher,
  PwaInstallCard,
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  clampComposerHeight,
  computeSwUpdateUiState,
  formatTerminalError,
  isAutoCollapsedPosture,
  isSourceDrawerDocked,
  mergeDuoPostureIntoUrl,
  resolveSidebarPresentation,
  shouldShowPwaInstallCard,
  stripDuoPostureFromUrl,
  syncThemeColorMeta,
  themeColorForTheme,
  type ThemeColorDocumentLike,
  type ThemeColorMetaElementLike,
} from '../src/components/pwa-ui';
import {SourceDrawer} from '../src/components/source-drawer';
import {
  computeAnchorScrollDelta,
  computeRestoredScrollTop,
  selectReadingAnchor,
  shouldRestoreReadingAnchor,
} from '../src/lib/use-conversation-scroll';
import {
  DEFAULT_ITEM_DETAIL_UI_STATE,
  ItemDetail,
  MUSEUM_UI_STATE_MAX_ENTRIES,
  availableItemDetailTabs,
  createItemDetailUiState,
  getItemDetailUiState,
  itemDetailStateKey,
  preserveDuoPostureInUrl,
  resolveEffectiveItemDetailState,
  resolveMuseumDetailMode,
  resolveMuseumScrollTarget,
  setItemDetailUiState,
  type ItemDetailUiState,
} from '../src/components/museum/item-detail';
import {areMuseumQueriesEqual} from '../src/components/museum/museum-workspace';
import {
  LibraryReader,
  READER_SELECTION_MAX_CHARS,
  extractReaderSelection,
  isPreservedSelectionUiElement,
  resolveEventTargetElement,
  shouldSkipDeferredSelectionSync,
  type ReaderNodeLike,
  type ReaderSelectionLike,
} from '../src/components/library-record';
import {CharacterDetail} from '../src/components/characters/character-detail';
import {
  clampResizedMapScale,
  isPinchGesture,
  mapDragThreshold,
  mapHitTestRadius,
  mapScaleBounds,
  shouldAcceptMapPointerDown,
  type MapPointerRecord,
} from '../src/components/resource-map-card';
import {
  MapWorkspace,
  canCollapseMapFilters,
  formatMapFilterSummary,
  isMapFiltersCollapsiblePosture,
  seedWarmMapState,
} from '../src/components/maps/map-workspace';
import {createMapArchiveCache, mapCardKey} from '../src/lib/archive-session';
import type {CharacterQuery, CharacterResult} from '../src/lib/characters';
import type {Citation, DocumentResult} from '../src/lib/contracts';
import {
  classifyDevicePosture,
  createSsrPostureSnapshot,
  type DevicePostureSnapshot,
  type ResolvedPosture,
} from '../src/lib/device-posture';
import {chatErrorText} from '../src/lib/chat-errors';
import {text} from '../src/lib/i18n';
import type {Item, ItemResult, MuseumQuery} from '../src/lib/items';
import type {MapCard} from '../src/lib/map-cards';
import type {MapCatalog} from '../src/lib/map-workspace';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const IOS_A2HS_TRIGGER_PATTERN =
  /添加到主屏幕|主屏幕安装|安装指南|如何安装|iOS 安装|add to home screen|install guide|how to install/i;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

class FakeMetaElement implements ThemeColorMetaElementLike {
  private attrs = new Map<string, string>();
  removed = false;

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.attrs.set(k, v);
      }
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  remove(): void {
    this.removed = true;
  }
}

function createFakeHeadDocument(initialMetas: FakeMetaElement[]): {
  doc: ThemeColorDocumentLike;
  metas: () => FakeMetaElement[];
} {
  const list = [...initialMetas];
  const doc: ThemeColorDocumentLike = {
    head: {
      querySelectorAll(selector: string) {
        if (selector === 'meta[name]') {
          return list.filter((m) => !m.removed && m.getAttribute('name') !== null);
        }
        if (selector === 'meta[name="theme-color"]') {
          return list.filter((m) => !m.removed && m.getAttribute('name') === 'theme-color');
        }
        return [];
      },
      appendChild(node: ThemeColorMetaElementLike) {
        if (node instanceof FakeMetaElement) list.push(node);
        return node;
      },
    },
    createElement() {
      return new FakeMetaElement();
    },
  };
  return {
    doc,
    metas: () => list.filter((m) => !m.removed),
  };
}

function makeWeaponItem(): Item {
  return {
    id: 'weapon:13501',
    language: 'zh-CN',
    name: '护摩之杖',
    category: 'weapon',
    subtype: '长柄武器',
    rarity: 5,
    description: '在早已失落的古老祭仪中，使用的朱赤柴火杖。',
    icon: {identifier: 'UI_EquipIcon_Pole_Homa', url: null, provider: 'test', status: 'missing'},
    state: 'source-record',
    story: '柴火杖的古老故事。',
    rawIds: ['13501'],
    documentIds: ['doc-homa'],
    sources: [{repo: 'test', commit: 'abc123456789', path: 'weapon.json', locator: '/13501', url: ''}],
    attributes: [{label: '类型', value: '长柄武器'}],
    acquisition: ['祈愿'],
    coverage: {stats: 'complete', story: 'complete'},
    weapon: {
      type: 'WEAPON_POLE',
      levels: [
        {level: 1, ascension: 0, stats: [{key: 'BASE_ATK', label: '基础攻击力', value: 46, unit: ''}]},
        {level: 20, ascension: 0, stats: [{key: 'BASE_ATK', label: '基础攻击力', value: 122, unit: ''}]},
        {
          level: 90,
          ascension: 6,
          stats: [
            {key: 'BASE_ATK', label: '基础攻击力', value: 608, unit: ''},
            {key: 'CRIT_DMG', label: '暴击伤害', value: 66.2, unit: '%'},
          ],
        },
      ],
      refinements: [
        {rank: 1, name: '无羁的朱赤之蝶', description: '生命值提升20%。'},
        {rank: 5, name: '无羁的朱赤之蝶', description: '生命值提升40%。'},
      ],
      ascensions: [
        {phase: 1, levelCap: 40, coin: 10000, items: [{id: 'material:1', name: '漆黑陨铁的一粒', count: 5}]},
        {phase: 2, levelCap: 50, coin: 20000, items: [{id: 'material:1', name: '漆黑陨铁的一粒', count: 5}]},
      ],
    },
  };
}

function makeArtifactItem(): Item {
  return {
    id: 'artifact:75510',
    language: 'zh-CN',
    name: '角斗士的酣醉',
    category: 'artifact',
    subtype: '空之杯',
    rarity: 5,
    description: '古代角斗士痛饮胜利之酒的金杯。',
    icon: {identifier: 'UI_RelicIcon', url: null, provider: 'test', status: 'missing'},
    state: 'source-record',
    story: '',
    rawIds: ['75510'],
    documentIds: [],
    sources: [],
    attributes: [],
    acquisition: [],
    coverage: {stats: 'complete'},
    artifact: {
      setId: 15001,
      setName: '角斗士的终幕礼',
      slot: 'goblet',
      setEffects: [{pieces: 2, text: '攻击力提高18%。'}],
      rarities: [4, 5],
      rules: [
        {
          rarity: 4,
          maxLevel: 16,
          mainStats: [
            {key: 'HP_PERCENT', label: '生命值百分比', unit: '%', values: [{level: 0, value: 6.3}, {level: 16, value: 34.8}]},
          ],
          substats: [{key: 'ATK_PERCENT', label: '攻击力百分比', unit: '%', values: [3.3, 4.7]}],
        },
        {
          rarity: 5,
          maxLevel: 20,
          mainStats: [
            {key: 'HP_PERCENT', label: '生命值百分比', unit: '%', values: [{level: 0, value: 7.0}, {level: 20, value: 46.6}]},
            {key: 'ATK_PERCENT', label: '攻击力百分比', unit: '%', values: [{level: 0, value: 7.0}, {level: 20, value: 46.6}]},
          ],
          substats: [
            {key: 'ATK_PERCENT', label: '攻击力百分比', unit: '%', values: [4.1, 5.8]},
            {key: 'CRIT_RATE', label: '暴击率', unit: '%', values: [2.7, 3.9]},
          ],
        },
      ],
    },
  };
}

function makeMapCatalog(snapshotId = 'map-2026-11'): MapCatalog {
  return {
    snapshotId,
    gameVersion: '5.5',
    sourceTime: '2026-11-20T00:00:00.000Z',
    regions: [
      {
        id: 4203,
        name: '奥摩斯港',
        nameEn: 'Port Ormos',
        country: '须弥',
        countryEn: 'Sumeru',
        parentName: '阿陀河谷',
        parentNameEn: 'Ardravi Valley',
        sceneId: 3,
        hasBoundary: true,
        calibrated: true,
      },
    ],
    resources: [
      {id: 'o403', name: '草神瞳', nameEn: 'Dendroculus'},
    ],
  };
}

function makeMapCard(snapshotId = 'map-2026-11'): MapCard {
  return {
    schemaVersion: 1,
    kind: 'resource-map',
    id: 'region:4203:o403',
    snapshotId,
    gameVersion: '5.5',
    sourceTime: '2026-11-20T00:00:00.000Z',
    region: {
      id: 4203,
      name: '奥摩斯港',
      nameEn: 'Port Ormos',
      country: '须弥',
      countryEn: 'Sumeru',
      parentName: '阿陀河谷',
      parentNameEn: 'Ardravi Valley',
      sceneId: 3,
    },
    resource: {id: 'o403', name: '草神瞳', nameEn: 'Dendroculus'},
    count: 1,
    status: 'crosschecked',
    review: {boundary: 0, unknownHeight: 0, overlap: 0},
    map: {
      key: 'teyvat',
      projection: 'appsample-mercator-v1',
      revision: 'rev-1',
      minZoom: 1,
      maxZoom: 5,
      tileSize: 256,
      bounds: [-20, -20, 20, 20],
    },
    polygons: [[[-10, -10], [10, -10], [10, 10], [-10, 10]]],
    markers: [{id: 101, x: 0, y: 0, role: 'included', coordinateEvidence: 'crosschecked-3d', height: 12.5}],
    truncated: false,
    sources: [{label: 'Official Map', url: 'https://github.com/SoraYama/void-terminal'}],
  };
}

function makeCharacterResult(): CharacterResult {
  const missingMedia = {identifier: 'UI_AvatarIcon_Nahida', url: null, status: 'missing'};
  return {
    snapshotId: 'snap-2026',
    character: {
      id: 'avatar:10000073',
      avatarId: 10000073,
      language: 'zh-CN',
      name: '纳西妲',
      title: '白草净华',
      description: '深居净善宫的笼中之鸟，只能在梦中将世界尽收眼底。',
      rarity: 5,
      element: 'Grass',
      elementName: '草',
      weaponType: 'WEAPON_CATALYST',
      weaponName: '法器',
      region: '须弥',
      state: 'source-record',
      icon: missingMedia,
      portrait: missingMedia,
      birthday: {month: 10, day: 27},
      affiliation: '净善宫',
      constellationName: '智慧主座',
      cv: {'zh-CN': '花玲', en: 'Kimberley Anne Campbell'},
      sources: [],
      documentIds: ['doc-nahida'],
      forms: [
        {
          id: 'default',
          name: '默认形态',
          element: 'Grass',
          elementName: '草',
          levels: [{level: 90, ascension: 6, stats: {BASE_HP: 10360, BASE_ATTACK: 299, BASE_DEFENSE: 630}}],
          talents: [
            {
              id: 't1',
              kind: 'normal',
              name: '行相',
              description: '普通攻击进行至多四段攻击。',
              icon: missingMedia,
              cooldown: null,
              energyCost: null,
              unlockAscension: null,
              levels: [{level: 1, requiredAscension: 0, attributes: [{template: 't', text: '一段伤害|40.3%', status: 'complete'}], unresolvedAttributeHashes: [], materials: [], mora: 0, upgradeable: true}],
              coverage: {parameters: 'complete'},
            },
          ],
          constellations: [
            {id: 'c1', order: 1, name: '心识蕴藏之种', description: '展开摩耶之殿时额外计数。', icon: missingMedia},
          ],
          coverage: {stats: 'complete'},
        },
      ],
      stories: [{id: 's1', title: '角色详细', text: '小吉祥草王的记录。', conditions: {}, displayStatus: 'complete', branches: [], sources: []}],
      voices: [{id: 'v1', title: '初次见面…', text: '初次见面，我已经关注你很久了。', conditions: {}, displayStatus: 'complete', branches: [], sources: [], audio: {}, category: 'profile'}],
      ascensions: [{ascension: 1, maxLevel: 40, mora: 20000, materials: [{id: 'm1', itemId: 'material:104131', count: 1}]}],
      coverage: {stats: 'complete'},
    },
  };
}

describe('PWA shell pure helpers & theme-color reconciliation', () => {
  it('reconciles dual media-scoped theme-color meta tags in WHATWG tree order', () => {
    const lightTag = new FakeMetaElement({
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: THEME_COLOR_LIGHT,
    });
    const darkTag = new FakeMetaElement({
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: THEME_COLOR_DARK,
    });
    const {doc, metas} = createFakeHeadDocument([lightTag, darkTag]);

    expect(themeColorForTheme('light')).toBe('#f7f4ed');
    expect(themeColorForTheme('dark')).toBe('#202e3e');

    expect(syncThemeColorMeta(doc, 'dark')).toBe('#202e3e');
    expect(metas()).toHaveLength(1);
    expect(metas()[0]).toBe(lightTag);
    expect(lightTag.getAttribute('media')).toBeNull();
    expect(lightTag.getAttribute('content')).toBe('#202e3e');
    expect(lightTag.getAttribute('data-void-theme-color')).toBe('true');
    expect(darkTag.removed).toBe(true);

    expect(syncThemeColorMeta(doc, 'light')).toBe('#f7f4ed');
    expect(metas()).toHaveLength(1);
    expect(lightTag.getAttribute('content')).toBe('#f7f4ed');
  });

  it('normalizes case-variant THEME-COLOR / Theme-Color tags in WHATWG tree order without touching unrelated meta tags (D1)', () => {
    const viewportTag = new FakeMetaElement({name: 'viewport', content: 'width=device-width, initial-scale=1'});
    const upperTag = new FakeMetaElement({name: 'THEME-COLOR', content: '#123456'});
    const mixedDarkTag = new FakeMetaElement({
      name: 'Theme-Color',
      media: '(prefers-color-scheme: dark)',
      content: '#654321',
    });
    const nextLightTag = new FakeMetaElement({
      name: 'theme-color',
      media: '(prefers-color-scheme: light)',
      content: THEME_COLOR_LIGHT,
    });
    const nextDarkTag = new FakeMetaElement({
      name: 'theme-color',
      media: '(prefers-color-scheme: dark)',
      content: THEME_COLOR_DARK,
    });
    const {doc, metas} = createFakeHeadDocument([
      viewportTag,
      upperTag,
      mixedDarkTag,
      nextLightTag,
      nextDarkTag,
    ]);

    expect(syncThemeColorMeta(doc, 'dark')).toBe('#202e3e');
    const remainingDark = metas();
    expect(remainingDark).toEqual([viewportTag, upperTag]);
    expect(viewportTag.removed).toBe(false);
    expect(viewportTag.getAttribute('content')).toBe('width=device-width, initial-scale=1');
    expect(upperTag.getAttribute('name')).toBe('theme-color');
    expect(upperTag.getAttribute('media')).toBeNull();
    expect(upperTag.getAttribute('content')).toBe('#202e3e');
    expect(upperTag.getAttribute('data-void-theme-color')).toBe('true');
    expect(mixedDarkTag.removed).toBe(true);
    expect(nextLightTag.removed).toBe(true);
    expect(nextDarkTag.removed).toBe(true);

    expect(syncThemeColorMeta(doc, 'light')).toBe('#f7f4ed');
    expect(metas()).toEqual([viewportTag, upperTag]);
    expect(upperTag.getAttribute('content')).toBe('#f7f4ed');
  });

  it('creates theme-color meta when head has none and handles null head safely', () => {
    const {doc, metas} = createFakeHeadDocument([]);
    expect(syncThemeColorMeta(doc, 'dark')).toBe('#202e3e');
    expect(metas()).toHaveLength(1);
    expect(metas()[0].getAttribute('name')).toBe('theme-color');
    expect(metas()[0].getAttribute('content')).toBe('#202e3e');

    expect(syncThemeColorMeta(null, 'light')).toBe('#f7f4ed');
    expect(syncThemeColorMeta({head: null, createElement: () => new FakeMetaElement()}, 'dark')).toBe('#202e3e');
  });

  it('resolves non-clobbering posture sidebar presentation across all 7 postures', () => {
    const autoCollapsed: ResolvedPosture[] = [
      'inner-portrait',
      'inner-landscape',
      'book-folded',
      'compact-landscape',
      'tabletop-folded',
    ];
    for (const posture of autoCollapsed) {
      expect(isAutoCollapsedPosture(posture)).toBe(true);
      expect(resolveSidebarPresentation(posture, false, false)).toEqual({
        collapsed: true,
        autoCollapsedPosture: true,
        overlayExpanded: false,
      });
      expect(resolveSidebarPresentation(posture, true, true)).toEqual({
        collapsed: false,
        autoCollapsedPosture: true,
        overlayExpanded: true,
      });
    }

    for (const posture of ['desktop', 'compact-portrait'] as const) {
      expect(isAutoCollapsedPosture(posture)).toBe(false);
      expect(resolveSidebarPresentation(posture, false, true)).toEqual({
        collapsed: false,
        autoCollapsedPosture: false,
        overlayExpanded: false,
      });
      expect(resolveSidebarPresentation(posture, true, false)).toEqual({
        collapsed: true,
        autoCollapsedPosture: false,
        overlayExpanded: false,
      });
    }
  });

  it('docks SourceDrawer ONLY in chat view during inner-landscape or book-folded postures', () => {
    const postures: ResolvedPosture[] = [
      'compact-portrait',
      'compact-landscape',
      'inner-portrait',
      'inner-landscape',
      'book-folded',
      'tabletop-folded',
      'desktop',
    ];
    for (const posture of postures) {
      const expected = posture === 'inner-landscape' || posture === 'book-folded';
      expect(isSourceDrawerDocked('chat', posture)).toBe(expected);
      expect(isSourceDrawerDocked('home', posture)).toBe(false);
      expect(isSourceDrawerDocked('library', posture)).toBe(false);
      expect(isSourceDrawerDocked('museum', posture)).toBe(false);
      expect(isSourceDrawerDocked('characters', posture)).toBe(false);
      expect(isSourceDrawerDocked('map', posture)).toBe(false);
    }
  });

  it('merges and strips ?duoPosture= without corrupting unrelated params or hashes', () => {
    expect(mergeDuoPostureIntoUrl('/museum', '?duoPosture=book')).toBe('/museum?duoPosture=book');
    expect(mergeDuoPostureIntoUrl('/characters?tab=voices', '?duoPosture=tabletop')).toBe(
      '/characters?tab=voices&duoPosture=tabletop',
    );
    expect(mergeDuoPostureIntoUrl('/map?region=4203#pin', '?duoPosture=book')).toBe(
      '/map?region=4203&duoPosture=book#pin',
    );
    expect(mergeDuoPostureIntoUrl('/museum?duoPosture=compact', '?duoPosture=book')).toBe(
      '/museum?duoPosture=book',
    );
    expect(mergeDuoPostureIntoUrl('/museum?duoPosture=bogus&item=1#top', '?duoPosture=book')).toBe(
      '/museum?duoPosture=book&item=1#top',
    );
    expect(mergeDuoPostureIntoUrl('/museum?duoPosture=auto&item=1', '?duoPosture=tabletop')).toBe(
      '/museum?duoPosture=tabletop&item=1',
    );
    expect(
      mergeDuoPostureIntoUrl('/museum?duoPosture=compact&duoPosture=bogus&item=1#pin', '?duoPosture=book'),
    ).toBe('/museum?duoPosture=book&item=1#pin');
    expect(mergeDuoPostureIntoUrl('/museum', '?duoPosture=auto')).toBe('/museum');
    expect(mergeDuoPostureIntoUrl('/museum', '?duoPosture=invalid')).toBe('/museum');

    expect(stripDuoPostureFromUrl('/map?duoPosture=book')).toBe('/map');
    expect(stripDuoPostureFromUrl('/map?region=4203&duoPosture=book#pin')).toBe('/map?region=4203#pin');
    expect(stripDuoPostureFromUrl('/museum?category=weapon')).toBe('/museum?category=weapon');
  });

  it('evaluates install card visibility, SW update deferral, composer clamping, and offline error guard', () => {
    expect(shouldShowPwaInstallCard({isStandalone: true, installDismissed: false, canPromptInstall: true, installPlatform: 'chromium'})).toBe(false);
    expect(shouldShowPwaInstallCard({isStandalone: false, installDismissed: true, canPromptInstall: true, installPlatform: 'chromium'})).toBe(false);
    expect(shouldShowPwaInstallCard({isStandalone: false, installDismissed: false, canPromptInstall: false, installPlatform: 'chromium'})).toBe(false);
    expect(shouldShowPwaInstallCard({isStandalone: false, installDismissed: false, canPromptInstall: true, installPlatform: 'chromium'})).toBe(true);
    expect(shouldShowPwaInstallCard({isStandalone: false, installDismissed: false, canPromptInstall: false, installPlatform: 'ios-safari'})).toBe(true);
    expect(shouldShowPwaInstallCard({isStandalone: false, installDismissed: false, canPromptInstall: false, installPlatform: 'unsupported'})).toBe(false);

    expect(computeSwUpdateUiState({updateAvailable: false, dismissed: false, busy: false, hasUnsentDraft: true, hasByokApiKey: true})).toEqual({
      visible: false,
      canApplyNow: false,
      deferredByBusy: false,
      warnDraft: false,
      warnApiKey: false,
    });
    expect(computeSwUpdateUiState({updateAvailable: true, dismissed: false, busy: true, hasUnsentDraft: true, hasByokApiKey: true})).toEqual({
      visible: true,
      canApplyNow: false,
      deferredByBusy: true,
      warnDraft: false,
      warnApiKey: false,
    });
    expect(computeSwUpdateUiState({updateAvailable: true, dismissed: false, busy: false, hasUnsentDraft: true, hasByokApiKey: true})).toEqual({
      visible: true,
      canApplyNow: true,
      deferredByBusy: false,
      warnDraft: true,
      warnApiKey: true,
    });

    expect(clampComposerHeight(0)).toBe(0);
    expect(clampComposerHeight(-12)).toBe(0);
    expect(clampComposerHeight(Number.NaN)).toBe(0);
    expect(clampComposerHeight(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampComposerHeight(64.2)).toBe(65);
    expect(clampComposerHeight(300)).toBe(COMPOSER_MAX_HEIGHT_PX);

    expect(formatTerminalError(OFFLINE_ERROR_SENTINEL, 'zh-CN', 'self-hosted')).toBe(text('zh-CN').pwaOfflineSendGuard);
    expect(formatTerminalError(OFFLINE_ERROR_SENTINEL, 'en', 'hosted')).toBe(text('en').pwaOfflineSendGuard);
    expect(formatTerminalError('Custom failure', 'en', 'self-hosted')).toBe(
      chatErrorText('Custom failure', 'en', 'self-hosted'),
    );
    expect(formatTerminalError({code: 'MESSAGE_TOO_LONG', message: ''}, 'zh-CN', 'self-hosted')).toBe(
      chatErrorText({code: 'MESSAGE_TOO_LONG', message: ''}, 'zh-CN', 'self-hosted'),
    );
  });
});

describe('Conversation scroll reading-anchor helpers', () => {
  it('selects visible reading block below threshold and computes progress ratio when straddling top', () => {
    expect(selectReadingAnchor([])).toBeNull();
    expect(selectReadingAnchor([{index: 0, top: -100, bottom: 5, height: 105}])).toBeNull();

    expect(
      selectReadingAnchor([
        {index: 0, top: -120, bottom: -20, height: 100},
        {index: 1, top: -40, bottom: 160, height: 200},
        {index: 2, top: 170, bottom: 260, height: 90},
      ]),
    ).toEqual({index: 1, topOffset: 0, progressRatio: 0.2});

    expect(
      selectReadingAnchor([
        {index: 0, top: -80, bottom: 0, height: 80},
        {index: 1, top: 24, bottom: 124, height: 100},
      ]),
    ).toEqual({index: 1, topOffset: 24, progressRatio: 0});
  });

  it('restores scrollTop accurately across width reflow and gates off streaming / vertical-only resizes', () => {
    expect(
      computeAnchorScrollDelta({
        currentTop: 180,
        currentHeight: 200,
        savedTopOffset: 24,
        savedProgressRatio: 0,
      }),
    ).toBe(156);

    expect(
      computeRestoredScrollTop({
        currentScrollTop: 500,
        scrollHeight: 2400,
        clientHeight: 600,
        currentTop: 100,
        currentHeight: 400,
        savedTopOffset: 0,
        savedProgressRatio: 0.5,
      }),
    ).toBe(800);

    // Clamps to [0, scrollHeight - clientHeight]
    expect(
      computeRestoredScrollTop({
        currentScrollTop: 50,
        scrollHeight: 1000,
        clientHeight: 600,
        currentTop: -200,
        currentHeight: 100,
        savedTopOffset: 40,
        savedProgressRatio: 0,
      }),
    ).toBe(0);

    expect(
      computeRestoredScrollTop({
        currentScrollTop: 350,
        scrollHeight: 1000,
        clientHeight: 600,
        currentTop: 300,
        currentHeight: 100,
        savedTopOffset: 10,
        savedProgressRatio: 0,
      }),
    ).toBe(400);

    expect(shouldRestoreReadingAnchor({autoScroll: true, prevWidth: 951, nextWidth: 382, hasAnchor: true})).toBe(false);
    expect(shouldRestoreReadingAnchor({autoScroll: false, prevWidth: 951, nextWidth: 951, hasAnchor: true})).toBe(false);
    expect(shouldRestoreReadingAnchor({autoScroll: false, prevWidth: 951, nextWidth: 952, hasAnchor: true})).toBe(false);
    expect(shouldRestoreReadingAnchor({autoScroll: false, prevWidth: 951, nextWidth: 382, hasAnchor: false})).toBe(false);
    expect(shouldRestoreReadingAnchor({autoScroll: false, prevWidth: 951, nextWidth: 382, hasAnchor: true})).toBe(true);
  });

  it('skips zero-height / non-finite anchor candidates and clamps NaN / Infinity scroll restorations (D5)', () => {
    expect(
      selectReadingAnchor([
        {index: 0, top: Number.NaN, bottom: 100, height: 80},
        {index: 1, top: 10, bottom: 100, height: Number.NaN},
        {index: 2, top: 12, bottom: 12, height: 0},
        {index: 3, top: 14, bottom: 14, height: -5},
        {index: 4, top: 24, bottom: 144, height: 120},
      ]),
    ).toEqual({index: 4, topOffset: 24, progressRatio: 0});

    expect(selectReadingAnchor([{index: 0, top: 12, bottom: 12, height: 0}])).toBeNull();
    expect(
      selectReadingAnchor([{index: 0, top: 10, bottom: 50, height: 40}], Number.NaN),
    ).toEqual({index: 0, topOffset: 10, progressRatio: 0});

    expect(
      Number.isFinite(
        computeAnchorScrollDelta({
          currentTop: Number.NaN,
          currentHeight: 0,
          savedTopOffset: Number.POSITIVE_INFINITY,
          savedProgressRatio: Number.NaN,
        }),
      ),
    ).toBe(true);

    for (const bad of [
      {
        currentScrollTop: Number.NaN,
        scrollHeight: 1000,
        clientHeight: 600,
        currentTop: 50,
        currentHeight: 100,
        savedTopOffset: 10,
        savedProgressRatio: 0,
      },
      {
        currentScrollTop: 200,
        scrollHeight: Number.NaN,
        clientHeight: 600,
        currentTop: 50,
        currentHeight: 100,
        savedTopOffset: 10,
        savedProgressRatio: 0,
      },
      {
        currentScrollTop: 200,
        scrollHeight: 1000,
        clientHeight: Number.POSITIVE_INFINITY,
        currentTop: Number.POSITIVE_INFINITY,
        currentHeight: Number.NaN,
        savedTopOffset: Number.NaN,
        savedProgressRatio: Number.POSITIVE_INFINITY,
      },
      {
        currentScrollTop: 1e308,
        scrollHeight: 1000,
        clientHeight: 600,
        currentTop: 1e308,
        currentHeight: 100,
        savedTopOffset: 0,
        savedProgressRatio: 0,
      },
    ]) {
      const restored = computeRestoredScrollTop(bad);
      expect(Number.isFinite(restored)).toBe(true);
      expect(restored).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('PWA UI & Docked SourceDrawer SSR smoke', () => {
  it('renders PwaInstallCard matching TEST_READY iOS trigger regex in both locales and hides when standalone/dismissed', () => {
    const zhIos = renderToStaticMarkup(
      createElement(PwaInstallCard, {
        installPlatform: 'ios-safari',
        canPromptInstall: false,
        isStandalone: false,
        installDismissed: false,
        onInstall: () => {},
        onOpenIosGuide: () => {},
        onDismiss: () => {},
        t: text('zh-CN'),
      }),
    );
    expect(zhIos).toMatch(IOS_A2HS_TRIGGER_PATTERN);
    expect(zhIos).toContain('data-install-platform="ios-safari"');

    const enIos = renderToStaticMarkup(
      createElement(PwaInstallCard, {
        installPlatform: 'ios-safari',
        canPromptInstall: false,
        isStandalone: false,
        installDismissed: false,
        onInstall: () => {},
        onOpenIosGuide: () => {},
        onDismiss: () => {},
        t: text('en'),
      }),
    );
    expect(enIos).toMatch(IOS_A2HS_TRIGGER_PATTERN);

    const chromium = renderToStaticMarkup(
      createElement(PwaInstallCard, {
        installPlatform: 'chromium',
        canPromptInstall: true,
        isStandalone: false,
        installDismissed: false,
        onInstall: () => {},
        onOpenIosGuide: () => {},
        onDismiss: () => {},
        t: text('zh-CN'),
      }),
    );
    expect(chromium).toContain(text('zh-CN').pwaInstallCta);

    expect(
      renderToStaticMarkup(
        createElement(PwaInstallCard, {
          installPlatform: 'ios-safari',
          canPromptInstall: false,
          isStandalone: true,
          installDismissed: false,
          onInstall: () => {},
          onOpenIosGuide: () => {},
          onDismiss: () => {},
          t: text('zh-CN'),
        }),
      ),
    ).toBe('');
  });

  it('renders AppStatusToasts empty when idle and renders offline, update deferral/warnings, and storage warning cleanly', () => {
    const idle = renderToStaticMarkup(
      createElement(AppStatusToasts, {
        isOnline: true,
        reconnectedNotice: false,
        onDismissReconnected: () => {},
        updateAvailable: false,
        updateDismissed: false,
        busy: false,
        hasUnsentDraft: false,
        hasByokApiKey: false,
        onApplyUpdate: () => {},
        onDismissUpdate: () => {},
        storageError: false,
        t: text('zh-CN'),
      }),
    );
    expect(idle).toBe('');

    const busyUpdate = renderToStaticMarkup(
      createElement(AppStatusToasts, {
        isOnline: false,
        reconnectedNotice: false,
        onDismissReconnected: () => {},
        updateAvailable: true,
        updateDismissed: false,
        busy: true,
        hasUnsentDraft: true,
        hasByokApiKey: true,
        onApplyUpdate: () => {},
        onDismissUpdate: () => {},
        storageError: true,
        t: text('zh-CN'),
      }),
    );
    expect(busyUpdate).toContain('data-pwa-status="offline"');
    expect(busyUpdate).toContain('data-pwa-status="update"');
    expect(busyUpdate).toContain('data-pwa-status="storage"');
    expect(busyUpdate).toContain('storage-warning');
    expect(busyUpdate).toContain(text('zh-CN').pwaUpdateDeferredBusy);
    expect(busyUpdate).toMatch(/disabled=""[^>]*>立即更新|class="primary" disabled=""/);

    const readyUpdate = renderToStaticMarkup(
      createElement(AppStatusToasts, {
        isOnline: true,
        reconnectedNotice: true,
        onDismissReconnected: () => {},
        updateAvailable: true,
        updateDismissed: false,
        busy: false,
        hasUnsentDraft: true,
        hasByokApiKey: true,
        onApplyUpdate: () => {},
        onDismissUpdate: () => {},
        t: text('en'),
      }),
    );
    expect(readyUpdate).toContain('data-pwa-status="reconnected"');
    expect(readyUpdate).toContain(text('en').pwaUpdateWarnDraft);
    expect(readyUpdate).toContain(text('en').pwaUpdateWarnApiKey);
    expect(readyUpdate).not.toContain('disabled=""');
  });

  it('renders PostureSwitcher with all 5 posture buttons and zero role="status"', () => {
    const snapshot: DevicePostureSnapshot = {
      ...createSsrPostureSnapshot('book'),
      posture: 'book-folded',
      source: 'manual',
      width: 951,
      height: 585,
    };
    const html = renderToStaticMarkup(
      createElement(PostureSwitcher, {
        preference: 'book',
        snapshot,
        locale: 'zh-CN',
        t: text('zh-CN'),
        onChange: () => {},
      }),
    );
    expect(html).toContain('data-duo-posture-switcher');
    for (const mode of ['auto', 'compact', 'inner-portrait', 'book', 'tabletop']) {
      expect(html).toContain(`data-posture-option="${mode}"`);
    }
    expect(html).toContain('aria-pressed="true" data-posture-option="book"');
    expect(html).not.toContain('role="status"');
  });

  it('renders SourceDrawer inline complementary aside when docked and empty when source is null', () => {
    const citation: Citation = {
      id: 'src-1',
      citation: 1,
      documentId: 'doc-1',
      title: '世界树记录',
      type: 'book',
      language: 'zh-CN',
      text: '世界树记录着提瓦特的一切记忆。',
      path: 'books/irminsul.json',
      locator: 'p:1',
      snapshotId: 'snap-1',
      sourceUrl: '',
    };
    const focusRef = {current: null};
    const dockedHtml = renderToStaticMarkup(
      createElement(SourceDrawer, {
        source: citation,
        setSource: () => {},
        sourceFocus: focusRef,
        sourceInfo: null,
        sourceLoading: false,
        sourceError: '',
        t: text('zh-CN'),
        zh: true,
        openDocument: async () => {},
        docked: true,
      }),
    );
    expect(dockedHtml).toContain('<aside class="source-drawer source-drawer-docked"');
    expect(dockedHtml).toContain('role="complementary"');
    expect(dockedHtml).toContain('data-source-docked="true"');
    expect(dockedHtml).toContain('世界树记录着提瓦特的一切记忆。');

    const emptyDocked = renderToStaticMarkup(
      createElement(SourceDrawer, {
        source: null,
        setSource: () => {},
        sourceFocus: focusRef,
        sourceInfo: null,
        sourceLoading: false,
        sourceError: '',
        t: text('zh-CN'),
        zh: true,
        openDocument: async () => {},
        docked: true,
      }),
    );
    expect(emptyDocked).toBe('');
  });
});

describe('Museum detail mode matrix, lifted state LRU, scroll policy & SSR smoke', () => {
  it('classifies all 17 viewport/posture combinations including 932x400 slab phone negative', () => {
    const matrix: Array<[string, number, number, boolean, 'auto' | 'book' | 'tabletop', 'dual-pane' | 'tabletop-inline' | 'dialog']> = [
      ['382x580 outer portrait safari', 382, 580, true, 'auto', 'dialog'],
      ['385x571 split view', 385, 571, true, 'auto', 'dialog'],
      ['390x844 iPhone 13 mobile', 390, 844, true, 'auto', 'dialog'],
      ['466x678 outer portrait standalone', 466, 678, true, 'auto', 'dialog'],
      ['594x368 outer landscape tent', 594, 368, true, 'auto', 'dialog'],
      ['669x867 inner portrait safari', 669, 867, true, 'auto', 'dialog'],
      ['669x951 inner portrait standalone', 669, 951, true, 'auto', 'dialog'],
      ['678x466 outer landscape standalone', 678, 466, true, 'auto', 'dialog'],
      ['932x400 slab phone landscape negative', 932, 400, true, 'auto', 'dialog'],
      ['951x585 inner landscape safari', 951, 585, true, 'auto', 'dual-pane'],
      ['951x669 inner landscape standalone', 951, 669, true, 'auto', 'dual-pane'],
      ['1440x900 desktop', 1440, 900, false, 'auto', 'dual-pane'],
      ['book manual override', 951, 585, true, 'book', 'dual-pane'],
      ['tabletop manual override', 669, 951, true, 'tabletop', 'tabletop-inline'],
    ];

    for (const [, width, height, isTouch, preference, expected] of matrix) {
      const {posture} = classifyDevicePosture({width, height, isTouch, preference});
      expect(resolveMuseumDetailMode(posture, width)).toBe(expected);
    }

    expect(resolveMuseumDetailMode('desktop', 0)).toBe('dual-pane');
    expect(resolveMuseumDetailMode('desktop', 820)).toBe('dialog');
    expect(resolveMuseumDetailMode('desktop', Number.NaN)).toBe('dual-pane');
    expect(resolveMuseumDetailMode('desktop', -1)).toBe('dual-pane');
  });

  it('keys ItemDetailUiState independently of locale, supports LRU eviction, and validates effective state', () => {
    expect(itemDetailStateKey('snap-1', 'weapon:13501')).toBe('["snap-1","weapon:13501"]');
    expect(itemDetailStateKey('snap-1', '')).toBe('');
    expect(Object.isFrozen(DEFAULT_ITEM_DETAIL_UI_STATE)).toBe(true);

    const map = new Map<string, ItemDetailUiState>();
    expect(getItemDetailUiState(map, '')).toBe(DEFAULT_ITEM_DETAIL_UI_STATE);

    setItemDetailUiState(map, 'k1', {tab: 'growth', weaponAscensionCumulative: true, scrollTop: 280});
    setItemDetailUiState(map, 'k1', {weaponAscensionPhase: '2'});
    expect(getItemDetailUiState(map, 'k1')).toMatchObject({
      tab: 'growth',
      weaponAscensionPhase: '2',
      weaponAscensionCumulative: true,
      scrollTop: 280,
    });

    // Clamps negative / NaN scrollTop
    expect(createItemDetailUiState({scrollTop: -50}).scrollTop).toBe(0);
    expect(createItemDetailUiState({scrollTop: Number.NaN}).scrollTop).toBe(0);

    // LRU eviction at custom maxEntries
    const small = new Map<string, ItemDetailUiState>();
    setItemDetailUiState(small, 'a', {scrollTop: 10}, 2);
    setItemDetailUiState(small, 'b', {scrollTop: 20}, 2);
    setItemDetailUiState(small, 'a', {tab: 'story'}, 2); // touches 'a'
    setItemDetailUiState(small, 'c', {scrollTop: 30}, 2); // evicts 'b'
    expect(small.has('a')).toBe(true);
    expect(small.has('b')).toBe(false);
    expect(small.has('c')).toBe(true);
    expect(MUSEUM_UI_STATE_MAX_ENTRIES).toBe(64);

    // Weapon validation
    const weapon = makeWeaponItem();
    expect(availableItemDetailTabs(weapon)).toEqual(['attributes', 'growth', 'story', 'sources']);
    const resolvedWeapon = resolveEffectiveItemDetailState(
      createItemDetailUiState({
        tab: 'tcg', // unavailable on weapon -> falls back to attributes
        weaponLevelIndex: 0, // explicit 0 preserved
        weaponRefinementRank: '5',
        weaponAscensionPhase: '2',
        weaponAscensionCumulative: true,
        coverageOpen: true,
        scrollTop: 180,
      }),
      weapon,
    );
    expect(resolvedWeapon).toMatchObject({
      tab: 'attributes',
      weaponLevelIndex: 0,
      weaponRefinementRank: '5',
      weaponAscensionPhase: '2',
      weaponAscensionCumulative: true,
      coverageOpen: true,
      scrollTop: 180,
    });
    expect(resolveEffectiveItemDetailState(createItemDetailUiState({weaponLevelIndex: 999}), weapon).weaponLevelIndex).toBe(2);
    expect(resolveEffectiveItemDetailState(createItemDetailUiState({weaponLevelIndex: null}), weapon).weaponLevelIndex).toBe(2);

    // Artifact validation
    const artifact = makeArtifactItem();
    expect(availableItemDetailTabs(artifact)).toEqual(['attributes', 'sources']);
    const resolvedArtifact = resolveEffectiveItemDetailState(
      createItemDetailUiState({
        tab: 'growth',
        artifactRarity: '5',
        artifactMainKey: 'ATK_PERCENT',
        artifactLevel: 0,
      }),
      artifact,
    );
    expect(resolvedArtifact).toMatchObject({
      tab: 'attributes',
      artifactRarity: '5',
      artifactMainKey: 'ATK_PERCENT',
      artifactLevel: 0,
    });

    // Scroll policy & URL preservation
    expect(resolveMuseumScrollTarget({prevStateKey: 'k1', nextStateKey: 'k2', savedScrollTop: 280})).toEqual({
      scrollTop: 0,
      resetStored: true,
    });
    expect(resolveMuseumScrollTarget({prevStateKey: 'k1', nextStateKey: 'k1', savedScrollTop: 280})).toEqual({
      scrollTop: 280,
      resetStored: false,
    });
    expect(resolveMuseumScrollTarget({prevStateKey: 'k1', nextStateKey: 'k1', savedScrollTop: -10})).toEqual({
      scrollTop: 0,
      resetStored: false,
    });
    expect(preserveDuoPostureInUrl('/museum?category=weapon', '')).toBe('/museum?category=weapon');
    expect(preserveDuoPostureInUrl('/museum?category=weapon', '?duoPosture=tabletop')).toBe(
      '/museum?category=weapon&duoPosture=tabletop',
    );
    expect(preserveDuoPostureInUrl('/museum?category=weapon&duoPosture=book', '?duoPosture=tabletop')).toBe(
      '/museum?category=weapon&duoPosture=book',
    );
  });

  it('compares all 9 MuseumQuery fields accurately in areMuseumQueriesEqual (R1-B1 / M3-R2-3 / D2)', () => {
    const base: MuseumQuery = {
      q: '护摩',
      category: 'weapon',
      rarity: '5',
      weaponType: 'WEAPON_POLE',
      includeInternal: false,
      sort: 'rarity',
      page: 1,
      item: 'weapon:13501',
      snapshotId: 'snap-1',
    };

    expect(areMuseumQueriesEqual(null, null)).toBe(true);
    expect(areMuseumQueriesEqual(undefined, undefined)).toBe(true);
    expect(areMuseumQueriesEqual(base, null)).toBe(false);
    expect(areMuseumQueriesEqual(null, base)).toBe(false);
    expect(areMuseumQueriesEqual(base, base)).toBe(true);
    expect(areMuseumQueriesEqual(base, {...base})).toBe(true);

    const mutations: Array<Partial<MuseumQuery>> = [
      {q: ''},
      {category: 'artifact'},
      {rarity: '4'},
      {weaponType: 'WEAPON_SWORD_ONE_HAND'},
      {includeInternal: true},
      {sort: 'name'},
      {page: 2},
      {item: ''},
      {snapshotId: 'snap-2'},
    ];
    for (const patch of mutations) {
      expect(areMuseumQueriesEqual(base, {...base, ...patch})).toBe(false);
    }

    // I2-D2: non-weapon categories ignore contradictory weaponType, while weapon category distinguishes it
    const artifactWithStaleWeaponType: MuseumQuery = {
      ...base,
      category: 'artifact',
      weaponType: 'WEAPON_POLE',
    };
    const artifactNormalized: MuseumQuery = {
      ...base,
      category: 'artifact',
      weaponType: '',
    };
    expect(areMuseumQueriesEqual(artifactWithStaleWeaponType, artifactNormalized)).toBe(true);
    expect(
      areMuseumQueriesEqual(
        {...base, category: '', weaponType: 'WEAPON_BOW'},
        {...base, category: '', weaponType: ''},
      ),
    ).toBe(true);
    expect(
      areMuseumQueriesEqual(
        {...base, category: 'weapon', weaponType: 'WEAPON_POLE'},
        {...base, category: 'weapon', weaponType: ''},
      ),
    ).toBe(false);

    // I2-D2: q comparison normalizes at 500 chars matching readMuseumQuery
    const prefix500 = 'a'.repeat(500);
    expect(
      areMuseumQueriesEqual(
        {...base, q: `${prefix500}EXTRA_TAIL`},
        {...base, q: prefix500},
      ),
    ).toBe(true);
    expect(
      areMuseumQueriesEqual(
        {...base, q: `${'a'.repeat(499)}b`},
        {...base, q: prefix500},
      ),
    ).toBe(false);
  });

  it('renders ItemDetail in SSR with controlled weapon, artifact, and coverage state', () => {
    const weaponResult: ItemResult = {item: makeWeaponItem(), snapshotId: 'snap-1'};
    const weaponHtml = renderToStaticMarkup(
      createElement(ItemDetail, {
        result: weaponResult,
        selected: weaponResult.item.id,
        recordKey: 'k-weapon',
        error: '',
        onRetry: () => {},
        locale: 'zh-CN',
        onClose: () => {},
        onSelect: () => {},
        onOpenDocument: () => {},
        onAsk: () => {},
        uiState: createItemDetailUiState({
          tab: 'growth',
          weaponLevelIndex: 0,
          weaponAscensionPhase: '2',
          weaponAscensionCumulative: true,
        }),
        onUiStateChange: () => {},
      }),
    );
    expect(weaponHtml).toContain('aria-selected="true"');
    expect(weaponHtml).toContain('46'); // level 1·0 Base ATK
    expect(weaponHtml).toContain('30,000'); // cumulative phase 1+2 Mora = 10000 + 20000

    const sourcesHtml = renderToStaticMarkup(
      createElement(ItemDetail, {
        result: weaponResult,
        selected: weaponResult.item.id,
        recordKey: 'k-weapon',
        error: '',
        onRetry: () => {},
        locale: 'en',
        onClose: () => {},
        onSelect: () => {},
        onOpenDocument: () => {},
        onAsk: () => {},
        uiState: createItemDetailUiState({tab: 'sources', coverageOpen: true}),
        onUiStateChange: () => {},
      }),
    );
    expect(sourcesHtml).toContain('<details class="museum-coverage" open=""');
  });
});

describe('Library reader selection extraction & SSR smoke', () => {
  it('classifies in-article, cross-boundary, collapsed, and UI-preserving selections cleanly', () => {
    const insideA = {id: 'a'};
    const insideB = {id: 'b'};
    const outside = {id: 'out'};
    const container: ReaderNodeLike<{id: string}> = {
      contains(node) {
        return node === insideA || node === insideB;
      },
    };

    const validSel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      anchorNode: insideA,
      focusNode: insideB,
      toString: () => '第1段正文内容',
    };
    expect(extractReaderSelection(validSel, container, null)).toEqual({
      action: 'select',
      text: '第1段正文内容',
    });

    // Truncates to READER_SELECTION_MAX_CHARS
    const longSel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      anchorNode: insideA,
      focusNode: insideA,
      toString: () => 'x'.repeat(READER_SELECTION_MAX_CHARS + 500),
    };
    const longRes = extractReaderSelection(longSel, container, null);
    expect(longRes.action).toBe('select');
    if (longRes.action === 'select') {
      expect(longRes.text).toHaveLength(READER_SELECTION_MAX_CHARS);
    }

    // Cross-boundary ignored
    expect(
      extractReaderSelection(
        {isCollapsed: false, anchorNode: insideA, focusNode: outside, toString: () => 'cross'},
        container,
        null,
      ),
    ).toEqual({action: 'ignore'});

    // Outside selection ignored
    expect(
      extractReaderSelection(
        {isCollapsed: false, anchorNode: outside, focusNode: outside, toString: () => 'outside'},
        container,
        null,
      ),
    ).toEqual({action: 'ignore'});

    // Collapsed caret inside container clears
    expect(
      extractReaderSelection(
        {isCollapsed: true, anchorNode: insideA, focusNode: insideA, toString: () => ''},
        container,
        null,
      ),
    ).toEqual({action: 'clear'});

    // Collapsed caret outside container ignored
    expect(
      extractReaderSelection(
        {isCollapsed: true, anchorNode: outside, focusNode: outside, toString: () => ''},
        container,
        null,
      ),
    ).toEqual({action: 'ignore'});

    // Empty selection (anchorNode null) while clicking Ask / Dialog / Sidebar / Posture Switcher preserves selection-bar
    const emptySel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: true,
      rangeCount: 0,
      anchorNode: null,
      focusNode: null,
      toString: () => '',
    };
    expect(extractReaderSelection(emptySel, container, {closest: (s) => (s.includes('.selection-bar') ? {} : null)})).toEqual({
      action: 'ignore',
    });
    for (const preservedSelector of [
      '[role="listbox"]',
      '.select-menu',
      '.pwa-toast-stack',
      '[role="dialog"]',
      '.sidebar',
      '[data-duo-posture-switcher]',
    ]) {
      expect(
        extractReaderSelection(emptySel, container, {
          closest: (s) => (s.includes(preservedSelector) ? {} : null),
        }),
      ).toEqual({action: 'ignore'});
    }
    expect(extractReaderSelection(emptySel, container, {closest: () => null})).toEqual({
      action: 'clear',
    });

    // In-place collapsed selection inside container while focus moved into preserved UI (M3-R2-2 / C2-3)
    const collapsedInside: ReaderSelectionLike<{id: string}> = {
      isCollapsed: true,
      rangeCount: 1,
      anchorNode: insideA,
      focusNode: insideA,
      toString: () => '',
    };
    for (const preservedSelector of [
      '.selection-bar',
      '[role="dialog"]',
      '.sidebar',
      '[data-duo-posture-switcher]',
      '[role="listbox"]',
      '.select-menu',
      '.pwa-toast-stack',
    ]) {
      expect(
        extractReaderSelection(collapsedInside, container, {
          closest: (s) => (s.includes(preservedSelector) ? {} : null),
        }),
      ).toEqual({action: 'ignore'});
    }
    expect(extractReaderSelection(collapsedInside, container, {closest: () => null})).toEqual({
      action: 'clear',
    });

    // Range fallback when anchorNode/focusNode null
    const rangeFallbackSel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: null,
      focusNode: null,
      toString: () => 'Fallback passage',
      getRangeAt: () => ({startContainer: insideA, endContainer: insideB}),
    };
    expect(extractReaderSelection(rangeFallbackSel, container, null)).toEqual({
      action: 'select',
      text: 'Fallback passage',
    });

    // C2-A1: synchronous preserved-UI guard skips deferred clear when selection collapses on preserved UI
    expect(isPreservedSelectionUiElement(null)).toBe(false);
    expect(isPreservedSelectionUiElement({closest: () => null})).toBe(false);
    for (const preservedSelector of [
      '.selection-bar',
      '[role="dialog"]',
      '.sidebar',
      '.mobile-header',
      '[data-duo-posture-switcher]',
      '[role="listbox"]',
      '.select-menu',
      '.pwa-toast-stack',
    ]) {
      const preservedActive = {closest: (s: string) => (s.includes(preservedSelector) ? {} : null)};
      expect(isPreservedSelectionUiElement(preservedActive)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(collapsedInside, container, preservedActive)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(emptySel, container, preservedActive)).toBe(true);
      // Genuine non-empty selection inside article still schedules sync even if focus was on preserved UI
      expect(shouldSkipDeferredSelectionSync(validSel, container, preservedActive)).toBe(false);
    }

    // Non-preserved activeElement keeps debounced clear / selection sync active
    expect(shouldSkipDeferredSelectionSync(collapsedInside, container, {closest: () => null})).toBe(false);
    expect(shouldSkipDeferredSelectionSync(emptySel, container, null)).toBe(false);
    expect(shouldSkipDeferredSelectionSync(validSel, container, null)).toBe(false);
  });

  it('resolves Element and Text-node event targets and preserves selection-bar across async selectionchange when activeElement drops to BODY (I3-C2-1)', () => {
    // resolveEventTargetElement handles primitives, invalid shapes, Element-like nodes, and Text-node parentElement
    expect(resolveEventTargetElement(null)).toBeNull();
    expect(resolveEventTargetElement(undefined)).toBeNull();
    expect(resolveEventTargetElement('text')).toBeNull();
    expect(resolveEventTargetElement(42)).toBeNull();
    expect(resolveEventTargetElement({})).toBeNull();
    expect(resolveEventTargetElement({closest: 'not-a-fn'})).toBeNull();
    expect(resolveEventTargetElement({parentElement: null})).toBeNull();
    expect(resolveEventTargetElement({parentElement: {closest: 123}})).toBeNull();

    const optionElement = {
      closest: (s: string) => (s.includes('[role="listbox"]') ? {} : null),
    };
    const articleParagraph = {
      closest: () => null,
    };
    expect(resolveEventTargetElement(optionElement)).toBe(optionElement);
    expect(isPreservedSelectionUiElement(resolveEventTargetElement(optionElement))).toBe(true);

    const textNodeInOption = {nodeType: 3, parentElement: optionElement};
    const textNodeInArticle = {nodeType: 3, parentElement: articleParagraph};
    expect(resolveEventTargetElement(textNodeInOption)).toBe(optionElement);
    expect(isPreservedSelectionUiElement(resolveEventTargetElement(textNodeInOption))).toBe(true);
    expect(resolveEventTargetElement(textNodeInArticle)).toBe(articleParagraph);
    expect(isPreservedSelectionUiElement(resolveEventTargetElement(textNodeInArticle))).toBe(false);

    const insideA = {id: 'a'};
    const insideB = {id: 'b'};
    const outside = {id: 'out'};
    const container: ReaderNodeLike<{id: string}> = {
      contains(node) {
        return node === insideA || node === insideB;
      },
    };
    const emptySel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: true,
      rangeCount: 0,
      anchorNode: null,
      focusNode: null,
      toString: () => '',
    };
    const collapsedInside: ReaderSelectionLike<{id: string}> = {
      isCollapsed: true,
      rangeCount: 1,
      anchorNode: insideA,
      focusNode: insideA,
      toString: () => '',
    };
    const whitespaceInside: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: insideA,
      focusNode: insideB,
      toString: () => '   \n\t  ',
    };
    const collapsedOutside: ReaderSelectionLike<{id: string}> = {
      isCollapsed: true,
      rangeCount: 1,
      anchorNode: outside,
      focusNode: outside,
      toString: () => '',
    };
    const validSel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: insideA,
      focusNode: insideB,
      toString: () => '世界树与须弥原文摘录',
    };
    const crossSel: ReaderSelectionLike<{id: string}> = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: insideA,
      focusNode: outside,
      toString: () => 'cross boundary',
    };

    // Simulate document.activeElement having already fallen to BODY (or null/undefined)
    // before the browser's queued trusted selectionchange event arrives.
    const bodyLikeActives = [null, undefined, articleParagraph] as const;
    for (const active of bodyLikeActives) {
      // preservedInteraction === true: empty/collapsed-inside/whitespace must be ignored & skip deferred sync
      expect(extractReaderSelection(emptySel, container, active, true)).toEqual({action: 'ignore'});
      expect(extractReaderSelection(collapsedInside, container, active, true)).toEqual({action: 'ignore'});
      expect(extractReaderSelection(whitespaceInside, container, active, true)).toEqual({action: 'ignore'});
      expect(extractReaderSelection(collapsedOutside, container, active, true)).toEqual({action: 'ignore'});
      expect(shouldSkipDeferredSelectionSync(emptySel, container, active, true)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(collapsedInside, container, active, true)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(whitespaceInside, container, active, true)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(collapsedOutside, container, active, true)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(crossSel, container, active, true)).toBe(true);
      expect(shouldSkipDeferredSelectionSync(null, container, active, true)).toBe(true);

      // preservedInteraction === false: empty/collapsed-inside/whitespace must clear normally
      expect(extractReaderSelection(emptySel, container, active, false)).toEqual({action: 'clear'});
      expect(extractReaderSelection(collapsedInside, container, active, false)).toEqual({action: 'clear'});
      expect(extractReaderSelection(whitespaceInside, container, active, false)).toEqual({action: 'clear'});
      expect(extractReaderSelection(collapsedOutside, container, active, false)).toEqual({action: 'ignore'});
      expect(shouldSkipDeferredSelectionSync(emptySel, container, active, false)).toBe(false);
      expect(shouldSkipDeferredSelectionSync(collapsedInside, container, active, false)).toBe(false);
      expect(shouldSkipDeferredSelectionSync(whitespaceInside, container, active, false)).toBe(false);

      // Genuine non-empty selection inside container ALWAYS selects & schedules sync regardless of preservedInteraction
      expect(extractReaderSelection(validSel, container, active, true)).toEqual({
        action: 'select',
        text: '世界树与须弥原文摘录',
      });
      expect(extractReaderSelection(validSel, container, active, false)).toEqual({
        action: 'select',
        text: '世界树与须弥原文摘录',
      });
      expect(shouldSkipDeferredSelectionSync(validSel, container, active, true)).toBe(false);
      expect(shouldSkipDeferredSelectionSync(validSel, container, active, false)).toBe(false);
    }

    // Active element still inside preserved UI keeps protecting even when preservedInteraction === false
    expect(extractReaderSelection(emptySel, container, optionElement, false)).toEqual({action: 'ignore'});
    expect(extractReaderSelection(collapsedInside, container, optionElement, false)).toEqual({action: 'ignore'});
    expect(shouldSkipDeferredSelectionSync(emptySel, container, optionElement, false)).toBe(true);
    expect(shouldSkipDeferredSelectionSync(collapsedInside, container, optionElement, false)).toBe(true);
    expect(shouldSkipDeferredSelectionSync(validSel, container, optionElement, false)).toBe(false);
  });

  it('renders LibraryReader cleanly in SSR without accessing window or document', () => {
    const record: DocumentResult = {
      snapshotId: 'snap-lib',
      document: {
        id: 'doc-1',
        title: '须弥教令院纪事',
        type: 'book',
        language: 'zh-CN',
        text: '第一段记录。\n\n第二段记录。',
        source: {repo: 'repo', commit: '123456', path: 'books/1.json', locator: '/1', url: ''},
        metadata: {},
        relations: [],
      },
      sources: [],
    };
    const html = renderToStaticMarkup(
      createElement(LibraryReader, {
        record,
        locale: 'zh-CN',
        onSelection: () => {},
        onOpen: async () => {},
      }),
    );
    expect(html).toContain('class="reading-text"');
    expect(html).toContain('第一段记录。');
  });
});

describe('ResourceMapCard resize scale clamping & Apple Pencil pointer helpers', () => {
  it('updates base before clamping and enforces both minScale and maxScale bounds', () => {
    // Normal fold/unfold preserves zoom ratio
    const normal = clampResizedMapScale({
      currentScale: 120,
      previousBase: 100,
      fittedScale: 50,
      nativeScale: 100,
    });
    expect(normal.base).toBe(50);
    expect(normal.scale).toBeCloseTo(60, 6);

    // Bug 1 regression: unfold where fittedScale > nativeScale * 4 updates base FIRST
    const bug1 = clampResizedMapScale({
      currentScale: 90,
      previousBase: 60,
      fittedScale: 150,
      nativeScale: 25, // ceiling = 100 < fittedScale 150 -> maxScale(150) = 150
    });
    expect(bug1.base).toBe(150);
    expect(bug1.maxScale).toBe(150);
    expect(bug1.scale).toBe(150); // NOT crushed to stale 100!

    // Bug 2 regression: fold where candidate < minScale(fittedScale) clamps UP to minScale
    const bug2 = clampResizedMapScale({
      currentScale: 80,
      previousBase: 200, // ratio 0.4 < 0.55
      fittedScale: 50, // minScale = 27.5
      nativeScale: 100,
    });
    expect(bug2.minScale).toBeCloseTo(27.5, 6);
    expect(bug2.scale).toBeCloseTo(27.5, 6);

    // Upper clamp against nativeScale * 4
    const upper = clampResizedMapScale({
      currentScale: 300,
      previousBase: 50,
      fittedScale: 100,
      nativeScale: 50, // ceiling = 200
    });
    expect(upper.scale).toBe(200);

    // Degenerate / non-finite resilience
    for (const bad of [
      {currentScale: Number.NaN, previousBase: 0, fittedScale: -10, nativeScale: Number.NaN},
      {currentScale: Number.POSITIVE_INFINITY, previousBase: 10, fittedScale: 20, nativeScale: 0},
      {currentScale: 0, previousBase: -5, fittedScale: Number.NaN, nativeScale: 50},
    ]) {
      const res = clampResizedMapScale(bad);
      expect(Number.isFinite(res.scale)).toBe(true);
      expect(res.scale).toBeGreaterThanOrEqual(res.minScale);
      expect(res.scale).toBeLessThanOrEqual(res.maxScale);
    }

    // Dense grid invariant: minScale <= scale <= maxScale
    for (const previousBase of [10, 50, 200]) {
      for (const fittedScale of [10, 60, 250]) {
        for (const nativeScale of [5, 50, 200]) {
          for (const ratio of [0.2, 0.55, 1.0, 2.5, 10]) {
            const res = clampResizedMapScale({
              currentScale: previousBase * ratio,
              previousBase,
              fittedScale,
              nativeScale,
            });
            expect(res.scale).toBeGreaterThanOrEqual(res.minScale - 1e-9);
            expect(res.scale).toBeLessThanOrEqual(res.maxScale + 1e-9);
          }
        }
      }
    }

    const bounds = mapScaleBounds(100, 50);
    expect(bounds.minScale).toBeCloseTo(55, 6);
    expect(bounds.maxScale).toBe(200);

    // Extreme float64 overflow/underflow guards (C2-6)
    const overflowRes = clampResizedMapScale({
      currentScale: 0,
      previousBase: 0,
      fittedScale: 0,
      nativeScale: 1e308,
    });
    expect(Number.isFinite(overflowRes.maxScale)).toBe(true);
    expect(Number.isFinite(overflowRes.scale)).toBe(true);
    expect(overflowRes.scale).toBeGreaterThanOrEqual(overflowRes.minScale);
    expect(overflowRes.scale).toBeLessThanOrEqual(overflowRes.maxScale);

    const underflowBounds = mapScaleBounds(Number.MIN_VALUE, 1);
    expect(underflowBounds.minScale).toBeGreaterThan(0);
    expect(underflowBounds.minScale).toBeGreaterThanOrEqual(Number.MIN_VALUE);
    expect(Number.isFinite(underflowBounds.maxScale)).toBe(true);
    expect(underflowBounds.minScale).toBeLessThanOrEqual(underflowBounds.maxScale);
  });

  it('enforces palm-safe Apple Pencil pointer acceptance, pinch gating, drag threshold, and hit-test radius', () => {
    const empty = new Map<number, MapPointerRecord>();
    const withPen = new Map<number, MapPointerRecord>([[1, {position: {x: 10, y: 10}, pointerType: 'pen'}]]);
    const withOneTouch = new Map<number, MapPointerRecord>([[1, {position: {x: 10, y: 10}, pointerType: 'touch'}]]);
    const withTwoTouch = new Map<number, MapPointerRecord>([
      [1, {position: {x: 10, y: 10}, pointerType: 'touch'}],
      [2, {position: {x: 50, y: 50}, pointerType: 'touch'}],
    ]);
    const withPenAndTouch = new Map<number, MapPointerRecord>([
      [1, {position: {x: 10, y: 10}, pointerType: 'pen'}],
      [2, {position: {x: 50, y: 50}, pointerType: 'touch'}],
    ]);

    expect(shouldAcceptMapPointerDown('pen', 0, empty)).toBe(true);
    expect(shouldAcceptMapPointerDown('pen', 2, empty)).toBe(false);
    expect(shouldAcceptMapPointerDown('pen', 5, empty)).toBe(false);
    expect(shouldAcceptMapPointerDown('mouse', 0, empty)).toBe(true);
    expect(shouldAcceptMapPointerDown('mouse', 2, empty)).toBe(false);
    expect(shouldAcceptMapPointerDown('touch', 0, withPen)).toBe(false); // palm rejection
    expect(shouldAcceptMapPointerDown('touch', 0, withOneTouch)).toBe(true); // 2-finger pinch allowed

    expect(isPinchGesture(withTwoTouch)).toBe(true);
    expect(isPinchGesture(withPenAndTouch)).toBe(false);
    expect(isPinchGesture(withOneTouch)).toBe(false);
    expect(isPinchGesture(withPen)).toBe(false);

    expect(mapDragThreshold('pen')).toBe(3);
    expect(mapDragThreshold('touch')).toBe(5);
    expect(mapDragThreshold('mouse')).toBe(5);
    expect(mapHitTestRadius('pen')).toBe(24);
    expect(mapHitTestRadius('touch')).toBe(28);
    expect(mapHitTestRadius('mouse')).toBe(28);
  });
});

describe('MapWorkspace warm cache seed, collapsible filters & SSR smoke', () => {
  it('seeds warm state cleanly and guards against cold/mismatched/invalid entries', () => {
    const cache = createMapArchiveCache();
    const catalog = makeMapCatalog('map-2026-11');
    const card = makeMapCard('map-2026-11');

    // Cold SSR (visited=false)
    expect(seedWarmMapState(cache, '/map', '')).toEqual({
      query: null,
      catalog: null,
      result: {key: '', loading: false},
    });

    cache.visited = true;
    cache.catalogs.set(catalog.snapshotId, catalog, ['']);
    cache.cards.set(mapCardKey(catalog.snapshotId, 4203, 'o403'), card);

    // Wrong pathname
    expect(seedWarmMapState(cache, '/museum', '')).toEqual({
      query: null,
      catalog: null,
      result: {key: '', loading: false},
    });

    // Warm return to /map without snapshotId pins snapshotId immediately (zero 1-frame flash!)
    const warmDefault = seedWarmMapState(cache, '/map', '');
    expect(warmDefault.query).toEqual({region: '4203', resource: 'o403', snapshotId: 'map-2026-11'});
    expect(warmDefault.catalog).toBe(catalog);
    expect(warmDefault.result.card).toBe(card);

    // Warm return with explicit query + duoPosture param
    const warmPinned = seedWarmMapState(cache, '/map', '?region=4203&resource=o403&snapshotId=map-2026-11&duoPosture=tabletop');
    expect(warmPinned.catalog).toBe(catalog);
    expect(warmPinned.result.card).toBe(card);

    // Snapshot mismatch refuses stale catalog/card
    const mismatch = seedWarmMapState(cache, '/map', '?region=4203&resource=o403&snapshotId=map-other');
    expect(mismatch.catalog).toBeNull();
    expect(mismatch.result.card).toBeUndefined();

    // Invalid query
    const invalid = seedWarmMapState(cache, '/map', '?region=1&region=2');
    expect(invalid.query?.error).toBe('INVALID_MAP_QUERY');
    expect(invalid.result.card).toBeUndefined();
  });

  it('collapses map filters only on compact-portrait, inner-portrait, and tabletop-folded postures', () => {
    expect(isMapFiltersCollapsiblePosture('compact-portrait')).toBe(true);
    expect(isMapFiltersCollapsiblePosture('inner-portrait')).toBe(true);
    expect(isMapFiltersCollapsiblePosture('tabletop-folded')).toBe(true);
    expect(isMapFiltersCollapsiblePosture('desktop')).toBe(false);
    expect(isMapFiltersCollapsiblePosture('inner-landscape')).toBe(false);
    expect(isMapFiltersCollapsiblePosture('book-folded')).toBe(false);
    expect(isMapFiltersCollapsiblePosture('compact-landscape')).toBe(false);

    expect(canCollapseMapFilters('compact-portrait', true, true, true, false)).toBe(true);
    expect(canCollapseMapFilters('compact-portrait', false, true, true, false)).toBe(false);
    expect(canCollapseMapFilters('compact-portrait', true, true, true, true)).toBe(false);

    const catalog = makeMapCatalog();
    expect(formatMapFilterSummary(catalog.regions[0], catalog.resources[0], 'zh-CN')).toBe('须弥 · 奥摩斯港 · 草神瞳');
    expect(formatMapFilterSummary(catalog.regions[0], catalog.resources[0], 'en')).toBe('Sumeru · Port Ormos · Dendroculus');

    // Warm SSR smoke with stubbed window.location
    const cache = createMapArchiveCache();
    cache.visited = true;
    cache.catalogs.set(catalog.snapshotId, catalog, ['']);
    cache.cards.set(mapCardKey(catalog.snapshotId, 4203, 'o403'), makeMapCard());
    vi.stubGlobal('window', {location: {pathname: '/map', search: ''}});

    const compactHtml = renderToStaticMarkup(
      createElement(MapWorkspace, {locale: 'zh-CN', cache, posture: 'compact-portrait'}),
    );
    expect(compactHtml.match(/data-map-filter-toggle/g)).toHaveLength(1);
    expect(compactHtml).toContain('aria-expanded="false"');
    expect(compactHtml).toContain('data-filters-collapsed="true"');
    expect(compactHtml).toContain('须弥 · 奥摩斯港 · 草神瞳');

    const desktopHtml = renderToStaticMarkup(
      createElement(MapWorkspace, {locale: 'zh-CN', cache, posture: 'desktop'}),
    );
    expect(desktopHtml).not.toContain('data-map-filter-toggle');
    expect(desktopHtml).toContain('data-filters-collapsed="false"');
  });
});

describe('CharacterDetail stable mount hooks & static invariants', () => {
  it('renders semantic data-character-* attributes across all tabs and keeps direct-child attributes layout', () => {
    const result = makeCharacterResult();
    const baseQuery: CharacterQuery = {
      q: '',
      element: '',
      weaponType: '',
      rarity: '',
      region: '',
      includeInternal: false,
      sort: 'rarity',
      page: 1,
      character: result.character.id,
      browseElement: '',
      form: 'default',
      tab: 'attributes',
      subtab: 'biography',
      snapshotId: result.snapshotId,
    };

    const attrHtml = renderToStaticMarkup(
      createElement(CharacterDetail, {
        result,
        recordKey: 'k-char',
        error: '',
        onRetry: () => {},
        query: baseQuery,
        locale: 'zh-CN',
        language: 'zh-CN',
        characters: [result.character],
        poolPending: false,
        onUpdate: () => {},
        onBack: () => {},
        onOpenDocument: () => {},
        onAsk: () => {},
        onOpenMaterial: () => {},
      }),
    );
    expect(attrHtml).toContain('data-character-tab="attributes"');
    expect(attrHtml).toContain('data-character-subtab=""');
    expect(attrHtml).toContain('data-character-state="ready"');
    expect(attrHtml).toContain('data-character-region="header"');
    expect(attrHtml).toContain('data-character-region="body"');
    expect(attrHtml).toContain('data-character-region="menu"');
    expect(attrHtml).toContain('data-character-region="content"');
    expect(attrHtml).toContain('data-character-region="panel"');
    expect(attrHtml).toContain('data-character-region="stats"');
    expect(attrHtml).toContain('data-character-region="footer"');
    // Direct-child invariant: .character-section-content.attributes directly wraps .character-identity
    expect(attrHtml).toMatch(/class="character-section-content attributes"[^>]*><div class="character-identity"/);

    for (const [tab, subtab] of [
      ['constellations', 'biography'],
      ['talents', 'biography'],
      ['cultivation', 'biography'],
      ['info', 'biography'],
      ['info', 'stories'],
      ['info', 'voices'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(CharacterDetail, {
          result,
          recordKey: 'k-char',
          error: '',
          onRetry: () => {},
          query: {...baseQuery, tab, subtab},
          locale: 'zh-CN',
          language: 'zh-CN',
          characters: [result.character],
          poolPending: false,
          onUpdate: () => {},
          onBack: () => {},
          onOpenDocument: () => {},
          onAsk: () => {},
          onOpenMaterial: () => {},
        }),
      );
      expect(html).toContain(`data-character-tab="${tab}"`);
      expect(html).toContain(`data-character-subtab="${tab === 'info' ? subtab : ''}"`);
    }

    const loadingHtml = renderToStaticMarkup(
      createElement(CharacterDetail, {
        result: null,
        recordKey: 'k-loading',
        error: '',
        onRetry: () => {},
        query: baseQuery,
        locale: 'zh-CN',
        language: 'zh-CN',
        characters: [],
        poolPending: true,
        onUpdate: () => {},
        onBack: () => {},
        onOpenDocument: () => {},
        onAsk: () => {},
        onOpenMaterial: () => {},
      }),
    );
    expect(loadingHtml).toContain('data-character-state="loading"');
    expect(loadingHtml).toContain('data-character-region="stats"');
  });

  it('preserves static architectural invariants across character-detail, settings-panel, and pwa-ui.css', () => {
    const characterSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/characters/character-detail.tsx'),
      'utf8',
    );
    expect(characterSource).not.toMatch(/\b(posture|matchMedia|innerWidth|useDevicePosture)\b/);

    const settingsSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/settings-panel.tsx'),
      'utf8',
    );
    expect(settingsSource.match(/role="status"/g)).toHaveLength(1);
    expect(settingsSource).toContain('!pwa.isOnline');

    const sourceDrawerSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/source-drawer.tsx'),
      'utf8',
    );
    expect(sourceDrawerSource).toContain('event.defaultPrevented');
    expect(sourceDrawerSource).toContain('[role="listbox"][data-state="open"]');
    expect(sourceDrawerSource).toContain('[data-posture-overlay="true"]');

    const terminalSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/terminal.tsx'),
      'utf8',
    );
    expect(terminalSource).toContain('event.defaultPrevented');
    expect(terminalSource).toContain('[role="listbox"][data-state="open"]');
    expect(terminalSource).toContain('sel.removeAllRanges()');

    const pwaCss = readFileSync(path.join(WEB_ROOT, 'src/app/pwa-ui.css'), 'utf8');
    expect(pwaCss).toContain('.map-workspace-catalog[data-filters-collapsed="true"] .map-workspace-filters');
    expect(pwaCss).toContain('.museum-workspace[data-detail-mode="dual-pane"] .museum-layout');
    expect(pwaCss).toContain('.museum-workspace[data-detail-mode="tabletop-inline"] .museum-layout');
    // D4: <= 650px scrim & padding safety
    expect(pwaCss).toMatch(/@media\s*\(max-width:\s*650px\)\s*\{[\s\S]*?\.app\[data-posture-sidebar-overlay="true"\][\s\S]*?padding-left:\s*0;[\s\S]*?\.posture-sidebar-scrim[\s\S]*?display:\s*none;/);
    // M3-R2-4: Tabletop toast safe-area-inset-top & Museum 4-edge safe-area + symmetric 28px gap
    expect(pwaCss).toContain('calc(var(--seg-a-size, 50%) - 12px - max(12px, env(safe-area-inset-top)))');
    expect(pwaCss).toContain('row-gap: max(28px, calc(var(--duo-hinge-gap, 16px) + 12px));');
    expect(pwaCss).toContain('column-gap: max(28px, calc(var(--duo-hinge-gap, 16px) + 12px));');
    expect(pwaCss).toContain('calc(var(--seg-b-size, 467.5px) - 24px)');
    // C2-5: <= 650px manual tabletop mobile-header offset
    expect(pwaCss).toContain('- 114px - max(8px, env(safe-area-inset-top))');
    // Advisory A: narrow manual book docked SourceDrawer width guard
    expect(pwaCss).toContain('min-width: min(280px, 46%);');
    // I2-D1: split-pane composer wrapping & shrinkage strictly scoped to .chat-workspace-split
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s*\{[\s\S]*?flex-wrap:\s*wrap;[\s\S]*?row-gap:\s*4px;/);
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s+\.type-select\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/);
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s+\.select-composer\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*min\(140px,\s*100%\);[\s\S]*?overflow:\s*hidden;[\s\S]*?text-overflow:\s*ellipsis;/);
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s+\.depth\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?max-width:\s*100%;/);
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s+\.composer-cost\s*\{[\s\S]*?order:\s*1;[\s\S]*?width:\s*100%;[\s\S]*?margin:\s*1px\s+0\s+2px;/);
    expect(pwaCss).toMatch(/\.chat-workspace-split\s+\.composer-tools\s*>\s*\.send\s*\{[\s\S]*?margin-left:\s*auto;/);

    // C2-A1 & I3-C2-1: LibraryReader tracks capture-phase interaction provenance and cleans up all listeners
    const libraryRecordSource = readFileSync(
      path.join(WEB_ROOT, 'src/components/library-record.tsx'),
      'utf8',
    );
    expect(libraryRecordSource).toMatch(/const scheduleSync = useCallback\(\(\) => \{[\s\S]*?timerRef\.current = null;[\s\S]*?shouldSkipDeferredSelectionSync\([\s\S]*?preservedInteractionRef\.current/);
    expect(libraryRecordSource).toContain('const preservedInteractionRef = useRef(false);');
    expect(libraryRecordSource).toMatch(/if \(decision\.action === 'select'\) \{[\s\S]*?preservedInteractionRef\.current = false;/);
    expect(libraryRecordSource).toContain("document.addEventListener('pointerdown', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain("document.addEventListener('touchstart', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain("document.addEventListener('keydown', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain("document.removeEventListener('pointerdown', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain("document.removeEventListener('touchstart', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain("document.removeEventListener('keydown', trackPreservedInteraction, true);");
    expect(libraryRecordSource).toContain('resolveEventTargetElement(event.target)');
  });
});
