'use client';

import '../app/pwa-ui.css';
import {useState, type ReactNode} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Columns,
  DeviceMobile,
  Devices,
  DownloadSimple,
  Export,
  Layout,
  PlusSquare,
  Rows,
  Sparkle,
  WarningCircle,
  WifiHigh,
  WifiSlash,
  X,
} from '@phosphor-icons/react';
import type {Locale} from '../lib/contracts';
import type {DeploymentMode} from '../lib/deployment';
import {chatErrorText, type ChatFailure} from '../lib/chat-errors';
import {
  POSTURE_PREFERENCES,
  parseDuoPostureParam,
  type DevicePostureSnapshot,
  type PosturePreference,
  type ResolvedPosture,
} from '../lib/device-posture';
import {
  posturePreferenceDescription,
  posturePreferenceLabel,
  postureSourceLabel,
  resolvedPostureLabel,
  text,
  type Copy,
} from '../lib/i18n';
import type {InstallPlatform, InstallPromptOutcome} from '../lib/use-pwa';
import {Ornament} from './ui';

export const THEME_COLOR_LIGHT = '#f7f4ed';
export const THEME_COLOR_DARK = '#202e3e';
export const COMPOSER_MAX_HEIGHT_PX = 140;
export const OFFLINE_ERROR_SENTINEL = '__OFFLINE_SEND_GUARD__';

export interface ThemeColorMetaElementLike {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  remove(): void;
}

export interface ThemeColorDocumentLike {
  head: {
    querySelectorAll(selector: string): ArrayLike<ThemeColorMetaElementLike>;
    appendChild(node: ThemeColorMetaElementLike): unknown;
  } | null;
  createElement(tag: 'meta'): ThemeColorMetaElementLike;
}

function isNativeDocument(doc: Document | ThemeColorDocumentLike): doc is Document {
  return 'nodeType' in doc && doc.nodeType === 9;
}

export function themeColorForTheme(theme: 'light' | 'dark'): string {
  return theme === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
}

/**
 * Reconciles `<meta name="theme-color">` in WHATWG tree order (ASCII case-insensitive
 * per HTML §4.2.5.1) so runtime light/dark theme toggles override SSR media-scoped or
 * case-variant tags immediately.
 */
export function syncThemeColorMeta(
  doc: Document | ThemeColorDocumentLike | null | undefined,
  theme: 'light' | 'dark',
): string {
  const color = themeColorForTheme(theme);
  if (!doc?.head) return color;
  const existing = Array.from(doc.head.querySelectorAll('meta[name]')).filter(
    (el) => el.getAttribute('name')?.trim().toLowerCase() === 'theme-color',
  );
  if (existing.length > 0) {
    const primary = existing[0];
    primary.setAttribute('name', 'theme-color');
    primary.removeAttribute('media');
    primary.setAttribute('content', color);
    primary.setAttribute('data-void-theme-color', 'true');
    for (let i = 1; i < existing.length; i++) {
      existing[i].remove();
    }
    return color;
  }
  if (isNativeDocument(doc)) {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', color);
    meta.setAttribute('data-void-theme-color', 'true');
    doc.head?.appendChild(meta);
  } else {
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', color);
    meta.setAttribute('data-void-theme-color', 'true');
    doc.head?.appendChild(meta);
  }
  return color;
}

export function isAutoCollapsedPosture(posture: ResolvedPosture): boolean {
  return (
    posture === 'inner-portrait' ||
    posture === 'inner-landscape' ||
    posture === 'book-folded' ||
    posture === 'compact-landscape' ||
    posture === 'tabletop-folded'
  );
}

export interface SidebarPresentation {
  collapsed: boolean;
  autoCollapsedPosture: boolean;
  overlayExpanded: boolean;
}

export function resolveSidebarPresentation(
  posture: ResolvedPosture,
  persistedCollapsed: boolean,
  postureOverlayExpanded: boolean,
): SidebarPresentation {
  if (isAutoCollapsedPosture(posture)) {
    return {
      collapsed: !postureOverlayExpanded,
      autoCollapsedPosture: true,
      overlayExpanded: postureOverlayExpanded,
    };
  }
  return {
    collapsed: persistedCollapsed,
    autoCollapsedPosture: false,
    overlayExpanded: false,
  };
}

