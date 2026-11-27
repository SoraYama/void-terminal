export const POSTURE_PREFERENCES = [
  'auto',
  'compact',
  'inner-portrait',
  'book',
  'tabletop',
] as const;

export type PosturePreference = (typeof POSTURE_PREFERENCES)[number];
export type DuoPostureOverride = Exclude<PosturePreference, 'auto'>;

export type ResolvedPosture =
  | 'compact-portrait'
  | 'compact-landscape'
  | 'inner-portrait'
  | 'inner-landscape'
  | 'book-folded'
  | 'tabletop-folded'
  | 'desktop';

export type PostureSource = 'native' | 'heuristic' | 'manual';
export type HingeAxis = 'none' | 'vertical' | 'horizontal';
export type NativePostureType = 'folded' | 'continuous';

export const DEFAULT_HINGE_GAP_PX = 16;
export const KEYBOARD_OPEN_THRESHOLD_PX = 100;
export const PINCH_ZOOM_SCALE_THRESHOLD = 1.05;

const COMPACT_LANDSCAPE_MAX_HEIGHT_PX = 500;
const COMPACT_PORTRAIT_MAX_WIDTH_PX = 520;
const INNER_LANDSCAPE_MIN_WIDTH_PX = 740;
const INNER_LANDSCAPE_MAX_ASPECT_RATIO = 1.85;
const DUAL_PANE_MIN_WIDTH_PX = 860;
const DESKTOP_MIN_WIDTH_PX = 1180;

const POSTURE_PREFERENCE_SET: ReadonlySet<string> = new Set(POSTURE_PREFERENCES);
const DUO_POSTURE_OVERRIDE_SET: ReadonlySet<string> = new Set<DuoPostureOverride>([
  'compact',
  'inner-portrait',
  'book',
  'tabletop',
]);

export interface ViewportSegmentRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface DevicePostureSnapshot {
  posture: ResolvedPosture;
  source: PostureSource;
  preference: PosturePreference;
  width: number;
  height: number;
  isTouch: boolean;
  isStandalone: boolean;
  isSplitViewCandidate: boolean;
  keyboardInset: number;
  keyboardOpen: boolean;
  hingeAxis: HingeAxis;
  hingeOffset: number;
  hingeGap: number;
  segments: ViewportSegmentRect[];
}

export interface DevicePostureInput {
  width: number;
  height: number;
  isTouch: boolean;
  nativePosture?: NativePostureType | null;
  segments?: readonly ViewportSegmentRect[];
  preference?: PosturePreference;
}

export type ClassifiedDevicePosture = Pick<
  DevicePostureSnapshot,
  'posture' | 'source' | 'hingeAxis' | 'hingeOffset' | 'hingeGap' | 'isSplitViewCandidate'
>;

export interface KeyboardMetricsInput {
  innerHeight: number;
  visualViewportHeight?: number | null;
  visualViewportOffsetTop?: number | null;
  visualViewportScale?: number | null;
  virtualKeyboardHeight?: number | null;
}

export interface KeyboardMetrics {
  appHeight: number;
  keyboardInset: number;
  keyboardOpen: boolean;
}

export interface PostureCssVars {
  '--app-height': string;
  '--vk-inset': string;
  '--duo-hinge-x': string;
  '--duo-hinge-y': string;
  '--duo-hinge-gap': string;
  '--seg-a-size': string;
  '--seg-b-size': string;
}

export interface PostureDomAttributes {
  'data-duo-posture': ResolvedPosture;
  'data-duo-source': PostureSource;
  'data-standalone': 'true' | 'false';
  'data-keyboard': 'open' | 'closed';
}

export interface BuildDevicePostureSnapshotInput {
  width: number;
  height: number;
  isTouch: boolean;
  isStandalone: boolean;
  nativePosture?: NativePostureType | null;
  segments?: unknown;
  storedPreference?: PosturePreference;
  queryOverride?: DuoPostureOverride | null;
  keyboard?: KeyboardMetrics;
}

interface SegmentSplitAnalysis {
  axis: Exclude<HingeAxis, 'none'>;
  posture: 'book-folded' | 'tabletop-folded';
  ordered: ViewportSegmentRect[];
  hingeOffset: number;
  hingeGap: number;
}

