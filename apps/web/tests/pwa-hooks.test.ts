import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_PWA_RUNTIME_SNAPSHOT,
  clearAppCaches,
  computeUpdateReloadGuard,
  createInitialReloadGuardState,
  createPwaController,
  detectInstallPlatform,
  isInstallDismissedTimestamp,
  isStandaloneDisplay,
  usePwa,
  type BeforeInstallPromptEvent,
  type CacheStorageLike,
  type PwaMediaQueryListLike,
  type PwaRegistrationLike,
  type PwaRuntimeEnv,
  type PwaRuntimeSnapshot,
  type PwaServiceWorkerContainerLike,
  type PwaServiceWorkerLike,
  type PwaWindowLike,
} from '../src/lib/use-pwa';
import { SW_CACHE_PREFIX, SW_SCRIPT_URL, type SwClientMessage } from '../src/lib/pwa-routing';
import {
  defaults,
  effectivePwaInstallDismissedAt,
  preferencesForDeployment,
  readPreferences,
  safePreferences,
  sanitizeDismissedAt,
  writePreferences,
} from '../src/lib/preferences';
import { labels, pwaCacheClearedMessage } from '../src/lib/i18n';
import {
  PublicResponseCache,
  createArchiveSession,
  mapCardKey,
} from '../src/lib/archive-session';
import type { MapCatalog } from '../src/lib/map-workspace';
import type { MapCard } from '../src/lib/map-cards';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

class CountingEventTarget extends EventTarget {
  private readonly tracked = new Map<string, Set<EventListenerOrEventListenerObject>>();

  override addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, callback, options);
    if (!callback) return;
    let set = this.tracked.get(type);
    if (!set) {
      set = new Set();
      this.tracked.set(type, set);
    }
    set.add(callback);
  }

  override removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, callback, options);
    if (!callback) return;
    this.tracked.get(type)?.delete(callback);
  }

  activeListenerCount(type?: string): number {
    if (type !== undefined) {
      return this.tracked.get(type)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.tracked.values()) {
      total += set.size;
    }
    return total;
  }
}

class MockServiceWorker extends CountingEventTarget implements PwaServiceWorkerLike {
  state: string;
  readonly messages: SwClientMessage[] = [];
  postMessageImpl?: (message: SwClientMessage) => void;

  constructor(initialState = 'installing') {
    super();
    this.state = initialState;
  }

  postMessage(message: SwClientMessage): void {
    if (this.postMessageImpl) {
      this.postMessageImpl(message);
      return;
    }
    this.messages.push(message);
  }

  transitionTo(nextState: string): void {
    this.state = nextState;
    this.dispatchEvent(new Event('statechange'));
  }
}

class MockRegistration extends CountingEventTarget implements PwaRegistrationLike {
  installing: MockServiceWorker | null = null;
  waiting: MockServiceWorker | null = null;
  active: MockServiceWorker | null = null;
  updateMock = vi.fn<() => Promise<PwaRegistrationLike | void>>(async () => this);

  update(): Promise<PwaRegistrationLike | void> {
    return this.updateMock();
  }
}

class MockServiceWorkerContainer
  extends CountingEventTarget
  implements PwaServiceWorkerContainerLike
{
  controller: MockServiceWorker | null = null;
  registerMock: ReturnType<
    typeof vi.fn<(scriptURL: string, options?: RegistrationOptions) => Promise<PwaRegistrationLike>>
  >;

  constructor(defaultReg: MockRegistration) {
    super();
    this.registerMock = vi.fn(async () => defaultReg);
  }

  register(
    scriptURL: string,
    options?: RegistrationOptions,
  ): Promise<PwaRegistrationLike> {
    return this.registerMock(scriptURL, options);
  }
}