export function isSourceDrawerDocked(view: string, posture: ResolvedPosture): boolean {
  return view === 'chat' && (posture === 'inner-landscape' || posture === 'book-folded');
}

function splitUrlParts(url: string): {pathname: string; query: string; hash: string} {
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const queryIndex = withoutHash.indexOf('?');
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';
  return {pathname, query, hash};
}

export function mergeDuoPostureIntoUrl(targetUrl: string, currentSearch: string): string {
  const override = parseDuoPostureParam(currentSearch);
  if (!override) return targetUrl;
  const {pathname, query, hash} = splitUrlParts(targetUrl);
  const params = new URLSearchParams(query);
  params.set('duoPosture', override);
  const serialized = params.toString();
  return `${pathname}${serialized ? `?${serialized}` : ''}${hash}`;
}

export function stripDuoPostureFromUrl(url: string): string {
  const {pathname, query, hash} = splitUrlParts(url);
  if (!query) return url;
  const params = new URLSearchParams(query);
  if (!params.has('duoPosture')) return url;
  params.delete('duoPosture');
  const serialized = params.toString();
  return `${pathname}${serialized ? `?${serialized}` : ''}${hash}`;
}

export function clampComposerHeight(
  scrollHeight: number,
  maxHeight = COMPOSER_MAX_HEIGHT_PX,
): number {
  if (!Number.isFinite(scrollHeight) || scrollHeight <= 0) return 0;
  const safeMax = Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : COMPOSER_MAX_HEIGHT_PX;
  return Math.min(Math.ceil(scrollHeight), safeMax);
}

export function formatTerminalError(
  err: string | ChatFailure,
  locale: Locale,
  deploymentMode: DeploymentMode,
): string {
  if (err === OFFLINE_ERROR_SENTINEL) {
    return text(locale).pwaOfflineSendGuard;
  }
  return chatErrorText(err, locale, deploymentMode);
}

export function shouldShowPwaInstallCard(input: {
  isStandalone: boolean;
  installDismissed: boolean;
  canPromptInstall: boolean;
  installPlatform: InstallPlatform;
}): boolean {
  if (
    input.isStandalone ||
    input.installDismissed ||
    input.installPlatform === 'standalone' ||
    input.installPlatform === 'unsupported'
  ) {
    return false;
  }
  return input.canPromptInstall || input.installPlatform === 'ios-safari';
}

export interface SwUpdateUiInput {
  updateAvailable: boolean;
  dismissed: boolean;
  busy: boolean;
  hasUnsentDraft: boolean;
  hasByokApiKey: boolean;
}

export interface SwUpdateUiState {
  visible: boolean;
  canApplyNow: boolean;
  deferredByBusy: boolean;
  warnDraft: boolean;
  warnApiKey: boolean;
}

export function computeSwUpdateUiState(input: SwUpdateUiInput): SwUpdateUiState {
  const visible = input.updateAvailable && !input.dismissed;
  if (!visible) {
    return {
      visible: false,
      canApplyNow: false,
      deferredByBusy: false,
      warnDraft: false,
      warnApiKey: false,
    };
  }
  return {
    visible: true,
    canApplyNow: !input.busy,
    deferredByBusy: input.busy,
    warnDraft: !input.busy && input.hasUnsentDraft,
    warnApiKey: !input.busy && input.hasByokApiKey,
  };
}

export interface PwaInstallCardProps {
  installPlatform: InstallPlatform;
  canPromptInstall: boolean;
  isStandalone: boolean;
  installDismissed: boolean;
  onInstall: () => Promise<InstallPromptOutcome> | void;
  onOpenIosGuide: () => void;
  onDismiss: () => void;
  t: Copy;
  variant?: 'inline' | 'floating';
}

