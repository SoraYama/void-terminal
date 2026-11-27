import http from 'node:http';
import path from 'node:path';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Frame,
  type Locator,
  type Page,
  type Route,
  type TestInfo,
} from '@playwright/test';
import { mapCardFixture } from '../../fixtures/map-card';

// ---------------------------------------------------------------------------
// Constants & Verified Viewport Matrix
// ---------------------------------------------------------------------------

export const REPO_ROOT = path.resolve(__dirname, '../../../../..');

export const DUO_VIEWPORTS = {
  OUTER_PORTRAIT_SAFARI: { width: 382, height: 580 },
  SPLIT_VIEW_SAFARI: { width: 385, height: 571 },
  OUTER_PORTRAIT_PWA: { width: 466, height: 678 },
  OUTER_LANDSCAPE_SAFARI: { width: 594, height: 368 },
  OUTER_LANDSCAPE_PWA: { width: 678, height: 466 },
  INNER_PORTRAIT_SAFARI: { width: 669, height: 867 },
  INNER_PORTRAIT_PWA: { width: 669, height: 951 },
  INNER_LANDSCAPE_SAFARI: { width: 951, height: 585 },
  INNER_LANDSCAPE_PWA: { width: 951, height: 669 },
} as const;

export const SLAB_LANDSCAPE = { width: 932, height: 400 } as const;
export const IPHONE_13 = { width: 390, height: 844 } as const;
export const DESKTOP_VIEWPORT = { width: 1440, height: 900 } as const;

/** Frozen iPhone Duo Safari 27.1 UA (iOS reports iPhone OS 18_7 + Version/27.1). */
export const IOS_DUO_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.1 Mobile/15E148 Safari/604.1';

/** Valid 1x1 PNG used for mocked /api/maps/assets/** and stubbed external image CDNs. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export const THEME_COLORS = {
  light: '#f7f4ed',
  dark: '#202e3e',
} as const;

export const DEFAULT_BSC_ADDRESS = '0x1111111111111111111111111111111111111111';
export const MASKABLE_BG_RGB = { r: 36, g: 61, b: 82 } as const; // #243d52

// ---------------------------------------------------------------------------
// Strict TypeScript Interfaces for Non-Standard Browser APIs & Test Hooks
// ---------------------------------------------------------------------------

export type PosturePreferenceTarget = 'auto' | 'compact' | 'inner-portrait' | 'book' | 'tabletop';
export type NavigationTarget =
  | 'home'
  | 'library'
  | 'museum'
  | 'characters'
  | 'map'
  | 'settings'
  | 'account'
  | 'support';

export interface ViewportSegmentRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
  right?: number;
  bottom?: number;
}

export interface DevicePostureLike extends EventTarget {
  readonly type: 'continuous' | 'folded';
  onchange: ((this: DevicePostureLike, ev: Event) => unknown) | null;
}

export interface BeforeInstallPromptEventLike extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PlayedAudioSnapshot {
  index: number;
  paused: boolean;
  ended: boolean;
  currentTime: number;
  src: string | null;
  readyState: number;
}

export interface VtSseBridge {
  push: (event: string, data: unknown) => void;
  close: () => void;
  abort: () => void;
  isActive: () => boolean;
  requestCount: number;
  lastHeaders: Record<string, string>;
}

interface PwaDuoTestWindow extends Window {
  __vtPlayedAudio?: HTMLMediaElement[];
  __vtInstallPromptCalls?: number;
  __vtSetVirtualKeyboard?: (deltaHeight: number, offsetTop?: number) => void;
  __vtSetNativePosture?: (
    type: 'continuous' | 'folded',
    segments: ViewportSegmentRectLike[],
  ) => void;
  __vtSse?: VtSseBridge;
  viewport?: { readonly segments: readonly DOMRectReadOnly[] };
}

// ---------------------------------------------------------------------------
// Suite Isolation & Server URL Helpers
// ---------------------------------------------------------------------------

/**
 * Prevents legacy apps/web/playwright.config.ts (which scans ./tests/e2e)
 * from running pwa-duo specs, while running 100% of tests under
 * apps/web/playwright.pwa-duo.config.ts.
 */
export function guardPwaDuoSuite(): void {
  test.beforeEach(({}, testInfo: TestInfo) => {
    test.skip(
      testInfo.project.metadata?.suite !== 'pwa-duo',
      'Run via playwright.pwa-duo.config.ts',
    );
  });
}

export function selfHostedBaseUrl(testInfo: TestInfo): string {
  const fromUse = testInfo.project.use.baseURL;
  if (typeof fromUse === 'string' && fromUse.length > 0) return fromUse;
  return process.env.PLAYWRIGHT_PWA_BASE_URL || 'http://127.0.0.1:3102';
}

export function hostedBaseUrl(testInfo: TestInfo): string {
  const fromMeta = testInfo.project.metadata?.hostedBaseURL;
  if (typeof fromMeta === 'string' && fromMeta.length > 0) return fromMeta;
  return process.env.PLAYWRIGHT_PWA_HOSTED_BASE_URL || 'http://127.0.0.1:3103';
}

// ---------------------------------------------------------------------------
// Binary WAV & SSE Generators
// ---------------------------------------------------------------------------

/** Builds a valid RIFF/WAVE 16-bit mono 24 kHz PCM buffer of silent audio. */
export function buildWavBuffer(seconds = 15): Buffer {
  const sampleRate = 24_000;
  const channels = 1;
  const bitsPerSample = 16;
  const frames = Math.max(1, Math.floor(sampleRate * seconds));
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = frames * blockAlign;
  const data = Buffer.alloc(44 + dataSize);
  data.write('RIFF', 0, 'ascii');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8, 'ascii');
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(channels, 22);
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(byteRate, 28);
  data.writeUInt16LE(blockAlign, 32);
  data.writeUInt16LE(bitsPerSample, 34);
  data.write('data', 36, 'ascii');
  data.writeUInt32LE(dataSize, 40);
  return data;
}

/** Formats a single Server-Sent Events frame matching POST /api/chat contract. */
export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ---------------------------------------------------------------------------
// Deterministic Fixture Data (Strict Client Invariant Compliant)
// ---------------------------------------------------------------------------

export interface MockAccountProfile {
  id: string;
  email: string;
  availableCredits?: number;
  dailyAvailable?: number;
  reserveAvailable?: number;
}

export const ALICE_ACCOUNT: MockAccountProfile = {
  id: 'account-alice',
  email: 'alice@example.test',
  availableCredits: 20,
  dailyAvailable: 3,
  reserveAvailable: 17,
};

export const BOB_ACCOUNT: MockAccountProfile = {
  id: 'account-bob',
  email: 'bob@example.test',
  availableCredits: 18,
  dailyAvailable: 2,
  reserveAvailable: 16,
};

export const LONG_PASSAGE_PARAGRAPHS = Array.from(
  { length: 60 },
  (_, i) =>
    `第${i + 1}段。经由烈焰焚烧才会盛开的花朵，记录着旅途中尚未遗忘的须弥典籍与尘世回响。`,
).join('\n\n');

// Note: Every section intentionally ends with `[1]` so `clickVisibleInlineCitation()`
// always finds an unobscured in-viewport `.inline-citation` at any mid-document scrollTop.
export const LONG_CHAT_SECTIONS = Array.from(
  { length: 32 },
  (_, i) =>
    `### 旅途的第 ${i + 1} 幕\n\n旅行者循着原文回望须弥城与智慧宫的典籍记录，考据段落正在持续展开。[1]\n\n`,
).join('');

const FIXTURE_SNAPSHOT = 'fixture-snapshot';
const MUSEUM_SNAPSHOT = 'museum-fixture';
const CHARACTER_SNAPSHOT = 'character-browser-fixture';

const FIXTURE_SOURCES = Array.from({ length: 6 }, (_, i) => ({
  id: `s${i + 1}`,
  documentId: i === 0 ? 'reading-book' : `book-${i + 1}`,
  title: `须弥典籍 · 原文卷 ${i + 1}`,
  type: 'book',
  language: 'zh-CN',
  text: `这是第 ${i + 1} 份用于考据验证的原文节选，记载了教令院与世界树的古老传说。`,
  path: `fixtures/book-${i + 1}.json`,
  locator: `paragraph:${i + 1}`,
  sourceUrl: 'https://example.com/source',
  snapshotId: FIXTURE_SNAPSHOT,
  citation: i + 1,
}));

const MUSEUM_SOURCE = {
  repo: 'https://github.com/example/source',
  commit: 'fixed-fixture',
  path: 'Weapon/13501.json',
  locator: '13501',
  url: 'https://github.com/example/source/blob/fixed-fixture/Weapon/13501.json',
};