function createMockPwaEnv(options?: {
  onLine?: boolean;
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  navigatorStandalone?: boolean;
  standaloneMatches?: boolean;
  wcoMatches?: boolean;
  legacyMediaQueries?: boolean;
  missingMatchMedia?: boolean;
  nullMatchMedia?: boolean;
  isSecureContext?: boolean;
  initialController?: MockServiceWorker | null;
  cachesApi?: CacheStorageLike | null;
}) {
  const winTarget = new CountingEventTarget();
  const registration = new MockRegistration();
  const swContainer = new MockServiceWorkerContainer(registration);
  swContainer.controller = options?.initialController ?? null;

  const standaloneListeners = new Set<() => void>();
  const wcoListeners = new Set<() => void>();
  let standaloneMatches = Boolean(options?.standaloneMatches);
  let wcoMatches = Boolean(options?.wcoMatches);

  const makeMql = (
    getMatches: () => boolean,
    listeners: Set<() => void>,
  ): PwaMediaQueryListLike =>
    options?.legacyMediaQueries
      ? {
          get matches() {
            return getMatches();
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
            return getMatches();
          },
          addEventListener: (_type: 'change', fn: () => void) => {
            listeners.add(fn);
          },
          removeEventListener: (_type: 'change', fn: () => void) => {
            listeners.delete(fn);
          },
        };

  const standaloneMql = makeMql(() => standaloneMatches, standaloneListeners);
  const wcoMql = makeMql(() => wcoMatches, wcoListeners);

  const win: PwaWindowLike = {
    isSecureContext: options?.isSecureContext ?? true,
    matchMedia: options?.missingMatchMedia
      ? undefined
      : (query: string) => {
          if (options?.nullMatchMedia) return undefined;
          if (query === '(display-mode: standalone)') return standaloneMql;
          if (query === '(display-mode: window-controls-overlay)') return wcoMql;
          return undefined;
        },
    addEventListener: (type, listener) => winTarget.addEventListener(type, listener),
    removeEventListener: (type, listener) => winTarget.removeEventListener(type, listener),
  };

  const env: PwaRuntimeEnv = {
    window: win,
    navigator: {
      onLine: options?.onLine,
      userAgent: options?.userAgent ?? 'Mozilla/5.0 Chrome/135.0.0.0 Safari/537.36',
      platform: options?.platform ?? 'Linux x86_64',
      maxTouchPoints: options?.maxTouchPoints ?? 0,
      standalone: options?.navigatorStandalone,
      serviceWorker: swContainer,
    },
    caches: options?.cachesApi ?? null,
  };

  const setStandaloneMatch = (next: boolean) => {
    standaloneMatches = next;
    for (const fn of [...standaloneListeners]) fn();
  };

  const setStandaloneMatchSilent = (next: boolean) => {
    standaloneMatches = next;
  };

  const setWcoMatch = (next: boolean) => {
    wcoMatches = next;
    for (const fn of [...wcoListeners]) fn();
  };

  return {
    env,
    winTarget,
    swContainer,
    registration,
    standaloneListeners,
    wcoListeners,
    setStandaloneMatch,
    setStandaloneMatchSilent,
    setWcoMatch,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function createInstallPromptEvent(
  outcome: 'accepted' | 'dismissed' = 'accepted',
  options?: { rejectPrompt?: boolean; rejectChoice?: boolean },
): BeforeInstallPromptEvent & { preventDefaultMock: ReturnType<typeof vi.fn>; promptMock: ReturnType<typeof vi.fn> } {
  const event = new Event('beforeinstallprompt') as BeforeInstallPromptEvent & {
    preventDefaultMock: ReturnType<typeof vi.fn>;
    promptMock: ReturnType<typeof vi.fn>;
  };
  const preventDefaultMock = vi.fn();
  const promptMock = vi.fn(async () => {
    if (options?.rejectPrompt) {
      throw new Error('prompt failed');
    }
  });
  Object.defineProperty(event, 'preventDefault', { value: preventDefaultMock });
  Object.defineProperty(event, 'preventDefaultMock', { value: preventDefaultMock });
  Object.defineProperty(event, 'prompt', { value: promptMock });
  Object.defineProperty(event, 'promptMock', { value: promptMock });
  Object.defineProperty(event, 'userChoice', {
    get: () =>
      options?.rejectChoice
        ? Promise.reject(new Error('choice rejected'))
        : Promise.resolve({ outcome, platform: 'web' }),
  });
  return event;
}

describe('Suite 1 — detectInstallPlatform & isStandaloneDisplay Matrix', () => {
  it('prioritizes standalone display-mode and navigator.standalone over all other signals', () => {
    expect(isStandaloneDisplay({ isStandaloneDisplayMode: true })).toBe(true);
    expect(isStandaloneDisplay({ navigatorStandalone: true })).toBe(true);
    expect(isStandaloneDisplay({})).toBe(false);

    expect(
      detectInstallPlatform({
        isStandaloneDisplayMode: true,
        hasBeforeInstallPrompt: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
      }),
    ).toBe('standalone');

    expect(
      detectInstallPlatform({
        navigatorStandalone: true,
        hasBeforeInstallPrompt: false,
      }),
    ).toBe('standalone');
  });

  it('returns chromium when beforeinstallprompt is available outside standalone', () => {
    expect(
      detectInstallPlatform({
        hasBeforeInstallPrompt: true,
        userAgent:
          'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36',
      }),
    ).toBe('chromium');
  });

  it('detects iPhone Duo frozen iPhone OS 18_7 Safari, classic iOS Safari, and Duo/iPadOS desktop-mode Safari', () => {
    // iPhone Duo Safari 27.1 frozen UA
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('ios-safari');

    // Classic iPhone, iPad, iPod Touch
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      }),
    ).toBe('ios-safari');
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      }),
    ).toBe('ios-safari');
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
      }),
    ).toBe('ios-safari');

    // iPhone Duo unfolded / iPadOS Desktop Website mode
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      }),
    ).toBe('ios-safari');
  });

  it('excludes macOS desktop Safari, non-Safari iOS browsers, WKWebView, and other browsers', () => {
    // macOS Desktop Safari
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
      }),
    ).toBe('unsupported');
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 1,
      }),
    ).toBe('unsupported');

    // Non-Safari iOS browsers containing Safari/ token (including MQQBrowser & __weibo__, C2-4)
    const nonSafariIosUAs = [
      'CriOS/135.0.0.0 Mobile/15E148 Safari/604.1',
      'FxiOS/135.0 Mobile/15E148 Safari/605.1.15',
      'EdgiOS/135.0.0.0 Mobile/15E148 Safari/605.1.15',
      'OPiOS/16.0.0 Mobile/15E148 Safari/605.1.15',
      'OPT/5.0.0 Mobile/15E148 Safari/605.1.15',
      'YaBrowser/25.1.0 Mobile/15E148 Safari/605.1.15',
      'GSA/340.0 Mobile/15E148 Safari/604.1',
      'DuckDuckGo/7 Mobile/15E148 Safari/605.1.15',
      'MicroMessenger/8.0.50 Mobile/15E148 Safari/604.1',
      'Weibo/14.0 Mobile/15E148 Safari/604.1',
      'Mobile/15E148 iPhone15,2__weibo__14.2.0__iphone__os18.7 Safari/604.1',
      'Version/18.0 MQQBrowser/14.5.1 Mobile/15E148 Safari/604.1',
      'QQ/9.0.0 Mobile/15E148 Safari/604.1',
      'FBAN/FBIOS Mobile/15E148 Safari/604.1',
      'FBAV/450.0 Mobile/15E148 Safari/604.1',
      'Instagram 350.0 Mobile/15E148 Safari/604.1',
      'Line/14.0 Mobile/15E148 Safari/604.1',
    ];
    for (const suffix of nonSafariIosUAs) {
      expect(
        detectInstallPlatform({
          userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${suffix}`,
          platform: 'iPhone',
          maxTouchPoints: 5,
        }),
      ).toBe('unsupported');
    }

    // iOS WKWebView (no Safari/ token)
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        platform: 'iPhone',
        maxTouchPoints: 5,
      }),
    ).toBe('unsupported');

    // Android Chrome / Desktop Chrome / Desktop Firefox without prompt & empty SSR env
    expect(
      detectInstallPlatform({
        userAgent:
          'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36',
      }),
    ).toBe('unsupported');
    expect(
      detectInstallPlatform({
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0',
      }),
    ).toBe('unsupported');
    expect(detectInstallPlatform({})).toBe('unsupported');
  });
});

describe('Suite 2 — computeUpdateReloadGuard Full 9-Case Truth Table', () => {
  it('blocks spurious reload on first install clients.claim() and enables future updates in the same tab', () => {
    const initial = createInitialReloadGuardState(false);
    const firstClaim = computeUpdateReloadGuard(initial, { deferUpdate: false });
    expect(firstClaim.shouldReload).toBe(false);
    expect(firstClaim.nextState).toEqual({
      hadController: true,
      reloading: false,
      userAppliedUpdate: false,
      pendingDeferredReload: false,
    });

    const firstClaimDeferred = computeUpdateReloadGuard(initial, { deferUpdate: true });
    expect(firstClaimDeferred.shouldReload).toBe(false);
    expect(firstClaimDeferred.nextState.hadController).toBe(true);
    expect(firstClaimDeferred.nextState.pendingDeferredReload).toBe(false);

    // Subsequent update in SAME tab after user clicks Update now
    const sameTabUpdate = computeUpdateReloadGuard(
      { ...firstClaim.nextState, userAppliedUpdate: true },
      { deferUpdate: false },
    );
    expect(sameTabUpdate.shouldReload).toBe(true);
    expect(sameTabUpdate.nextState.reloading).toBe(true);
  });

  it('handles prior controller explicit apply, multi-tab deferral, idle replacement, one-shot guard, and shift-reload', () => {
    const prior = createInitialReloadGuardState(true);

    // Explicit user apply when idle
    const userIdle = computeUpdateReloadGuard(
      { ...prior, userAppliedUpdate: true },
      { deferUpdate: false },
    );
    expect(userIdle.shouldReload).toBe(true);
    expect(userIdle.nextState.reloading).toBe(true);

    // Explicit user apply even when deferUpdate is true (user confirmed BYOK/draft warning)
    const userConfirmedDeferred = computeUpdateReloadGuard(
      { ...prior, userAppliedUpdate: true },
      { deferUpdate: true },
    );
    expect(userConfirmedDeferred.shouldReload).toBe(true);
    expect(userConfirmedDeferred.nextState.reloading).toBe(true);

    // External controllerchange (another tab updated) while THIS tab is busy/drafting/BYOK
    const externalDeferred = computeUpdateReloadGuard(prior, { deferUpdate: true });
    expect(externalDeferred.shouldReload).toBe(false);
    expect(externalDeferred.nextState.pendingDeferredReload).toBe(true);
    expect(externalDeferred.nextState.reloading).toBe(false);

    // External controllerchange while THIS tab is idle
    const externalIdle = computeUpdateReloadGuard(prior, { deferUpdate: false });
    expect(externalIdle.shouldReload).toBe(true);
    expect(externalIdle.nextState.reloading).toBe(true);

    // Already reloading: one-shot guard blocks any further reload
    const alreadyReloading = computeUpdateReloadGuard(externalIdle.nextState, {
      deferUpdate: false,
    });
    expect(alreadyReloading.shouldReload).toBe(false);
    expect(alreadyReloading.nextState.reloading).toBe(true);

    // Rare shift-reload where controller was initially null but user explicitly applied waiting update
    const shiftReload = computeUpdateReloadGuard(
      { ...createInitialReloadGuardState(false), userAppliedUpdate: true },
      { deferUpdate: false },
    );
    expect(shiftReload.shouldReload).toBe(true);
    expect(shiftReload.nextState.reloading).toBe(true);
  });
});

describe('Suite 3 — clearAppCaches Prefix Isolation & Fault Tolerance', () => {
  it('deletes only vt-* caches, leaving unrelated caches untouched', async () => {
    const deleted: string[] = [];
    const api: CacheStorageLike = {
      keys: async () => [
        'vt-shell-v1',
        'vt-static-v1',
        'vt-assets-v1',
        'other-v1',
        'workbox-precache',
        'my-vt-cache',
      ],
      delete: async (key: string) => {
        deleted.push(key);
        return true;
      },
    };

    const count = await clearAppCaches(api);
    expect(count).toBe(3);
    expect(deleted).toEqual(['vt-shell-v1', 'vt-static-v1', 'vt-assets-v1']);
  });

  it('supports custom prefixes, guards empty prefix, and tolerates missing APIs or partial rejections', async () => {
    const deleteSpy = vi.fn(async () => true);
    const customApi: CacheStorageLike = {
      keys: async () => ['vt-shell-v1', 'vt-assets-v1'],
      delete: deleteSpy,
    };
    expect(await clearAppCaches(customApi, 'vt-assets-')).toBe(1);
    expect(deleteSpy).toHaveBeenCalledWith('vt-assets-v1');

    deleteSpy.mockClear();
    expect(await clearAppCaches(customApi, '')).toBe(0);
    expect(deleteSpy).not.toHaveBeenCalled();

    expect(await clearAppCaches(null)).toBe(0);
    expect(await clearAppCaches(undefined)).toBe(0);

    const rejectingKeysApi: CacheStorageLike = {
      keys: async () => {
        throw new Error('SecurityError');
      },
      delete: async () => true,
    };
    expect(await clearAppCaches(rejectingKeysApi)).toBe(0);

    const mixedApi: CacheStorageLike = {
      keys: async () => ['vt-1', 'vt-2', 'vt-3', 'vt-4'],
      delete: async (key: string) => {
        if (key === 'vt-2') throw new Error('QuotaError');
        if (key === 'vt-3') return false;
        return true;
      },
    };
    expect(await clearAppCaches(mixedApi)).toBe(2);

    const emptyDelete = vi.fn(async () => true);
    expect(await clearAppCaches({ keys: async () => [], delete: emptyDelete })).toBe(0);
    expect(emptyDelete).not.toHaveBeenCalled();
  });

  it('catches synchronous throws from cachesApi.delete() and hostile property getters without rejecting (C2-3)', async () => {
    const syncThrowDeleteApi: CacheStorageLike = {
      keys: async () => ['vt-a', 'vt-b', 'vt-c'],
      delete: (key: string) => {
        if (key === 'vt-b') {
          throw new Error('SyncDeleteSecurityError');
        }
        return Promise.resolve(true);
      },
    };
    expect(await clearAppCaches(syncThrowDeleteApi)).toBe(2);

    const throwingKeysGetter = Object.defineProperty({}, 'keys', {
      get() {
        throw new Error('SecurityError on keys getter');
      },
    }) as CacheStorageLike;
    expect(await clearAppCaches(throwingKeysGetter)).toBe(0);

    const throwingDeleteGetter = Object.defineProperties(
      {},
      {
        keys: { value: async () => ['vt-a'] },
        delete: {
          get() {
            throw new Error('SecurityError on delete getter');
          },
        },
      },
    ) as CacheStorageLike;
    expect(await clearAppCaches(throwingDeleteGetter)).toBe(0);

    // Preserves `this` receiver binding on keys() and delete()
    class BoundCacheStorage implements CacheStorageLike {
      private readonly items = new Set(['vt-one', 'other-two']);

      async keys(): Promise<string[]> {
        return [...this.items];
      }

      async delete(key: string): Promise<boolean> {
        return this.items.delete(key);
      }
    }
    expect(await clearAppCaches(new BoundCacheStorage())).toBe(1);
  });
});

describe('Suite 4 — isInstallDismissedTimestamp (Unified Positive Timestamp Rule)', () => {
  it('accepts strictly positive finite timestamps and rejects zero, negative, non-finite, and nullish values', () => {
    expect(isInstallDismissedTimestamp(Date.now())).toBe(true);
    expect(isInstallDismissedTimestamp(1)).toBe(true);
    expect(isInstallDismissedTimestamp(1700000000000)).toBe(true);

    expect(isInstallDismissedTimestamp(null)).toBe(false);
    expect(isInstallDismissedTimestamp(undefined)).toBe(false);
    expect(isInstallDismissedTimestamp(0)).toBe(false);
    expect(isInstallDismissedTimestamp(-0)).toBe(false);
    expect(isInstallDismissedTimestamp(-1)).toBe(false);
    expect(isInstallDismissedTimestamp(Number.NaN)).toBe(false);
    expect(isInstallDismissedTimestamp(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isInstallDismissedTimestamp(Number.NEGATIVE_INFINITY)).toBe(false);
  });
});

describe('Suite 5 — createPwaController Full Service Worker & Browser Lifecycle', () => {
  it('registers /sw.js with strict options, prevents spurious first-install reload, and allows same-tab future update', async () => {
    const mock = createMockPwaEnv({ initialController: null });
    const reload = vi.fn();
    const updates: PwaRuntimeSnapshot[] = [];

    const controller = createPwaController({
      env: mock.env,
      reload,
      onChange: (snap) => updates.push(snap),
    });

    await flushMicrotasks();
    expect(mock.swContainer.registerMock).toHaveBeenCalledWith(SW_SCRIPT_URL, {
      scope: '/',
      updateViaCache: 'none',
    });
    expect(controller.getSnapshot().swRegistered).toBe(true);

    // M1 clients.claim() on first install triggers controllerchange -> MUST NOT reload.
    const v1 = new MockServiceWorker('activated');
    mock.swContainer.controller = v1;
    mock.swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(0);
    expect(controller.getSnapshot().updateAvailable).toBe(false);

    // Later in the same tab, v2 installs and waits -> updateAvailable becomes true.
    const v2 = new MockServiceWorker('installing');
    mock.registration.installing = v2;
    mock.registration.dispatchEvent(new Event('updatefound'));
    v2.transitionTo('installed');
    mock.registration.installing = null;
    mock.registration.waiting = v2;
    expect(controller.getSnapshot().updateAvailable).toBe(true);

    // User clicks Update now -> SKIP_WAITING posted -> controllerchange reloads ONCE.
    controller.applyUpdate();
    expect(v2.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    mock.swContainer.controller = v2;
    mock.swContainer.dispatchEvent(new Event('controllerchange'));
    mock.swContainer.dispatchEvent(new Event('controllerchange')); // duplicate ignored
    expect(reload).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('detects waiting-on-mount, installing-on-mount, and fast-path updatefound with waiting populated', async () => {
    // 1. Waiting on mount
    const mock1 = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
    mock1.registration.waiting = new MockServiceWorker('installed');
    const c1 = createPwaController({ env: mock1.env });
    await flushMicrotasks();
    expect(c1.getSnapshot().swRegistered).toBe(true);
    expect(c1.getSnapshot().updateAvailable).toBe(true);
    c1.dispose();

    // 2. Installing on mount
    const mock2 = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
    const installing = new MockServiceWorker('installing');
    mock2.registration.installing = installing;
    const c2 = createPwaController({ env: mock2.env });
    await flushMicrotasks();
    expect(c2.getSnapshot().updateAvailable).toBe(false);
    installing.transitionTo('installed');
    expect(c2.getSnapshot().updateAvailable).toBe(true);
    c2.dispose();

    // 3. First-install updatefound (controller === null) must NOT set updateAvailable
    const mock3 = createMockPwaEnv({ initialController: null });
    const c3 = createPwaController({ env: mock3.env });
    await flushMicrotasks();
    const firstWorker = new MockServiceWorker('installing');
    mock3.registration.installing = firstWorker;
    mock3.registration.dispatchEvent(new Event('updatefound'));
    firstWorker.transitionTo('installed');
    expect(c3.getSnapshot().updateAvailable).toBe(false);

    // 4. Fast-path updatefound where worker already jumped to waiting
    mock3.swContainer.controller = firstWorker;
    mock3.registration.installing = null;
    mock3.registration.waiting = new MockServiceWorker('installed');
    mock3.registration.dispatchEvent(new Event('updatefound'));
    expect(c3.getSnapshot().updateAvailable).toBe(true);
    c3.dispose();
  });

  it('defers external multi-tab controllerchange when deferUpdate is true and completes one-shot deferred reload on applyUpdate()', async () => {
    const v1 = new MockServiceWorker('activated');
    const mock = createMockPwaEnv({ initialController: v1 });
    const reload = vi.fn();
    let deferUpdate = true;

    const controller = createPwaController({
      env: mock.env,
      reload,
      getDeferUpdate: () => deferUpdate,
    });
    await flushMicrotasks();

    // Another tab activated v2 while THIS tab is streaming/drafting/BYOK.
    mock.swContainer.controller = new MockServiceWorker('activated');
    mock.swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(0);
    expect(controller.getSnapshot().updateAvailable).toBe(true);

    // Waiting is null (v2 is already active), user clicks applyUpdate() once idle -> deferred reload executes ONCE.
    deferUpdate = false;
    controller.applyUpdate();
    controller.applyUpdate();
    expect(reload).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('allows explicit user applyUpdate() to override deferUpdate and handles postMessage throws safely', async () => {
    const v1 = new MockServiceWorker('activated');
    const mock = createMockPwaEnv({ initialController: v1 });
    const reload = vi.fn();
    const controller = createPwaController({
      env: mock.env,
      reload,
      getDeferUpdate: () => true,
    });
    await flushMicrotasks();

    // No waiting worker and no deferred reload -> safe no-op
    expect(() => controller.applyUpdate()).not.toThrow();

    // Failing postMessage resets userAppliedUpdate so an external controllerchange stays deferred
    const broken = new MockServiceWorker('installed');
    broken.postMessageImpl = () => {
      throw new Error('InvalidStateError');
    };
    mock.registration.waiting = broken;
    expect(() => controller.applyUpdate()).not.toThrow();
    mock.swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(0);

    // Working waiting worker: explicit user apply reloads even though deferUpdate is true
    const v2 = new MockServiceWorker('installed');
    mock.registration.waiting = v2;
    controller.applyUpdate();
    expect(v2.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    mock.swContainer.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it('implements checkForUpdate() semantics cleanly across pre-reg, up-to-date, offline error, waiting, and installing', async () => {
    let resolveRegister!: (reg: PwaRegistrationLike) => void;
    const mock = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
    mock.swContainer.registerMock.mockImplementationOnce(
      () =>
        new Promise<PwaRegistrationLike>((resolve) => {
          resolveRegister = resolve;
        }),
    );

    const controller = createPwaController({ env: mock.env });
    // Before registration resolves
    expect(await controller.checkForUpdate()).toBe(false);

    resolveRegister(mock.registration);
    await flushMicrotasks();

    // Up to date
    expect(await controller.checkForUpdate()).toBe(false);

    // Offline / rejected update()
    mock.registration.updateMock.mockRejectedValueOnce(new Error('offline'));
    expect(await controller.checkForUpdate()).toBe(false);

    // Update discovers installing worker
    const v2 = new MockServiceWorker('installing');
    mock.registration.updateMock.mockImplementationOnce(async () => {
      mock.registration.installing = v2;
      return mock.registration;
    });
    expect(await controller.checkForUpdate()).toBe(true);
    v2.transitionTo('installed');
    expect(controller.getSnapshot().updateAvailable).toBe(true);

    // Update discovers waiting worker directly
    mock.registration.installing = null;
    mock.registration.waiting = v2;
    expect(await controller.checkForUpdate()).toBe(true);

    controller.dispose();
  });

  it('handles beforeinstallprompt, single-use promptInstall, rejection safety, appinstalled, and standalone matchMedia transitions', async () => {
    const mock = createMockPwaEnv({
      legacyMediaQueries: true,
      cachesApi: {
        keys: async () => [`${SW_CACHE_PREFIX}shell-v1`, 'external-cache'],
        delete: async () => true,
      },
    });
    const controller = createPwaController({ env: mock.env });

    // Capture beforeinstallprompt (accepted path)
    const promptEv1 = createInstallPromptEvent('accepted');
    mock.winTarget.dispatchEvent(promptEv1);
    expect(promptEv1.preventDefaultMock).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().canPromptInstall).toBe(true);
    expect(controller.getSnapshot().installPlatform).toBe('chromium');

    // Single-use: concurrent/second promptInstall immediately returns unavailable
    const p1 = controller.promptInstall();
    const p2 = controller.promptInstall();
    expect(await p1).toBe('accepted');
    expect(await p2).toBe('unavailable');
    expect(controller.getSnapshot().canPromptInstall).toBe(false);

    // Dismissed path
    const promptEv2 = createInstallPromptEvent('dismissed');
    mock.winTarget.dispatchEvent(promptEv2);
    expect(await controller.promptInstall()).toBe('dismissed');

    // Rejected prompt() path
    const promptEv3 = createInstallPromptEvent('accepted', { rejectPrompt: true });
    mock.winTarget.dispatchEvent(promptEv3);
    expect(await controller.promptInstall()).toBe('unavailable');

    // appinstalled clears captured prompt
    const promptEv4 = createInstallPromptEvent('accepted');
    mock.winTarget.dispatchEvent(promptEv4);
    expect(controller.getSnapshot().canPromptInstall).toBe(true);
    mock.winTarget.dispatchEvent(new Event('appinstalled'));
    expect(controller.getSnapshot().canPromptInstall).toBe(false);

    // Standalone/WCO transition disables install prompt and switches platform to standalone
    const promptEv5 = createInstallPromptEvent('accepted');
    mock.winTarget.dispatchEvent(promptEv5);
    mock.setWcoMatch(true);
    expect(controller.getSnapshot().isStandalone).toBe(true);
    expect(controller.getSnapshot().installPlatform).toBe('standalone');
    expect(controller.getSnapshot().canPromptInstall).toBe(false);
    expect(await controller.promptInstall()).toBe('unavailable');

    // clearOfflineCaches deletes only vt-*
    expect(await controller.clearOfflineCaches()).toBe(1);

    controller.dispose();
    expect(mock.standaloneListeners.size).toBe(0);
    expect(mock.wcoListeners.size).toBe(0);
  });

  it('tracks live online/offline state, guards missing/undefined matchMedia, insecure context, and registration rejection', async () => {
    const offlineMock = createMockPwaEnv({
      onLine: false,
      missingMatchMedia: true,
      isSecureContext: false,
    });
    const c1 = createPwaController({ env: offlineMock.env });
    await flushMicrotasks();
    expect(c1.getSnapshot().isOnline).toBe(false);
    expect(c1.getSnapshot().swRegistered).toBe(false);
    expect(offlineMock.swContainer.registerMock).not.toHaveBeenCalled();

    offlineMock.winTarget.dispatchEvent(new Event('online'));
    expect(c1.getSnapshot().isOnline).toBe(true);
    offlineMock.winTarget.dispatchEvent(new Event('offline'));
    expect(c1.getSnapshot().isOnline).toBe(false);
    c1.dispose();

    // Non-boolean navigator.onLine (like Node 22 undefined) defaults to true; null matchMedia & rejected register() never throw
    const rejectedMock = createMockPwaEnv({
      onLine: undefined,
      nullMatchMedia: true,
    });
    rejectedMock.swContainer.registerMock.mockRejectedValueOnce(new Error('SW blocked'));
    const c2 = createPwaController({ env: rejectedMock.env });
    await flushMicrotasks();
    expect(c2.getSnapshot().isOnline).toBe(true);
    expect(c2.getSnapshot().swRegistered).toBe(false);
    c2.dispose();

    // Synchronous throw from swContainer.register() is also caught gracefully
    const syncThrowMock = createMockPwaEnv();
    syncThrowMock.swContainer.registerMock.mockImplementationOnce(() => {
      throw new Error('SecurityError');
    });
    const c3 = createPwaController({ env: syncThrowMock.env });
    await flushMicrotasks();
    expect(c3.getSnapshot().swRegistered).toBe(false);
    c3.dispose();
  });

  it('cancels pending async registration on early dispose and leaves zero active listeners across superseded workers', async () => {
    // 1. Dispose BEFORE register() resolves
    let resolveEarly!: (reg: PwaRegistrationLike) => void;
    const earlyMock = createMockPwaEnv();
    earlyMock.swContainer.registerMock.mockImplementationOnce(
      () =>
        new Promise<PwaRegistrationLike>((resolve) => {
          resolveEarly = resolve;
        }),
    );
    const onChangeEarly = vi.fn();
    const earlyCtrl = createPwaController({ env: earlyMock.env, onChange: onChangeEarly });
    earlyCtrl.dispose();
    resolveEarly(earlyMock.registration);
    await flushMicrotasks();
    expect(onChangeEarly).not.toHaveBeenCalled();
    expect(earlyMock.registration.activeListenerCount()).toBe(0);
    expect(earlyMock.winTarget.activeListenerCount()).toBe(0);
    expect(earlyMock.swContainer.activeListenerCount()).toBe(0);

    // 2. Full mount -> updatefound (v2) -> superseded updatefound (v3) -> dispose() -> 0 listeners everywhere
    const fullMock = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
    const fullCtrl = createPwaController({ env: fullMock.env });
    await flushMicrotasks();

    const v2 = new MockServiceWorker('installing');
    fullMock.registration.installing = v2;
    fullMock.registration.dispatchEvent(new Event('updatefound'));
    expect(v2.activeListenerCount('statechange')).toBe(1);

    const v3 = new MockServiceWorker('installing');
    fullMock.registration.installing = v3;
    fullMock.registration.dispatchEvent(new Event('updatefound'));
    // Superseded v2 detached immediately; v3 attached
    expect(v2.activeListenerCount('statechange')).toBe(0);
    expect(v3.activeListenerCount('statechange')).toBe(1);

    fullCtrl.dispose();
    expect(fullMock.winTarget.activeListenerCount()).toBe(0);
    expect(fullMock.standaloneListeners.size).toBe(0);
    expect(fullMock.wcoListeners.size).toBe(0);
    expect(fullMock.swContainer.activeListenerCount()).toBe(0);
    expect(fullMock.registration.activeListenerCount()).toBe(0);
    expect(v2.activeListenerCount()).toBe(0);
    expect(v3.activeListenerCount()).toBe(0);
  });

  it('resets userAppliedUpdate and clears updateAvailable when an applied waiting worker turns redundant without controllerchange across updatefound and waiting-on-mount paths, while preserving live v2 if v3 fails (C2-1)', async () => {
    // Path A: updatefound -> installed -> waiting -> applyUpdate() -> redundant
    {
      const v1 = new MockServiceWorker('activated');
      const mock = createMockPwaEnv({ initialController: v1 });
      const reload = vi.fn();
      let deferUpdate = false;

      const controller = createPwaController({
        env: mock.env,
        reload,
        getDeferUpdate: () => deferUpdate,
      });
      await flushMicrotasks();

      const v2 = new MockServiceWorker('installing');
      mock.registration.installing = v2;
      mock.registration.dispatchEvent(new Event('updatefound'));
      v2.transitionTo('installed');
      mock.registration.installing = null;
      mock.registration.waiting = v2;
      expect(controller.getSnapshot().updateAvailable).toBe(true);

      controller.applyUpdate();
      expect(v2.messages).toEqual([{ type: 'SKIP_WAITING' }]);

      // v2 fails activation / becomes redundant without firing controllerchange
      mock.registration.waiting = null;
      v2.transitionTo('redundant');
      expect(controller.getSnapshot().updateAvailable).toBe(false);
      expect(v2.activeListenerCount('statechange')).toBe(0);
      expect(await controller.checkForUpdate()).toBe(false);

      // Later user starts SSE stream / enters BYOK key (deferUpdate = true); another tab activates v3
      deferUpdate = true;
      mock.swContainer.controller = new MockServiceWorker('activated');
      mock.swContainer.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(0);
      expect(controller.getSnapshot().updateAvailable).toBe(true);

      controller.dispose();
      expect(v2.activeListenerCount()).toBe(0);
    }

    // Path B: waiting-on-mount -> applyUpdate() -> redundant
    {
      const v1 = new MockServiceWorker('activated');
      const mock = createMockPwaEnv({ initialController: v1 });
      const v2 = new MockServiceWorker('installed');
      mock.registration.waiting = v2;
      const reload = vi.fn();
      let deferUpdate = false;

      const controller = createPwaController({
        env: mock.env,
        reload,
        getDeferUpdate: () => deferUpdate,
      });
      await flushMicrotasks();
      expect(controller.getSnapshot().updateAvailable).toBe(true);
      expect(v2.activeListenerCount('statechange')).toBe(1);

      controller.applyUpdate();
      expect(v2.messages).toEqual([{ type: 'SKIP_WAITING' }]);

      mock.registration.waiting = null;
      v2.transitionTo('redundant');
      expect(controller.getSnapshot().updateAvailable).toBe(false);
      expect(v2.activeListenerCount('statechange')).toBe(0);

      deferUpdate = true;
      mock.swContainer.controller = new MockServiceWorker('activated');
      mock.swContainer.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(0);

      controller.dispose();
    }

    // Path C: newer installing v3 turns redundant while older v2 is still live in registration.waiting
    {
      const v1 = new MockServiceWorker('activated');
      const mock = createMockPwaEnv({ initialController: v1 });
      const v2 = new MockServiceWorker('installed');
      mock.registration.waiting = v2;

      const controller = createPwaController({ env: mock.env });
      await flushMicrotasks();
      expect(controller.getSnapshot().updateAvailable).toBe(true);

      const v3 = new MockServiceWorker('installing');
      mock.registration.installing = v3;
      mock.registration.dispatchEvent(new Event('updatefound'));
      expect(v2.activeListenerCount('statechange')).toBe(1);
      expect(v3.activeListenerCount('statechange')).toBe(1);

      // v3 fails to install; live v2 MUST keep updateAvailable === true and remain tracked
      mock.registration.installing = null;
      v3.transitionTo('redundant');
      expect(v3.activeListenerCount('statechange')).toBe(0);
      expect(controller.getSnapshot().updateAvailable).toBe(true);
      expect(v2.activeListenerCount('statechange')).toBe(1);

      // Once v2 also turns redundant, updateAvailable clears cleanly
      mock.registration.waiting = null;
      v2.transitionTo('redundant');
      expect(controller.getSnapshot().updateAvailable).toBe(false);
      expect(v2.activeListenerCount('statechange')).toBe(0);

      controller.dispose();
    }
  });

  it('falls through to execute pendingDeferredReload when registration.waiting is redundant or postMessage throws (C2-2)', async () => {
    // Case A: waiting.postMessage throws while pendingDeferredReload === true
    {
      const mock = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
      const reload = vi.fn();
      const controller = createPwaController({
        env: mock.env,
        reload,
        getDeferUpdate: () => true,
      });
      await flushMicrotasks();

      // External controllerchange sets pendingDeferredReload = true
      mock.swContainer.controller = new MockServiceWorker('activated');
      mock.swContainer.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(0);
      expect(controller.getSnapshot().updateAvailable).toBe(true);

      // Broken waiting worker throws on postMessage
      const broken = new MockServiceWorker('installed');
      broken.postMessageImpl = () => {
        throw new Error('InvalidStateError');
      };
      mock.registration.waiting = broken;

      controller.applyUpdate();
      controller.applyUpdate();
      expect(reload).toHaveBeenCalledTimes(1);
      controller.dispose();
    }

    // Case B: registration.waiting is already redundant while pendingDeferredReload === true
    {
      const mock = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
      const reload = vi.fn();
      const controller = createPwaController({
        env: mock.env,
        reload,
        getDeferUpdate: () => true,
      });
      await flushMicrotasks();

      mock.swContainer.controller = new MockServiceWorker('activated');
      mock.swContainer.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(0);

      const redundantWaiting = new MockServiceWorker('redundant');
      mock.registration.waiting = redundantWaiting;

      controller.applyUpdate();
      expect(redundantWaiting.messages).toEqual([]);
      expect(reload).toHaveBeenCalledTimes(1);
      controller.dispose();
    }
  });

  it('checks live readStandalone() inside onBeforeInstallPrompt before calling preventDefault (C2-5)', async () => {
    const mock = createMockPwaEnv({ standaloneMatches: false });
    const controller = createPwaController({ env: mock.env });
    expect(controller.getSnapshot().isStandalone).toBe(false);

    // Display-mode flips to standalone before its media change event fires
    mock.setStandaloneMatchSilent(true);

    const promptEv = createInstallPromptEvent('accepted');
    mock.winTarget.dispatchEvent(promptEv);

    expect(promptEv.preventDefaultMock).not.toHaveBeenCalled();
    expect(controller.getSnapshot().isStandalone).toBe(true);
    expect(controller.getSnapshot().canPromptInstall).toBe(false);
    expect(controller.getSnapshot().installPlatform).toBe('standalone');
    expect(await controller.promptInstall()).toBe('unavailable');

    controller.dispose();
  });

  it('ignores redundant workers in checkForUpdate() and guards throwing swContainer.controller getters (C2-6)', async () => {
    // 1. Redundant installing or waiting worker in checkForUpdate() returns false & clears stale updateAvailable
    {
      const mock = createMockPwaEnv({ initialController: new MockServiceWorker('activated') });
      const v2 = new MockServiceWorker('installed');
      mock.registration.waiting = v2;
      const controller = createPwaController({ env: mock.env });
      await flushMicrotasks();
      expect(controller.getSnapshot().updateAvailable).toBe(true);

      // Mutate waiting to redundant without firing statechange and place a redundant installing worker
      mock.registration.waiting = null;
      mock.registration.installing = new MockServiceWorker('redundant');
      expect(await controller.checkForUpdate()).toBe(false);
      expect(controller.getSnapshot().updateAvailable).toBe(false);

      // Redundant waiting worker also returns false
      mock.registration.installing = null;
      mock.registration.waiting = new MockServiceWorker('redundant');
      expect(await controller.checkForUpdate()).toBe(false);
      expect(controller.getSnapshot().updateAvailable).toBe(false);

      controller.dispose();
    }

    // 2. Hostile swContainer whose .controller getter throws SecurityError fails gracefully
    {
      const mock = createMockPwaEnv();
      const hostileSwContainer: PwaServiceWorkerContainerLike = {
        get controller(): PwaServiceWorkerLike | null {
          throw new Error('SecurityError reading controller');
        },
        register: (url, opts) => mock.swContainer.register(url, opts),
        addEventListener: (type, fn) => mock.swContainer.addEventListener(type, fn),
        removeEventListener: (type, fn) => mock.swContainer.removeEventListener(type, fn),
      };
      const env: PwaRuntimeEnv = {
        ...mock.env,
        navigator: {
          ...mock.env.navigator,
          serviceWorker: hostileSwContainer,
        },
      };

      const controller = createPwaController({ env });
      await flushMicrotasks();
      expect(controller.getSnapshot().swRegistered).toBe(true);

      const v2 = new MockServiceWorker('installing');
      mock.registration.installing = v2;
      mock.registration.dispatchEvent(new Event('updatefound'));
      expect(() => v2.transitionTo('installed')).not.toThrow();
      expect(await controller.checkForUpdate()).toBe(false);

      controller.dispose();
    }
  });
});

describe('Suite 6 — React 19 SSR Smoke Tests (usePwa)', () => {
  it('renders deterministically in Node SSR (even with Node 22 navigator.onLine === undefined)', () => {
    function Probe({ dismissedAt }: { dismissedAt?: number | null }) {
      const pwa = usePwa(
        dismissedAt !== undefined ? { installDismissedAt: dismissedAt } : undefined,
      );
      return createElement(
        'div',
        null,
        JSON.stringify({
          isStandalone: pwa.isStandalone,
          isOnline: pwa.isOnline,
          installPlatform: pwa.installPlatform,
          canPromptInstall: pwa.canPromptInstall,
          installDismissed: pwa.installDismissed,
          updateAvailable: pwa.updateAvailable,
          swRegistered: pwa.swRegistered,
        }),
      );
    }

    const parseProbe = (html: string) =>
      JSON.parse(html.replace(/^<div>|<\/div>$/g, '').replace(/&quot;/g, '"'));

    expect(parseProbe(renderToStaticMarkup(createElement(Probe)))).toEqual({
      ...INITIAL_PWA_RUNTIME_SNAPSHOT,
      installDismissed: false,
    });

    expect(
      parseProbe(renderToStaticMarkup(createElement(Probe, { dismissedAt: 1700000000000 }))),
    ).toEqual({
      ...INITIAL_PWA_RUNTIME_SNAPSHOT,
      installDismissed: true,
    });

    expect(
      parseProbe(renderToStaticMarkup(createElement(Probe, { dismissedAt: null }))),
    ).toEqual({
      ...INITIAL_PWA_RUNTIME_SNAPSHOT,
      installDismissed: false,
    });

    expect(
      parseProbe(renderToStaticMarkup(createElement(Probe, { dismissedAt: 0 }))),
    ).toEqual({
      ...INITIAL_PWA_RUNTIME_SNAPSHOT,
      installDismissed: false,
    });
  });
});

describe('Suite 7 — preferences.ts pwaInstallDismissedAt Sanitization & Regression Guard', () => {
  it('preserves positive finite timestamps, strips zero/negative/non-finite/non-number values, and keeps exact 4-key compatibility', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    });

    const ts = 1764134400000;
    const saved = safePreferences({ ...defaults, pwaInstallDismissedAt: ts });
    expect(saved.pwaInstallDismissedAt).toBe(ts);
    expect(effectivePwaInstallDismissedAt(saved)).toBe(ts);

    writePreferences(saved);
    const loaded = readPreferences();
    expect(loaded.pwaInstallDismissedAt).toBe(ts);
    expect(preferencesForDeployment(loaded, 'hosted').pwaInstallDismissedAt).toBe(ts);
    expect(preferencesForDeployment(loaded, 'self-hosted').pwaInstallDismissedAt).toBe(ts);

    const invalidValues: unknown[] = [
      null,
      undefined,
      0,
      -0,
      -1,
      -100,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1764134400000',
      true,
      {},
      [],
    ];
    for (const invalid of invalidValues) {
      const sanitized = safePreferences({ ...defaults, pwaInstallDismissedAt: invalid });
      expect(Object.prototype.hasOwnProperty.call(sanitized, 'pwaInstallDismissedAt')).toBe(
        false,
      );
      expect(effectivePwaInstallDismissedAt(sanitized)).toBeNull();
      expect(sanitizeDismissedAt(invalid)).toBeNull();
    }

    // Regression guard matching apps/web/tests/frontend.test.ts:84
    expect(
      safePreferences({
        theme: 'dark',
        locale: 'en',
        sourceLanguage: 'zh-CN',
        apiKey: 'secret',
        mode: 'shared',
      }),
    ).toEqual({
      theme: 'dark',
      locale: 'en',
      sourceLanguage: 'zh-CN',
      mode: 'shared',
    });
  });
});

describe('Suite 8 — i18n.ts PWA Copy Completeness & Pluralization', () => {
  it('provides iPhone Duo A2HS steps, SW update reload warnings, local-history cache note, and cache-cleared pluralization', () => {
    // iPhone Duo A2HS guide (outer side column vs inner top bar + Open as Web App)
    expect(labels['zh-CN'].pwaIosGuideStep1).toContain('侧边控制栏');
    expect(labels['zh-CN'].pwaIosGuideStep1).toContain('顶部栏');
    expect(labels['zh-CN'].pwaIosGuideStep2).toContain('作为网页 App 打开');

    expect(labels.en.pwaIosGuideStep1).toContain('side column');
    expect(labels.en.pwaIosGuideStep1).toContain('top bar');
    expect(labels.en.pwaIosGuideStep2).toContain('Open as Web App');

    // SW update deferral & reload warnings
    for (const locale of ['zh-CN', 'en'] as const) {
      expect(labels[locale].pwaUpdateDeferredBusy.length).toBeGreaterThan(0);
      expect(labels[locale].pwaUpdateWarnDraft.length).toBeGreaterThan(0);
      expect(labels[locale].pwaUpdateWarnApiKey.length).toBeGreaterThan(0);
    }

    // Clear cache note reassures local conversation history is preserved
    expect(labels['zh-CN'].pwaClearCacheNote).toContain('对话历史');
    expect(labels.en.pwaClearCacheNote).toContain('Conversation history');

    // Pluralization and empty handling
    for (const emptyCount of [0, -1, Number.NaN]) {
      expect(pwaCacheClearedMessage(emptyCount, 'zh-CN')).toBe(
        labels['zh-CN'].pwaCacheClearedEmpty,
      );
      expect(pwaCacheClearedMessage(emptyCount, 'en')).toBe(
        labels.en.pwaCacheClearedEmpty,
      );
    }
    expect(pwaCacheClearedMessage(1, 'en')).toContain('1 offline cache.');
    expect(pwaCacheClearedMessage(3, 'en')).toContain('3 offline caches.');
    expect(pwaCacheClearedMessage(3, 'zh-CN')).toContain('3');
    expect(pwaCacheClearedMessage(3, 'zh-CN')).toContain('对话历史');
  });
});

describe('Suite 9 — archive-session.ts Warm map Cache & PublicResponseCache.clear()', () => {
  const makeCatalog = (snapshotId: string): MapCatalog => ({
    snapshotId,
    gameVersion: '5.5',
    sourceTime: '2026-01-01T00:00:00Z',
    regions: [
      {
        id: 4203,
        name: '化城郭',
        nameEn: 'Gandharva Ville',
        country: '须弥',
        countryEn: 'Sumeru',
        parentName: '道成林',
        parentNameEn: 'Avidya Forest',
        sceneId: 3,
        hasBoundary: true,
        calibrated: true,
      },
    ],
    resources: [{ id: 'o403', name: '劫波莲', nameEn: 'Kalpalata Lotus' }],
  });

  const makeCard = (snapshotId: string, regionId: number, resourceId: string): MapCard => ({
    schemaVersion: 1,
    kind: 'resource-map',
    id: `${snapshotId}:${regionId}:${resourceId}`,
    snapshotId,
    gameVersion: '5.5',
    sourceTime: '2026-01-01T00:00:00Z',
    region: {
      id: regionId,
      name: '化城郭',
      nameEn: 'Gandharva Ville',
      country: '须弥',
      countryEn: 'Sumeru',
      parentName: '道成林',
      parentNameEn: 'Avidya Forest',
      sceneId: 3,
    },
    resource: { id: resourceId, name: '劫波莲', nameEn: 'Kalpalata Lotus' },
    count: 1,
    status: 'crosschecked',
    review: { boundary: 0, unknownHeight: 0, overlap: 0 },
    map: {
      key: 'teyvat',
      projection: 'appsample-mercator-v1',
      revision: 'rev-1',
      minZoom: 1,
      maxZoom: 6,
      tileSize: 256,
      bounds: [-10, -10, 10, 10],
    },
    polygons: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    ],
    markers: [
      {
        id: 1,
        x: 0.5,
        y: 0.5,
        role: 'included',
        coordinateEvidence: 'crosschecked-3d',
        height: 12,
      },
    ],
    truncated: false,
    sources: [{ label: 'Test', url: 'https://github.com/example/source' }],
  });

  it('exposes isolated warm map caches, formats mapCardKey, enforces LRU caps, and supports PublicResponseCache.clear()', () => {
    const one = createArchiveSession();
    const two = createArchiveSession();

    expect(one.map.visited).toBe(false);
    expect(mapCardKey('map-7.2', 4203, 'o403')).toBe('map-7.2:4203:o403');
    expect(mapCardKey('map-7.2', '4203', 'o403')).toBe('map-7.2:4203:o403');

    // LRU cap 4 on map.catalogs with alias support
    for (let i = 0; i < 4; i += 1) {
      one.map.catalogs.set(`map-v${i}`, makeCatalog(`map-v${i}`), [`alias-v${i}`]);
    }
    // Promote map-v0 via alias read
    expect(one.map.catalogs.get('alias-v0')?.snapshotId).toBe('map-v0');
    // Inserting 5th evicts map-v1 (least recently read)
    one.map.catalogs.set('map-v4', makeCatalog('map-v4'));
    expect(one.map.catalogs.get('map-v1')).toBeUndefined();
    expect(one.map.catalogs.get('map-v0')?.snapshotId).toBe('map-v0');
    expect(one.map.catalogs.get('map-v4')?.snapshotId).toBe('map-v4');

    // Session isolation
    one.map.visited = true;
    one.map.scroll.set('map-v0', 320);
    expect(two.map.visited).toBe(false);
    expect(two.map.catalogs.get('map-v0')).toBeUndefined();
    expect(two.map.scroll.get('map-v0')).toBeUndefined();

    // LRU cap 16 on map.cards
    for (let i = 0; i < 16; i += 1) {
      const key = mapCardKey('map-7.2', 1000 + i, `o${i}`);
      one.map.cards.set(key, makeCard('map-7.2', 1000 + i, `o${i}`));
    }
    // Promote entry 0
    expect(one.map.cards.get(mapCardKey('map-7.2', 1000, 'o0'))).toBeDefined();
    // Insert 17th -> evicts entry 1
    const key16 = mapCardKey('map-7.2', 1016, 'o16');
    one.map.cards.set(key16, makeCard('map-7.2', 1016, 'o16'));
    expect(one.map.cards.get(mapCardKey('map-7.2', 1001, 'o1'))).toBeUndefined();
    expect(one.map.cards.get(mapCardKey('map-7.2', 1000, 'o0'))).toBeDefined();
    expect(one.map.cards.get(key16)).toBeDefined();

    // PublicResponseCache.clear() empties cleanly and allows subsequent writes
    one.map.catalogs.clear();
    expect(one.map.catalogs.get('map-v0')).toBeUndefined();
    expect(one.map.catalogs.get('map-v4')).toBeUndefined();
    one.map.catalogs.set('map-fresh', makeCatalog('map-fresh'));
    expect(one.map.catalogs.get('map-fresh')?.snapshotId).toBe('map-fresh');

    const standaloneCache = new PublicResponseCache<number>(4);
    standaloneCache.set('a', 1);
    standaloneCache.clear();
    expect(standaloneCache.get('a')).toBeUndefined();
    standaloneCache.set('b', 2);
    expect(standaloneCache.get('b')).toBe(2);
  });
});
