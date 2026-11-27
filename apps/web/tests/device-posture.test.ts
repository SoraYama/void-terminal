import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HINGE_GAP_PX,
  POSTURE_PREFERENCES,
  buildDevicePostureSnapshot,
  classifyDevicePosture,
  computeKeyboardMetrics,
  computePostureCssVars,
  computePostureDomAttributes,
  createSsrPostureSnapshot,
  isPosturePreference,
  normalizePosturePreference,
  normalizeViewportSegments,
  parseDuoPostureParam,
  resolveEffectivePreference,
  snapshotsEqual,
  type DevicePostureSnapshot,
  type DuoPostureOverride,
  type PosturePreference,
  type PostureSource,
  type ResolvedPosture,
  type ViewportSegmentRect,
} from '../src/lib/device-posture';
import {
  applyPostureToRoot,
  readPostureEnvironment,
  subscribeDevicePosture,
  useDevicePosture,
  type MediaQueryListLike,
  type PostureRuntimeEnvironment,
  type RootElementLike,
  type WindowLike,
} from '../src/lib/use-device-posture';
import {
  DEFAULT_POSTURE_MODE,
  defaults,
  effectivePostureMode,
  isPosturePreference as isPrefPosturePreference,
  preferencesForDeployment,
  readPreferences,
  safePreferences,
  sanitizePosturePreference,
  writePreferences,
} from '../src/lib/preferences';
import {
  labels,
  posturePreferenceDescription,
  posturePreferenceLabel,
  postureSourceLabel,
  resolvedPostureLabel,
} from '../src/lib/i18n';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: vi.fn((key: string) => (store.has(key) ? store.get(key)! : null)),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, String(value));
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => {
      store.clear();
    }),
  };
}

class TrackedEmitter {
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }

  listenerCount(type?: string): number {
    if (type !== undefined) {
      return this.listeners.get(type)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}

function createMockRuntime(initial?: {
  width?: number;
  height?: number;
  search?: string;
  vvHeight?: number;
  vvOffsetTop?: number;
  vvScale?: number;
  vkHeight?: number;
  maxTouchPoints?: number;
  standalone?: boolean;
  nativePosture?: 'folded' | 'continuous' | null;
  segments?: ViewportSegmentRect[];
  mediaMatches?: Record<string, boolean>;
  legacyMediaQueries?: boolean;
  useRaf?: boolean;
}) {
  const winEmitter = new TrackedEmitter();
  const vvEmitter = new TrackedEmitter();
  const postureEmitter = new TrackedEmitter();
  const vkEmitter = new TrackedEmitter();

  const mediaState = new Map<string, boolean>(Object.entries(initial?.mediaMatches ?? {}));
  const mediaTargets = new Map<
    string,
    {
      listeners: Set<() => void>;
      mql: MediaQueryListLike;
    }
  >();

  const rootAttrs = new Map<string, string>();
  const rootStyles = new Map<string, string>();
  const root: RootElementLike = {
    setAttribute: vi.fn((name: string, value: string) => {
      rootAttrs.set(name, value);
    }),
    style: {
      setProperty: vi.fn((name: string, value: string) => {
        rootStyles.set(name, value);
      }),
    },
  };

  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  const requestAnimationFrameMock = vi.fn((cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  });
  const cancelAnimationFrameMock = vi.fn((id: number) => {
    rafQueue.delete(id);
  });

  const state = {
    width: initial?.width ?? 951,
    height: initial?.height ?? 585,
    search: initial?.search ?? '',
    vvHeight: initial?.vvHeight ?? (initial?.height ?? 585),
    vvOffsetTop: initial?.vvOffsetTop ?? 0,
    vvScale: initial?.vvScale ?? 1,
    vkHeight: initial?.vkHeight ?? 0,
    maxTouchPoints: initial?.maxTouchPoints ?? 5,
    standalone: initial?.standalone ?? false,
    nativePosture: initial?.nativePosture ?? null,
    segments: initial?.segments ?? [],
  };

  const getMediaTarget = (query: string) => {
    let entry = mediaTargets.get(query);
    if (!entry) {
      const listeners = new Set<() => void>();
      const mql: MediaQueryListLike = initial?.legacyMediaQueries
        ? {
            get matches() {
              return Boolean(mediaState.get(query));
            },
            addListener: (fn: () => void) => {
              listeners.add(fn);
            },
            removeListener: (fn: () => void) => {
              listeners.delete(fn);
            },
          }
        : {
            get matches() {
              return Boolean(mediaState.get(query));
            },
            addEventListener: (_type: 'change', fn: () => void) => {
              listeners.add(fn);
            },
            removeEventListener: (_type: 'change', fn: () => void) => {
              listeners.delete(fn);
            },
          };
      entry = { listeners, mql };
      mediaTargets.set(query, entry);
    }
    return entry;
  };

  const win: WindowLike = {
    get innerWidth() {
      return state.width;
    },
    get innerHeight() {
      return state.height;
    },
    location: {
      get search() {
        return state.search;
      },
    },
    visualViewport: {
      get height() {
        return state.vvHeight;
      },
      get offsetTop() {
        return state.vvOffsetTop;
      },
      get scale() {
        return state.vvScale;
      },
      addEventListener: (type, fn) => vvEmitter.addEventListener(type, fn),
      removeEventListener: (type, fn) => vvEmitter.removeEventListener(type, fn),
    },
    viewport: {
      get segments() {
        return state.segments;
      },
    },
    matchMedia: (query: string) => getMediaTarget(query).mql,
    addEventListener: (type, fn) => winEmitter.addEventListener(type, fn),
    removeEventListener: (type, fn) => winEmitter.removeEventListener(type, fn),
    ...(initial?.useRaf !== false
      ? {
          requestAnimationFrame: requestAnimationFrameMock,
          cancelAnimationFrame: cancelAnimationFrameMock,
        }
      : {}),
  };

  const env: PostureRuntimeEnvironment = {
    window: win,
    document: { documentElement: root },
    navigator: {
      get maxTouchPoints() {
        return state.maxTouchPoints;
      },
      get standalone() {
        return state.standalone;
      },
      devicePosture: {
        get type() {
          return state.nativePosture ?? undefined;
        },
        addEventListener: (type, fn) => postureEmitter.addEventListener(type, fn),
        removeEventListener: (type, fn) => postureEmitter.removeEventListener(type, fn),
      },
      virtualKeyboard: {
        get boundingRect() {
          return { height: state.vkHeight };
        },
        addEventListener: (type, fn) => vkEmitter.addEventListener(type, fn),
        removeEventListener: (type, fn) => vkEmitter.removeEventListener(type, fn),
      },
    },
  };

  const flushRaf = () => {
    const callbacks = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of callbacks) {
      cb(16);
    }
  };

  const setMedia = (query: string, matches: boolean) => {
    mediaState.set(query, matches);
    const entry = mediaTargets.get(query);
    if (entry) {
      for (const fn of [...entry.listeners]) {
        fn();
      }
    }
  };

  const totalActiveListeners = () => {
    let mediaCount = 0;
    for (const entry of mediaTargets.values()) {
      mediaCount += entry.listeners.size;
    }
    return (
      winEmitter.listenerCount() +
      vvEmitter.listenerCount() +
      postureEmitter.listenerCount() +
      vkEmitter.listenerCount() +
      mediaCount
    );
  };

  return {
    env,
    state,
    root,
    rootAttrs,
    rootStyles,
    winEmitter,
    vvEmitter,
    postureEmitter,
    vkEmitter,
    rafQueue,
    requestAnimationFrameMock,
    cancelAnimationFrameMock,
    flushRaf,
    setMedia,
    totalActiveListeners,
  };
}