function buildMuseumRecords(language: string) {
  const isEn = language === 'en';
  const base = {
    language,
    state: 'source-record',
    rawIds: ['13501'],
    documentIds: ['homa-document'],
    sources: [MUSEUM_SOURCE],
    attributes: [],
    acquisition: [],
    coverage: { story: 'complete' },
  };
  const homa = {
    ...base,
    id: 'weapon:13501',
    name: isEn ? 'Staff of Homa' : '护摩之杖',
    category: 'weapon',
    subtype: isEn ? 'Polearm' : '长柄武器',
    rarity: 5,
    description: isEn
      ? 'A firewood staff once used in ancient crimson rituals.'
      : '朱赤的「柴火之杖」，曾在古老的祭仪中使用。',
    story: isEn
      ? 'Legend says every fire rite heralded a new beginning.'
      : '传说在很久以前，每一场火祭都意味着新的开始。',
    icon: {
      identifier: 'UI_EquipIcon_Pole_Homa',
      url: 'https://gi.yatta.moe/assets/UI/UI_EquipIcon_Pole_Homa.png',
      status: 'verified',
      provider: 'yatta',
    },
    weapon: {
      type: 'WEAPON_POLE',
      levels: [
        {
          level: 1,
          ascension: 0,
          stats: [{ key: 'ATK', label: isEn ? 'Base ATK' : '基础攻击力', value: 45.9364, unit: '' }],
        },
        {
          level: 20,
          ascension: 0,
          stats: [{ key: 'ATK', label: isEn ? 'Base ATK' : '基础攻击力', value: 121.73146, unit: '' }],
        },
        {
          level: 20,
          ascension: 1,
          stats: [
            { key: 'ATK', label: isEn ? 'Base ATK' : '基础攻击力', value: 152.83146, unit: '' },
            { key: 'CD', label: isEn ? 'CRIT DMG' : '暴击伤害', value: 25.432, unit: '%' },
          ],
        },
        {
          level: 90,
          ascension: 6,
          stats: [
            { key: 'ATK', label: isEn ? 'Base ATK' : '基础攻击力', value: 608.0745972, unit: '' },
            { key: 'CD', label: isEn ? 'CRIT DMG' : '暴击伤害', value: 66.1536, unit: '%' },
          ],
        },
      ],
      refinements: [1, 2, 3, 4, 5].map((rank) => ({
        rank,
        name: isEn ? 'Reckless Cinnabar' : '无羁的朱赤之蝶',
        description: isEn ? `HP increased by ${15 + rank * 5}%.` : `生命值提升${15 + rank * 5}%。`,
      })),
      // 6 full phases with rich distinct materials:
      // - Phase 2 cumulative Mora = 5,000 + 15,000 = 20,000 (keeps existing assertions exact)
      // - Phase 2 cumulative renders 1 Mora + 7 distinct material rows (~384px in .museum-cost alone),
      //   guaranteeing .museum-detail-scroll overflows a 585px <aside> by >> 60px (and 580px/867px <Dialog>).
      ascensions: [
        {
          phase: 1,
          levelCap: 40,
          coin: 5000,
          items: [
            { id: 'material:100110', name: isEn ? 'Grain of Aerosiderite' : '漆黑陨铁的一粒', count: 5 },
            { id: 'material:112020', name: isEn ? 'Dead Ley Line Branch' : '地脉的旧枝', count: 5 },
            { id: 'material:112002', name: isEn ? 'Slime Condensate' : '史莱姆凝液', count: 3 },
            { id: 'material:112041', name: isEn ? 'Fragile Bone Shard' : '脆弱的骨片', count: 4 },
          ],
        },
        {
          phase: 2,
          levelCap: 50,
          coin: 15000,
          items: [
            { id: 'material:100110', name: isEn ? 'Grain of Aerosiderite' : '漆黑陨铁的一粒', count: 8 },
            { id: 'material:114022', name: isEn ? 'Piece of Aerosiderite' : '漆黑陨铁的一片', count: 5 },
            { id: 'material:112020', name: isEn ? 'Dead Ley Line Branch' : '地脉的旧枝', count: 18 },
            { id: 'material:112002', name: isEn ? 'Slime Condensate' : '史莱姆凝液', count: 12 },
            { id: 'material:112042', name: isEn ? 'Sturdy Bone Shard' : '结实的骨片', count: 6 },
            { id: 'material:114021', name: isEn ? 'Luminous Sands from Guyun' : '孤云寒林的光砂', count: 4 },
          ],
        },
        {
          phase: 3,
          levelCap: 60,
          coin: 20000,
          items: [
            { id: 'material:114022', name: isEn ? 'Piece of Aerosiderite' : '漆黑陨铁的一片', count: 9 },
            { id: 'material:112021', name: isEn ? 'Dead Ley Line Leaves' : '地脉的枯叶', count: 9 },
            { id: 'material:112003', name: isEn ? 'Slime Secretions' : '史莱姆清', count: 9 },
            { id: 'material:112042', name: isEn ? 'Sturdy Bone Shard' : '结实的骨片', count: 9 },
          ],
        },
        {
          phase: 4,
          levelCap: 70,
          coin: 30000,
          items: [
            { id: 'material:114023', name: isEn ? 'Bit of Aerosiderite' : '漆黑陨铁的一角', count: 5 },
            { id: 'material:112021', name: isEn ? 'Dead Ley Line Leaves' : '地脉的枯叶', count: 18 },
            { id: 'material:112003', name: isEn ? 'Slime Secretions' : '史莱姆清', count: 14 },
            { id: 'material:112043', name: isEn ? 'Fossilized Bone Shard' : '石化的骨片', count: 6 },
          ],
        },
        {
          phase: 5,
          levelCap: 80,
          coin: 35000,
          items: [
            { id: 'material:114023', name: isEn ? 'Bit of Aerosiderite' : '漆黑陨铁的一角', count: 9 },
            { id: 'material:112022', name: isEn ? 'Ley Line Sprout' : '地脉的新芽', count: 14 },
            { id: 'material:112004', name: isEn ? 'Slime Concentrate' : '史莱姆原浆', count: 9 },
            { id: 'material:112043', name: isEn ? 'Fossilized Bone Shard' : '石化的骨片', count: 12 },
          ],
        },
        {
          phase: 6,
          levelCap: 90,
          coin: 45000,
          items: [
            { id: 'material:114024', name: isEn ? 'Chunk of Aerosiderite' : '漆黑陨铁的一块', count: 6 },
            { id: 'material:112022', name: isEn ? 'Ley Line Sprout' : '地脉的新芽', count: 27 },
            { id: 'material:112004', name: isEn ? 'Slime Concentrate' : '史莱姆原浆', count: 18 },
            { id: 'material:112043', name: isEn ? 'Fossilized Bone Shard' : '石化的骨片', count: 18 },
          ],
        },
      ],
    },
  };

  const extraNamesZh = ['雾切之回光', '终末嗟叹之诗', '四风原典', '千夜浮梦', '赤角石溃杵', '渔获'];
  const extraNamesEn = [
    'Mistsplitter Reforged',
    'Elegy for the End',
    'Lost Prayer',
    'A Thousand Floating Dreams',
    'Redhorn Stonethresher',
    'The Catch',
  ];
  const extraIcons = [
    'UI_EquipIcon_Sword_Narukami',
    'UI_EquipIcon_Bow_Widsith',
    'UI_EquipIcon_Catalyst_Fourwinds',
    'UI_EquipIcon_Catalyst_Ayus',
    'UI_EquipIcon_Claymore_Itadorimaru',
    'UI_EquipIcon_Pole_Mori',
  ];

  const weapons = [
    homa,
    ...Array.from({ length: 23 }, (_, i) => ({
      ...homa,
      id: `weapon:${14000 + i}`,
      name: (isEn ? extraNamesEn : extraNamesZh)[i % 6]!,
      rarity: i > 5 ? 4 : 5,
      icon: {
        ...homa.icon,
        identifier: extraIcons[i % 6]!,
        url: `https://gi.yatta.moe/assets/UI/${extraIcons[i % 6]!}.png`,
      },
    })),
  ];

  const flower = {
    ...base,
    id: 'artifact:15001:flower',
    name: isEn ? "Gladiator's Nostalgia" : '角斗士的留恋',
    category: 'artifact',
    subtype: isEn ? 'Flower of Life' : '生之花',
    rarity: 5,
    description: isEn ? 'A flower worn by a gladiator.' : '战士佩戴的花。',
    story: isEn ? 'The story of an ancient gladiator.' : '角斗士的故事。',
    icon: {
      ...homa.icon,
      url: 'https://gi.yatta.moe/assets/UI/reliquary/UI_RelicIcon_15001_4.png',
    },
    artifact: {
      setId: 15001,
      setName: isEn ? "Gladiator's Finale" : '角斗士的终幕礼',
      slot: 'flower',
      setEffects: [
        { pieces: 2, text: isEn ? 'ATK +18%.' : '攻击力提高18%。' },
        { pieces: 4, text: isEn ? 'Normal Attack DMG +35%.' : '普通攻击造成的伤害提高35%。' },
      ],
      rarities: [5],
      rules: [
        {
          rarity: 5,
          maxLevel: 20,
          mainStats: [
            {
              key: 'HP',
              label: isEn ? 'HP' : '生命值',
              unit: '',
              values: [
                { level: 0, value: 717 },
                { level: 20, value: 4780 },
              ],
            },
          ],
          substats: [
            { key: 'HP', label: isEn ? 'HP' : '生命值', unit: '', values: [209, 239, 269, 299] },
            { key: 'ATK', label: isEn ? 'ATK' : '攻击力', unit: '', values: [14, 16, 18, 19] },
          ],
        },
      ],
    },
  };

  const quest = {
    ...base,
    id: 'material:100110',
    name: isEn ? 'Verse Fragment (I)' : '诗篇断章（上）',
    category: 'quest',
    subtype: isEn ? 'Quest Item' : '任务物品',
    rarity: 3,
    description: isEn ? 'A torn page from an ancient verse.' : '一张被撕下的纸页。',
    story: isEn ? 'Fragment of a forgotten poem.' : '来自古老诗篇的断章。',
    icon: { identifier: 'missing', url: null, status: 'missing', provider: 'none' },
  };

  const crystalMaterial = {
    ...base,
    id: 'material:104161',
    name: isEn ? 'Shivada Jade Sliver' : '哀叙冰玉碎屑',
    category: 'material',
    subtype: isEn ? 'Character Ascension Material' : '角色突破素材',
    rarity: 2,
    description: isEn ? 'Character ascension material.' : '角色突破素材。',
    story: '',
    icon: { identifier: 'missing', url: null, status: 'missing', provider: 'none' },
  };

  return {
    weapons,
    flower,
    quest,
    crystalMaterial,
    all: [...weapons, flower, quest, crystalMaterial],
  };
}

function makeCharacterVoice(characterId: string, id: string, title: string, text: string) {
  const audioLocales = ['zh-CN', 'en', 'ja', 'ko'] as const;
  const audio: Record<
    string,
    {
      identifier: string;
      url: string;
      provider: 'genshin-voice';
      status: 'verified';
      verification: 'archive-index';
    }
  > = {};
  for (const loc of audioLocales) {
    // CRITICAL: unencoded ':' in characterId inside fixture URL per voiceUrl() gate.
    audio[loc] = {
      identifier: `604297fe5889d620-${id}-${loc}`,
      url: `/api/characters/${characterId}/voices/${id}?audioLanguage=${loc}`,
      provider: 'genshin-voice',
      status: 'verified',
      verification: 'archive-index',
    };
  }
  return {
    id,
    title,
    text,
    category: '1',
    conditions: {},
    displayStatus: 'complete',
    branches: [],
    sources: [
      {
        repo: 'fixture/source',
        commit: 'fixed-fixture',
        path: 'Avatar.json',
        locator: '/2',
        url: 'https://example.com/source/Avatar.json',
      },
    ],
    audio,
  };
}

function buildCharacters(language: string) {
  const isEn = language === 'en';
  const charSource = {
    repo: 'fixture/source',
    commit: 'fixed-fixture',
    path: 'Avatar.json',
    locator: '/2',
    url: 'https://example.com/source/Avatar.json',
  };
  const missing = { identifier: '', url: null, provider: null, status: 'missing' };
  const material = { id: '104161', itemId: 'material:104161', count: 3 };

  const ayaka = {
    id: 'avatar:10000002',
    avatarId: 10000002,
    language,
    name: isEn ? 'Kamisato Ayaka' : '神里绫华',
    title: isEn ? 'Frostflake Heron' : '白鹭霜华',
    description: isEn ? 'Daughter of the Yashiro Commission Kamisato Clan.' : '社奉行神里家大小姐，端庄文雅。',
    rarity: 5,
    element: 'Ice',
    elementName: isEn ? 'Cryo' : '冰',
    weaponType: 'WEAPON_SWORD_ONE_HAND',
    weaponName: isEn ? 'Sword' : '单手剑',
    region: isEn ? 'Inazuma' : '稻妻',
    state: 'source-record',
    icon: {
      identifier: 'UI_AvatarIcon_Ayaka',
      url: 'https://gi.yatta.moe/assets/UI/UI_AvatarIcon_Ayaka.png',
      provider: 'yatta',
      status: 'verified',
      verification: 'image-header',
    },
    portrait: {
      identifier: 'UI_Gacha_AvatarImg_Ayaka',
      url: 'https://gi.yatta.moe/assets/UI/UI_Gacha_AvatarImg_Ayaka.png',
      provider: 'yatta',
      status: 'verified',
      verification: 'image-header',
    },
    birthday: { month: 9, day: 28 },
    affiliation: isEn ? 'Yashiro Commission' : '社奉行',
    constellationName: isEn ? 'Grus Nivis' : '雪鹤座',
    cv: { 'zh-CN': '小N', en: 'Erica Mendez', ja: '早見沙織', ko: '이유리' },
    sources: [charSource],
    documentIds: ['character-document'],
    coverage: { stats: 'complete', audio: 'complete', portrait: 'complete' },
    forms: [
      {
        id: '201',
        name: isEn ? 'Cryo' : '冰',
        element: 'Ice',
        elementName: isEn ? 'Cryo' : '冰',
        coverage: { stats: 'complete' },
        levels: [
          { level: 1, ascension: 0, stats: { FIGHT_PROP_BASE_HP: 1000.986, FIGHT_PROP_CRITICAL_HURT: 0.5 } },
          { level: 20, ascension: 0, stats: { FIGHT_PROP_BASE_HP: 2597.12 } },
          { level: 20, ascension: 1, stats: { FIGHT_PROP_BASE_HP: 3455.38 } },
          {
            level: 90,
            ascension: 6,
            stats: {
              FIGHT_PROP_BASE_HP: 12858.206654,
              FIGHT_PROP_BASE_ATTACK: 342.025,
              FIGHT_PROP_CRITICAL_HURT: 0.884,
            },
          },
        ],
        talents: [
          {
            id: '10024',
            kind: 'normal',
            name: isEn ? 'Kamisato Art: Kabuki' : '神里流·倾',
            description: isEn ? 'Performs up to 5 rapid strikes.' : '完整的普通攻击说明。',
            icon: missing,
            cooldown: null,
            energyCost: null,
            unlockAscension: null,
            coverage: { parameters: 'complete' },
            levels: [
              {
                level: 1,
                requiredAscension: null,
                attributes: [{ template: '', text: isEn ? '1-Hit DMG|45.7%' : '一段伤害|45.7%', status: 'complete' }],
                unresolvedAttributeHashes: [],
                materials: [],
                mora: null,
                upgradeable: true,
              },
              {
                level: 2,
                requiredAscension: 2,
                attributes: [{ template: '', text: isEn ? '1-Hit DMG|49.5%' : '一段伤害|49.5%', status: 'complete' }],
                unresolvedAttributeHashes: [],
                materials: [material],
                mora: 12500,
                upgradeable: true,
              },
            ],
          },
        ],
        constellations: Array.from({ length: 6 }, (_, i) => ({
          id: String(21 + i),
          order: i + 1,
          name: isEn ? `Constellation ${i + 1}` : `命之座 ${i + 1}`,
          description: isEn ? `Effect description for constellation ${i + 1}.` : `节点 ${i + 1} 的完整效果说明。`,
          icon: missing,
        })),
      },
    ],
    stories: [
      {
        id: '3201',
        order: 1,
        title: isEn ? 'Character Story 1' : '角色故事一',
        text: isEn ? 'Kamisato Ayaka carries the grace of Inazuma.' : '白鹭公主神里绫华端庄优雅。',
        conditions: { tips: [isEn ? 'Unlocks at Friendship Lv. 2' : '好感等级达到 2 后开启'] },
        displayStatus: 'complete',
        sources: [charSource],
        branches: [],
      },
    ],
    voices: [
      makeCharacterVoice(
        'avatar:10000002',
        '3100',
        isEn ? 'Hello' : '初次见面…',
        isEn
          ? 'Master of Inazuma Kamisato Art Tachi Jutsu — Kamisato Ayaka, present!'
          : '稻妻神里流太刀术皆传，神里绫华，参上！',
      ),
      makeCharacterVoice(
        'avatar:10000002',
        '3101',
        isEn ? 'Chat: Serenity' : '闲聊·安定',
        isEn
          ? 'A blade embraces its duty as a jeweler cherishes their gems.'
          : '刀剑如玉，需要悉心养护。',
      ),
    ],
    ascensions: [
      { ascension: 0, maxLevel: 20, materials: [], mora: null },
      { ascension: 1, maxLevel: 40, materials: [material], mora: 20000 },
      { ascension: 2, maxLevel: 50, materials: [{ ...material, count: 5 }], mora: 40000 },
    ],
  };

  const nahida = {
    ...ayaka,
    id: 'avatar:10000073',
    avatarId: 10000073,
    name: isEn ? 'Nahida' : '纳西妲',
    title: isEn ? 'Physic of Purity' : '白草净华',
    element: 'Grass',
    elementName: isEn ? 'Dendro' : '草',
    region: isEn ? 'Sumeru' : '须弥',
    icon: {
      identifier: 'UI_AvatarIcon_Nahida',
      url: 'https://gi.yatta.moe/assets/UI/UI_AvatarIcon_Nahida.png',
      provider: 'yatta',
      status: 'verified',
      verification: 'image-header',
    },
    portrait: {
      identifier: 'UI_Gacha_AvatarImg_Nahida',
      url: 'https://gi.yatta.moe/assets/UI/UI_Gacha_AvatarImg_Nahida.png',
      provider: 'yatta',
      status: 'verified',
      verification: 'image-header',
    },
    forms: [{ ...ayaka.forms[0]!, id: '7301', name: isEn ? 'Dendro' : '草', element: 'Grass', elementName: isEn ? 'Dendro' : '草' }],
    voices: [],
  };

  return [ayaka, nahida];
}

