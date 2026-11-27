'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SW_CACHE_PREFIX,
  SW_SCRIPT_URL,
  type SwClientMessage,
} from './pwa-routing';

export type InstallPlatform = 'standalone' | 'chromium' | 'ios-safari' | 'unsupported';
export type InstallPromptOutcome = 'accepted' | 'dismissed' | 'unavailable';

export interface PwaState {
  isStandalone: boolean;
  isOnline: boolean;
  installPlatform: InstallPlatform;
  canPromptInstall: boolean;
  installDismissed: boolean;
  updateAvailable: boolean;
  swRegistered: boolean;
  promptInstall: () => Promise<InstallPromptOutcome>;
  dismissInstall: () => void;
  applyUpdate: () => void;
  checkForUpdate: () => Promise<boolean>;
  clearOfflineCaches: () => Promise<number>;
}

export interface UsePwaOptions {
  deferUpdate?: boolean;
  installDismissedAt?: number | null;
  onDismissInstall?: (ts: number) => void;
}

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
  prompt: () => Promise<void>;
}

export interface InstallPlatformEnv {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  isStandaloneDisplayMode?: boolean;
  navigatorStandalone?: boolean;
  hasBeforeInstallPrompt?: boolean;
}

export interface UpdateReloadGuardState {
  hadController: boolean;
  reloading: boolean;
  userAppliedUpdate: boolean;
  pendingDeferredReload: boolean;
}

export interface UpdateReloadGuardResult {
  shouldReload: boolean;
  nextState: UpdateReloadGuardState;
}

export type CacheStorageLike = Pick<CacheStorage, 'keys' | 'delete'>;

export interface PwaMediaQueryListLike {
  readonly matches: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
}

export interface PwaServiceWorkerLike {
  readonly state: string;
  postMessage: (message: SwClientMessage) => void;
  addEventListener?: (type: 'statechange', listener: () => void) => void;
  removeEventListener?: (type: 'statechange', listener: () => void) => void;
}

export interface PwaRegistrationLike {
  readonly installing?: PwaServiceWorkerLike | null;
  readonly waiting?: PwaServiceWorkerLike | null;
  readonly active?: PwaServiceWorkerLike | null;
  update?: () => Promise<PwaRegistrationLike | void>;
  addEventListener?: (type: 'updatefound', listener: () => void) => void;
  removeEventListener?: (type: 'updatefound', listener: () => void) => void;
}

export interface PwaServiceWorkerContainerLike {
  readonly controller?: PwaServiceWorkerLike | null;
  register: (
    scriptURL: string,
    options?: RegistrationOptions,
  ) => Promise<PwaRegistrationLike>;
  addEventListener?: (type: 'controllerchange', listener: () => void) => void;
  removeEventListener?: (type: 'controllerchange', listener: () => void) => void;
}

export interface PwaWindowLike {
  readonly isSecureContext?: boolean;
  readonly location?: { reload?: () => void } | null;
  readonly caches?: CacheStorageLike | null;
  matchMedia?: (query: string) => PwaMediaQueryListLike | null | undefined;
  addEventListener?: (type: string, listener: (event: Event) => void) => void;
  removeEventListener?: (type: string, listener: (event: Event) => void) => void;
}

export interface PwaNavigatorLike {
  readonly onLine?: boolean;
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  readonly standalone?: boolean;
  readonly serviceWorker?: PwaServiceWorkerContainerLike | null;
}

export interface PwaRuntimeEnv {
  window?: PwaWindowLike | null;
  navigator?: PwaNavigatorLike | null;
  caches?: CacheStorageLike | null;
}

export interface PwaRuntimeSnapshot {
  isStandalone: boolean;
  isOnline: boolean;
  installPlatform: InstallPlatform;
  canPromptInstall: boolean;
  updateAvailable: boolean;
  swRegistered: boolean;
}

export const INITIAL_PWA_RUNTIME_SNAPSHOT: PwaRuntimeSnapshot = {
  isStandalone: false,
  isOnline: true,
  installPlatform: 'unsupported',
  canPromptInstall: false,
  updateAvailable: false,
  swRegistered: false,
};