describe('Suite 1 — Complete iPhone Duo & Standard Device Tier 2 Matrix', () => {
  const cases: Array<{
    name: string;
    width: number;
    height: number;
    expectedPosture: ResolvedPosture;
    expectedSplitView: boolean;
    expectedHingeAxis: 'none' | 'vertical' | 'horizontal';
    expectedHingeOffset: number;
    expectedHingeGap: number;
  }> = [
    {
      name: 'Duo Outer Portrait Safari SVH (382x580)',
      width: 382,
      height: 580,
      expectedPosture: 'compact-portrait',
      expectedSplitView: true,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Outer Portrait Safari LVH (382x618)',
      width: 382,
      height: 618,
      expectedPosture: 'compact-portrait',
      expectedSplitView: true,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Outer Portrait Standalone PWA (466x678)',
      width: 466,
      height: 678,
      expectedPosture: 'compact-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Split View Safari SVH (385x571)',
      width: 385,
      height: 571,
      expectedPosture: 'compact-portrait',
      expectedSplitView: true,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Split View Safari LVH (385x609)',
      width: 385,
      height: 609,
      expectedPosture: 'compact-portrait',
      expectedSplitView: true,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'iPhone 13 Playwright mobile (390x844)',
      width: 390,
      height: 844,
      expectedPosture: 'compact-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'iPhone SE (375x667)',
      width: 375,
      height: 667,
      expectedPosture: 'compact-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'iPhone Pro Max (440x956)',
      width: 440,
      height: 956,
      expectedPosture: 'compact-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Outer Landscape / Tent Safari SVH (594x368)',
      width: 594,
      height: 368,
      expectedPosture: 'compact-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Outer Landscape / Tent Safari LVH (594x406)',
      width: 594,
      height: 406,
      expectedPosture: 'compact-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Outer Landscape / Tent PWA (678x466)',
      width: 678,
      height: 466,
      expectedPosture: 'compact-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Slab Phone Landscape iPhone 13 (844x390)',
      width: 844,
      height: 390,
      expectedPosture: 'compact-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Slab Phone Landscape Pro Max (932x400)',
      width: 932,
      height: 400,
      expectedPosture: 'compact-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Inner Portrait Safari SVH (669x867)',
      width: 669,
      height: 867,
      expectedPosture: 'inner-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Inner Portrait Safari LVH (669x902)',
      width: 669,
      height: 902,
      expectedPosture: 'inner-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Inner Portrait Standalone PWA (669x951)',
      width: 669,
      height: 951,
      expectedPosture: 'inner-portrait',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Duo Inner Landscape Safari SVH (951x585)',
      width: 951,
      height: 585,
      expectedPosture: 'inner-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'vertical',
      expectedHingeOffset: 475.5,
      expectedHingeGap: DEFAULT_HINGE_GAP_PX,
    },
    {
      name: 'Duo Inner Landscape Safari LVH (951x620)',
      width: 951,
      height: 620,
      expectedPosture: 'inner-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'vertical',
      expectedHingeOffset: 475.5,
      expectedHingeGap: DEFAULT_HINGE_GAP_PX,
    },
    {
      name: 'Duo Inner Landscape Standalone PWA (951x669)',
      width: 951,
      height: 669,
      expectedPosture: 'inner-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'vertical',
      expectedHingeOffset: 475.5,
      expectedHingeGap: DEFAULT_HINGE_GAP_PX,
    },
    {
      name: 'iPad Landscape (1024x768)',
      width: 1024,
      height: 768,
      expectedPosture: 'inner-landscape',
      expectedSplitView: false,
      expectedHingeAxis: 'vertical',
      expectedHingeOffset: 512,
      expectedHingeGap: DEFAULT_HINGE_GAP_PX,
    },
    {
      name: 'Desktop Playwright (1440x900)',
      width: 1440,
      height: 900,
      expectedPosture: 'desktop',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Desktop Laptop (1280x800)',
      width: 1280,
      height: 800,
      expectedPosture: 'desktop',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
    {
      name: 'Desktop Full HD (1920x1080)',
      width: 1920,
      height: 1080,
      expectedPosture: 'desktop',
      expectedSplitView: false,
      expectedHingeAxis: 'none',
      expectedHingeOffset: 0,
      expectedHingeGap: 0,
    },
  ];

  for (const tc of cases) {
    it(`classifies ${tc.name} identically with isTouch true and false`, () => {
      for (const isTouch of [true, false]) {
        const result = classifyDevicePosture({
          width: tc.width,
          height: tc.height,
          isTouch,
        });
        expect(result).toEqual({
          posture: tc.expectedPosture,
          source: 'heuristic',
          hingeAxis: tc.expectedHingeAxis,
          hingeOffset: tc.expectedHingeOffset,
          hingeGap: tc.expectedHingeGap,
          isSplitViewCandidate: tc.expectedSplitView,
        });
      }
    });
  }
});

describe('Suite 2 — Exhaustive Tier 2 Boundary, Degenerate & Zero-Hole 2D Grid Invariant', () => {
  it('classifies every critical boundary viewport cleanly without falling into unintended postures', () => {
    const expected: Array<[number, number, ResolvedPosture]> = [
      [600, 520, 'inner-portrait'],
      [700, 600, 'inner-portrait'],
      [700, 700, 'inner-portrait'],
      [510, 490, 'compact-landscape'],
      [520, 500, 'compact-portrait'],
      [800, 490, 'compact-landscape'],
      [951, 495, 'compact-landscape'],
      [1000, 520, 'desktop'],
      [1100, 550, 'desktop'],
      [820, 1180, 'inner-portrait'],
      [834, 1194, 'inner-portrait'],
      [1024, 1366, 'desktop'],
      [1440, 450, 'desktop'],
      [1280, 450, 'desktop'],
    ];

    for (const [width, height, posture] of expected) {
      expect(classifyDevicePosture({ width, height, isTouch: true }).posture).toBe(posture);
    }
  });

  it('handles degenerate and non-finite dimensions safely without NaN', () => {
    const degenerate: Array<[number, number]> = [
      [0, 0],
      [-100, 600],
      [600, -10],
      [Number.NaN, 800],
      [Number.POSITIVE_INFINITY, 500],
      [951, Number.NaN],
    ];

    for (const [width, height] of degenerate) {
      const res = classifyDevicePosture({ width, height, isTouch: false });
      expect(res).toEqual({
        posture: 'desktop',
        source: 'heuristic',
        hingeAxis: 'none',
        hingeOffset: 0,
        hingeGap: 0,
        isSplitViewCandidate: false,
      });
    }
  });

  it('proves across a dense 2D integer and fractional grid that no viewport with 0 < width < 860 ever classifies as desktop (D1)', () => {
    const widths = [
      320, 370, 382, 385, 390, 410, 466, 480, 500, 510, 520, 520.5, 521, 594, 600, 669, 678, 700,
      739, 739.1, 739.5, 739.99, 740, 740.5, 768, 800, 820, 834, 859, 859.1, 859.5, 859.99,
    ];
    const heights = [
      320, 368, 390, 400, 406, 450, 466, 480, 490, 499, 499.5, 500, 500.5, 520, 550, 580, 600,
      630, 669, 700, 739.8, 800, 859.4, 859.5, 860.1, 867, 951, 1000.5, 1180,
    ];

    for (const width of widths) {
      for (const height of heights) {
        const res = classifyDevicePosture({ width, height, isTouch: true });
        expect(res.posture).not.toBe('desktop');
        expect(Number.isFinite(res.hingeOffset)).toBe(true);
        expect(res.hingeOffset).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(res.hingeGap)).toBe(true);
        expect(res.hingeGap).toBeGreaterThanOrEqual(0);
      }
    }

    // Explicit fractional regression points around (739, 740) and (859, 860)
    expect(classifyDevicePosture({ width: 739.5, height: 600, isTouch: true }).posture).toBe(
      'inner-portrait',
    );
    expect(classifyDevicePosture({ width: 859.5, height: 1000, isTouch: true }).posture).toBe(
      'inner-portrait',
    );
    expect(classifyDevicePosture({ width: 859.5, height: 859.5, isTouch: true }).posture).toBe(
      'inner-portrait',
    );
    expect(classifyDevicePosture({ width: 859.5, height: 859.4, isTouch: true }).posture).toBe(
      'inner-landscape',
    );
    expect(classifyDevicePosture({ width: 860, height: 1000, isTouch: true }).posture).toBe(
      'desktop',
    );
  });
});