const MAP_CATALOG_FIXTURE = {
  snapshotId: 'map-7.2-fixture',
  gameVersion: '7.2',
  sourceTime: '2026-11-09T20:39:02.715Z',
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
    {
      id: 1001,
      name: '风起地',
      nameEn: 'Windrise',
      country: '蒙德',
      countryEn: 'Mondstadt',
      parentName: '坠星山谷',
      parentNameEn: 'Starfell Valley',
      sceneId: 3,
      hasBoundary: true,
      calibrated: true,
    },
  ],
  resources: [
    { id: 'o403', name: '草神瞳', nameEn: 'Dendroculus' },
    { id: 'o121', name: '兽肉', nameEn: 'Raw Meat' },
  ],
};

function buildAccountPayload(profile: MockAccountProfile | null) {
  if (!profile) {
    return { enabled: true, authenticated: false, risk: { status: 'verified' } };
  }
  const available = profile.availableCredits ?? 20;
  const daily = profile.dailyAvailable ?? 3;
  const reserve = profile.reserveAvailable ?? Math.max(0, available - daily);
  return {
    enabled: true,
    authenticated: true,
    user: { id: profile.id, email: profile.email },
    risk: { status: 'verified' },
    eligibility: { status: 'ready' },
    credits: {
      available,
      held: 0,
      totalGranted: available,
      daily: { available: daily, held: 0, limit: 3, resetsAt: '2030-11-07T00:00:00+08:00' },
      reserve: { available: reserve, held: 0 },
    },
    trialCredits: 20,
    costs: { standard: 1, deep: 3 },
    grants: [{ id: 'grant-trial', createdAt: '2026-11-06T08:00:00Z', source: 'trial', units: 20 }],
    usage: [
      {
        requestId: '00000000-0000-4000-8000-000000000001',
        createdAt: '2026-11-06T08:00:00Z',
        depth: 'standard',
        units: 1,
        status: 'completed',
        usedTokens: 92,
        model: 'fixture-model',
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Unified Module Mocks (All Endpoints + Dynamic Offline Switch)
// ---------------------------------------------------------------------------

export interface ModuleMocksOptions {
  mode?: 'self-hosted' | 'hosted';
  theme?: 'light' | 'dark';
  locale?: 'zh-CN' | 'en';
  seedPreferences?: boolean;
  chatReplyText?: string;
  includeMapInChat?: boolean;
  initialAccount?: MockAccountProfile | null;
  accounts?: Record<string, MockAccountProfile>;
  enableChatRoute?: boolean;
  interceptBscQr?: boolean;
}

export interface ModuleMockController {
  setOffline: (value: boolean) => void;
  isOffline: () => boolean;
  setAccount: (profile: MockAccountProfile | null) => void;
  getAccount: () => MockAccountProfile | null;
  counts: {
    status: number;
    chat: number;
    modelsTest: number;
    library: number;
    documents: number;
    sources: number;
    items: number;
    itemDetail: number;
    characters: number;
    characterDetail: number;
    voices: number;
    mapsCatalog: number;
    mapsQuery: number;
    mapsAssets: number;
    account: number;
    authSendCode: number;
    authVerifyCode: number;
    authLogout: number;
  };
  lastChatHeaders: Record<string, string> | null;
  lastChatBody: Record<string, unknown> | null;
}

export async function installAllModuleMocks(
  page: Page,
  options: ModuleMocksOptions = {},
): Promise<ModuleMockController> {
  const mode = options.mode ?? 'self-hosted';
  const theme = options.theme ?? 'light';
  const locale = options.locale ?? 'zh-CN';
  const seedPreferences = options.seedPreferences ?? true;
  const enableChatRoute = options.enableChatRoute ?? true;
  const chatReplyText =
    options.chatReplyText ??
    '须弥教令院以虚空终端统筹城邦典籍，并记录了世界树相关的考据线索。[1]';

  let offline = false;
  let currentAccount: MockAccountProfile | null =
    options.initialAccount !== undefined
      ? options.initialAccount
      : mode === 'hosted'
        ? null
        : null;
  let pendingEmail = ALICE_ACCOUNT.email;

  const accountDirectory: Record<string, MockAccountProfile> = {
    [ALICE_ACCOUNT.email]: ALICE_ACCOUNT,
    [BOB_ACCOUNT.email]: BOB_ACCOUNT,
    ...(options.accounts ?? {}),
  };

  const controller: ModuleMockController = {
    setOffline(value: boolean) {
      offline = value;
    },
    isOffline() {
      return offline;
    },
    setAccount(profile: MockAccountProfile | null) {
      currentAccount = profile;
    },
    getAccount() {
      return currentAccount;
    },
    counts: {
      status: 0,
      chat: 0,
      modelsTest: 0,
      library: 0,
      documents: 0,
      sources: 0,
      items: 0,
      itemDetail: 0,
      characters: 0,
      characterDetail: 0,
      voices: 0,
      mapsCatalog: 0,
      mapsQuery: 0,
      mapsAssets: 0,
      account: 0,
      authSendCode: 0,
      authVerifyCode: 0,
      authLogout: 0,
    },
    lastChatHeaders: null,
    lastChatBody: null,
  };

  if (seedPreferences) {
    await page.addInitScript(
      ({ initTheme, initLocale, initMode }) => {
        if (!localStorage.getItem('void.preferences')) {
          localStorage.setItem(
            'void.preferences',
            JSON.stringify({
              theme: initTheme,
              locale: initLocale,
              sourceLanguage: initLocale,
              mode: initMode === 'hosted' ? 'shared' : 'byok',
            }),
          );
        }
      },
      { initTheme: theme, initLocale: locale, initMode: mode },
    );
  }

  const abortIfOffline = async (route: Route): Promise<boolean> => {
    if (offline) {
      await route.abort('internetdisconnected');
      return true;
    }
    return false;
  };

  // External image CDN stubs — never touch real network.
  for (const pattern of [
    'https://gi.yatta.moe/**',
    'https://upload-os-bbs.mihoyo.com/**',
    'https://raw.githubusercontent.com/**',
  ]) {
    await page.route(pattern, async (route) => {
      await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
    });
  }

  // GET /api/status
  await page.route('**/api/status**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.status += 1;
    await route.fulfill({
      status: 200,
      json: {
        ready: true,
        deployment: { mode },
        activeSnapshot: {
          id: FIXTURE_SNAPSHOT,
          sourceRepo: 'fixture',
          sourceCommit: 'fixture-commit',
          gameVersion: '7.2',
          createdAt: '2026-10-28T00:00:00Z',
          label: 'Browser fixture (mock)',
          state: 'ready',
        },
        documentCount: 4,
        chunkCount: 16,
        languages: ['zh-CN', 'en'],
        retrieval: { lexical: true, semantic: false, model: null },
        coverage: [
          { type: 'book', discovered: 4, imported: 4, missingText: 0, unresolved: 0, notes: [] },
        ],
        provider: {
          model: 'fixture-model',
          sharedEnabled: mode === 'hosted',
          byok: mode === 'self-hosted',
        },
      },
    });
  });

  // POST /api/models/test
  await page.route('**/api/models/test', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.modelsTest += 1;
    await route.fulfill({
      status: 200,
      json: { ok: true, model: 'fixture-model', message: 'Fixture connection verified' },
    });
  });

  // POST /api/chat (route-level SSE mock; leaves real network path through SW intact)
  if (enableChatRoute) {
    await page.route('**/api/chat', async (route) => {
      if (await abortIfOffline(route)) return;
      controller.counts.chat += 1;
      controller.lastChatHeaders = route.request().headers();
      try {
        controller.lastChatBody = route.request().postDataJSON() as Record<string, unknown>;
      } catch {
        controller.lastChatBody = null;
      }
      const chunks = [
        sseFrame('status', { stage: 'reading' }),
        sseFrame('sources', { sources: FIXTURE_SOURCES, snapshotId: FIXTURE_SNAPSHOT }),
        ...(options.includeMapInChat
          ? [sseFrame('maps', { mapSnapshotId: mapCardFixture.snapshotId, maps: [mapCardFixture] })]
          : []),
        sseFrame('text_delta', { text: chatReplyText }),
        sseFrame('done', {
          snapshotId: FIXTURE_SNAPSHOT,
          finishReason: 'stop',
          usage: {},
          ...(options.includeMapInChat
            ? { mapSnapshotId: mapCardFixture.snapshotId, maps: [mapCardFixture] }
            : {}),
        }),
      ];
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: chunks.join(''),
      });
    });
  }

  // GET /api/sources/*
  await page.route('**/api/sources/*', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.sources += 1;
    const u = new URL(route.request().url());
    const id = decodeURIComponent(u.pathname.split('/').at(-1) || 's1');
    const source = FIXTURE_SOURCES.find((s) => s.id === id) ?? { ...FIXTURE_SOURCES[0]!, id };
    await route.fulfill({
      status: 200,
      json: {
        source,
        context: [source],
        related: [
          {
            id: 'book-2',
            title: '须弥典籍 · 续篇',
            type: 'book',
            language: source.language,
            excerpt: '续篇原文节选。',
            snapshotId: source.snapshotId,
          },
        ],
      },
    });
  });

  // GET /api/library?*
  await page.route('**/api/library**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.library += 1;
    const u = new URL(route.request().url());
    const p = u.searchParams;
    const reqLang = p.get('language') || locale;
    const reqType = p.get('type');
    const q = (p.get('q') || '').trim().toLowerCase();
    const isEn = reqLang === 'en';
    const docs = [
      {
        id: 'reading-book',
        title: isEn ? 'Lavawalker Resolution' : '渡火者的决绝',
        type: 'book',
        language: reqLang,
        excerpt: isEn ? 'Paragraph 1. A flower that blooms through flames.' : '第1段。经由烈焰焚烧才会盛开的花朵…',
        snapshotId: FIXTURE_SNAPSHOT,
      },
      {
        id: 'book-2',
        title: isEn ? 'Akasha Chronicles II' : '虚空编年史 · 卷二',
        type: 'book',
        language: reqLang,
        excerpt: isEn ? 'Records of Sumeru scholars and Irminsul.' : '记载须弥学者与世界树研究的第二卷典籍。',
        snapshotId: FIXTURE_SNAPSHOT,
      },
      {
        id: 'book-3',
        title: isEn ? 'Desert Oasis Notes' : '赤沙绿洲考',
        type: 'book',
        language: reqLang,
        excerpt: isEn ? 'Field notes on ancient desert ruins.' : '关于大赤沙海古代遗迹的实地考据。',
        snapshotId: FIXTURE_SNAPSHOT,
      },
      {
        id: 'book-4',
        title: isEn ? 'Forest Ranger Compendium' : '林务巡林手记',
        type: 'book',
        language: reqLang,
        excerpt: isEn ? 'Flora observations across Avidya Forest.' : '道成林与护世森的生态观察记录。',
        snapshotId: FIXTURE_SNAPSHOT,
      },
    ];
    const filtered = docs.filter(
      (d) =>
        (!reqType || reqType === 'all' || d.type === reqType) &&
        (!q || d.title.toLowerCase().includes(q) || d.excerpt.toLowerCase().includes(q)),
    );
    await route.fulfill({
      status: 200,
      json: {
        items: filtered,
        total: filtered.length,
        page: Math.max(1, Number(p.get('page') || 1)),
        pageSize: Math.max(1, Number(p.get('pageSize') || 24)),
        snapshotId: FIXTURE_SNAPSHOT,
      },
    });
  });

  // GET /api/documents/*
  await page.route('**/api/documents/**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.documents += 1;
    const u = new URL(route.request().url());
    const id = decodeURIComponent(u.pathname.split('/').at(-1) || 'reading-book');
    const reqSnapshot = u.searchParams.get('snapshotId') || FIXTURE_SNAPSHOT;
    const isHoma = id === 'homa-document';
    const isChar = id === 'character-document';
    const title = isHoma
      ? '护摩之杖'
      : isChar
        ? '角色原始文献'
        : id === 'book-2'
          ? '虚空编年史 · 卷二'
          : '渡火者的决绝';
    const text = isHoma
      ? '传说在很久以前，每一场火祭都意味着新的开始。'
      : isChar
        ? '来自同一快照的角色原始资料。'
        : LONG_PASSAGE_PARAGRAPHS;
    const docSource = {
      id: `doc-src-${id}`,
      documentId: id,
      title,
      type: isHoma ? 'weapon' : isChar ? 'character' : 'book',
      language: locale,
      text: text.slice(0, 120),
      path: `fixtures/${id}.json`,
      locator: 'text:1',
      sourceUrl: 'https://example.com/source',
      snapshotId: reqSnapshot,
    };
    await route.fulfill({
      status: 200,
      json: {
        document: {
          id,
          title,
          type: docSource.type,
          language: locale,
          text,
          source: {
            repo: 'fixture',
            commit: 'fixture',
            path: docSource.path,
            locator: docSource.locator,
            url: docSource.sourceUrl,
          },
          metadata: {},
          relations: [{ kind: 'next', targetId: 'book-2', condition: 'questState == 3' }],
        },
        sources: [docSource],
        snapshotId: reqSnapshot,
      },
    });
  });

  // GET /api/items* (both list and detail, honoring strict id/language/snapshotId invariant)
  await page.route('**/api/items**', async (route) => {
    if (await abortIfOffline(route)) return;
    const u = new URL(route.request().url());
    const parts = u.pathname.split('/').filter(Boolean); // ['api', 'items', ...]
    const p = u.searchParams;
    const reqLang = p.get('language') || locale;
    const reqSnapshot = p.get('snapshotId') || MUSEUM_SNAPSHOT;
    const catalog = buildMuseumRecords(reqLang);

    if (parts.length >= 3 && parts[2] !== 'coverage') {
      controller.counts.itemDetail += 1;
      const decodedId = decodeURIComponent(parts[2]!);
      const found = catalog.all.find((i) => i.id === decodedId) ?? {
        ...catalog.weapons[0]!,
        id: decodedId,
      };
      await route.fulfill({
        status: 200,
        json: {
          item: { ...found, id: decodedId, language: reqLang },
          snapshotId: reqSnapshot,
        },
      });
      return;
    }

    controller.counts.items += 1;
    const category = p.get('category');
    const q = (p.get('q') || '').trim().toLowerCase();
    const rarity = p.get('rarity');
    const filtered = catalog.all.filter(
      (i) =>
        (!category || category === 'all' || i.category === category) &&
        (!q || i.name.toLowerCase().includes(q)) &&
        (!rarity || i.rarity === Number(rarity)),
    );
    await route.fulfill({
      status: 200,
      json: {
        items: filtered,
        total: filtered.length,
        page: Math.max(1, Number(p.get('page') || 1)),
        pageSize: Math.max(1, Number(p.get('pageSize') || 48)),
        snapshotId: reqSnapshot,
        ready: true,
        counts: { weapon: 24, artifact: 1, quest: 1, material: 1 },
      },
    });
  });

  // GET /api/characters* (list, detail, and voices — honoring useCharacterPool & voiceUrl invariants)
  await page.route('**/api/characters**', async (route) => {
    if (await abortIfOffline(route)) return;
    const u = new URL(route.request().url());
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    const p = u.searchParams;
    const reqLang = p.get('language') || locale;
    const reqSnapshot = p.get('snapshotId') || CHARACTER_SNAPSHOT;

    if (parts[3] === 'voices') {
      controller.counts.voices += 1;
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: buildWavBuffer(15),
      });
      return;
    }

    const records = buildCharacters(reqLang);

    if (parts.length === 3 && parts[2] !== 'coverage') {
      controller.counts.characterDetail += 1;
      const decodedId = parts[2]!;
      const found = records.find((c) => c.id === decodedId) ?? { ...records[0]!, id: decodedId };
      await route.fulfill({
        status: 200,
        json: {
          character: { ...found, id: decodedId, language: reqLang },
          snapshotId: reqSnapshot,
        },
      });
      return;
    }

    controller.counts.characters += 1;
    const q = (p.get('q') || '').trim().toLowerCase();
    const element = p.get('element');
    const filtered = records.filter(
      (c) => (!q || c.name.toLowerCase().includes(q)) && (!element || c.element === element),
    );
    await route.fulfill({
      status: 200,
      json: {
        characters: filtered,
        total: filtered.length,
        page: Math.max(1, Number(p.get('page') || 1)),
        pageSize: Math.max(1, Number(p.get('pageSize') || 48)),
        snapshotId: reqSnapshot,
        ready: true,
        counts: { Ice: 1, Grass: 1 },
        regions: reqLang === 'en' ? ['Inazuma', 'Sumeru'] : ['稻妻', '须弥'],
      },
    });
  });

  // Map endpoints: /api/maps/catalog, /api/maps/query, /api/maps/assets/**
  await page.route('**/api/maps/catalog**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.mapsCatalog += 1;
    await route.fulfill({ status: 200, json: MAP_CATALOG_FIXTURE });
  });

  await page.route('**/api/maps/query**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.mapsQuery += 1;
    let body: { region?: number | string; resource?: string } = {};
    try {
      body = (route.request().postDataJSON() ?? {}) as { region?: number | string; resource?: string };
    } catch {
      body = {};
    }
    const matchedRegion =
      MAP_CATALOG_FIXTURE.regions.find(
        (r) => String(r.id) === String(body.region) || r.name === body.region || r.nameEn === body.region,
      ) ?? MAP_CATALOG_FIXTURE.regions[0]!;
    const matchedResource =
      MAP_CATALOG_FIXTURE.resources.find(
        (res) =>
          res.id === body.resource || res.name === body.resource || res.nameEn === body.resource,
      ) ?? MAP_CATALOG_FIXTURE.resources[0]!;

    const card =
      matchedRegion.id === mapCardFixture.region.id &&
      matchedResource.id === mapCardFixture.resource.id
        ? mapCardFixture
        : {
            ...mapCardFixture,
            id: `${matchedRegion.id}-${matchedResource.id}`,
            region: {
              id: matchedRegion.id,
              name: matchedRegion.name,
              nameEn: matchedRegion.nameEn,
              country: matchedRegion.country,
              parentName: matchedRegion.parentName,
              sceneId: matchedRegion.sceneId,
            },
            resource: {
              id: matchedResource.id,
              name: matchedResource.name,
              nameEn: matchedResource.nameEn,
            },
          };

    await route.fulfill({ status: 200, json: { card } });
  });

  await page.route('**/api/maps/assets/**', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.mapsAssets += 1;
    await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
  });

  // Hosted Account / Auth endpoints (NOTE: /api/support/bsc-qr is intentionally NOT mocked
  // by default so hosted :3103 serves a live PNG for SW non-caching verification!)
  await page.route('**/api/account', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.account += 1;
    await route.fulfill({ status: 200, json: buildAccountPayload(currentAccount) });
  });

  await page.route('**/api/account/verify-device', async (route) => {
    if (await abortIfOffline(route)) return;
    await route.fulfill({ status: 200, json: { ok: true } });
  });

  await page.route('**/api/auth/send-code', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.authSendCode += 1;
    try {
      const payload = route.request().postDataJSON() as { email?: string };
      if (payload?.email) pendingEmail = payload.email;
    } catch {
      // ignore
    }
    await route.fulfill({ status: 200, json: { ok: true } });
  });

  await page.route('**/api/auth/verify-code', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.authVerifyCode += 1;
    let email = pendingEmail;
    try {
      const payload = route.request().postDataJSON() as { email?: string };
      if (payload?.email) email = payload.email;
    } catch {
      // ignore
    }
    const resolved =
      accountDirectory[email] ??
      ({
        id: `account-${email.split('@')[0] || 'user'}`,
        email,
        availableCredits: 20,
        dailyAvailable: 3,
        reserveAvailable: 17,
      } satisfies MockAccountProfile);
    currentAccount = resolved;
    await route.fulfill({ status: 200, json: { ok: true } });
  });

  await page.route('**/api/auth/logout', async (route) => {
    if (await abortIfOffline(route)) return;
    controller.counts.authLogout += 1;
    currentAccount = null;
    await route.fulfill({ status: 200, json: { ok: true } });
  });

  if (options.interceptBscQr) {
    await page.route('**/api/support/bsc-qr**', async (route) => {
      if (await abortIfOffline(route)) return;
      await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
    });
  }

  return controller;
}