export interface PwaController {
  getSnapshot: () => PwaRuntimeSnapshot;
  promptInstall: () => Promise<InstallPromptOutcome>;
  applyUpdate: () => void;
  checkForUpdate: () => Promise<boolean>;
  clearOfflineCaches: () => Promise<number>;
  dispose: () => void;
}

export interface CreatePwaControllerOptions {
  env?: PwaRuntimeEnv | null;
  getDeferUpdate?: () => boolean;
  onChange?: (snapshot: PwaRuntimeSnapshot) => void;
  reload?: () => void;
}

const NON_SAFARI_IOS_RE =
  /\b(?:CriOS|FxiOS|EdgiOS|EdgA|Edg|OPiOS|OPT|OPR|YaBrowser|GSA|DuckDuckGo|Ddg|Chrome|Chromium|Firefox|Android|UCBrowser|MQQBrowser|Quark|MicroMessenger|FBAN|FBAV|Instagram|Line|AlipayClient|baiduboxapp|SamsungBrowser|Vivaldi|Focus)\b|QQ\/|(?:^|[^a-z0-9])weibo(?:$|[^a-z0-9])|__weibo__/i;

export function isStandaloneDisplay(
  env: Pick<InstallPlatformEnv, 'isStandaloneDisplayMode' | 'navigatorStandalone'>,
): boolean {
  return Boolean(env.isStandaloneDisplayMode === true || env.navigatorStandalone === true);
}

export function detectInstallPlatform(env: InstallPlatformEnv): InstallPlatform {
  if (isStandaloneDisplay(env)) {
    return 'standalone';
  }
  if (env.hasBeforeInstallPrompt === true) {
    return 'chromium';
  }

  const ua = env.userAgent ?? '';
  const platform = env.platform ?? '';
  const touchPoints =
    typeof env.maxTouchPoints === 'number' && Number.isFinite(env.maxTouchPoints)
      ? env.maxTouchPoints
      : 0;

  const isIosDevice =
    /\b(?:iPhone|iPad|iPod)\b/i.test(ua) ||
    ((platform === 'MacIntel' || /\bMacintosh\b/i.test(ua)) && touchPoints > 1);

  if (
    isIosDevice &&
    /\bAppleWebKit\//i.test(ua) &&
    /\bSafari\//i.test(ua) &&
    !NON_SAFARI_IOS_RE.test(ua)
  ) {
    return 'ios-safari';
  }

  return 'unsupported';
}

export function isInstallDismissedTimestamp(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function createInitialReloadGuardState(
  hadController: boolean,
): UpdateReloadGuardState {
  return {
    hadController,
    reloading: false,
    userAppliedUpdate: false,
    pendingDeferredReload: false,
  };
}

export function computeUpdateReloadGuard(
  state: UpdateReloadGuardState,
  options: { deferUpdate?: boolean } = {},
): UpdateReloadGuardResult {
  const deferUpdate = Boolean(options.deferUpdate);

  // 1. One-shot guard: never trigger more than one reload.
  if (state.reloading) {
    return {
      shouldReload: false,
      nextState: { ...state, hadController: true },
    };
  }

  // 2. First-ever SW install + M1 clients.claim() must NEVER reload; mark controller active for future updates.
  if (!state.hadController && !state.userAppliedUpdate) {
    return {
      shouldReload: false,
      nextState: {
        hadController: true,
        reloading: false,
        userAppliedUpdate: false,
        pendingDeferredReload: false,
      },
    };
  }

  // 3. Explicit user confirmation in this tab always reloads once, even when deferUpdate is true.
  if (state.userAppliedUpdate) {
    return {
      shouldReload: true,
      nextState: {
        hadController: true,
        reloading: true,
        userAppliedUpdate: false,
        pendingDeferredReload: false,
      },
    };
  }

  // 4. External controllerchange while this tab is streaming, drafting, or holding a BYOK key.
  if (deferUpdate) {
    return {
      shouldReload: false,
      nextState: {
        hadController: true,
        reloading: false,
        userAppliedUpdate: false,
        pendingDeferredReload: true,
      },
    };
  }

  // 5. Genuine controller replacement while this tab is idle: one-shot reload.
  return {
    shouldReload: true,
    nextState: {
      hadController: true,
      reloading: true,
      userAppliedUpdate: false,
      pendingDeferredReload: false,
    },
  };
}

export async function clearAppCaches(
  cachesApi: CacheStorageLike | null | undefined,
  prefix: string = SW_CACHE_PREFIX,
): Promise<number> {
  if (!prefix || !cachesApi) {
    return 0;
  }

  let keysFn: CacheStorageLike['keys'];
  let deleteFn: CacheStorageLike['delete'];
  try {
    keysFn = cachesApi.keys;
    deleteFn = cachesApi.delete;
  } catch {
    return 0;
  }

  if (typeof keysFn !== 'function' || typeof deleteFn !== 'function') {
    return 0;
  }

  let keys: string[];
  try {
    keys = await keysFn.call(cachesApi);
  } catch {
    return 0;
  }

  if (!Array.isArray(keys)) {
    return 0;
  }

  const targets = keys.filter((key) => typeof key === 'string' && key.startsWith(prefix));
  if (targets.length === 0) {
    return 0;
  }

  const results = await Promise.allSettled(
    targets.map((key) => Promise.resolve().then(() => deleteFn.call(cachesApi, key))),
  );
  let deleted = 0;
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value === true) {
      deleted += 1;
    }
  }
  return deleted;
}