describe('Suite 3 — Tier 1 Native APIs & Segment Normalization', () => {
  it('classifies horizontal 2-segment split (sorted and reversed) without mutating input', () => {
    const left: ViewportSegmentRect = {
      left: 0,
      top: 0,
      width: 467,
      height: 669,
      right: 467,
      bottom: 669,
    };
    const right: ViewportSegmentRect = {
      left: 483,
      top: 0,
      width: 468,
      height: 669,
      right: 951,
      bottom: 669,
    };
    const reversed = [right, left];
    const res = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: reversed,
    });
    expect(reversed[0]).toBe(right);
    expect(res).toEqual({
      posture: 'book-folded',
      source: 'native',
      hingeAxis: 'vertical',
      hingeOffset: 475,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });
  });

  it('classifies vertical 2-segment split (sorted and reversed)', () => {
    const top: ViewportSegmentRect = {
      left: 0,
      top: 0,
      width: 669,
      height: 425,
      right: 669,
      bottom: 425,
    };
    const bottom: ViewportSegmentRect = {
      left: 0,
      top: 441,
      width: 669,
      height: 426,
      right: 669,
      bottom: 867,
    };
    const res = classifyDevicePosture({
      width: 669,
      height: 867,
      isTouch: true,
      segments: [bottom, top],
    });
    expect(res).toEqual({
      posture: 'tabletop-folded',
      source: 'native',
      hingeAxis: 'horizontal',
      hingeOffset: 433,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });
  });

  it('handles zero-gap touching segments and slightly overlapping segments (clamping negative gap to 0)', () => {
    const touching = classifyDevicePosture({
      width: 950,
      height: 669,
      isTouch: true,
      segments: [
        { left: 0, top: 0, width: 475, height: 669, right: 475, bottom: 669 },
        { left: 475, top: 0, width: 475, height: 669, right: 950, bottom: 669 },
      ],
    });
    expect(touching.posture).toBe('book-folded');
    expect(touching.hingeGap).toBe(0);
    expect(touching.hingeOffset).toBe(475);

    const overlapping = classifyDevicePosture({
      width: 669,
      height: 867,
      isTouch: true,
      segments: [
        { left: 0, top: 0, width: 669, height: 436, right: 669, bottom: 436 },
        { left: 0, top: 432, width: 669, height: 435, right: 669, bottom: 867 },
      ],
    });
    expect(overlapping.posture).toBe('tabletop-folded');
    expect(overlapping.source).toBe('native');
    expect(overlapping.hingeAxis).toBe('horizontal');
    expect(overlapping.hingeGap).toBe(0);
    expect(overlapping.hingeOffset).toBe(434);
  });

  it('rejects single, duplicate identical, nested, and degenerate segments and normalizes DOMRect-like lists', () => {
    const singleSeg: ViewportSegmentRect = {
      left: 0,
      top: 0,
      width: 951,
      height: 669,
      right: 951,
      bottom: 669,
    };
    expect(
      classifyDevicePosture({ width: 951, height: 669, isTouch: true, segments: [singleSeg] })
        .source,
    ).toBe('heuristic');

    expect(
      classifyDevicePosture({
        width: 951,
        height: 669,
        isTouch: true,
        segments: [singleSeg, { ...singleSeg }],
      }).source,
    ).toBe('heuristic');

    expect(
      classifyDevicePosture({
        width: 951,
        height: 669,
        isTouch: true,
        segments: [
          singleSeg,
          { left: 100, top: 100, width: 200, height: 200, right: 300, bottom: 300 },
        ],
      }).source,
    ).toBe('heuristic');

    const domRectListLike = {
      length: 4,
      0: { x: -0, y: 0, width: 460, height: 669 },
      1: { left: 480, top: 0, width: 0, height: 669 }, // degenerate width
      2: { left: Number.NaN, top: 0, width: 100, height: 100 }, // NaN
      3: { x: 480, y: 0, width: 471, height: 669 },
    };
    const normalized = normalizeViewportSegments(domRectListLike);
    expect(normalized).toHaveLength(2);
    expect(Object.is(normalized[0].left, 0)).toBe(true);
    expect(normalized[0]).toEqual({
      left: 0,
      top: 0,
      width: 460,
      height: 669,
      right: 460,
      bottom: 669,
    });
    expect(normalized[1]).toEqual({
      left: 480,
      top: 0,
      width: 471,
      height: 669,
      right: 951,
      bottom: 669,
    });
  });

  it('uses nativePosture folded without segments and falls through to Tier 2 on continuous', () => {
    const foldedWide = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      nativePosture: 'folded',
    });
    expect(foldedWide).toEqual({
      posture: 'book-folded',
      source: 'native',
      hingeAxis: 'vertical',
      hingeOffset: 475.5,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });

    const foldedTall = classifyDevicePosture({
      width: 669,
      height: 867,
      isTouch: true,
      nativePosture: 'folded',
    });
    expect(foldedTall).toEqual({
      posture: 'tabletop-folded',
      source: 'native',
      hingeAxis: 'horizontal',
      hingeOffset: 433.5,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });

    const continuousFlat = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      nativePosture: 'continuous',
    });
    expect(continuousFlat.posture).toBe('inner-landscape');
    expect(continuousFlat.source).toBe('heuristic');
  });

  it('requires exact 2-pane splits: rejects asymmetric 2x2 grids, 3-pane tri-folds, and duplicate-heavy arrays symmetrically (D4)', () => {
    const asym2x2: ViewportSegmentRect[] = [
      { left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300 },
      { left: 420, top: 0, width: 400, height: 300, right: 820, bottom: 300 },
      { left: 1, top: 320, width: 405, height: 300, right: 406, bottom: 620 },
      { left: 420, top: 320, width: 400, height: 300, right: 820, bottom: 620 },
    ];
    const gridRes = classifyDevicePosture({
      width: 820,
      height: 620,
      isTouch: true,
      segments: asym2x2,
    });
    expect(gridRes).toEqual({
      posture: 'inner-landscape',
      source: 'heuristic',
      hingeAxis: 'vertical',
      hingeOffset: 410,
      hingeGap: DEFAULT_HINGE_GAP_PX,
      isSplitViewCandidate: false,
    });

    // 3-pane tri-fold falls back cleanly without dropping the 3rd pane in CSS vars
    const triFold: ViewportSegmentRect[] = [
      { left: 0, top: 0, width: 300, height: 669, right: 300, bottom: 669 },
      { left: 316, top: 0, width: 300, height: 669, right: 616, bottom: 669 },
      { left: 632, top: 0, width: 300, height: 669, right: 932, bottom: 669 },
    ];
    const triFoldSnap = buildDevicePostureSnapshot({
      width: 932,
      height: 669,
      isTouch: true,
      isStandalone: false,
      segments: triFold,
    });
    expect(triFoldSnap.source).toBe('heuristic');
    expect(triFoldSnap.posture).toBe('inner-landscape');
    expect(triFoldSnap.hingeOffset).toBe(466);
    const triVars = computePostureCssVars(triFoldSnap);
    expect(triVars['--seg-a-size']).toBe('458px');
    expect(triVars['--seg-b-size']).toBe('458px');

    // Duplicate-heavy 3-element arrays [A, A, B] and [A, B, B] both fall back symmetrically
    const segA: ViewportSegmentRect = {
      left: 0,
      top: 0,
      width: 467,
      height: 669,
      right: 467,
      bottom: 669,
    };
    const segB: ViewportSegmentRect = {
      left: 483,
      top: 0,
      width: 468,
      height: 669,
      right: 951,
      bottom: 669,
    };
    const dupLeft = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: [segA, { ...segA }, segB],
    });
    const dupRight = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: [segA, segB, { ...segB }],
    });
    expect(dupLeft.source).toBe('heuristic');
    expect(dupRight.source).toBe('heuristic');
    expect(dupLeft).toEqual(dupRight);
  });

  it('rejects negative segment coordinates and float64 overflow without producing negative offsets or Infinity (D5)', () => {
    const negativeSegments: ViewportSegmentRect[] = [
      { left: -500, top: 0, width: 200, height: 600, right: -300, bottom: 600 },
      { left: -200, top: 0, width: 200, height: 600, right: 0, bottom: 600 },
    ];
    expect(normalizeViewportSegments(negativeSegments)).toEqual([]);
    const negRes = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: negativeSegments,
    });
    expect(negRes.source).toBe('heuristic');
    expect(negRes.hingeOffset).toBeGreaterThanOrEqual(0);

    expect(
      normalizeViewportSegments([{ left: 0, top: -10, width: 400, height: 600 }]),
    ).toEqual([]);

    // Overflow in left + width or top + height fallback is rejected cleanly
    expect(
      normalizeViewportSegments([
        { left: 1e308, top: 0, width: 1e308, height: 600 },
        { left: 0, top: 1e308, width: 600, height: 1e308 },
      ]),
    ).toEqual([]);

    // Large finite separated segments use overflow-safe midpoints (never Infinity)
    const hugeFinite = classifyDevicePosture({
      width: 1e308,
      height: 669,
      isTouch: true,
      segments: [
        { left: 1e308, top: 0, width: 1e307, height: 669, right: 1.1e308, bottom: 669 },
        { left: 1.2e308, top: 0, width: 1e307, height: 669, right: 1.3e308, bottom: 669 },
      ],
    });
    expect(hugeFinite.source).toBe('native');
    expect(hugeFinite.posture).toBe('book-folded');
    expect(Number.isFinite(hugeFinite.hingeOffset)).toBe(true);
    expect(Number.isFinite(hugeFinite.hingeGap)).toBe(true);
  });
});