// ---------------------------------------------------------------------------
// Controllable SSE Stream Harness (Scoped STRICTLY to /api/chat)
// ---------------------------------------------------------------------------

export interface ControllableSseOptions {
  initialText?: string;
  includeSources?: boolean;
}

export interface ControllableSseHandle {
  waitForStreamStart: (timeoutMs?: number) => Promise<void>;
  pushEvent: (event: string, data: unknown) => Promise<void>;
  pushDelta: (text: string) => Promise<void>;
  finish: (extraDone?: Record<string, unknown>) => Promise<void>;
  isActive: () => Promise<boolean>;
  getRequestCount: () => Promise<number>;
}

export async function installControllableSseStream(
  page: Page,
  options: ControllableSseOptions = {},
): Promise<ControllableSseHandle> {
  const initialText = options.initialText ?? LONG_CHAT_SECTIONS;
  const includeSources = options.includeSources ?? true;

  await page.addInitScript(
    ({ sources, initText, withSources, snapshotId }) => {
      const win = window as unknown as PwaDuoTestWindow;
      const originalFetch = window.fetch.bind(window);
      const encoder = new TextEncoder();
      let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;
      let closed = false;

      const bridge: VtSseBridge = {
        requestCount: 0,
        lastHeaders: {},
        push(event: string, data: unknown) {
          if (!activeController || closed) return;
          activeController.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        },
        close() {
          if (!activeController || closed) return;
          closed = true;
          try {
            activeController.close();
          } catch {
            // already closed
          }
          activeController = null;
        },
        abort() {
          if (!activeController || closed) return;
          closed = true;
          try {
            activeController.error(new DOMException('Aborted', 'AbortError'));
          } catch {
            // already closed
          }
          activeController = null;
        },
        isActive() {
          return activeController !== null && !closed;
        },
      };

      win.__vtSse = bridge;

      window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const rawUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        let pathname = '';
        try {
          pathname = new URL(rawUrl, window.location.href).pathname;
        } catch {
          return originalFetch(input, init);
        }
        // Strictly scoped ONLY to /api/chat — never intercepts /sw.js or other endpoints.
        if (pathname !== '/api/chat') {
          return originalFetch(input, init);
        }

        bridge.requestCount += 1;
        const headersObj: Record<string, string> = {};
        if (init?.headers) {
          const h = new Headers(init.headers);
          h.forEach((value, key) => {
            headersObj[key.toLowerCase()] = value;
          });
        }
        bridge.lastHeaders = headersObj;
        closed = false;

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            activeController = controller;
            const emit = (event: string, data: unknown) => {
              controller.enqueue(
                encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
              );
            };
            emit('status', { stage: 'reading' });
            if (withSources) {
              emit('sources', { sources, snapshotId });
            }
            if (initText) {
              emit('text_delta', { text: initText });
            }
            init?.signal?.addEventListener(
              'abort',
              () => {
                if (closed) return;
                closed = true;
                activeController = null;
                try {
                  controller.error(new DOMException('Aborted', 'AbortError'));
                } catch {
                  // ignore
                }
              },
              { once: true },
            );
          },
          cancel() {
            closed = true;
            activeController = null;
          },
        });

        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      };
    },
    {
      sources: FIXTURE_SOURCES,
      initText: initialText,
      withSources: includeSources,
      snapshotId: FIXTURE_SNAPSHOT,
    },
  );

  return {
    async waitForStreamStart(timeoutMs = 12_000) {
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const win = window as unknown as PwaDuoTestWindow;
              return Boolean(win.__vtSse?.isActive());
            }),
          { timeout: timeoutMs },
        )
        .toBe(true);
    },
    async pushEvent(event: string, data: unknown) {
      await page.evaluate(
        ({ ev, payload }) => {
          const win = window as unknown as PwaDuoTestWindow;
          win.__vtSse?.push(ev, payload);
        },
        { ev: event, payload: data },
      );
    },
    async pushDelta(text: string) {
      await page.evaluate((delta) => {
        const win = window as unknown as PwaDuoTestWindow;
        win.__vtSse?.push('text_delta', { text: delta });
      }, text);
    },
    async finish(extraDone: Record<string, unknown> = {}) {
      await page.evaluate(
        ({ extra, snapshotId }) => {
          const win = window as unknown as PwaDuoTestWindow;
          win.__vtSse?.push('done', { snapshotId, finishReason: 'stop', usage: {}, ...extra });
          win.__vtSse?.close();
        },
        { extra: extraDone, snapshotId: FIXTURE_SNAPSHOT },
      );
    },
    async isActive() {
      return page.evaluate(() => {
        const win = window as unknown as PwaDuoTestWindow;
        return Boolean(win.__vtSse?.isActive());
      });
    },
    async getRequestCount() {
      return page.evaluate(() => {
        const win = window as unknown as PwaDuoTestWindow;
        return win.__vtSse?.requestCount ?? 0;
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Detached Audio Spy (Required because CharacterVoices uses new Audio())
// ---------------------------------------------------------------------------

export async function installDetachedAudioSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as unknown as PwaDuoTestWindow;
    const played: HTMLMediaElement[] = [];
    win.__vtPlayedAudio = played;
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function playSpy(this: HTMLMediaElement) {
      if (!played.includes(this)) {
        played.push(this);
      }
      return originalPlay.call(this);
    };
  });
}