function samePwaSnapshot(a: PwaRuntimeSnapshot, b: PwaRuntimeSnapshot): boolean {
  return (
    a.isStandalone === b.isStandalone &&
    a.isOnline === b.isOnline &&
    a.installPlatform === b.installPlatform &&
    a.canPromptInstall === b.canPromptInstall &&
    a.updateAvailable === b.updateAvailable &&
    a.swRegistered === b.swRegistered
  );
}

function resolveDefaultRuntimeEnv(): PwaRuntimeEnv | null {
  if (typeof window === 'undefined') {
    return null;
  }
  let cachesApi: CacheStorageLike | null = null;
  try {
    if (typeof caches !== 'undefined') {
      cachesApi = caches;
    }
  } catch {
    cachesApi = null;
  }
  return {
    window: window as unknown as PwaWindowLike,
    navigator: typeof navigator !== 'undefined' ? (navigator as unknown as PwaNavigatorLike) : null,
    caches: cachesApi,
  };
}

function safeQueryMedia(
  win: PwaWindowLike,
  query: string,
): PwaMediaQueryListLike | null {
  if (typeof win.matchMedia !== 'function') {
    return null;
  }
  try {
    return win.matchMedia(query) ?? null;
  } catch {
    return null;
  }
}

function readServiceWorkerContainer(
  nav: PwaNavigatorLike | null | undefined,
): PwaServiceWorkerContainerLike | null {
  if (!nav) {
    return null;
  }
  try {
    const container = nav.serviceWorker;
    if (container && typeof container.register === 'function') {
      return container;
    }
    return null;
  } catch {
    return null;
  }
}

function readController(
  container: PwaServiceWorkerContainerLike | null | undefined,
): PwaServiceWorkerLike | null {
  if (!container) {
    return null;
  }
  try {
    return container.controller ?? null;
  } catch {
    return null;
  }
}

function isLiveWaitingWorker(
  worker: PwaServiceWorkerLike | null | undefined,
): worker is PwaServiceWorkerLike {
  return Boolean(worker && worker.state !== 'redundant');
}

function isLiveInstallingWorker(
  worker: PwaServiceWorkerLike | null | undefined,
): worker is PwaServiceWorkerLike {
  return Boolean(worker && worker.state !== 'redundant' && worker.state !== 'activated');
}

function hasLiveWaitingWorker(reg: PwaRegistrationLike | null): boolean {
  return isLiveWaitingWorker(reg?.waiting);
}

