'use client';

import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_HINGE_GAP_PX,
  buildDevicePostureSnapshot,
  computeKeyboardMetrics,
  computePostureCssVars,
  computePostureDomAttributes,
  createSsrPostureSnapshot,
  normalizePosturePreference,
  normalizeViewportSegments,
  parseDuoPostureParam,
  snapshotsEqual,
  type DevicePostureSnapshot,
  type DuoPostureOverride,
  type NativePostureType,
  type PosturePreference,
  type ViewportSegmentRect,
} from './device-posture';

export interface RootElementLike {
  readonly clientWidth?: number;
  readonly clientHeight?: number;
  setAttribute(name: string, value: string): void;
  style: {
    setProperty(name: string, value: string): void;
  };
}

export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
}

export interface VisualViewportLike {
  readonly width?: number;
  readonly height?: number;
  readonly offsetTop?: number;
  readonly scale?: number;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface NativeDevicePostureLike {
  readonly type?: string;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface NativeViewportLike {
  readonly segments?: unknown;
}

export interface VirtualKeyboardLike {
  readonly boundingRect?: {
    readonly height?: number;
  } | null;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface WindowLike {
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly location?: { readonly search?: string } | null;
  readonly visualViewport?: VisualViewportLike | null;
  readonly viewport?: NativeViewportLike | null;
  matchMedia?: (query: string) => MediaQueryListLike | null | undefined;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener?: (
    type: string,
    listener: () => void,
    options?: boolean | EventListenerOptions,
  ) => void;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
}

export interface DocumentLike {
  readonly documentElement?: RootElementLike | null;
}

export interface NavigatorLike {
  readonly maxTouchPoints?: number;
  readonly standalone?: boolean;
  readonly devicePosture?: NativeDevicePostureLike | null;
  readonly virtualKeyboard?: VirtualKeyboardLike | null;
}

export interface PostureRuntimeEnvironment {
  window: WindowLike;
  document?: DocumentLike | null;
  navigator?: NavigatorLike | null;
}

export interface UseDevicePostureOptions {
  preference?: PosturePreference;
  syncRoot?: boolean;
}

export interface SubscribeDevicePostureOptions {
  storedPreference: PosturePreference;
  getQueryOverride: () => DuoPostureOverride | null;
  onQueryOverrideChange?: (next: DuoPostureOverride | null) => void;
  syncRoot?: boolean;
  onSnapshot: (snapshot: DevicePostureSnapshot) => void;
}

const OBSERVED_MEDIA_QUERIES = [
  '(pointer: coarse)',
  '(any-pointer: coarse)',
  '(display-mode: standalone)',
  '(display-mode: window-controls-overlay)',
  '(device-posture: folded)',
  '(horizontal-viewport-segments: 2)',
  '(vertical-viewport-segments: 2)',
] as const;

function safeQueryMedia(
  win: WindowLike | null | undefined,
  query: string,
): MediaQueryListLike | null {
  if (!win || typeof win.matchMedia !== 'function') {
    return null;
  }
  try {
    return win.matchMedia(query) ?? null;
  } catch {
    return null;
  }
}

function safeMatchesMedia(win: WindowLike | null | undefined, query: string): boolean {
  const mql = safeQueryMedia(win, query);
  return Boolean(mql?.matches);
}

function readDimension(primary: unknown, fallback: unknown): number {
  if (typeof primary === 'number' && Number.isFinite(primary) && primary > 0) {
    return primary;
  }
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return fallback;
  }
  return 0;
}

function synthesizeCssSegments(
  axis: 'horizontal-split' | 'vertical-split',
  width: number,
  height: number,
): ViewportSegmentRect[] {
  if (width <= 0 || height <= 0) {
    return [];
  }
  if (axis === 'horizontal-split') {
    const gap = Math.min(DEFAULT_HINGE_GAP_PX, Math.max(0, width - 2));
    const leftWidth = Math.max(1, (width - gap) / 2);
    const rightLeft = leftWidth + gap;
    const rightWidth = Math.max(1, width - rightLeft);
    return [
      { left: 0, top: 0, width: leftWidth, height, right: leftWidth, bottom: height },
      {
        left: rightLeft,
        top: 0,
        width: rightWidth,
        height,
        right: rightLeft + rightWidth,
        bottom: height,
      },
    ];
  }
  const gap = Math.min(DEFAULT_HINGE_GAP_PX, Math.max(0, height - 2));
  const topHeight = Math.max(1, (height - gap) / 2);
  const bottomTop = topHeight + gap;
  const bottomHeight = Math.max(1, height - bottomTop);
  return [
    { left: 0, top: 0, width, height: topHeight, right: width, bottom: topHeight },
    {
      left: 0,
      top: bottomTop,
      width,
      height: bottomHeight,
      right: width,
      bottom: bottomTop + bottomHeight,
    },
  ];
}

export function applyPostureToRoot(
  root: RootElementLike | null | undefined,
  snapshot: DevicePostureSnapshot,
  appHeightOverride?: number,
): void {
  if (!root) {
    return;
  }

  const attrs = computePostureDomAttributes(snapshot);
  for (const [name, value] of Object.entries(attrs)) {
    root.setAttribute(name, value);
  }

  const vars = computePostureCssVars(snapshot, appHeightOverride);
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }
}

export function readPostureEnvironment(
  env: PostureRuntimeEnvironment,
  storedPreference: PosturePreference,
  queryOverride: DuoPostureOverride | null,
): { snapshot: DevicePostureSnapshot; appHeight: number } {
  const win = env.window;
  const doc = env.document ?? null;
  const nav = env.navigator ?? null;
  const root = doc?.documentElement ?? null;

  const width = readDimension(win.innerWidth, root?.clientWidth);
  const height = readDimension(win.innerHeight, root?.clientHeight);

  const vv = win.visualViewport ?? null;
  const keyboard = computeKeyboardMetrics({
    innerHeight: height,
    visualViewportHeight: vv?.height,
    visualViewportOffsetTop: vv?.offsetTop,
    visualViewportScale: vv?.scale,
    virtualKeyboardHeight: nav?.virtualKeyboard?.boundingRect?.height,
  });

  const maxTouchPoints =
    typeof nav?.maxTouchPoints === 'number' && Number.isFinite(nav.maxTouchPoints)
      ? nav.maxTouchPoints
      : 0;
  const isTouch =
    safeMatchesMedia(win, '(pointer: coarse)') ||
    safeMatchesMedia(win, '(any-pointer: coarse)') ||
    maxTouchPoints > 0;

  const isStandalone =
    safeMatchesMedia(win, '(display-mode: standalone)') ||
    safeMatchesMedia(win, '(display-mode: window-controls-overlay)') ||
    nav?.standalone === true;

  let segments = normalizeViewportSegments(win.viewport?.segments);
  if (segments.length < 2 && width > 0 && height > 0) {
    const hasHorizontalSplit = safeMatchesMedia(win, '(horizontal-viewport-segments: 2)');
    const hasVerticalSplit = safeMatchesMedia(win, '(vertical-viewport-segments: 2)');
    if (hasHorizontalSplit !== hasVerticalSplit) {
      segments = synthesizeCssSegments(
        hasHorizontalSplit ? 'horizontal-split' : 'vertical-split',
        width,
        height,
      );
    }
  }

  let nativePosture: NativePostureType | null = null;
  const rawNativeType = nav?.devicePosture?.type;
  if (rawNativeType === 'folded' || rawNativeType === 'continuous') {
    nativePosture = rawNativeType;
  } else if (safeMatchesMedia(win, '(device-posture: folded)')) {
    nativePosture = 'folded';
  } else if (safeMatchesMedia(win, '(device-posture: continuous)')) {
    nativePosture = 'continuous';
  }

  const snapshot = buildDevicePostureSnapshot({
    width,
    height,
    isTouch,
    isStandalone,
    nativePosture,
    segments,
    storedPreference,
    queryOverride,
    keyboard,
  });

  return { snapshot, appHeight: keyboard.appHeight };
}

export function subscribeDevicePosture(
  env: PostureRuntimeEnvironment,
  options: SubscribeDevicePostureOptions,
): () => void {
  const win = env.window;
  const doc = env.document ?? null;
  const nav = env.navigator ?? null;
  const syncRoot = options.syncRoot !== false;
  const cleanups: Array<() => void> = [];

  let disposed = false;
  let rafId: number | null = null;
  let hasMeasured = false;
  let lastSnapshot: DevicePostureSnapshot | null = null;
  let lastAppHeight: number | null = null;

  const measure = () => {
    if (disposed) {
      return;
    }
    const { snapshot, appHeight } = readPostureEnvironment(
      env,
      options.storedPreference,
      options.getQueryOverride(),
    );
    const snapshotChanged = !hasMeasured || !lastSnapshot || !snapshotsEqual(lastSnapshot, snapshot);
    const appHeightChanged = !hasMeasured || lastAppHeight !== appHeight;
    hasMeasured = true;
    lastSnapshot = snapshot;
    lastAppHeight = appHeight;

    if (syncRoot && (snapshotChanged || appHeightChanged)) {
      applyPostureToRoot(doc?.documentElement ?? null, snapshot, appHeight);
    }
    if (snapshotChanged) {
      options.onSnapshot(snapshot);
    }
  };

  const scheduleMeasure = () => {
    if (disposed) {
      return;
    }
    if (
      typeof win.requestAnimationFrame === 'function' &&
      typeof win.cancelAnimationFrame === 'function'
    ) {
      if (rafId !== null) {
        return;
      }
      let completed = false;
      const id = win.requestAnimationFrame(() => {
        completed = true;
        rafId = null;
        if (!disposed) {
          measure();
        }
      });
      if (!completed && !disposed) {
        rafId = id;
      }
      return;
    }
    measure();
  };

  const onPopState = () => {
    if (disposed) {
      return;
    }
    const nextParam = parseDuoPostureParam(win.location?.search ?? '');
    options.onQueryOverrideChange?.(nextParam);
    scheduleMeasure();
  };

  // Synchronous initial measurement and :root sync on mount / preference change.
  measure();

  if (typeof win.addEventListener === 'function') {
    const passiveOptions: AddEventListenerOptions = { passive: true };
    win.addEventListener('resize', scheduleMeasure, passiveOptions);
    cleanups.push(() => win.removeEventListener?.('resize', scheduleMeasure, passiveOptions));

    win.addEventListener('orientationchange', scheduleMeasure, passiveOptions);
    cleanups.push(() =>
      win.removeEventListener?.('orientationchange', scheduleMeasure, passiveOptions),
    );

    win.addEventListener('popstate', onPopState);
    cleanups.push(() => win.removeEventListener?.('popstate', onPopState));
  }

  const vv = win.visualViewport ?? null;
  if (vv && typeof vv.addEventListener === 'function') {
    vv.addEventListener('resize', scheduleMeasure);
    cleanups.push(() => vv.removeEventListener?.('resize', scheduleMeasure));

    vv.addEventListener('scroll', scheduleMeasure);
    cleanups.push(() => vv.removeEventListener?.('scroll', scheduleMeasure));
  }

  const devicePosture = nav?.devicePosture ?? null;
  if (devicePosture && typeof devicePosture.addEventListener === 'function') {
    devicePosture.addEventListener('change', scheduleMeasure);
    cleanups.push(() => devicePosture.removeEventListener?.('change', scheduleMeasure));
  }

  const virtualKeyboard = nav?.virtualKeyboard ?? null;
  if (virtualKeyboard && typeof virtualKeyboard.addEventListener === 'function') {
    virtualKeyboard.addEventListener('geometrychange', scheduleMeasure);
    cleanups.push(() => virtualKeyboard.removeEventListener?.('geometrychange', scheduleMeasure));
  }

  for (const query of OBSERVED_MEDIA_QUERIES) {
    const mql = safeQueryMedia(win, query);
    if (!mql) {
      continue;
    }
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', scheduleMeasure);
      cleanups.push(() => mql.removeEventListener?.('change', scheduleMeasure));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(scheduleMeasure);
      cleanups.push(() => mql.removeListener?.(scheduleMeasure));
    }
  }