export async function getPlayedAudio(page: Page): Promise<PlayedAudioSnapshot[]> {
  return page.evaluate(() => {
    const win = window as unknown as PwaDuoTestWindow;
    return (win.__vtPlayedAudio ?? []).map((el, index) => ({
      index,
      paused: el.paused,
      ended: el.ended,
      currentTime: el.currentTime,
      src: el.getAttribute('src'),
      readyState: el.readyState,
    }));
  });
}

export async function waitForActiveAudio(page: Page): Promise<PlayedAudioSnapshot> {
  let active: PlayedAudioSnapshot | undefined;
  await expect
    .poll(async () => {
      const list = await getPlayedAudio(page);
      active = list.find((a) => !a.paused && !a.ended && a.currentTime > 0);
      return Boolean(active);
    })
    .toBe(true);
  return active!;
}

// ---------------------------------------------------------------------------
// Platform Emulators (Standalone, Virtual Keyboard, Native Posture, Stale Screen)
// ---------------------------------------------------------------------------

export async function emulateStandalone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const origMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string): MediaQueryList => {
      const mql = origMatchMedia(query);
      const normalized = query.replace(/\s+/g, ' ').trim().toLowerCase();
      const isStandaloneQuery = /display-mode\s*:\s*standalone/.test(normalized);
      const isBrowserQuery = /display-mode\s*:\s*browser/.test(normalized);
      if (!isStandaloneQuery && !isBrowserQuery) return mql;
      return new Proxy(mql, {
        get(target, prop) {
          if (prop === 'matches') return isStandaloneQuery;
          const value = Reflect.get(target, prop, target);
          if (prop === 'onchange') return value;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, prop, value) {
          return Reflect.set(target, prop, value, target);
        },
      });
    };
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      get: () => true,
    });
  });
}

export async function emulateVirtualKeyboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const win = window as unknown as PwaDuoTestWindow;
    const emitter = new EventTarget();
    let deltaHeight = 0;
    let offsetTop = 0;
    let onResizeHandler: ((ev: Event) => unknown) | null = null;
    let onScrollHandler: ((ev: Event) => unknown) | null = null;

    const fakeVisualViewport = {
      get offsetLeft() {
        return 0;
      },
      get offsetTop() {
        return offsetTop;
      },
      get pageLeft() {
        return window.scrollX;
      },
      get pageTop() {
        return window.scrollY + offsetTop;
      },
      get width() {
        return window.innerWidth;
      },
      get height() {
        return Math.max(1, window.innerHeight - deltaHeight);
      },
      get scale() {
        return 1;
      },
      get onresize() {
        return onResizeHandler;
      },
      set onresize(fn: ((ev: Event) => unknown) | null) {
        onResizeHandler = fn;
      },
      get onscroll() {
        return onScrollHandler;
      },
      set onscroll(fn: ((ev: Event) => unknown) | null) {
        onScrollHandler = fn;
      },
      addEventListener: emitter.addEventListener.bind(emitter),
      removeEventListener: emitter.removeEventListener.bind(emitter),
      dispatchEvent: emitter.dispatchEvent.bind(emitter),
    };

    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      get: () => fakeVisualViewport,
    });

    const fire = (type: 'resize' | 'scroll') => {
      const ev = new Event(type);
      emitter.dispatchEvent(ev);
      if (type === 'resize' && onResizeHandler) onResizeHandler(ev);
      if (type === 'scroll' && onScrollHandler) onScrollHandler(ev);
    };

    window.addEventListener('resize', () => fire('resize'));

    win.__vtSetVirtualKeyboard = (nextDeltaHeight: number, nextOffsetTop = 0) => {
      deltaHeight = nextDeltaHeight;
      offsetTop = nextOffsetTop;
      fire('resize');
      fire('scroll');
    };
  });
}

export async function setVirtualKeyboard(
  page: Page,
  deltaHeight: number,
  offsetTop = 0,
): Promise<void> {
  await page.evaluate(
    ({ delta, top }) => {
      const win = window as unknown as PwaDuoTestWindow;
      if (!win.__vtSetVirtualKeyboard) {
        throw new Error('emulateVirtualKeyboard(page) must be called before setVirtualKeyboard()');
      }
      win.__vtSetVirtualKeyboard(delta, top);
    },
    { delta: deltaHeight, top: offsetTop },
  );
}

export async function emulateNativePosture(
  page: Page,
  initial: {
    type?: 'continuous' | 'folded';
    segments?: ViewportSegmentRectLike[];
  } = {},
): Promise<void> {
  await page.addInitScript(
    ({ initType, initSegments }) => {
      const win = window as unknown as PwaDuoTestWindow;
      const emitter = new EventTarget();
      let currentType: 'continuous' | 'folded' = initType;
      let currentSegments: ViewportSegmentRectLike[] = initSegments;
      let onChangeHandler: ((this: DevicePostureLike, ev: Event) => unknown) | null = null;

      const toDomRects = (segs: ViewportSegmentRectLike[]): readonly DOMRectReadOnly[] =>
        segs.map((s) => new DOMRectReadOnly(s.left, s.top, s.width, s.height));

      Object.defineProperties(emitter, {
        type: {
          configurable: true,
          enumerable: true,
          get: () => currentType,
        },
        onchange: {
          configurable: true,
          enumerable: true,
          get: () => onChangeHandler,
          set: (fn: ((this: DevicePostureLike, ev: Event) => unknown) | null) => {
            onChangeHandler = typeof fn === 'function' ? fn : null;
          },
        },
      });
      const devicePosture = emitter as DevicePostureLike;

      Object.defineProperty(navigator, 'devicePosture', {
        configurable: true,
        get: () => devicePosture,
      });

      const viewportObj = Object.defineProperties(
        {},
        {
          segments: {
            configurable: true,
            enumerable: true,
            get: () => toDomRects(currentSegments),
          },
        },
      );

      Object.defineProperty(window, 'viewport', {
        configurable: true,
        get: () => viewportObj,
      });

      win.__vtSetNativePosture = (
        nextType: 'continuous' | 'folded',
        nextSegments: ViewportSegmentRectLike[],
      ) => {
        currentType = nextType;
        currentSegments = nextSegments;
        const changeEv = new Event('change');
        emitter.dispatchEvent(changeEv);
        if (onChangeHandler) onChangeHandler.call(devicePosture, changeEv);
        window.dispatchEvent(new Event('resize'));
      };
    },
    {
      initType: initial.type ?? 'continuous',
      initSegments: initial.segments ?? [],
    },
  );
}

export async function setNativePosture(
  page: Page,
  type: 'continuous' | 'folded',
  segments: ViewportSegmentRectLike[],
): Promise<void> {
  await page.evaluate(
    ({ nextType, nextSegments }) => {
      const win = window as unknown as PwaDuoTestWindow;
      if (!win.__vtSetNativePosture) {
        throw new Error('emulateNativePosture(page) must be called before setNativePosture()');
      }
      win.__vtSetNativePosture(nextType, nextSegments);
    },
    { nextType: type, nextSegments: segments },
  );
}

export async function emulateStaleScreen(
  page: Page,
  width = 466,
  height = 678,
): Promise<void> {
  await page.addInitScript(
    ({ w, h }) => {
      for (const [prop, val] of [
        ['width', w],
        ['availWidth', w],
        ['height', h],
        ['availHeight', h],
      ] as const) {
        Object.defineProperty(window.screen, prop, {
          configurable: true,
          get: () => val,
        });
      }
    },
    { w: width, h: height },
  );
}

export async function dispatchInstallPrompt(
  page: Page,
  outcome: 'accepted' | 'dismissed' = 'accepted',
): Promise<{ dispatched: boolean; defaultPrevented: boolean }> {
  return page.evaluate((choiceOutcome) => {
    const win = window as unknown as PwaDuoTestWindow;
    if (typeof win.__vtInstallPromptCalls !== 'number') {
      win.__vtInstallPromptCalls = 0;
    }

    let resolveChoice!: (result: { outcome: 'accepted' | 'dismissed'; platform: string }) => void;
    const userChoice = new Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>(
      (resolve) => {
        resolveChoice = resolve;
      },
    );

    const ev = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEventLike;
    Object.defineProperties(ev, {
      platforms: { value: ['web'], enumerable: true },
      userChoice: { value: userChoice, enumerable: true },
      prompt: {
        value: async () => {
          win.__vtInstallPromptCalls = (win.__vtInstallPromptCalls ?? 0) + 1;
          const result = { outcome: choiceOutcome, platform: 'web' };
          resolveChoice(result);
          if (choiceOutcome === 'accepted') {
            window.dispatchEvent(new Event('appinstalled'));
          }
          return result;
        },
        enumerable: true,
      },
    });

    window.dispatchEvent(ev);
    return { dispatched: true, defaultPrevented: ev.defaultPrevented };
  }, outcome);
}

export async function getInstallPromptCalls(page: Page): Promise<number> {
  return page.evaluate(() => {
    const win = window as unknown as PwaDuoTestWindow;
    return win.__vtInstallPromptCalls ?? 0;
  });
}

// ---------------------------------------------------------------------------
// Service Worker & Cache Helpers
// ---------------------------------------------------------------------------

export interface ControlledSwInfo {
  scriptURL: string;
  scope: string;
  state: string;
  updateViaCache: string;
}

/**
 * Awaits SW registration & activation; performs at most ONE reload ONLY if
 * navigator.serviceWorker.controller is still null on initial visit.
 */
export async function waitForControlledSw(page: Page): Promise<ControlledSwInfo> {
  const waitReady = async () =>
    page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return null;
      const reg = await navigator.serviceWorker.ready;
      return {
        hasController: navigator.serviceWorker.controller !== null,
        scriptURL: reg.active?.scriptURL ?? '',
        scope: reg.scope,
        state: reg.active?.state ?? '',
        updateViaCache: reg.updateViaCache,
      };
    });

  let info: Awaited<ReturnType<typeof waitReady>> = null;
  await expect
    .poll(
      async () => {
        info = await waitReady();
        return info?.state === 'activated';
      },
      { message: 'Service Worker must register and reach state="activated"' },
    )
    .toBe(true);

  if (!info!.hasController) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect
      .poll(async () => {
        info = await waitReady();
        return Boolean(info?.hasController && info?.state === 'activated');
      })
      .toBe(true);
  }

  expect(info!.scope).toBeTruthy();

  return {
    scriptURL: info!.scriptURL,
    scope: info!.scope,
    state: info!.state,
    updateViaCache: info!.updateViaCache,
  };
}