function readCachesApi(
  env: PwaRuntimeEnv,
): CacheStorageLike | null | undefined {
  try {
    if (env.caches !== undefined) {
      return env.caches;
    }
    return env.window?.caches ?? null;
  } catch {
    return null;
  }
}

function isBeforeInstallPromptEvent(event: Event): event is BeforeInstallPromptEvent {
  const candidate = event as Partial<BeforeInstallPromptEvent>;
  return typeof candidate.prompt === 'function';
}

export function createPwaController(
  options: CreatePwaControllerOptions = {},
): PwaController {
  const runtimeEnv =
    options.env !== undefined ? options.env : resolveDefaultRuntimeEnv();
  const win = runtimeEnv?.window ?? null;
  const nav = runtimeEnv?.navigator ?? null;

  if (!runtimeEnv || !win) {
    return {
      getSnapshot: () => INITIAL_PWA_RUNTIME_SNAPSHOT,
      promptInstall: async () => 'unavailable',
      applyUpdate: () => {},
      checkForUpdate: async () => false,
      clearOfflineCaches: async () => 0,
      dispose: () => {},
    };
  }

  const getDeferUpdate = options.getDeferUpdate ?? (() => false);
  const reloadPage =
    options.reload ??
    (() => {
      try {
        win.location?.reload?.();
      } catch {
        // Ignore restricted location reload errors.
      }
    });

  const standaloneMql = safeQueryMedia(win, '(display-mode: standalone)');
  const wcoMql = safeQueryMedia(win, '(display-mode: window-controls-overlay)');

  let disposed = false;
  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  let registration: PwaRegistrationLike | null = null;
  let appliedWaitingWorker: PwaServiceWorkerLike | null = null;
  let updateFoundCleanup: (() => void) | null = null;
  const workerCleanups = new Map<PwaServiceWorkerLike, () => void>();
  const cleanups: Array<() => void> = [];

  const readStandalone = (): boolean =>
    isStandaloneDisplay({
      isStandaloneDisplayMode: Boolean(standaloneMql?.matches || wcoMql?.matches),
      navigatorStandalone: nav?.standalone === true,
    });

  const computePlatform = (standalone: boolean, hasPrompt: boolean): InstallPlatform =>
    detectInstallPlatform({
      userAgent: nav?.userAgent,
      platform: nav?.platform,
      maxTouchPoints: nav?.maxTouchPoints,
      isStandaloneDisplayMode: standalone,
      navigatorStandalone: nav?.standalone === true,
      hasBeforeInstallPrompt: hasPrompt,
    });

  const initialStandalone = readStandalone();
  const initialOnline = typeof nav?.onLine === 'boolean' ? nav.onLine : true;

  let snapshot: PwaRuntimeSnapshot = {
    isStandalone: initialStandalone,
    isOnline: initialOnline,
    installPlatform: computePlatform(initialStandalone, false),
    canPromptInstall: false,
    updateAvailable: false,
    swRegistered: false,
  };

  const emit = (patch: Partial<PwaRuntimeSnapshot>) => {
    if (disposed) {
      return;
    }
    const next: PwaRuntimeSnapshot = { ...snapshot, ...patch };
    if (!samePwaSnapshot(snapshot, next)) {
      snapshot = next;
      options.onChange?.(snapshot);
    }
  };

  const onOnline = () => {
    emit({ isOnline: true });
  };

  const onOffline = () => {
    emit({ isOnline: false });
  };

  const onBeforeInstallPrompt = (event: Event) => {
    if (disposed) {
      return;
    }
    const standalone = readStandalone();
    if (standalone) {
      deferredPrompt = null;
      emit({
        isStandalone: true,
        canPromptInstall: false,
        installPlatform: 'standalone',
      });
      return;
    }
    if (!isBeforeInstallPromptEvent(event)) {
      return;
    }
    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    deferredPrompt = event;
    emit({
      isStandalone: false,
      canPromptInstall: true,
      installPlatform: computePlatform(false, true),
    });
  };

  const onAppInstalled = () => {
    if (disposed) {
      return;
    }
    deferredPrompt = null;
    const standalone = readStandalone();
    emit({
      isStandalone: standalone,
      canPromptInstall: false,
      installPlatform: computePlatform(standalone, false),
    });
  };

  const onDisplayModeChange = () => {
    if (disposed) {
      return;
    }
    const nextStandalone = readStandalone();
    if (nextStandalone) {
      deferredPrompt = null;
    }
    const canPrompt = !nextStandalone && deferredPrompt !== null;
    emit({
      isStandalone: nextStandalone,
      canPromptInstall: canPrompt,
      installPlatform: computePlatform(nextStandalone, canPrompt),
    });
  };

  if (typeof win.addEventListener === 'function') {
    win.addEventListener('online', onOnline);
    cleanups.push(() => win.removeEventListener?.('online', onOnline));

    win.addEventListener('offline', onOffline);
    cleanups.push(() => win.removeEventListener?.('offline', onOffline));

    win.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    cleanups.push(() =>
      win.removeEventListener?.('beforeinstallprompt', onBeforeInstallPrompt),
    );

    win.addEventListener('appinstalled', onAppInstalled);
    cleanups.push(() => win.removeEventListener?.('appinstalled', onAppInstalled));
  }

  for (const mql of [standaloneMql, wcoMql]) {
    if (!mql) {
      continue;
    }
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onDisplayModeChange);
      cleanups.push(() => mql.removeEventListener?.('change', onDisplayModeChange));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onDisplayModeChange);
      cleanups.push(() => mql.removeListener?.(onDisplayModeChange));
    }
  }

  const swContainer = readServiceWorkerContainer(nav);
  let guardState = createInitialReloadGuardState(Boolean(readController(swContainer)));

  const detachWorker = (worker: PwaServiceWorkerLike) => {
    const cleanup = workerCleanups.get(worker);
    if (cleanup) {
      cleanup();
      workerCleanups.delete(worker);
    }
  };

  const detachAllWorkers = () => {
    for (const cleanup of workerCleanups.values()) {
      cleanup();
    }
    workerCleanups.clear();
  };

  const pruneStaleWorkers = (keep?: PwaServiceWorkerLike | null) => {
    for (const [worker, cleanup] of workerCleanups.entries()) {
      if (
        worker !== keep &&
        worker !== registration?.installing &&
        worker !== registration?.waiting &&
        worker !== appliedWaitingWorker
      ) {
        cleanup();
        workerCleanups.delete(worker);
      }
    }
  };

  const trackWorker = (
    worker: PwaServiceWorkerLike,
    role: 'installing' | 'waiting',
  ) => {
    if (disposed || !swContainer) {
      return;
    }
    if (worker.state === 'activated' || worker.state === 'redundant') {
      detachWorker(worker);
      return;
    }
    if (workerCleanups.has(worker)) {
      if (
        role === 'waiting' ||
        (worker.state === 'installed' && Boolean(readController(swContainer)))
      ) {
        emit({ updateAvailable: true });
      }
      return;
    }

    // Detach any superseded workers that are no longer installing, waiting, or applied.
    pruneStaleWorkers(worker);

    if (
      role === 'waiting' ||
      (worker.state === 'installed' && Boolean(readController(swContainer)))
    ) {
      emit({ updateAvailable: true });
    }

    const onStateChange = () => {
      if (disposed) {
        return;
      }
      if (worker.state === 'installed' && Boolean(readController(swContainer))) {
        emit({ updateAvailable: true });
      }
      if (worker.state === 'activated') {
        detachWorker(worker);
        return;
      }
      if (worker.state === 'redundant') {
        if (appliedWaitingWorker === worker) {
          appliedWaitingWorker = null;
          guardState = { ...guardState, userAppliedUpdate: false };
        }
        detachWorker(worker);
        if (!hasLiveWaitingWorker(registration) && !guardState.pendingDeferredReload) {
          emit({ updateAvailable: false });
        }
      }
    };

    if (typeof worker.addEventListener === 'function') {
      worker.addEventListener('statechange', onStateChange);
      workerCleanups.set(worker, () => {
        worker.removeEventListener?.('statechange', onStateChange);
      });
    }
  };

  if (swContainer && win.isSecureContext !== false) {
    // Capture initial controller state and attach controllerchange BEFORE calling register().
    const onControllerChange = () => {
      if (disposed) {
        return;
      }
      appliedWaitingWorker = null;
      const { shouldReload, nextState } = computeUpdateReloadGuard(guardState, {
        deferUpdate: getDeferUpdate(),
      });
      guardState = nextState;
      if (shouldReload) {
        reloadPage();
      } else if (nextState.pendingDeferredReload) {
        emit({ updateAvailable: true });
      }
    };

    if (typeof swContainer.addEventListener === 'function') {
      swContainer.addEventListener('controllerchange', onControllerChange);
      cleanups.push(() =>
        swContainer.removeEventListener?.('controllerchange', onControllerChange),
      );
    }

    try {
      void Promise.resolve(
        swContainer.register(SW_SCRIPT_URL, {
          scope: '/',
          updateViaCache: 'none',
        }),
      )
        .then((reg) => {
          if (disposed || !reg) {
            return;
          }
          registration = reg;
          const liveWaiting = isLiveWaitingWorker(reg.waiting) ? reg.waiting : null;
          const liveInstalling = isLiveInstallingWorker(reg.installing) ? reg.installing : null;
          emit({
            swRegistered: true,
            ...(liveWaiting ? { updateAvailable: true } : {}),
          });

          if (liveWaiting) {
            trackWorker(liveWaiting, 'waiting');
          }
          if (liveInstalling) {
            trackWorker(liveInstalling, 'installing');
          }

          const onUpdateFound = () => {
            if (disposed) {
              return;
            }
            if (isLiveInstallingWorker(reg.installing)) {
              trackWorker(reg.installing, 'installing');
            }
            if (isLiveWaitingWorker(reg.waiting)) {
              trackWorker(reg.waiting, 'waiting');
            }
          };

          if (typeof reg.addEventListener === 'function') {
            reg.addEventListener('updatefound', onUpdateFound);
            updateFoundCleanup = () => {
              reg.removeEventListener?.('updatefound', onUpdateFound);
            };
          }
        })
        .catch(() => {
          // Fail gracefully in restricted/private contexts or blocked SW environments.
        });
    } catch {
      // Fail gracefully if register() throws synchronously.
    }
  }

  return {
    getSnapshot: () => snapshot,

    promptInstall: async (): Promise<InstallPromptOutcome> => {
      if (disposed || !deferredPrompt) {
        return 'unavailable';
      }
      if (readStandalone()) {
        deferredPrompt = null;
        emit({
          isStandalone: true,
          canPromptInstall: false,
          installPlatform: 'standalone',
        });
        return 'unavailable';
      }
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      emit({
        canPromptInstall: false,
        installPlatform: computePlatform(false, false),
      });

      try {
        await promptEvent.prompt();
        const choice = await Promise.resolve(promptEvent.userChoice);
        return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
      } catch {
        return 'unavailable';
      }
    },

    applyUpdate: (): void => {
      if (disposed) {
        return;
      }
      const waiting = registration?.waiting;
      if (isLiveWaitingWorker(waiting) && typeof waiting.postMessage === 'function') {
        trackWorker(waiting, 'waiting');
        appliedWaitingWorker = waiting;
        guardState = { ...guardState, userAppliedUpdate: true };
        try {
          const message: SwClientMessage = { type: 'SKIP_WAITING' };
          waiting.postMessage(message);
          return;
        } catch {
          if (appliedWaitingWorker === waiting) {
            appliedWaitingWorker = null;
          }
          guardState = { ...guardState, userAppliedUpdate: false };
        }
      } else if (
        waiting &&
        waiting.state === 'redundant' &&
        !guardState.pendingDeferredReload
      ) {
        emit({ updateAvailable: false });
      }

      if (guardState.pendingDeferredReload && !guardState.reloading) {
        guardState = {
          ...guardState,
          reloading: true,
          pendingDeferredReload: false,
        };
        reloadPage();
      }
    },

    checkForUpdate: async (): Promise<boolean> => {
      if (disposed || !registration || typeof registration.update !== 'function') {
        return false;
      }
      try {
        const result = await registration.update();
        if (disposed) {
          return false;
        }
        const updated = result && typeof result === 'object' ? result : registration;
        const liveInstalling = isLiveInstallingWorker(updated.installing)
          ? updated.installing
          : null;
        const liveWaiting = isLiveWaitingWorker(updated.waiting) ? updated.waiting : null;

        if (liveInstalling) {
          trackWorker(liveInstalling, 'installing');
        }
        if (liveWaiting) {
          trackWorker(liveWaiting, 'waiting');
          return true;
        }
        if (liveInstalling) {
          const hasController = Boolean(readController(swContainer));
          if (!hasController && !guardState.pendingDeferredReload) {
            emit({ updateAvailable: false });
          }
          return hasController;
        }
        if (guardState.pendingDeferredReload) {
          emit({ updateAvailable: true });
          return true;
        }
        emit({ updateAvailable: false });
        return false;
      } catch {
        return false;
      }
    },

    clearOfflineCaches: async (): Promise<number> => {
      if (disposed) {
        return 0;
      }
      return clearAppCaches(readCachesApi(runtimeEnv), SW_CACHE_PREFIX);
    },

    dispose: (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      deferredPrompt = null;
      appliedWaitingWorker = null;
      updateFoundCleanup?.();
      updateFoundCleanup = null;
      detachAllWorkers();
      for (const cleanup of cleanups) {
        cleanup();
      }
      cleanups.length = 0;
      registration = null;
    },
  };
}