function canonicalZero(value: number): number {
  return value === 0 ? 0 : value;
}

function sanitizePositive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return canonicalZero(value);
}

function formatPx(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded =
    Math.abs(safe) >= 1e15
      ? canonicalZero(Math.round(safe))
      : canonicalZero(Math.round(safe * 100) / 100);
  return `${Number.isFinite(rounded) ? rounded : 0}px`;
}

function safeMidpoint(a: number, b: number): number {
  return a + (b - a) / 2;
}

export function isPosturePreference(value: unknown): value is PosturePreference {
  return typeof value === 'string' && POSTURE_PREFERENCE_SET.has(value);
}

export function normalizePosturePreference(value: unknown): PosturePreference {
  return isPosturePreference(value) ? value : 'auto';
}

export function parseDuoPostureParam(
  search: string | URLSearchParams | null | undefined,
): DuoPostureOverride | null {
  let raw: string | null = null;
  if (search instanceof URLSearchParams) {
    raw = search.get('duoPosture');
  } else if (typeof search === 'string') {
    const withoutHash = search.split('#', 1)[0] ?? '';
    const qIndex = withoutHash.indexOf('?');
    const query = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : withoutHash;
    if (!query) {
      return null;
    }
    raw = new URLSearchParams(query).get('duoPosture');
  }

  if (typeof raw !== 'string') {
    return null;
  }

  const normalized = raw.trim().toLowerCase();
  if (!DUO_POSTURE_OVERRIDE_SET.has(normalized)) {
    return null;
  }

  return normalized as DuoPostureOverride;
}

export function resolveEffectivePreference(
  storedPreference?: PosturePreference,
  queryOverride?: DuoPostureOverride | null,
): PosturePreference {
  if (typeof queryOverride === 'string' && DUO_POSTURE_OVERRIDE_SET.has(queryOverride)) {
    return queryOverride;
  }
  return normalizePosturePreference(storedPreference);
}

function extractSegmentRect(candidate: unknown): ViewportSegmentRect | null {
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  const rect = candidate as Record<string, unknown>;
  const rawLeft = typeof rect.left === 'number' ? rect.left : rect.x;
  const rawTop = typeof rect.top === 'number' ? rect.top : rect.y;
  const rawWidth = rect.width;
  const rawHeight = rect.height;

  if (
    typeof rawLeft !== 'number' ||
    !Number.isFinite(rawLeft) ||
    rawLeft < 0 ||
    typeof rawTop !== 'number' ||
    !Number.isFinite(rawTop) ||
    rawTop < 0 ||
    typeof rawWidth !== 'number' ||
    !Number.isFinite(rawWidth) ||
    typeof rawHeight !== 'number' ||
    !Number.isFinite(rawHeight)
  ) {
    return null;
  }

  if (rawWidth <= 0 || rawHeight <= 0) {
    return null;
  }

  const left = canonicalZero(rawLeft);
  const top = canonicalZero(rawTop);
  const width = canonicalZero(rawWidth);
  const height = canonicalZero(rawHeight);
  const rawRight = rect.right;
  const rawBottom = rect.bottom;
  const computedRight =
    typeof rawRight === 'number' && Number.isFinite(rawRight) ? rawRight : left + width;
  const computedBottom =
    typeof rawBottom === 'number' && Number.isFinite(rawBottom) ? rawBottom : top + height;

  if (!Number.isFinite(computedRight) || !Number.isFinite(computedBottom)) {
    return null;
  }

  const right = canonicalZero(computedRight);
  const bottom = canonicalZero(computedBottom);

  if (right <= left || bottom <= top) {
    return null;
  }

  return { left, top, width, height, right, bottom };
}

export function normalizeViewportSegments(raw: unknown): ViewportSegmentRect[] {
  if (!raw || typeof raw !== 'object') {
    return [];
  }

  const items: unknown[] = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 1) {
      items.push(raw[i]);
    }
  } else {
    const maybeList = raw as { length?: unknown; [index: number]: unknown };
    if (
      typeof maybeList.length !== 'number' ||
      !Number.isInteger(maybeList.length) ||
      maybeList.length <= 0
    ) {
      return [];
    }
    const maxLen = Math.min(maybeList.length, 32);
    for (let i = 0; i < maxLen; i += 1) {
      items.push(maybeList[i]);
    }
  }

  const normalized: ViewportSegmentRect[] = [];
  for (const item of items) {
    const rect = extractSegmentRect(item);
    if (rect !== null) {
      normalized.push(rect);
    }
  }
  return normalized;
}