export interface SwUpdateProxyHandle {
  baseUrl: string;
  setVersion: (tag: string | null) => void;
  getFetchCount: () => number;
  close: () => Promise<void>;
}

export interface SwUpdateContextSession {
  context: BrowserContext;
  page: Page;
  baseUrl: string;
  setVersion: (tag: string | null) => void;
  getFetchCount: () => number;
  close: () => Promise<void>;
}

const SW_PROXY_STRIPPED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'etag',
]);

/**
 * Starts an in-process Node HTTP reverse proxy bound to 127.0.0.1:0 forwarding
 * to the real Next.js server (`upstreamBaseUrl`). Because Chromium's browser-process
 * ServiceWorkerUpdateChecker bypasses Playwright `context.route('**\/sw.js')` on
 * `registration.update()`, routing an ephemeral Potentially Trustworthy Origin
 * (`http://127.0.0.1:<port>`) through this proxy ensures every `/sw.js` fetch
 * (initial registration AND `reg.update()`) is deterministically counted and
 * comment-bumped without premature soft-updates on navigation.
 */
export async function startSwUpdateProxy(upstreamBaseUrl: string): Promise<SwUpdateProxyHandle> {
  const upstream = new URL(upstreamBaseUrl);
  const upstreamPort = upstream.port
    ? Number(upstream.port)
    : upstream.protocol === 'https:'
      ? 443
      : 80;

  let versionTag: string | null = null;
  let fetchCount = 0;
  let baseUrl = '';

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', baseUrl || 'http://127.0.0.1');
    const isSwScript = reqUrl.pathname === '/sw.js';
    const activeTag = isSwScript ? versionTag : null;

    if (isSwScript) {
      fetchCount += 1;
    }

    const upstreamHeaders: http.OutgoingHttpHeaders = {
      ...req.headers,
      host: upstream.host,
      connection: 'close',
    };

    if (isSwScript && activeTag !== null) {
      upstreamHeaders['accept-encoding'] = 'identity';
      delete upstreamHeaders['if-none-match'];
      delete upstreamHeaders['if-modified-since'];
    }

    const upReq = http.request(
      {
        hostname: upstream.hostname,
        port: upstreamPort,
        path: req.url || '/',
        method: req.method || 'GET',
        headers: upstreamHeaders,
      },
      (upRes) => {
        upRes.on('error', () => {
          if (!res.destroyed) res.destroy();
        });

        if (isSwScript && activeTag !== null) {
          const chunks: Buffer[] = [];
          upRes.on('data', (chunk: Buffer | string) => {
            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
          });
          upRes.on('end', () => {
            if (res.headersSent || res.destroyed) return;
            const text = Buffer.concat(chunks).toString('utf8');
            const body = `${text}\n// ${activeTag}\n`;
            const cleanHeaders: http.OutgoingHttpHeaders = {};
            for (const [key, value] of Object.entries(upRes.headers)) {
              if (value === undefined) continue;
              const lower = key.toLowerCase();
              if (SW_PROXY_STRIPPED_RESPONSE_HEADERS.has(lower)) continue;
              cleanHeaders[lower] = value;
            }
            if (!cleanHeaders['content-type']) {
              cleanHeaders['content-type'] = 'application/javascript; charset=utf-8';
            }
            if (!cleanHeaders['cache-control']) {
              cleanHeaders['cache-control'] = 'no-cache, no-store, must-revalidate';
            }
            if (!cleanHeaders['service-worker-allowed']) {
              cleanHeaders['service-worker-allowed'] = '/';
            }
            cleanHeaders['content-length'] = Buffer.byteLength(body, 'utf8');
            res.writeHead(upRes.statusCode ?? 200, cleanHeaders);
            res.end(req.method === 'HEAD' ? undefined : body);
          });
          return;
        }

        if (!res.headersSent && !res.destroyed) {
          res.writeHead(upRes.statusCode ?? 200, upRes.headers);
        }
        upRes.pipe(res);
      },
    );

    upReq.on('error', () => {
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('SW update proxy upstream error');
      } else if (!res.destroyed) {
        res.destroy();
      }
    });

    req.on('error', () => {
      upReq.destroy();
    });
    req.on('aborted', () => {
      upReq.destroy();
    });
    res.on('error', () => {
      upReq.destroy();
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        upReq.destroy();
      }
    });

    req.pipe(upReq);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to resolve ephemeral port for SW update proxy');
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;

  let closed = false;
  return {
    baseUrl,
    setVersion(tag: string | null) {
      versionTag = tag;
    },
    getFetchCount() {
      return fetchCount;
    },
    async close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

/**
 * Opens an isolated BrowserContext + Page backed by `startSwUpdateProxy` so
 * Chromium's `ServiceWorkerUpdateChecker` deterministically fetches v1 and
 * bumped v2 `/sw.js` scripts. ALWAYS close the returned session in `finally`.
 */
export async function openSwUpdateContext(
  browser: Browser,
  upstreamBaseUrl: string,
  options?: {
    viewport?: { width: number; height: number };
    hasTouch?: boolean;
    isMobile?: boolean;
    deviceScaleFactor?: number;
  },
): Promise<SwUpdateContextSession> {
  const proxy = await startSwUpdateProxy(upstreamBaseUrl);
  let context: BrowserContext | null = null;
  try {
    context = await browser.newContext({
      baseURL: proxy.baseUrl,
      viewport: options?.viewport ?? DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
      hasTouch: options?.hasTouch ?? true,
      isMobile: options?.isMobile ?? true,
      deviceScaleFactor: options?.deviceScaleFactor ?? 3,
      serviceWorkers: 'allow',
    });
    const page = await context.newPage();
    return {
      context,
      page,
      baseUrl: proxy.baseUrl,
      setVersion: proxy.setVersion,
      getFetchCount: proxy.getFetchCount,
      async close() {
        try {
          await context?.close();
        } finally {
          await proxy.close();
        }
      },
    };
  } catch (err) {
    try {
      await context?.close();
    } finally {
      await proxy.close();
    }
    throw err;
  }
}

/**
 * Polls until the Service Worker registration has a staged `waiting` worker
 * (v2 install completed and parked awaiting SKIP_WAITING). Uses `Boolean(reg?.waiting)`
 * to avoid the JS pitfall where `undefined !== null` evaluates to `true`.
 */
export async function waitForSwWaiting(page: Page, timeoutMs = 15_000): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return false;
          const reg = await navigator.serviceWorker.getRegistration();
          return Boolean(reg?.waiting);
        }),
      {
        timeout: timeoutMs,
        message: 'Expected staged Service Worker to reach registration.waiting',
      },
    )
    .toBe(true);
}

/**
 * Atomically registers a full-document `domcontentloaded` waiter before clicking
 * the SW update confirmation trigger (ignoring same-document `history.replaceState`
 * calls emitted by Next.js App Router hydration), awaits full `'load'` completion,
 * verifies `<main>` is visible and the updated SW is controlling with zero waiting
 * worker, and returns the exact document `{ reloadCount }`.
 */
export async function awaitSwUpdateReload(
  page: Page,
  trigger: Locator,
  options: { timeout?: number } = {},
): Promise<{ reloadCount: number }> {
  const timeout = options.timeout ?? 15_000;
  let reloadCount = 0;
  const onDocReload = () => {
    reloadCount += 1;
  };
  page.on('domcontentloaded', onDocReload);
  try {
    const reloadPromise = page.waitForEvent('domcontentloaded', { timeout });
    try {
      await Promise.all([reloadPromise, trigger.click()]);
    } catch (err) {
      reloadPromise.catch(() => {});
      throw err;
    }
    await page.waitForLoadState('load', { timeout });
    await expect(page.getByRole('main')).toBeVisible({ timeout });
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const reg = await navigator.serviceWorker.ready;
            return {
              hasController: navigator.serviceWorker.controller !== null,
              hasWaiting: reg.waiting !== null,
            };
          }),
        { timeout },
      )
      .toEqual({ hasController: true, hasWaiting: false });
    return { reloadCount };
  } finally {
    page.off('domcontentloaded', onDocReload);
  }
}

export interface CacheBucketSnapshot {
  cacheName: string;
  urls: string[];
}

export async function getAllCachedEntries(page: Page): Promise<{
  buckets: CacheBucketSnapshot[];
  allUrls: string[];
}> {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const buckets: CacheBucketSnapshot[] = [];
    const allUrls: string[] = [];
    for (const cacheName of names) {
      const cache = await caches.open(cacheName);
      const requests = await cache.keys();
      const urls = requests.map((req) => req.url);
      buckets.push({ cacheName, urls });
      allUrls.push(...urls);
    }
    return { buckets, allUrls };
  });
}

export interface RscFlightProbeResult {
  url: string;
  status: number;
  ok: boolean;
  contentType: string;
  bodyLength: number;
  controlledBySw: boolean;
}

/**
 * Issues a real same-origin Next.js App Router RSC/Flight `fetch()` under the
 * active Service Worker (`?_rsc=e2e-probe` + `RSC: 1`, `Accept: text/x-component`,
 * `Next-Router-Prefetch: 1`) so SW bypass tests are never vacuous under
 * `history.pushState`-based shell navigation.
 */
export async function triggerRscFlightProbe(
  page: Page,
  pathname = '/museum',
): Promise<RscFlightProbeResult> {
  const res = await page.evaluate(async (targetPath) => {
    const url = new URL(targetPath, window.location.origin);
    url.searchParams.set('_rsc', 'e2e-probe');
    const response = await fetch(url.toString(), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        RSC: '1',
        Accept: 'text/x-component',
        'Next-Router-Prefetch': '1',
      },
    });
    const body = await response.text();
    return {
      url: response.url,
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type') ?? '',
      bodyLength: body.length,
      controlledBySw: navigator.serviceWorker?.controller !== null,
    };
  }, pathname);
  expect(res.controlledBySw, 'RSC Flight probe must execute under controlling SW').toBe(true);
  expect(res.status, `RSC Flight probe ${pathname} must return HTTP 200`).toBe(200);
  expect(res.bodyLength, 'RSC Flight probe body must be non-empty').toBeGreaterThan(0);
  return res;
}

// ---------------------------------------------------------------------------
// Theme Color, Binary PNG & Maskable Corner Helpers
// ---------------------------------------------------------------------------

export interface ThemeColorInspection {
  active: string | null;
  all: Array<{ content: string; media: string | null }>;
}

export async function getActiveThemeColor(page: Page): Promise<ThemeColorInspection> {
  return page.evaluate(() => {
    const metas = Array.from(document.querySelectorAll('meta[name="theme-color" i]'));
    const all = metas.map((el) => ({
      content: (el.getAttribute('content') || '').trim().toLowerCase(),
      media: el.getAttribute('media'),
    }));
    // Strict WHATWG HTML §4.2.5.10 first-matching tree-order resolution.
    const firstMatching = all.find(
      (m) => Boolean(m.content) && (!m.media || window.matchMedia(m.media).matches),
    );
    return { active: firstMatching?.content ?? null, all };
  });
}

export interface PngIhdrInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Zero-dependency PNG binary signature & IHDR chunk parser. */
export function parsePngIhdr(buf: Buffer): PngIhdrInfo {
  if (buf.length < 33) {
    throw new Error(`Invalid PNG buffer: too short (${buf.length} bytes)`);
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  const ihdrLength = buf.readUInt32BE(8);
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR' || ihdrLength !== 13) {
    throw new Error(`Invalid PNG IHDR chunk: type=${chunkType}, length=${ihdrLength}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG IHDR dimensions: ${width}x${height}`);
  }
  return {
    width,
    height,
    bitDepth: buf[24]!,
    colorType: buf[25]!,
  };
}