export function usePwa(options?: UsePwaOptions): PwaState {
  const deferUpdateRef = useRef(Boolean(options?.deferUpdate));
  deferUpdateRef.current = Boolean(options?.deferUpdate);

  const onDismissInstallRef = useRef(options?.onDismissInstall);
  onDismissInstallRef.current = options?.onDismissInstall;

  const isStrictlyControlled =
    options?.installDismissedAt !== undefined && options?.onDismissInstall !== undefined;

  const [runtime, setRuntime] = useState<PwaRuntimeSnapshot>(INITIAL_PWA_RUNTIME_SNAPSHOT);
  const [localDismissedAt, setLocalDismissedAt] = useState<number | null>(null);
  const controllerRef = useRef<PwaController | null>(null);

  useEffect(() => {
    const controller = createPwaController({
      getDeferUpdate: () => deferUpdateRef.current,
      onChange: (next) => {
        setRuntime((prev) => (samePwaSnapshot(prev, next) ? prev : next));
      },
    });
    controllerRef.current = controller;
    const initial = controller.getSnapshot();
    setRuntime((prev) => (samePwaSnapshot(prev, initial) ? prev : initial));

    return () => {
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<InstallPromptOutcome> => {
    if (!controllerRef.current) {
      return 'unavailable';
    }
    return controllerRef.current.promptInstall();
  }, []);

  const dismissInstall = useCallback(() => {
    const ts = Date.now();
    if (!isStrictlyControlled) {
      setLocalDismissedAt(ts);
    }
    onDismissInstallRef.current?.(ts);
  }, [isStrictlyControlled]);

  const applyUpdate = useCallback(() => {
    controllerRef.current?.applyUpdate();
  }, []);

  const checkForUpdate = useCallback(async (): Promise<boolean> => {
    if (!controllerRef.current) {
      return false;
    }
    return controllerRef.current.checkForUpdate();
  }, []);

  const clearOfflineCaches = useCallback(async (): Promise<number> => {
    if (!controllerRef.current) {
      return 0;
    }
    return controllerRef.current.clearOfflineCaches();
  }, []);

  const installDismissed = isStrictlyControlled
    ? isInstallDismissedTimestamp(options?.installDismissedAt)
    : isInstallDismissedTimestamp(options?.installDismissedAt) ||
      isInstallDismissedTimestamp(localDismissedAt);

  return {
    ...runtime,
    installDismissed,
    promptInstall,
    dismissInstall,
    applyUpdate,
    checkForUpdate,
    clearOfflineCaches,
  };
}