describe('Suite 4 — Tier 3 Manual Override & Cross-Axis Segment Guard', () => {
  const horizSegments: ViewportSegmentRect[] = [
    { left: 0, top: 0, width: 465, height: 669, right: 465, bottom: 669 },
    { left: 486, top: 0, width: 465, height: 669, right: 951, bottom: 669 },
  ];
  const vertSegments: ViewportSegmentRect[] = [
    { left: 0, top: 0, width: 669, height: 420, right: 669, bottom: 420 },
    { left: 0, top: 444, width: 669, height: 423, right: 669, bottom: 867 },
  ];

  it('overrides both Tier 1 native folded state and Tier 2 desktop heuristics with source manual', () => {
    expect(
      classifyDevicePosture({
        width: 1440,
        height: 900,
        isTouch: false,
        preference: 'book',
      }),
    ).toEqual({
      posture: 'book-folded',
      source: 'manual',
      hingeAxis: 'vertical',
      hingeOffset: 720,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });

    expect(
      classifyDevicePosture({
        width: 1440,
        height: 900,
        isTouch: false,
        preference: 'tabletop',
      }),
    ).toEqual({
      posture: 'tabletop-folded',
      source: 'manual',
      hingeAxis: 'horizontal',
      hingeOffset: 450,
      hingeGap: 16,
      isSplitViewCandidate: false,
    });

    expect(
      classifyDevicePosture({
        width: 951,
        height: 669,
        isTouch: true,
        nativePosture: 'folded',
        segments: horizSegments,
        preference: 'inner-portrait',
      }),
    ).toEqual({
      posture: 'inner-portrait',
      source: 'manual',
      hingeAxis: 'none',
      hingeOffset: 0,
      hingeGap: 0,
      isSplitViewCandidate: false,
    });
  });

  it('resolves manual compact to compact-landscape on short landscape and compact-portrait otherwise', () => {
    expect(
      classifyDevicePosture({ width: 594, height: 368, isTouch: true, preference: 'compact' }),
    ).toMatchObject({ posture: 'compact-landscape', source: 'manual', hingeAxis: 'none' });
    expect(
      classifyDevicePosture({ width: 678, height: 466, isTouch: true, preference: 'compact' }),
    ).toMatchObject({ posture: 'compact-landscape', source: 'manual', hingeAxis: 'none' });
    expect(
      classifyDevicePosture({ width: 800, height: 490, isTouch: true, preference: 'compact' }),
    ).toMatchObject({ posture: 'compact-landscape', source: 'manual', hingeAxis: 'none' });
    expect(
      classifyDevicePosture({ width: 951, height: 585, isTouch: true, preference: 'compact' }),
    ).toMatchObject({ posture: 'compact-portrait', source: 'manual', hingeAxis: 'none' });
    expect(
      classifyDevicePosture({ width: 1440, height: 900, isTouch: false, preference: 'compact' }),
    ).toMatchObject({ posture: 'compact-portrait', source: 'manual', hingeAxis: 'none' });
  });

  it('reuses same-axis native segments in manual book/tabletop and ignores cross-axis segments', () => {
    const bookSameAxis = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: horizSegments,
      preference: 'book',
    });
    expect(bookSameAxis.hingeOffset).toBe(475.5);
    expect(bookSameAxis.hingeGap).toBe(21);

    const bookCrossAxis = classifyDevicePosture({
      width: 669,
      height: 867,
      isTouch: true,
      segments: vertSegments,
      preference: 'book',
    });
    expect(bookCrossAxis.hingeAxis).toBe('vertical');
    expect(bookCrossAxis.hingeOffset).toBe(334.5);
    expect(bookCrossAxis.hingeGap).toBe(DEFAULT_HINGE_GAP_PX);

    const tabletopSameAxis = classifyDevicePosture({
      width: 669,
      height: 867,
      isTouch: true,
      segments: vertSegments,
      preference: 'tabletop',
    });
    expect(tabletopSameAxis.hingeOffset).toBe(432);
    expect(tabletopSameAxis.hingeGap).toBe(24);

    const tabletopCrossAxis = classifyDevicePosture({
      width: 951,
      height: 669,
      isTouch: true,
      segments: horizSegments,
      preference: 'tabletop',
    });
    expect(tabletopCrossAxis.hingeAxis).toBe('horizontal');
    expect(tabletopCrossAxis.hingeOffset).toBe(334.5);
    expect(tabletopCrossAxis.hingeGap).toBe(DEFAULT_HINGE_GAP_PX);
  });
});