export function PwaInstallCard({
  installPlatform,
  canPromptInstall,
  isStandalone,
  installDismissed,
  onInstall,
  onOpenIosGuide,
  onDismiss,
  t,
  variant = 'inline',
}: PwaInstallCardProps) {
  const [installing, setInstalling] = useState(false);

  if (
    !shouldShowPwaInstallCard({
      isStandalone,
      installDismissed,
      canPromptInstall,
      installPlatform,
    })
  ) {
    return null;
  }

  const handleInstall = async () => {
    if (installing) return;
    setInstalling(true);
    try {
      await onInstall();
    } catch {
      // Ignore unexpected rejections from custom install handlers; button unlocks in finally.
    } finally {
      setInstalling(false);
    }
  };

  return (
    <section
      className={
        variant === 'floating'
          ? 'pwa-install-card pwa-install-card-floating'
          : 'pwa-install-card'
      }
      role="region"
      aria-label={t.pwaInstallTitle}
      data-install-platform={installPlatform}
    >
      <div className="pwa-install-copy">
        {canPromptInstall ? (
          <DownloadSimple size={20} className="pwa-install-icon" aria-hidden="true" />
        ) : (
          <DeviceMobile size={20} className="pwa-install-icon" aria-hidden="true" />
        )}
        <div className="pwa-install-text">
          <p className="pwa-install-title">{t.pwaInstallTitle}</p>
          <p className="pwa-install-body">{t.pwaInstallBody}</p>
        </div>
      </div>
      <div className="pwa-install-actions">
        {canPromptInstall ? (
          <button
            type="button"
            className="primary pwa-install-cta"
            disabled={installing}
            onClick={() => void handleInstall()}
          >
            <DownloadSimple size={18} aria-hidden="true" />
            {t.pwaInstallCta}
          </button>
        ) : (
          <button
            type="button"
            className="primary pwa-install-cta"
            onClick={onOpenIosGuide}
          >
            <DeviceMobile size={18} aria-hidden="true" />
            {t.pwaReopenGuide}
          </button>
        )}
        <button type="button" className="pwa-install-dismiss" onClick={onDismiss}>
          {t.pwaInstallDismiss}
        </button>
      </div>
    </section>
  );
}

export interface PwaIosGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  t: Copy;
}