export interface CornerPixel {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface CornerSampleResult {
  width: number;
  height: number;
  corners: CornerPixel[];
}

export async function sampleImageCorners(page: Page, url: string): Promise<CornerSampleResult> {
  return page.evaluate(async (targetUrl) => {
    const res = await fetch(targetUrl);
    if (!res.ok) throw new Error(`Failed to fetch image ${targetUrl}: HTTP ${res.status}`);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Failed to obtain 2D OffscreenCanvas context');
      ctx.drawImage(bitmap, 0, 0);
      const w = bitmap.width;
      const h = bitmap.height;
      const points: Array<[number, number]> = [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
      ];
      const corners = points.map(([x, y]) => {
        const px = ctx.getImageData(x, y, 1, 1).data;
        return { x, y, r: px[0]!, g: px[1]!, b: px[2]!, a: px[3]! };
      });
      return { width: w, height: h, corners };
    } finally {
      bitmap.close();
    }
  }, url);
}

// ---------------------------------------------------------------------------
// Geometry, Overflow, Crease Avoidance & Dialog Snapping Assertions
// ---------------------------------------------------------------------------

export async function expectNoHorizontalOverflow(page: Page, label?: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          ok: document.documentElement.scrollWidth <= window.innerWidth + 1,
        })),
      { message: label ? `Horizontal overflow check failed (${label})` : 'Horizontal overflow detected' },
    )
    .toMatchObject({ ok: true });
}

export interface CreaseViolation {
  tag: string;
  role: string | null;
  text: string;
  ariaLabel: string | null;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
}

export async function expectNoInteractiveButtonsInCrease(
  page: Page,
  axis: 'vertical' | 'horizontal',
  minCoord: number,
  maxCoord: number,
  contextLabel = '',
): Promise<void> {
  const violations = await page.evaluate(
    ({ creaseAxis, min, max }) => {
      const selector = [
        'button',
        'a[href]',
        'input:not([type="hidden"])',
        'textarea',
        'select',
        'summary',
        '[role="button"]',
        '[role="tab"]',
        '[role="combobox"]',
        '[role="radio"]',
        '[role="checkbox"]',
        '[role="switch"]',
        '[role="slider"]',
        '[role="link"]',
      ].join(', ');
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const hits: CreaseViolation[] = [];

      const establishesFixedContainingBlock = (cs: CSSStyleDeclaration): boolean => {
        if (cs.transform && cs.transform !== 'none') return true;
        if (cs.perspective && cs.perspective !== 'none') return true;
        if (cs.filter && cs.filter !== 'none') return true;
        if (cs.backdropFilter && cs.backdropFilter !== 'none') return true;
        if (
          (cs.translate && cs.translate !== 'none') ||
          (cs.rotate && cs.rotate !== 'none') ||
          (cs.scale && cs.scale !== 'none')
        ) {
          return true;
        }
        if (cs.contain && /\b(paint|layout|strict|content)\b/.test(cs.contain)) return true;
        if (
          cs.willChange &&
          /\b(transform|perspective|filter|backdrop-filter|contain)\b/.test(cs.willChange)
        ) {
          return true;
        }
        return false;
      };

      for (const el of nodes) {
        if (el.closest('[inert], [aria-hidden="true"]')) continue;
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          parseFloat(style.opacity || '1') <= 0.01 ||
          style.pointerEvents === 'none'
        ) {
          continue;
        }

        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;

        // Intersect with viewport and only true clipping ancestors in the CSS
        // containing-block chain so `position: fixed` (or descendants of fixed
        // overlays) are NEVER falsely clipped by non-containing-block overflow parents.
        let visLeft = Math.max(0, r.left);
        let visTop = Math.max(0, r.top);
        let visRight = Math.min(window.innerWidth, r.right);
        let visBottom = Math.min(window.innerHeight, r.bottom);

        let cur: HTMLElement | null = el;
        let curStyle = style;
        let hiddenByOpacityAncestor = false;

        while (cur && cur !== document.documentElement) {
          const pos = curStyle.position;
          let next: HTMLElement | null = cur.parentElement;

          if (pos === 'fixed') {
            while (next && next !== document.documentElement) {
              const ns = window.getComputedStyle(next);
              if (parseFloat(ns.opacity || '1') <= 0.01) {
                hiddenByOpacityAncestor = true;
                break;
              }
              if (establishesFixedContainingBlock(ns)) break;
              next = next.parentElement;
            }
            if (hiddenByOpacityAncestor || !next || next === document.documentElement) break;
          } else if (pos === 'absolute') {
            while (next && next !== document.documentElement) {
              const ns = window.getComputedStyle(next);
              if (parseFloat(ns.opacity || '1') <= 0.01) {
                hiddenByOpacityAncestor = true;
                break;
              }
              if (ns.position !== 'static' || establishesFixedContainingBlock(ns)) break;
              next = next.parentElement;
            }
            if (hiddenByOpacityAncestor || !next || next === document.documentElement) break;
          }

          if (!next || next === document.documentElement) break;
          const ps = window.getComputedStyle(next);
          if (parseFloat(ps.opacity || '1') <= 0.01) {
            hiddenByOpacityAncestor = true;
            break;
          }
          const clipsX = ps.overflowX !== 'visible';
          const clipsY = ps.overflowY !== 'visible';
          if (clipsX || clipsY) {
            const pr = next.getBoundingClientRect();
            if (clipsX) {
              visLeft = Math.max(visLeft, pr.left);
              visRight = Math.min(visRight, pr.right);
            }
            if (clipsY) {
              visTop = Math.max(visTop, pr.top);
              visBottom = Math.min(visBottom, pr.bottom);
            }
          }
          cur = next;
          curStyle = ps;
        }

        if (hiddenByOpacityAncestor) continue;

        const visW = visRight - visLeft;
        const visH = visBottom - visTop;
        if (visW < 2 || visH < 2) continue;

        const overlaps =
          creaseAxis === 'vertical'
            ? visLeft < max && visRight > min
            : visTop < max && visBottom > min;

        if (overlaps) {
          hits.push({
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute('role'),
            text: (el.innerText || el.textContent || '').trim().slice(0, 60),
            ariaLabel: el.getAttribute('aria-label'),
            rect: {
              left: Math.round(visLeft * 10) / 10,
              top: Math.round(visTop * 10) / 10,
              right: Math.round(visRight * 10) / 10,
              bottom: Math.round(visBottom * 10) / 10,
              width: Math.round(visW * 10) / 10,
              height: Math.round(visH * 10) / 10,
            },
          });
        }
      }
      return hits;
    },
    { creaseAxis: axis, min: minCoord, max: maxCoord },
  );

  expect(
    violations,
    `Interactive controls straddled ${axis} crease [${minCoord}, ${maxCoord}]${contextLabel ? ` in ${contextLabel}` : ''}: ${JSON.stringify(violations)}`,
  ).toEqual([]);
}

export async function expectSinglePaneDialog(
  page: Page,
  hingeX = 475.5,
  tolerance = 2.5,
): Promise<void> {
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box, 'Dialog must have a measurable bounding box').not.toBeNull();
  const vp = page.viewportSize();
  expect(vp, 'Viewport size must be defined').not.toBeNull();

  const left = box!.x;
  const right = box!.x + box!.width;
  const top = box!.y;
  const bottom = box!.y + box!.height;

  expect(left, 'Dialog left edge inside viewport').toBeGreaterThanOrEqual(-1);
  expect(top, 'Dialog top edge inside viewport').toBeGreaterThanOrEqual(-1);
  expect(right, 'Dialog right edge inside viewport').toBeLessThanOrEqual(vp!.width + 1);
  expect(bottom, 'Dialog bottom edge inside viewport').toBeLessThanOrEqual(vp!.height + 1);

  const entirelyLeftPane = right <= hingeX + tolerance;
  const entirelyRightPane = left >= hingeX - tolerance;
  expect(
    entirelyLeftPane || entirelyRightPane,
    `Dialog [${left.toFixed(1)}, ${right.toFixed(1)}] straddles vertical hinge x=${hingeX}`,
  ).toBe(true);
}

/**
 * Deterministically flushes `count` browser `requestAnimationFrame` ticks
 * (default 2) so React commits and layout/paint settle before negative
 * `toBeHidden()` assertions — with zero arbitrary sleep timers.
 */
export async function flushAnimationFrames(page: Page, count = 2): Promise<void> {
  const frames = Math.max(1, Math.floor(count));
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let remaining = n;
        const tick = () => {
          remaining -= 1;
          if (remaining <= 0) {
            resolve();
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    frames,
  );
}

/**
 * Performs a real Chromium stylus (`pointerType: 'pen'`) drag across `canvas`
 * via CDP `Input.dispatchMouseEvent` (`mousePressed`, multi-step `mouseMoved`,
 * `mouseReleased`) so Blink assigns an active `pointerId` and
 * `Element.setPointerCapture()` succeeds without `NotFoundError`.
 * Always detaches the CDP session in `finally`.
 */
export async function dragCanvasWithPen(
  page: Page,
  canvas: Locator,
  dx: number,
  dy: number,
  steps = 6,
): Promise<void> {
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  expect(box, 'Target canvas must have a measurable bounding box before pen drag').not.toBeNull();

  const startX = box!.x + box!.width / 2;
  const startY = box!.y + box!.height / 2;
  const moveSteps = Math.max(1, Math.floor(steps));

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: startX,
      y: startY,
      button: 'left',
      buttons: 1,
      clickCount: 1,
      force: 0.5,
      pointerType: 'pen',
    });

    for (let step = 1; step <= moveSteps; step += 1) {
      const ratio = step / moveSteps;
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: startX + dx * ratio,
        y: startY + dy * ratio,
        button: 'left',
        buttons: 1,
        force: 0.5,
        pointerType: 'pen',
      });
    }

    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: startX + dx,
      y: startY + dy,
      button: 'left',
      buttons: 0,
      clickCount: 1,
      force: 0,
      pointerType: 'pen',
    });
  } finally {
    await cdp.detach();
  }

  await flushAnimationFrames(page, 2);
}

export async function flushMapCanvasFrames(page: Page): Promise<Locator> {
  const canvas = page.locator('canvas.resource-map-canvas');
  await expect(canvas).toBeVisible();
  await flushAnimationFrames(page, 2);
  await expect(canvas).toHaveAttribute('data-pending-tiles', '0');
  await expect(canvas).toHaveAttribute('data-active-loads', '0');
  await expect(canvas).toHaveAttribute('data-failed-tiles', '0');
  await expect(canvas).toHaveAttribute('data-tile-state', 'ready');
  return canvas;
}

// ---------------------------------------------------------------------------
// Opaque-Box Navigation & UI Controls (Posture-Aware, Bilingual)
// ---------------------------------------------------------------------------

const NAV_LABELS: Record<NavigationTarget, RegExp> = {
  home: /^(新对话|New conversation)$/,
  library: /^(尘世文卷|Teyvat Archive)$/,
  museum: /^(万象集录|Compendium)$/,
  characters: /^(群星图鉴|Character Archive)$/,
  map: /^(提瓦特舆图|Teyvat Atlas)$/,
  settings: /^(设置|Settings)$/,
  account: /^(账户与点数|Account & credits)$/,
  support: /^(支持虚空终端|Support the project)$/,
};

/**
 * Navigates across views/dialogs using whichever shell chrome is active in the
 * current posture (mobile Menu drawer, collapsed 76px/56px rail, or full sidebar).
 * Remember: Library has NO /library URL path; always navigate via 'library' target.
 */
export async function navigateModule(page: Page, target: NavigationTarget): Promise<void> {
  const label = NAV_LABELS[target];
  const desktopNav = page.locator('#desktop-navigation');
  const directBtn = desktopNav.getByRole('button', { name: label }).first();

  if (await directBtn.isVisible().catch(() => false)) {
    await directBtn.click();
    return;
  }

  const menuBtn = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menuBtn.isVisible().catch(() => false)) {
    await menuBtn.click();
    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: label }).click();
    // Wait for 200ms Radix drawer exit animation to fully unmount background inert state.
    await expect(drawer).toHaveCount(0);
    return;
  }

  // Fallback for compact-landscape rail or visible top-level button
  const fallbackBtn = page.getByRole('button', { name: label }).first();
  await expect(fallbackBtn).toBeVisible();
  await fallbackBtn.click();
}