describe('Suite 5 — ?duoPosture= Parsing & Preference Precedence', () => {
  it('parses valid override values from query strings, paths with hashes, and URLSearchParams', () => {
    expect(parseDuoPostureParam('?duoPosture=book')).toBe('book');
    expect(parseDuoPostureParam('duoPosture=tabletop')).toBe('tabletop');
    expect(parseDuoPostureParam('?source=pwa&duoPosture= COMPACT ')).toBe('compact');
    expect(parseDuoPostureParam('/museum?duoPosture=Inner-Portrait#section')).toBe(
      'inner-portrait',
    );
    expect(parseDuoPostureParam(new URLSearchParams({ duoPosture: 'tabletop' }))).toBe(
      'tabletop',
    );
  });

  it('rejects empty, invalid, and prototype-pollution values', () => {
    const invalid = [
      null,
      undefined,
      '',
      '?',
      '?duoPosture=',
      '?duoPosture=auto',
      '?duoPosture=desktop',
      '?duoPosture=book-folded',
      '?duoPosture=__proto__',
      '?duoPosture=constructor',
      '?duoPosture=toString',
    ];
    for (const raw of invalid) {
      expect(parseDuoPostureParam(raw)).toBeNull();
    }
    expect(isPosturePreference('book')).toBe(true);
    expect(isPosturePreference('__proto__')).toBe(false);
    expect(normalizePosturePreference('invalid')).toBe('auto');
  });

  it('lets an explicit ?duoPosture= query preview override storedPreference without clobbering it', () => {
    expect(resolveEffectivePreference('auto', 'book')).toBe('book');
    expect(resolveEffectivePreference(undefined, 'tabletop')).toBe('tabletop');
    expect(resolveEffectivePreference('compact', 'book')).toBe('book');
    expect(resolveEffectivePreference('inner-portrait', 'tabletop')).toBe('tabletop');
    expect(resolveEffectivePreference('compact', null)).toBe('compact');
    expect(resolveEffectivePreference('auto', null)).toBe('auto');
  });
});

describe('Suite 6 — Virtual Keyboard Metrics, CSS Custom Properties & DOM Attributes', () => {
  it('computes open, panned, rubber-band, small URL-bar delta, pinch-zoom, and VirtualKeyboard API metrics accurately', () => {
    expect(
      computeKeyboardMetrics({
        innerHeight: 580,
        visualViewportHeight: 300,
        visualViewportOffsetTop: 0,
        visualViewportScale: 1,
      }),
    ).toEqual({ appHeight: 300, keyboardInset: 280, keyboardOpen: true });

    expect(
      computeKeyboardMetrics({
        innerHeight: 580,
        visualViewportHeight: 300,
        visualViewportOffsetTop: 40,
        visualViewportScale: 1,
      }),
    ).toEqual({ appHeight: 300, keyboardInset: 240, keyboardOpen: true });

    expect(
      computeKeyboardMetrics({
        innerHeight: 580,
        visualViewportHeight: 600,
        visualViewportOffsetTop: -20,
        visualViewportScale: 1,
      }),
    ).toEqual({ appHeight: 600, keyboardInset: 0, keyboardOpen: false });

    expect(
      computeKeyboardMetrics({
        innerHeight: 580,
        visualViewportHeight: 540,
        visualViewportOffsetTop: 0,
        visualViewportScale: 1,
      }),
    ).toEqual({ appHeight: 540, keyboardInset: 0, keyboardOpen: false });

    expect(
      computeKeyboardMetrics({
        innerHeight: 580,
        visualViewportHeight: 290,
        visualViewportOffsetTop: 0,
        visualViewportScale: 2.0,
      }),
    ).toEqual({ appHeight: 580, keyboardInset: 0, keyboardOpen: false });

    expect(
      computeKeyboardMetrics({
        innerHeight: 669,
        visualViewportHeight: 669,
        visualViewportOffsetTop: 0,
        visualViewportScale: 1,
        virtualKeyboardHeight: 260,
      }),
    ).toEqual({ appHeight: 669, keyboardInset: 260, keyboardOpen: true });
  });

  it('computes exact CSS custom properties and DOM attributes across postures and SSR fallback', () => {
    const innerLandscape = buildDevicePostureSnapshot({
      width: 951,
      height: 669,
      isTouch: true,
      isStandalone: true,
    });
    expect(computePostureCssVars(innerLandscape)).toEqual({
      '--app-height': '669px',
      '--vk-inset': '0px',
      '--duo-hinge-x': '475.5px',
      '--duo-hinge-y': '50%',
      '--duo-hinge-gap': '16px',
      '--seg-a-size': '467.5px',
      '--seg-b-size': '467.5px',
    });
    expect(computePostureDomAttributes(innerLandscape)).toEqual({
      'data-duo-posture': 'inner-landscape',
      'data-duo-source': 'heuristic',
      'data-standalone': 'true',
      'data-keyboard': 'closed',
    });

    const compactKeyboard = buildDevicePostureSnapshot({
      width: 382,
      height: 580,
      isTouch: true,
      isStandalone: false,
      keyboard: { appHeight: 300, keyboardInset: 280, keyboardOpen: true },
    });
    expect(computePostureCssVars(compactKeyboard, 300)).toEqual({
      '--app-height': '300px',
      '--vk-inset': '280px',
      '--duo-hinge-x': '50%',
      '--duo-hinge-y': '50%',
      '--duo-hinge-gap': '0px',
      '--seg-a-size': '100%',
      '--seg-b-size': '0px',
    });
    expect(computePostureDomAttributes(compactKeyboard)).toEqual({
      'data-duo-posture': 'compact-portrait',
      'data-duo-source': 'heuristic',
      'data-standalone': 'false',
      'data-keyboard': 'open',
    });

    const nativeBookAsymmetric = buildDevicePostureSnapshot({
      width: 951,
      height: 669,
      isTouch: true,
      isStandalone: false,
      segments: [
        { left: 0, top: 0, width: 460, height: 669, right: 460, bottom: 669 },
        { left: 481, top: 0, width: 470, height: 669, right: 951, bottom: 669 },
      ],
    });
    expect(computePostureCssVars(nativeBookAsymmetric)).toEqual({
      '--app-height': '669px',
      '--vk-inset': '0px',
      '--duo-hinge-x': '470.5px',
      '--duo-hinge-y': '50%',
      '--duo-hinge-gap': '21px',
      '--seg-a-size': '460px',
      '--seg-b-size': '470px',
    });

    const nativeTabletop = buildDevicePostureSnapshot({
      width: 669,
      height: 867,
      isTouch: true,
      isStandalone: false,
      segments: [
        { left: 0, top: 0, width: 669, height: 420, right: 669, bottom: 420 },
        { left: 0, top: 444, width: 669, height: 423, right: 669, bottom: 867 },
      ],
    });
    expect(computePostureCssVars(nativeTabletop)).toEqual({
      '--app-height': '867px',
      '--vk-inset': '0px',
      '--duo-hinge-x': '50%',
      '--duo-hinge-y': '432px',
      '--duo-hinge-gap': '24px',
      '--seg-a-size': '420px',
      '--seg-b-size': '423px',
    });

    const manualBookCrossAxis = buildDevicePostureSnapshot({
      width: 669,
      height: 867,
      isTouch: true,
      isStandalone: false,
      storedPreference: 'book',
      segments: [
        { left: 0, top: 0, width: 669, height: 420, right: 669, bottom: 420 },
        { left: 0, top: 444, width: 669, height: 423, right: 669, bottom: 867 },
      ],
    });
    expect(computePostureCssVars(manualBookCrossAxis)).toEqual({
      '--app-height': '867px',
      '--vk-inset': '0px',
      '--duo-hinge-x': '334.5px',
      '--duo-hinge-y': '50%',
      '--duo-hinge-gap': '16px',
      '--seg-a-size': '326.5px',
      '--seg-b-size': '326.5px',
    });

    const ssrSnapshot = createSsrPostureSnapshot();
    expect(computePostureCssVars(ssrSnapshot)['--app-height']).toBe('100dvh');
  });

  it('never emits Infinitypx, -Infinitypx, NaNpx, or -0px for extreme float64 dimensions (D5)', () => {
    for (const preference of ['book', 'tabletop'] as const) {
      const extremeSnap = buildDevicePostureSnapshot({
        width: 1e308,
        height: Number.MAX_VALUE,
        isTouch: false,
        isStandalone: false,
        storedPreference: preference,
      });
      const vars = computePostureCssVars(extremeSnap);
      for (const value of Object.values(vars)) {
        expect(value).not.toContain('Infinity');
        expect(value).not.toContain('NaN');
        expect(value).not.toBe('-0px');
      }
    }
  });
});