  return () => {
    disposed = true;
    if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const cleanup of cleanups) {
      cleanup();
    }
    cleanups.length = 0;
  };
}

function parseHookOptions(
  preferenceOrOptions?: PosturePreference | UseDevicePostureOptions,
): { preference: PosturePreference; syncRoot: boolean } {
  if (typeof preferenceOrOptions === 'string') {
    return {
      preference: normalizePosturePreference(preferenceOrOptions),
      syncRoot: true,
    };
  }
  return {
    preference: normalizePosturePreference(preferenceOrOptions?.preference),
    syncRoot: preferenceOrOptions?.syncRoot !== false,
  };
}

export function useDevicePosture(
  preferenceOrOptions?: PosturePreference | UseDevicePostureOptions,
): DevicePostureSnapshot {
  const { preference, syncRoot } = parseHookOptions(preferenceOrOptions);

  const [snapshot, setSnapshot] = useState<DevicePostureSnapshot>(() =>
    createSsrPostureSnapshot(preference),
  );
  const queryOverrideRef = useRef<DuoPostureOverride | null | undefined>(undefined);
  const prevPreferenceRef = useRef<PosturePreference>(preference);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    if (queryOverrideRef.current === undefined) {
      queryOverrideRef.current = parseDuoPostureParam(window.location?.search ?? '');
    }

    // Explicitly resetting stored preference from a manual mode back to 'auto' clears any session ?duoPosture= override.
    if (prevPreferenceRef.current !== 'auto' && preference === 'auto') {
      queryOverrideRef.current = null;
    }
    prevPreferenceRef.current = preference;

    const env: PostureRuntimeEnvironment = {
      window: window as unknown as WindowLike,
      document: typeof document !== 'undefined' ? (document as unknown as DocumentLike) : null,
      navigator: typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorLike) : null,
    };

    return subscribeDevicePosture(env, {
      storedPreference: preference,
      getQueryOverride: () => queryOverrideRef.current ?? null,
      onQueryOverrideChange: (next) => {
        queryOverrideRef.current = next;
      },
      syncRoot,
      onSnapshot: (next) => {
        setSnapshot((prev) => (snapshotsEqual(prev, next) ? prev : next));
      },
    });
  }, [preference, syncRoot]);

  return snapshot;
}