function analyzeSegmentSplit(
  segments: readonly ViewportSegmentRect[],
): SegmentSplitAnalysis | null {
  if (segments.length !== 2) {
    return null;
  }

  const byLeft = [...segments].sort((a, b) => a.left - b.left || a.top - b.top);
  const byTop = [...segments].sort((a, b) => a.top - b.top || a.left - b.left);

  const horizSeparated = byLeft[1].left >= byLeft[0].right;
  const vertSeparated = byTop[1].top >= byTop[0].bottom;

  const dx = Math.abs(
    safeMidpoint(byLeft[1].left, byLeft[1].right) -
      safeMidpoint(byLeft[0].left, byLeft[0].right),
  );
  const dy = Math.abs(
    safeMidpoint(byTop[1].top, byTop[1].bottom) -
      safeMidpoint(byTop[0].top, byTop[0].bottom),
  );

  const buildResult = (
    axis: Exclude<HingeAxis, 'none'>,
    posture: 'book-folded' | 'tabletop-folded',
    ordered: ViewportSegmentRect[],
    rawGap: number,
    rawOffset: number,
  ): SegmentSplitAnalysis | null => {
    const hingeGap = canonicalZero(Math.max(0, rawGap));
    const hingeOffset = canonicalZero(rawOffset);
    if (
      !Number.isFinite(hingeGap) ||
      hingeGap < 0 ||
      !Number.isFinite(hingeOffset) ||
      hingeOffset < 0
    ) {
      return null;
    }
    return { axis, posture, ordered, hingeGap, hingeOffset };
  };

  if ((horizSeparated && !vertSeparated) || (horizSeparated && vertSeparated && dx >= dy)) {
    return buildResult(
      'vertical',
      'book-folded',
      byLeft,
      byLeft[1].left - byLeft[0].right,
      safeMidpoint(byLeft[0].right, byLeft[1].left),
    );
  }

  if (vertSeparated) {
    return buildResult(
      'horizontal',
      'tabletop-folded',
      byTop,
      byTop[1].top - byTop[0].bottom,
      safeMidpoint(byTop[0].bottom, byTop[1].top),
    );
  }

  if (dx > dy && byLeft[1].left > byLeft[0].left && byLeft[1].right > byLeft[0].right) {
    return buildResult(
      'vertical',
      'book-folded',
      byLeft,
      0,
      safeMidpoint(byLeft[0].right, byLeft[1].left),
    );
  }

  if (dy > dx && byTop[1].top > byTop[0].top && byTop[1].bottom > byTop[0].bottom) {
    return buildResult(
      'horizontal',
      'tabletop-folded',
      byTop,
      0,
      safeMidpoint(byTop[0].bottom, byTop[1].top),
    );
  }

  return null;
}