describe('Suite 7 — Hook Runtime Adapter, :root Sync, Event Cleanup, SSR & Static Source Guard', () => {
  it('syncs :root immediately, updates across all browser signals, coalesces rAF, and tears down zero-leak listeners', () => {
    const runtime = createMockRuntime({
      width: 382,
      height: 580,
      vvHeight: 580,
      mediaMatches: { '(pointer: coarse)': true },
    });

    const snapshots: DevicePostureSnapshot[] = [];
    let queryOverride: DuoPostureOverride | null = null;

    const unsubscribe = subscribeDevicePosture(runtime.env, {
      storedPreference: 'auto',
      getQueryOverride: () => queryOverride,
      onQueryOverrideChange: (next) => {
        queryOverride = next;
      },
      onSnapshot: (snap) => snapshots.push(snap),
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].posture).toBe('compact-portrait');
    expect(runtime.rootAttrs.get('data-duo-posture')).toBe('compact-portrait');
    expect(runtime.rootAttrs.get('data-duo-source')).toBe('heuristic');
    expect(runtime.rootStyles.get('--app-height')).toBe('580px');
    expect(runtime.totalActiveListeners()).toBeGreaterThan(0);

    // 5 rapid resize events coalesce into a single rAF callback.
    runtime.state.width = 951;
    runtime.state.height = 669;
    runtime.state.vvHeight = 669;
    for (let i = 0; i < 5; i += 1) {
      runtime.winEmitter.dispatch('resize');
    }
    expect(runtime.requestAnimationFrameMock).toHaveBeenCalledTimes(1);
    runtime.flushRaf();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1].posture).toBe('inner-landscape');
    expect(runtime.rootAttrs.get('data-duo-posture')).toBe('inner-landscape');
    expect(runtime.rootStyles.get('--duo-hinge-x')).toBe('475.5px');

    // No-op scroll event does not trigger redundant onSnapshot call.
    runtime.vvEmitter.dispatch('scroll');
    runtime.flushRaf();
    expect(snapshots).toHaveLength(2);

    // SVH/LVH URL bar transition (< 100px) updates --app-height without redundant snapshot emit.
    runtime.state.vvHeight = 620;
    runtime.vvEmitter.dispatch('resize');
    runtime.flushRaf();
    expect(snapshots).toHaveLength(2);
    expect(runtime.rootStyles.get('--app-height')).toBe('620px');

    // Native devicePosture change flips to book-folded.
    runtime.state.nativePosture = 'folded';
    runtime.postureEmitter.dispatch('change');
    runtime.flushRaf();
    expect(snapshots[snapshots.length - 1].posture).toBe('book-folded');
    expect(snapshots[snapshots.length - 1].source).toBe('native');

    // Standalone matchMedia change flips data-standalone to true.
    runtime.setMedia('(display-mode: standalone)', true);
    runtime.flushRaf();
    expect(runtime.rootAttrs.get('data-standalone')).toBe('true');

    // VirtualKeyboard geometrychange opens keyboard.
    runtime.state.vkHeight = 260;
    runtime.vkEmitter.dispatch('geometrychange');
    runtime.flushRaf();
    expect(runtime.rootAttrs.get('data-keyboard')).toBe('open');
    expect(runtime.rootStyles.get('--vk-inset')).toBe('260px');

    // popstate with ?duoPosture=tabletop updates latched override cleanly.
    runtime.state.search = '?duoPosture=tabletop';
    runtime.winEmitter.dispatch('popstate');
    runtime.flushRaf();
    expect(queryOverride).toBe('tabletop');
    expect(snapshots[snapshots.length - 1].posture).toBe('tabletop-folded');
    expect(snapshots[snapshots.length - 1].source).toBe('manual');

    // popstate back to '/' (no ?duoPosture=) clears queryOverride and restores underlying Tier 1/2 posture (B1/D3).
    runtime.state.search = '';
    runtime.winEmitter.dispatch('popstate');
    runtime.flushRaf();
    expect(queryOverride).toBeNull();
    expect(snapshots[snapshots.length - 1].posture).toBe('book-folded');
    expect(snapshots[snapshots.length - 1].source).toBe('native');

    // popstate to explicit ?duoPosture=book followed by ?duoPosture=auto clears queryOverride (B1/D3).
    runtime.state.search = '?duoPosture=book';
    runtime.winEmitter.dispatch('popstate');
    runtime.flushRaf();
    expect(queryOverride).toBe('book');
    expect(snapshots[snapshots.length - 1].source).toBe('manual');

    runtime.state.search = '?duoPosture=auto';
    runtime.winEmitter.dispatch('popstate');
    runtime.flushRaf();
    expect(queryOverride).toBeNull();
    expect(snapshots[snapshots.length - 1].source).toBe('native');

    // Schedule a rAF then immediately unsubscribe: must cancelAnimationFrame and never fire after dispose.
    runtime.state.width = 1440;
    runtime.state.height = 900;
    runtime.winEmitter.dispatch('resize');
    expect(runtime.rafQueue.size).toBe(1);
    const countBeforeUnsub = snapshots.length;

    unsubscribe();
    expect(runtime.cancelAnimationFrameMock).toHaveBeenCalledTimes(1);
    expect(runtime.rafQueue.size).toBe(0);
    expect(runtime.totalActiveListeners()).toBe(0);
    runtime.flushRaf();
    expect(snapshots).toHaveLength(countBeforeUnsub);
  });

  it('never wedges rafId when requestAnimationFrame executes synchronously (D2)', () => {
    const runtime = createMockRuntime({
      width: 382,
      height: 580,
      vvHeight: 580,
      useRaf: false,
    });
    let nextHandle = 0;
    const cancelSpy = vi.fn();
    const syncWin: WindowLike = Object.create(runtime.env.window, {
      requestAnimationFrame: {
        value: (cb: FrameRequestCallback) => {
          cb(16);
          return ++nextHandle;
        },
      },
      cancelAnimationFrame: {
        value: cancelSpy,
      },
    });
    const syncEnv: PostureRuntimeEnvironment = {
      ...runtime.env,
      window: syncWin,
    };

    const snapshots: DevicePostureSnapshot[] = [];
    const unsubscribe = subscribeDevicePosture(syncEnv, {
      storedPreference: 'auto',
      getQueryOverride: () => null,
      onSnapshot: (snap) => snapshots.push(snap),
    });

    expect(snapshots[0].posture).toBe('compact-portrait');

    // First resize runs synchronously through rAF
    runtime.state.width = 951;
    runtime.state.height = 669;
    runtime.state.vvHeight = 669;
    runtime.winEmitter.dispatch('resize');
    expect(snapshots[snapshots.length - 1].posture).toBe('inner-landscape');

    // Second and third resizes MUST NOT be wedged or dropped
    runtime.state.width = 1440;
    runtime.state.height = 900;
    runtime.state.vvHeight = 900;
    runtime.winEmitter.dispatch('resize');
    expect(snapshots[snapshots.length - 1].posture).toBe('desktop');

    runtime.state.width = 669;
    runtime.state.height = 867;
    runtime.state.vvHeight = 867;
    runtime.winEmitter.dispatch('resize');
    expect(snapshots[snapshots.length - 1].posture).toBe('inner-portrait');

    unsubscribe();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(runtime.totalActiveListeners()).toBe(0);
  });

  it('clears latched ?duoPosture= override on popstate back to / or ?duoPosture=auto restoring heuristic desktop (B1/D3)', () => {
    const runtime = createMockRuntime({
      width: 1440,
      height: 900,
      vvHeight: 900,
      search: '',
      useRaf: false,
    });
    let queryOverride: DuoPostureOverride | null = null;
    const snapshots: DevicePostureSnapshot[] = [];

    const unsubscribe = subscribeDevicePosture(runtime.env, {
      storedPreference: 'auto',
      getQueryOverride: () => queryOverride,
      onQueryOverrideChange: (next) => {
        queryOverride = next;
      },
      onSnapshot: (snap) => snapshots.push(snap),
    });

    expect(snapshots[snapshots.length - 1].posture).toBe('desktop');
    expect(snapshots[snapshots.length - 1].source).toBe('heuristic');

    runtime.state.search = '?duoPosture=book';
    runtime.winEmitter.dispatch('popstate');
    expect(queryOverride).toBe('book');
    expect(snapshots[snapshots.length - 1].posture).toBe('book-folded');
    expect(snapshots[snapshots.length - 1].source).toBe('manual');

    // Back to '/'
    runtime.state.search = '';
    runtime.winEmitter.dispatch('popstate');
    expect(queryOverride).toBeNull();
    expect(snapshots[snapshots.length - 1].posture).toBe('desktop');
    expect(snapshots[snapshots.length - 1].source).toBe('heuristic');

    // Navigate to ?duoPosture=tabletop then ?duoPosture=auto
    runtime.state.search = '?duoPosture=tabletop';
    runtime.winEmitter.dispatch('popstate');
    expect(queryOverride).toBe('tabletop');
    expect(snapshots[snapshots.length - 1].posture).toBe('tabletop-folded');

    runtime.state.search = '?duoPosture=auto';
    runtime.winEmitter.dispatch('popstate');
    expect(queryOverride).toBeNull();
    expect(snapshots[snapshots.length - 1].posture).toBe('desktop');
    expect(snapshots[snapshots.length - 1].source).toBe('heuristic');

    unsubscribe();
  });

  it('supports legacy Safari matchMedia addListener/removeListener, CSS media segment fallback, and rejects simultaneous 2x2 media queries (D4)', () => {
    const runtime = createMockRuntime({
      width: 951,
      height: 669,
      legacyMediaQueries: true,
      useRaf: false,
      mediaMatches: { '(horizontal-viewport-segments: 2)': true },
    });

    const snapshots: DevicePostureSnapshot[] = [];
    const unsubscribe = subscribeDevicePosture(runtime.env, {
      storedPreference: 'auto',
      getQueryOverride: () => null,
      onSnapshot: (s) => snapshots.push(s),
    });

    expect(snapshots[0].posture).toBe('book-folded');
    expect(snapshots[0].source).toBe('native');
    expect(snapshots[0].segments).toHaveLength(2);

    // When BOTH horizontal and vertical 2-segment media queries match (2x2 grid), do NOT fabricate a 2-pane split
    runtime.setMedia('(vertical-viewport-segments: 2)', true);
    expect(snapshots[snapshots.length - 1].posture).toBe('inner-landscape');
    expect(snapshots[snapshots.length - 1].source).toBe('heuristic');
    expect(snapshots[snapshots.length - 1].segments).toHaveLength(0);

    // Turning off horizontal leaves only vertical -> tabletop-folded
    runtime.setMedia('(horizontal-viewport-segments: 2)', false);
    expect(snapshots[snapshots.length - 1].posture).toBe('tabletop-folded');
    expect(snapshots[snapshots.length - 1].source).toBe('native');
    expect(snapshots[snapshots.length - 1].segments).toHaveLength(2);

    unsubscribe();
    expect(runtime.totalActiveListeners()).toBe(0);
  });

  it('keeps ?duoPosture= strictly read-only without mutating localStorage', () => {
    const storage = createStorageMock();
    vi.stubGlobal('localStorage', storage);

    const runtime = createMockRuntime({
      width: 1440,
      height: 900,
      search: '?duoPosture=tabletop',
      useRaf: false,
    });

    const autoResult = readPostureEnvironment(
      runtime.env,
      'auto',
      parseDuoPostureParam(runtime.state.search),
    );
    expect(autoResult.snapshot.posture).toBe('tabletop-folded');
    expect(autoResult.snapshot.source).toBe('manual');

    const previewResult = readPostureEnvironment(
      runtime.env,
      'compact',
      parseDuoPostureParam(runtime.state.search),
    );
    expect(previewResult.snapshot.posture).toBe('tabletop-folded');
    expect(storage.setItem).not.toHaveBeenCalled();

    const restoredResult = readPostureEnvironment(runtime.env, 'compact', null);
    expect(restoredResult.snapshot.posture).toBe('compact-portrait');

    applyPostureToRoot(runtime.root, autoResult.snapshot, autoResult.appHeight);
    expect(runtime.rootAttrs.get('data-duo-posture')).toBe('tabletop-folded');
  });

  it('renders useDevicePosture cleanly during React 19 Node SSR with deterministic neutral snapshot', () => {
    function Probe({ pref }: { pref?: PosturePreference }) {
      const snap = pref ? useDevicePosture({ preference: pref }) : useDevicePosture();
      return createElement(
        'div',
        { 'data-posture': snap.posture, 'data-source': snap.source },
        `${snap.posture}:${snap.source}:${snap.preference}`,
      );
    }

    const defaultHtml = renderToStaticMarkup(createElement(Probe));
    expect(defaultHtml).toContain('desktop:heuristic:auto');

    const bookHtml = renderToStaticMarkup(createElement(Probe, { pref: 'book' }));
    expect(bookHtml).toContain('book-folded:manual:book');
  });

  it('verifies static source guard: zero references to screen.width, screen.height, or userAgent', () => {
    const files = [
      resolve(__dirname, '../src/lib/device-posture.ts'),
      resolve(__dirname, '../src/lib/use-device-posture.ts'),
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/screen\.width/i);
      expect(source).not.toMatch(/screen\.height/i);
      expect(source).not.toMatch(/userAgent/i);
    }
  });

  it('detects structural equality and differences accurately in snapshotsEqual', () => {
    const a = buildDevicePostureSnapshot({
      width: 951,
      height: 669,
      isTouch: true,
      isStandalone: false,
      segments: [
        { left: 0, top: 0, width: 467, height: 669, right: 467, bottom: 669 },
        { left: 483, top: 0, width: 468, height: 669, right: 951, bottom: 669 },
      ],
    });
    const b = buildDevicePostureSnapshot({
      width: 951,
      height: 669,
      isTouch: true,
      isStandalone: false,
      segments: [
        { left: 0, top: 0, width: 467, height: 669, right: 467, bottom: 669 },
        { left: 483, top: 0, width: 468, height: 669, right: 951, bottom: 669 },
      ],
    });
    const c = { ...b, keyboardOpen: true };
    expect(snapshotsEqual(a, b)).toBe(true);
    expect(snapshotsEqual(a, c)).toBe(false);
  });
});