export async function openSettings(page: Page): Promise<Locator> {
  await navigateModule(page, 'settings');
  const dialog = page.getByRole('dialog', { name: /^(设置|Settings)$/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function closeSettings(page: Page, dialog?: Locator): Promise<void> {
  const target = dialog ?? page.getByRole('dialog', { name: /^(设置|Settings)$/ });
  await target.getByRole('button', { name: /^(关闭|Close)$/ }).click();
  await expect(target).toHaveCount(0);
}

export async function configureByokKey(
  page: Page,
  apiKey = 'pwa-duo-fixture-key',
): Promise<void> {
  const dialog = await openSettings(page);
  await dialog.getByLabel(/模型 API Key|Model API key/i).fill(apiKey);
  await closeSettings(page, dialog);
}

export async function chooseSelect(
  page: Page,
  label: string | RegExp,
  option: string | RegExp,
  root?: Locator,
): Promise<void> {
  const scope = root ?? page;
  const combobox =
    typeof label === 'string'
      ? scope.getByRole('combobox', { name: label, exact: true })
      : scope.getByRole('combobox', { name: label });
  await combobox.click();
  const opt =
    typeof option === 'string'
      ? page.getByRole('option', { name: option, exact: true })
      : page.getByRole('option', { name: option });
  await opt.click();
}

export async function setThemeViaSettings(page: Page, target: 'light' | 'dark'): Promise<void> {
  const dialog = await openSettings(page);
  await chooseSelect(
    page,
    /^(外观|Appearance)$/,
    target === 'dark' ? /^(深色|Dark)$/ : /^(浅色|Light)$/,
    dialog,
  );
  await closeSettings(page, dialog);
  await expect(page.locator('html')).toHaveAttribute('data-theme', target);
}

export async function setLocaleViaSettings(page: Page, target: 'zh-CN' | 'en'): Promise<void> {
  const dialog = await openSettings(page);
  await chooseSelect(
    page,
    /^(界面语言|Interface language)$/,
    target === 'en' ? /^English$/ : /^简体中文$/,
    dialog,
  );
  await closeSettings(page, dialog);
  await expect(page.locator('html')).toHaveAttribute('lang', target);
}

const POSTURE_GROUP_LABEL_RE =
  /设备形态|屏幕形态|显示形态|形态适配|形态|布局形态|posture|duo/i;

const POSTURE_OPTION_REGEX: Record<PosturePreferenceTarget, RegExp> = {
  auto: /自动|跟随设备|auto/i,
  compact: /单手|紧凑|外屏|compact|outer/i,
  'inner-portrait': /竖卷|内屏竖|展开竖屏|inner.?portrait/i,
  book: /双卷|典籍|书本|对照|book/i,
  tabletop: /书案|悬停|桌面|tabletop|flex/i,
};

/**
 * Selects a posture in the user-facing Posture Switcher, supporting Radix
 * Select (`combobox` + `option`), `radiogroup`, `role="group"` + `button[aria-pressed]`,
 * and `[data-posture-option]` controls in Settings or a quick control bar.
 */
export async function selectPostureInUi(
  page: Page,
  target: PosturePreferenceTarget,
): Promise<void> {
  const optionRe = POSTURE_OPTION_REGEX[target];
  let openedSettings = false;
  let container: Locator | Page = page;

  const existingSettings = page.getByRole('dialog', { name: /^(设置|Settings)$/ });
  const trySelectIn = async (scope: Locator | Page): Promise<boolean> => {
    const combo = scope.getByRole('combobox', { name: POSTURE_GROUP_LABEL_RE });
    if ((await combo.count()) > 0 && (await combo.first().isVisible().catch(() => false))) {
      await combo.first().click();
      await page.getByRole('option', { name: optionRe }).first().click();
      return true;
    }

    const radioGroup = scope.getByRole('radiogroup', { name: POSTURE_GROUP_LABEL_RE });
    if ((await radioGroup.count()) > 0 && (await radioGroup.first().isVisible().catch(() => false))) {
      const radio = radioGroup.first().getByRole('radio', { name: optionRe }).first();
      if ((await radio.count()) > 0) {
        await radio.click();
        return true;
      }
      const btn = radioGroup.first().getByRole('button', { name: optionRe }).first();
      if ((await btn.count()) > 0) {
        await btn.click();
        return true;
      }
    }

    const buttonGroup = scope.getByRole('group', { name: POSTURE_GROUP_LABEL_RE });
    if (
      (await buttonGroup.count()) > 0 &&
      (await buttonGroup.first().isVisible().catch(() => false))
    ) {
      const pressedBtn = buttonGroup
        .first()
        .getByRole('button', { name: optionRe })
        .and(buttonGroup.first().locator('button[aria-pressed]'))
        .first();
      if ((await pressedBtn.count()) > 0 && (await pressedBtn.isVisible().catch(() => false))) {
        await pressedBtn.click();
        return true;
      }
      const groupBtn = buttonGroup.first().getByRole('button', { name: optionRe }).first();
      if ((await groupBtn.count()) > 0 && (await groupBtn.isVisible().catch(() => false))) {
        await groupBtn.click();
        return true;
      }
    }

    const directDataBtn = scope.locator(`[data-posture-option="${target}"]`).first();
    if ((await directDataBtn.count()) > 0 && (await directDataBtn.isVisible().catch(() => false))) {
      await directDataBtn.click();
      return true;
    }

    return false;
  };

  if (await existingSettings.isVisible().catch(() => false)) {
    container = existingSettings;
  } else {
    if (await trySelectIn(page)) return;
    container = await openSettings(page);
    openedSettings = true;
  }

  const ok = await trySelectIn(container);
  if (!ok && !openedSettings) {
    container = await openSettings(page);
    openedSettings = true;
    const retried = await trySelectIn(container);
    expect(retried, `Posture switcher control for "${target}" must exist in UI`).toBe(true);
  } else {
    expect(ok, `Posture switcher control for "${target}" must exist in UI`).toBe(true);
  }

  if (openedSettings) {
    await closeSettings(page, container as Locator);
  }
}

/**
 * Clicks an `.inline-citation` already strictly inside `.chat-scroll`'s
 * visible, unobscured viewport (closest to vertical center, passing
 * `elementFromPoint`) so Playwright's click never triggers `scrollIntoViewIfNeeded()`
 * and snaps a paused reading `scrollTop` back to `0`.
 * Falls back to `details.citations` only when zero `.inline-citation` exist in DOM.
 */
export async function clickVisibleInlineCitation(page: Page): Promise<void> {
  const inlineCites = page.locator('.inline-citation');
  const count = await inlineCites.count();
  if (count === 0) {
    const summary = page.locator('details.citations summary').first();
    await expect(summary).toBeVisible();
    await summary.click();
    const trigger = page.locator('[data-source-trigger]').first();
    await expect(trigger).toBeVisible();
    await trigger.click();
    return;
  }

  let visibleIndex = -1;
  await expect
    .poll(
      async () => {
        visibleIndex = await page.evaluate(() => {
          const nodes = Array.from(document.querySelectorAll<HTMLElement>('.inline-citation'));
          if (nodes.length === 0) return -1;

          const scrollEl = document.querySelector<HTMLElement>('.chat-scroll');
          const bottomEl = document.querySelector<HTMLElement>('.chat-bottom');
          const compactHeader = document.querySelector<HTMLElement>(
            '.conversation-header[data-compact="true"]',
          );

          let clipLeft = 0;
          let clipTop = 0;
          let clipRight = window.innerWidth;
          let clipBottom = window.innerHeight;

          if (scrollEl) {
            const sr = scrollEl.getBoundingClientRect();
            clipLeft = Math.max(clipLeft, sr.left);
            clipTop = Math.max(clipTop, sr.top);
            clipRight = Math.min(clipRight, sr.right);
            clipBottom = Math.min(clipBottom, sr.bottom);
          }

          if (compactHeader) {
            const hr = compactHeader.getBoundingClientRect();
            if (hr.height > 0 && hr.bottom > clipTop && hr.top < clipBottom) {
              clipTop = Math.max(clipTop, hr.bottom);
            }
          }

          if (bottomEl) {
            const br = bottomEl.getBoundingClientRect();
            if (br.height > 0 && br.top < clipBottom && br.bottom > clipTop) {
              clipBottom = Math.min(clipBottom, br.top);
            }
          }

          const midY = (clipTop + clipBottom) / 2;
          let bestIdx = -1;
          let bestDist = Number.POSITIVE_INFINITY;

          for (let i = 0; i < nodes.length; i += 1) {
            const el = nodes[i]!;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            if (
              r.top >= clipTop + 4 &&
              r.bottom <= clipBottom - 4 &&
              r.left >= clipLeft + 2 &&
              r.right <= clipRight - 2
            ) {
              const cx = r.left + r.width / 2;
              const cy = r.top + r.height / 2;
              const hit = document.elementFromPoint(cx, cy);
              if (hit && (hit === el || el.contains(hit))) {
                const dist = Math.abs(cy - midY);
                if (dist < bestDist) {
                  bestDist = dist;
                  bestIdx = i;
                }
              }
            }
          }
          return bestIdx;
        });
        return visibleIndex;
      },
      { message: 'Expected a visible, unobscured .inline-citation inside .chat-scroll viewport' },
    )
    .toBeGreaterThanOrEqual(0);

  await inlineCites.nth(visibleIndex).click();
}

// Resilient bilingual locators for M3 PWA surfaces
export function findOfflineBanner(page: Page): Locator {
  return page
    .locator('[role="status"], [role="alert"], [aria-live], [data-offline-banner]')
    .filter({ hasText: /当前离线|已离线|离线模式|网络已断开|网络连接已断开|offline/i })
    .first();
}

export function findUpdateActionButton(page: Page, root?: Locator): Locator {
  const scope = root ?? page;
  return scope
    .getByRole('button', {
      name: /立即更新|更新应用|刷新更新|刷新以更新|应用更新|reload to update|update now|apply update|refresh to update/i,
    })
    .first();
}

export function findInstallActionButton(page: Page): Locator {
  return page
    .getByRole('button', {
      name: /安装应用|安装到主屏幕|安装虚空终端|立即安装|install app|install pwa|install now/i,
    })
    .first();
}

export function findIosA2hsTrigger(page: Page, root?: Locator): Locator {
  const scope = root ?? page;
  return scope
    .getByRole('button', {
      name: /添加到主屏幕|主屏幕安装|安装指南|如何安装|iOS 安装|add to home screen|install guide|how to install/i,
    })
    .first();
}

export function findClearCacheButton(dialog: Locator): Locator {
  return dialog
    .getByRole('button', {
      name: /清除离线缓存|清理离线缓存|清除缓存|clear offline cache|clear cache/i,
    })
    .first();
}

export function findCheckUpdateButton(dialog: Locator): Locator {
  return dialog
    .getByRole('button', {
      name: /检查更新|check for updates|check updates/i,
    })
    .first();
}

// ---------------------------------------------------------------------------
// IndexedDB Conversation Seeding & Inspection
// ---------------------------------------------------------------------------

export interface SeededConversationMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: typeof FIXTURE_SOURCES;
}

export interface SeededConversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: SeededConversationMessage[];
}

export function buildLongConversation(
  id = 'duo-long-history',
  title = '须弥典籍长对话记录',
): SeededConversation {
  return {
    id,
    title,
    updatedAt: Date.now(),
    messages: [
      { role: 'user', content: '请系统梳理须弥城与世界树的典籍脉络。' },
      { role: 'assistant', content: LONG_CHAT_SECTIONS, sources: FIXTURE_SOURCES },
    ],
  };
}

export async function seedConversationInIdb(
  page: Page,
  dbName: string,
  conv: SeededConversation,
): Promise<void> {
  await page.evaluate(
    async ({ name, record }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('conversations')) {
            req.result.createObjectStore('conversations', { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { name: dbName, record: conv },
  );
}

export async function listConversationIdsInIdb(page: Page, dbName: string): Promise<string[]> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('conversations')) {
          req.result.createObjectStore('conversations', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      if (!db.objectStoreNames.contains('conversations')) return [];
      return await new Promise<string[]>((resolve, reject) => {
        const tx = db.transaction('conversations', 'readonly');
        const req = tx.objectStore('conversations').getAllKeys();
        req.onsuccess = () => resolve(req.result.map((k) => String(k)));
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }, dbName);
}

// ---------------------------------------------------------------------------
// Scoped BrowserContext Factories (Always close in try/finally!)
// ---------------------------------------------------------------------------

export async function openDesktopContext(
  browser: Browser,
  baseURL: string,
  opts: Partial<BrowserContextOptions> = {},
): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: DESKTOP_VIEWPORT,
    hasTouch: false,
    isMobile: false,
    deviceScaleFactor: 1,
    serviceWorkers: 'allow',
    ...opts,
  });
}

export async function openHostedContext(
  browser: Browser,
  hostedURL: string,
  opts: Partial<BrowserContextOptions> = {},
): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: hostedURL,
    viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    serviceWorkers: 'allow',
    ...opts,
  });
}

export async function openIosDuoContext(
  browser: Browser,
  baseURL: string,
  opts: Partial<BrowserContextOptions> = {},
): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: DUO_VIEWPORTS.OUTER_PORTRAIT_SAFARI,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 3,
    userAgent: IOS_DUO_SAFARI_UA,
    serviceWorkers: 'allow',
    ...opts,
  });
}