export function classifyDevicePosture(input: DevicePostureInput): ClassifiedDevicePosture {
  const width = sanitizePositive(input.width);
  const height = sanitizePositive(input.height);
  const isSplitViewCandidate =
    width >= 370 && width <= 410 && height >= 550 && height <= 630;
  const preference = normalizePosturePreference(input.preference);
  const validSegments = normalizeViewportSegments(input.segments);
  const split = analyzeSegmentSplit(validSegments);

  // Tier 3: Explicit manual preference always overrides native and heuristic tiers.
  if (preference !== 'auto') {
    if (preference === 'compact') {
      const posture: ResolvedPosture =
        width > 0 && height > 0 && height < COMPACT_LANDSCAPE_MAX_HEIGHT_PX && width > height
          ? 'compact-landscape'
          : 'compact-portrait';
      return {
        posture,
        source: 'manual',
        hingeAxis: 'none',
        hingeOffset: 0,
        hingeGap: 0,
        isSplitViewCandidate,
      };
    }

    if (preference === 'inner-portrait') {
      return {
        posture: 'inner-portrait',
        source: 'manual',
        hingeAxis: 'none',
        hingeOffset: 0,
        hingeGap: 0,
        isSplitViewCandidate,
      };
    }

    if (preference === 'book') {
      const hingeOffset =
        split && split.axis === 'vertical' ? split.hingeOffset : canonicalZero(width / 2);
      const hingeGap =
        split && split.axis === 'vertical' ? split.hingeGap : DEFAULT_HINGE_GAP_PX;
      return {
        posture: 'book-folded',
        source: 'manual',
        hingeAxis: 'vertical',
        hingeOffset,
        hingeGap,
        isSplitViewCandidate,
      };
    }

    // preference === 'tabletop'
    const hingeOffset =
      split && split.axis === 'horizontal' ? split.hingeOffset : canonicalZero(height / 2);
    const hingeGap =
      split && split.axis === 'horizontal' ? split.hingeGap : DEFAULT_HINGE_GAP_PX;
    return {
      posture: 'tabletop-folded',
      source: 'manual',
      hingeAxis: 'horizontal',
      hingeOffset,
      hingeGap,
      isSplitViewCandidate,
    };
  }

  // Tier 1: Native W3C Viewport Segments & Device Posture signals.
  if (split !== null) {
    return {
      posture: split.posture,
      source: 'native',
      hingeAxis: split.axis,
      hingeOffset: split.hingeOffset,
      hingeGap: split.hingeGap,
      isSplitViewCandidate,
    };
  }

  if (input.nativePosture === 'folded') {
    if (width >= height) {
      return {
        posture: 'book-folded',
        source: 'native',
        hingeAxis: 'vertical',
        hingeOffset: canonicalZero(width / 2),
        hingeGap: DEFAULT_HINGE_GAP_PX,
        isSplitViewCandidate,
      };
    }
    return {
      posture: 'tabletop-folded',
      source: 'native',
      hingeAxis: 'horizontal',
      hingeOffset: canonicalZero(height / 2),
      hingeGap: DEFAULT_HINGE_GAP_PX,
      isSplitViewCandidate,
    };
  }

  // Tier 2: Calibrated zero-hole 2D viewport geometry heuristics.
  if (width === 0 || height === 0 || width > DESKTOP_MIN_WIDTH_PX) {
    return {
      posture: 'desktop',
      source: 'heuristic',
      hingeAxis: 'none',
      hingeOffset: 0,
      hingeGap: 0,
      isSplitViewCandidate,
    };
  }

  if (height < COMPACT_LANDSCAPE_MAX_HEIGHT_PX && width > height) {
    return {
      posture: 'compact-landscape',
      source: 'heuristic',
      hingeAxis: 'none',
      hingeOffset: 0,
      hingeGap: 0,
      isSplitViewCandidate,
    };
  }

  if (width <= COMPACT_PORTRAIT_MAX_WIDTH_PX) {
    return {
      posture: 'compact-portrait',
      source: 'heuristic',
      hingeAxis: 'none',
      hingeOffset: 0,
      hingeGap: 0,
      isSplitViewCandidate,
    };
  }

  if (
    width >= INNER_LANDSCAPE_MIN_WIDTH_PX &&
    width > height &&
    width / height <= INNER_LANDSCAPE_MAX_ASPECT_RATIO
  ) {
    return {
      posture: 'inner-landscape',
      source: 'heuristic',
      hingeAxis: 'vertical',
      hingeOffset: canonicalZero(width / 2),
      hingeGap: DEFAULT_HINGE_GAP_PX,
      isSplitViewCandidate,
    };
  }

  if (
    width < INNER_LANDSCAPE_MIN_WIDTH_PX ||
    (width < DUAL_PANE_MIN_WIDTH_PX && height >= width)
  ) {
    return {
      posture: 'inner-portrait',
      source: 'heuristic',
      hingeAxis: 'none',
      hingeOffset: 0,
      hingeGap: 0,
      isSplitViewCandidate,
    };
  }

  return {
    posture: 'desktop',
    source: 'heuristic',
    hingeAxis: 'none',
    hingeOffset: 0,
    hingeGap: 0,
    isSplitViewCandidate,
  };
}