describe('Suite 8 — preferences.ts postureMode Sanitization & Persistence Round-Trip', () => {
  it('preserves all 5 valid postureMode values across safePreferences and localStorage round-trip', () => {
    const storage = createStorageMock();
    vi.stubGlobal('localStorage', storage);

    for (const mode of POSTURE_PREFERENCES) {
      expect(isPrefPosturePreference(mode)).toBe(true);
      const sanitized = safePreferences({ ...defaults, postureMode: mode });
      expect(sanitized.postureMode).toBe(mode);
      expect(effectivePostureMode(sanitized)).toBe(mode);

      writePreferences(sanitized);
      const loaded = readPreferences();
      expect(loaded.postureMode).toBe(mode);
      expect(preferencesForDeployment(loaded, 'hosted').postureMode).toBe(mode);
      expect(preferencesForDeployment(loaded, 'self-hosted').postureMode).toBe(mode);
    }
  });

  it('strips invalid or prototype-polluting postureMode values and guards non-object/array inputs', () => {
    const invalidValues: unknown[] = [
      'desktop',
      'book-folded',
      'unknown',
      '',
      123,
      true,
      null,
      {},
      [],
      '__proto__',
      'constructor',
    ];
    for (const invalid of invalidValues) {
      const result = safePreferences({ ...defaults, postureMode: invalid });
      expect(Object.prototype.hasOwnProperty.call(result, 'postureMode')).toBe(false);
      expect(effectivePostureMode(result)).toBe(DEFAULT_POSTURE_MODE);
      expect(sanitizePosturePreference(invalid)).toBe('auto');
    }

    for (const nonObj of [null, undefined, 'str', 42, true, []]) {
      expect(safePreferences(nonObj)).toEqual(defaults);
      expect(effectivePostureMode(safePreferences(nonObj))).toBe('auto');
    }
  });

  it('returns a fresh copy equal to defaults when localStorage throws or contains invalid JSON', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => '{broken-json',
      setItem: () => {},
    });
    const loaded = readPreferences();
    expect(loaded).toEqual(defaults);
    expect(loaded).not.toBe(defaults);
    loaded.theme = 'dark';
    expect(defaults.theme).toBe('light');

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
    });
    const fallback = readPreferences();
    expect(fallback).toEqual(defaults);
    expect(fallback).not.toBe(defaults);
  });
});