export function PwaIosGuideDialog({open, onOpenChange, t}: PwaIosGuideDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="settings-dialog pwa-ios-guide-dialog">
          <Dialog.Title>{t.pwaIosGuideTitle}</Dialog.Title>
          <Dialog.Description className="muted">{t.pwaIosGuideNote}</Dialog.Description>
          <Dialog.Close className="dialog-close" aria-label={t.close}>
            <X size={24} />
          </Dialog.Close>
          <Ornament />
          <ol className="pwa-ios-steps">
            <li className="pwa-ios-step">
              <span className="pwa-ios-step-icon" aria-hidden="true">
                <Export size={20} />
              </span>
              <p>{t.pwaIosGuideStep1}</p>
            </li>
            <li className="pwa-ios-step">
              <span className="pwa-ios-step-icon" aria-hidden="true">
                <PlusSquare size={20} />
              </span>
              <p>{t.pwaIosGuideStep2}</p>
            </li>
          </ol>
          <div className="pwa-ios-guide-footer">
            <Dialog.Close asChild>
              <button type="button" className="primary">
                {t.close}
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export interface AppStatusToastsProps {
  isOnline: boolean;
  reconnectedNotice: boolean;
  onDismissReconnected: () => void;
  updateAvailable: boolean;
  updateDismissed: boolean;
  busy: boolean;
  hasUnsentDraft: boolean;
  hasByokApiKey: boolean;
  onApplyUpdate: () => void;
  onDismissUpdate: () => void;
  storageError?: boolean;
  t: Copy;
  floatingInstall?: ReactNode;
}

export function AppStatusToasts({
  isOnline,
  reconnectedNotice,
  onDismissReconnected,
  updateAvailable,
  updateDismissed,
  busy,
  hasUnsentDraft,
  hasByokApiKey,
  onApplyUpdate,
  onDismissUpdate,
  storageError = false,
  t,
  floatingInstall,
}: AppStatusToastsProps) {
  const updateState = computeSwUpdateUiState({
    updateAvailable,
    dismissed: updateDismissed,
    busy,
    hasUnsentDraft,
    hasByokApiKey,
  });

  if (
    isOnline &&
    !reconnectedNotice &&
    !updateState.visible &&
    !storageError &&
    !floatingInstall
  ) {
    return null;
  }

  return (
    <div className="pwa-toast-stack" aria-live="polite" aria-atomic="false">
      {!isOnline && (
        <div
          className="pwa-toast pwa-toast-offline"
          role="status"
          data-pwa-status="offline"
        >
          <WifiSlash size={18} className="pwa-toast-icon" aria-hidden="true" />
          <div className="pwa-toast-body">
            <p className="pwa-toast-title">{t.pwaOfflineBannerTitle}</p>
            <p className="pwa-toast-text">{t.pwaOfflineBannerBody}</p>
          </div>
        </div>
      )}

      {isOnline && reconnectedNotice && (
        <div
          className="pwa-toast pwa-toast-online"
          role="status"
          data-pwa-status="reconnected"
        >
          <WifiHigh size={18} className="pwa-toast-icon" aria-hidden="true" />
          <div className="pwa-toast-body">
            <p className="pwa-toast-title">{t.pwaReconnected}</p>
          </div>
          <button
            type="button"
            className="pwa-toast-close"
            aria-label={t.close}
            onClick={onDismissReconnected}
          >
            <X size={18} />
          </button>
        </div>
      )}

      {updateState.visible && (
        <div
          className="pwa-toast pwa-toast-update"
          role="status"
          data-pwa-status="update"
        >
          <Sparkle size={18} className="pwa-toast-icon" aria-hidden="true" />
          <div className="pwa-toast-body">
            <p className="pwa-toast-title">{t.pwaUpdateTitle}</p>
            <p className="pwa-toast-text">
              {updateState.deferredByBusy ? t.pwaUpdateDeferredBusy : t.pwaUpdateBody}
            </p>
            {updateState.warnDraft && (
              <p className="pwa-toast-warn">{t.pwaUpdateWarnDraft}</p>
            )}
            {updateState.warnApiKey && (
              <p className="pwa-toast-warn">{t.pwaUpdateWarnApiKey}</p>
            )}
          </div>
          <div className="pwa-toast-actions">
            <button
              type="button"
              className="primary"
              disabled={!updateState.canApplyNow}
              onClick={onApplyUpdate}
            >
              {t.pwaUpdateNow}
            </button>
            <button type="button" onClick={onDismissUpdate}>
              {t.pwaUpdateLater}
            </button>
          </div>
        </div>
      )}

      {storageError && (
        <div
          className="pwa-toast pwa-toast-storage storage-warning"
          role="status"
          data-pwa-status="storage"
        >
          <WarningCircle size={18} className="pwa-toast-icon" aria-hidden="true" />
          <div className="pwa-toast-body">
            <p className="pwa-toast-text">{t.storageError}</p>
          </div>
        </div>
      )}

      {floatingInstall}
    </div>
  );
}

function PostureIcon({mode}: {mode: PosturePreference}) {
  switch (mode) {
    case 'auto':
      return <Devices size={17} aria-hidden="true" />;
    case 'compact':
      return <DeviceMobile size={17} aria-hidden="true" />;
    case 'inner-portrait':
      return <Layout size={17} aria-hidden="true" />;
    case 'book':
      return <Columns size={17} aria-hidden="true" />;
    case 'tabletop':
      return <Rows size={17} aria-hidden="true" />;
  }
}

export interface PostureSwitcherProps {
  preference: PosturePreference;
  snapshot: DevicePostureSnapshot;
  locale: Locale;
  t: Copy;
  onChange: (next: PosturePreference) => void;
  compact?: boolean;
}

export function PostureSwitcher({
  preference,
  snapshot,
  locale,
  t,
  onChange,
  compact = false,
}: PostureSwitcherProps) {
  return (
    <div
      className={compact ? 'posture-switcher posture-switcher-compact' : 'posture-switcher'}
      data-duo-posture-switcher=""
    >
      <div className="posture-options" role="group" aria-label={t.postureLabel}>
        {POSTURE_PREFERENCES.map((mode) => (
          <button
            key={mode}
            type="button"
            className={preference === mode ? 'posture-option active' : 'posture-option'}
            aria-pressed={preference === mode}
            data-posture-option={mode}
            onClick={() => onChange(mode)}
          >
            <PostureIcon mode={mode} />
            <span>{posturePreferenceLabel(mode, locale)}</span>
          </button>
        ))}
      </div>
      {!compact && (
        <div className="posture-meta">
          <p className="muted posture-active-desc">
            {posturePreferenceDescription(preference, locale)}
          </p>
          <p
            className="muted posture-readout"
            data-resolved-posture={snapshot.posture}
            data-posture-source={snapshot.source}
          >
            <span>{resolvedPostureLabel(snapshot.posture, locale)}</span>
            <span aria-hidden="true"> · </span>
            <span>{postureSourceLabel(snapshot.source, locale)}</span>
          </p>
        </div>
      )}
    </div>
  );
}