export function computeKeyboardMetrics(input: KeyboardMetricsInput): KeyboardMetrics {
  const innerHeight = sanitizePositive(input.innerHeight);
  const vvHeight = sanitizePositive(input.visualViewportHeight);
  const vvOffsetTop =
    typeof input.visualViewportOffsetTop === 'number' &&
    Number.isFinite(input.visualViewportOffsetTop)
      ? Math.max(0, input.visualViewportOffsetTop)
      : 0;
  const scale =
    typeof input.visualViewportScale === 'number' &&
    Number.isFinite(input.visualViewportScale) &&
    input.visualViewportScale > 0
      ? input.visualViewportScale
      : 1;
  const vkApiHeight = sanitizePositive(input.virtualKeyboardHeight);

  // Ignore pinch-zoomed visualViewport contractions so zooming never mimics an open keyboard.
  if (scale > PINCH_ZOOM_SCALE_THRESHOLD) {
    return {
      appHeight: canonicalZero(Math.round(innerHeight)),
      keyboardInset: 0,
      keyboardOpen: false,
    };
  }

  const effectiveAppHeight = canonicalZero(
    vvHeight > 0 ? Math.round(vvHeight) : Math.round(innerHeight),
  );
  const vvInset =
    innerHeight > 0 && vvHeight > 0
      ? Math.max(0, Math.round(innerHeight - vvHeight - vvOffsetTop))
      : 0;
  const rawInset = Math.max(vvInset, Math.round(vkApiHeight));
  const keyboardOpen = rawInset >= KEYBOARD_OPEN_THRESHOLD_PX;
  const keyboardInset = keyboardOpen ? canonicalZero(rawInset) : 0;

  return {
    appHeight: effectiveAppHeight,
    keyboardInset,
    keyboardOpen,
  };
}

export function computePostureCssVars(
  snapshot: DevicePostureSnapshot,
  appHeightOverride?: number,
): PostureCssVars {
  const safeHeight = sanitizePositive(snapshot.height);
  const safeWidth = sanitizePositive(snapshot.width);
  const safeVkInset = Math.max(
    0,
    Math.round(Number.isFinite(snapshot.keyboardInset) ? snapshot.keyboardInset : 0),
  );

  let appHeightVar: string;
  if (
    typeof appHeightOverride === 'number' &&
    Number.isFinite(appHeightOverride) &&
    appHeightOverride > 0
  ) {
    appHeightVar = formatPx(Math.round(appHeightOverride));
  } else if (safeHeight > 0) {
    appHeightVar = formatPx(Math.max(0, Math.round(safeHeight - safeVkInset)));
  } else {
    appHeightVar = '100dvh';
  }

  const hingeOffsetValid =
    Number.isFinite(snapshot.hingeOffset) && snapshot.hingeOffset > 0;
  const safeHingeGap = Math.max(
    0,
    Number.isFinite(snapshot.hingeGap) ? snapshot.hingeGap : 0,
  );

  const duoHingeX =
    snapshot.hingeAxis === 'vertical' && hingeOffsetValid
      ? formatPx(snapshot.hingeOffset)
      : '50%';
  const duoHingeY =
    snapshot.hingeAxis === 'horizontal' && hingeOffsetValid
      ? formatPx(snapshot.hingeOffset)
      : '50%';
  const duoHingeGap = snapshot.hingeAxis !== 'none' ? formatPx(safeHingeGap) : '0px';

  const split = analyzeSegmentSplit(normalizeViewportSegments(snapshot.segments));
  let segASize: string;
  let segBSize: string;

  if (snapshot.hingeAxis === 'vertical') {
    if (split && split.axis === 'vertical') {
      segASize = formatPx(split.ordered[0].width);
      segBSize = formatPx(split.ordered[1].width);
    } else if (safeWidth > 0) {
      const offset = hingeOffsetValid ? snapshot.hingeOffset : safeWidth / 2;
      segASize = formatPx(Math.max(0, offset - safeHingeGap / 2));
      segBSize = formatPx(Math.max(0, safeWidth - offset - safeHingeGap / 2));
    } else {
      segASize = '50%';
      segBSize = '50%';
    }
  } else if (snapshot.hingeAxis === 'horizontal') {
    if (split && split.axis === 'horizontal') {
      segASize = formatPx(split.ordered[0].height);
      segBSize = formatPx(split.ordered[1].height);
    } else if (safeHeight > 0) {
      const offset = hingeOffsetValid ? snapshot.hingeOffset : safeHeight / 2;
      segASize = formatPx(Math.max(0, offset - safeHingeGap / 2));
      segBSize = formatPx(Math.max(0, safeHeight - offset - safeHingeGap / 2));
    } else {
      segASize = '50%';
      segBSize = '50%';
    }
  } else {
    segASize = '100%';
    segBSize = '0px';
  }

  return {
    '--app-height': appHeightVar,
    '--vk-inset': formatPx(safeVkInset),
    '--duo-hinge-x': duoHingeX,
    '--duo-hinge-y': duoHingeY,
    '--duo-hinge-gap': duoHingeGap,
    '--seg-a-size': segASize,
    '--seg-b-size': segBSize,
  };
}