describe('Suite 9 — i18n.ts Bilingual Key Parity & Posture Labels', () => {
  it('maintains exact key parity and non-empty strings across zh-CN and en dictionaries', () => {
    const zhKeys = Object.keys(labels['zh-CN']).sort();
    const enKeys = Object.keys(labels.en).sort();
    expect(zhKeys).toEqual(enKeys);

    for (const key of zhKeys as Array<keyof (typeof labels)['zh-CN']>) {
      expect(typeof labels['zh-CN'][key]).toBe('string');
      expect(labels['zh-CN'][key].trim().length).toBeGreaterThan(0);
      expect(typeof labels.en[key]).toBe('string');
      expect(labels.en[key].trim().length).toBeGreaterThan(0);
    }
  });

  it('provides distinct, non-empty posture preference, source, and resolved posture labels in both locales', () => {
    expect(posturePreferenceLabel('auto', 'zh-CN')).toBe('自动适配');
    expect(posturePreferenceLabel('compact', 'zh-CN')).toBe('掌中单手');
    expect(posturePreferenceLabel('inner-portrait', 'zh-CN')).toBe('竖卷舒展');
    expect(posturePreferenceLabel('book', 'zh-CN')).toBe('展开双卷');
    expect(posturePreferenceLabel('tabletop', 'zh-CN')).toBe('书案悬停');

    for (const locale of ['zh-CN', 'en'] as const) {
      const modeLabels = POSTURE_PREFERENCES.map((m) => posturePreferenceLabel(m, locale));
      const modeDescs = POSTURE_PREFERENCES.map((m) => posturePreferenceDescription(m, locale));
      expect(new Set(modeLabels).size).toBe(POSTURE_PREFERENCES.length);
      expect(new Set(modeDescs).size).toBe(POSTURE_PREFERENCES.length);

      const sources: PostureSource[] = ['native', 'heuristic', 'manual'];
      for (const src of sources) {
        expect(postureSourceLabel(src, locale).trim().length).toBeGreaterThan(0);
      }

      const resolved: ResolvedPosture[] = [
        'compact-portrait',
        'compact-landscape',
        'inner-portrait',
        'inner-landscape',
        'book-folded',
        'tabletop-folded',
        'desktop',
      ];
      for (const posture of resolved) {
        expect(resolvedPostureLabel(posture, locale).trim().length).toBeGreaterThan(0);
      }
    }
  });
});