export function computePostureDomAttributes(
  snapshot: DevicePostureSnapshot,
): PostureDomAttributes {
  return {
    'data-duo-posture': snapshot.posture,
    'data-duo-source': snapshot.source,
    'data-standalone': snapshot.isStandalone ? 'true' : 'false',
    'data-keyboard': snapshot.keyboardOpen ? 'open' : 'closed',
  };
}

export function createSsrPostureSnapshot(
  preference?: PosturePreference,
): DevicePostureSnapshot {
  const normalizedPref = normalizePosturePreference(preference);
  const classified = classifyDevicePosture({
    width: 0,
    height: 0,
    isTouch: false,
    preference: normalizedPref,
  });

  return {
    ...classified,
    preference: normalizedPref,
    width: 0,
    height: 0,
    isTouch: false,
    isStandalone: false,
    keyboardInset: 0,
    keyboardOpen: false,
    segments: [],
  };
}

export function buildDevicePostureSnapshot(
  input: BuildDevicePostureSnapshotInput,
): DevicePostureSnapshot {
  const width = sanitizePositive(input.width);
  const height = sanitizePositive(input.height);
  const validSegments = normalizeViewportSegments(input.segments);
  const split = analyzeSegmentSplit(validSegments);
  const effectivePreference = resolveEffectivePreference(
    input.storedPreference,
    input.queryOverride,
  );
  const classified = classifyDevicePosture({
    width,
    height,
    isTouch: Boolean(input.isTouch),
    nativePosture: input.nativePosture ?? null,
    segments: validSegments,
    preference: effectivePreference,
  });

  const keyboardInset = sanitizePositive(input.keyboard?.keyboardInset);
  const keyboardOpen = Boolean(input.keyboard?.keyboardOpen);
  const canonicalSegments =
    split && split.axis === classified.hingeAxis ? split.ordered : validSegments;

  return {
    posture: classified.posture,
    source: classified.source,
    preference: effectivePreference,
    width,
    height,
    isTouch: Boolean(input.isTouch),
    isStandalone: Boolean(input.isStandalone),
    isSplitViewCandidate: classified.isSplitViewCandidate,
    keyboardInset,
    keyboardOpen,
    hingeAxis: classified.hingeAxis,
    hingeOffset: classified.hingeOffset,
    hingeGap: classified.hingeGap,
    segments: canonicalSegments,
  };
}

export function snapshotsEqual(
  a: DevicePostureSnapshot,
  b: DevicePostureSnapshot,
): boolean {
  if (a === b) {
    return true;
  }
  if (
    a.posture !== b.posture ||
    a.source !== b.source ||
    a.preference !== b.preference ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.isTouch !== b.isTouch ||
    a.isStandalone !== b.isStandalone ||
    a.isSplitViewCandidate !== b.isSplitViewCandidate ||
    a.keyboardInset !== b.keyboardInset ||
    a.keyboardOpen !== b.keyboardOpen ||
    a.hingeAxis !== b.hingeAxis ||
    a.hingeOffset !== b.hingeOffset ||
    a.hingeGap !== b.hingeGap ||
    a.segments.length !== b.segments.length
  ) {
    return false;
  }
  for (let i = 0; i < a.segments.length; i += 1) {
    const segA = a.segments[i];
    const segB = b.segments[i];
    if (
      segA.left !== segB.left ||
      segA.top !== segB.top ||
      segA.width !== segB.width ||
      segA.height !== segB.height ||
      segA.right !== segB.right ||
      segA.bottom !== segB.bottom
    ) {
      return false;
    }
  }
  return true;
}
