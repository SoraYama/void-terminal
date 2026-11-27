'use client';

import { useEffect, useState } from 'react';
import { ArrowClockwise, Globe } from '@phosphor-icons/react';
import { Emblem, Ornament } from '../../components/ui';
import type { Locale } from '../../lib/contracts';
import { safePreferences, type Preferences } from '../../lib/preferences';

const COPY: Record<
  Locale,
  {
    eyebrow: string;
    statusOffline: string;
    statusOnline: string;
    statusChecking: string;
    headingOffline: string;
    headingOnline: string;
    body: string;
    bodyOnline: string;
    safeTitle: string;
    safeBody: string;
    retry: string;
    retrying: string;
    home: string;
    stillOffline: string;
    switchLang: string;
  }
> = {
  'zh-CN': {
    eyebrow: 'AKASHA ARCHIVE · 虚空终端',
    statusOffline: '当前离线',
    statusOnline: '网络已恢复',
    statusChecking: '正在检查连接…',
    headingOffline: '虚空连接暂时中断',
    headingOnline: '网络已恢复连接',
    body: '当前设备未连接到网络，暂时无法进行 AI 考据对话或检索在线资料库。',
    bodyOnline: '设备已重新接入网络，点击下方“重新连接”即可恢复 AI 考据对话与在线资料库检索。',
    safeTitle: '本地记录依然安全',
    safeBody: '保存在此设备的对话历史与个人设置不会丢失；恢复网络后即可继续查阅与提问。',
    retry: '重新连接',
    retrying: '正在重连…',
    home: '返回首页',
    stillOffline: '仍未检测到可用网络，请检查连接后重试。',
    switchLang: '切换为英文',
  },
  en: {
    eyebrow: 'AKASHA ARCHIVE · VOID TERMINAL',
    statusOffline: 'Currently offline',
    statusOnline: 'Connection restored',
    statusChecking: 'Checking connection…',
    headingOffline: 'Archive connection paused',
    headingOnline: 'Connection restored',
    body: 'This device is offline. Live AI research chat and online archive queries require an active connection.',
    bodyOnline: 'Your device is back online. Select Retry below to return to live AI research chat and the online archive.',
    safeTitle: 'Local data stays safe',
    safeBody: 'Conversation history and preferences stored on this device remain intact. Reconnect whenever you are ready.',
    retry: 'Retry',
    retrying: 'Reconnecting…',
    home: 'Return home',
    stillOffline: 'Still unable to reach the server. Check your network and try again.',
    switchLang: 'Switch to Chinese',
  },
};

function HomeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M3.75 10.75L12 3.75L20.25 10.75V19.25C20.25 19.8 19.8 20.25 19.25 20.25H14.5V14.5H9.5V20.25H4.75C4.2 20.25 3.75 19.8 3.75 19.25V10.75Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function OfflineView() {
  const [locale, setLocale] = useState<Locale>('zh-CN');
  const [theme, setTheme] = useState<Preferences['theme']>('light');
  const [isOnline, setIsOnline] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('void.preferences');
      if (raw !== null) {
        const parsed = safePreferences(JSON.parse(raw));
        setLocale(parsed.locale);
        setTheme(parsed.theme);
      } else if (typeof navigator !== 'undefined' && /^en\b/i.test(navigator.language || '')) {
        setLocale('en');
      }
    } catch {
      if (typeof navigator !== 'undefined' && /^en\b/i.test(navigator.language || '')) {
        setLocale('en');
      }
    }

    if (typeof navigator !== 'undefined') {
      setIsOnline(Boolean(navigator.onLine));
    }

    const handleOnline = () => {
      setIsOnline(true);
      setRetryFailed(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setChecking(false);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;

    if (theme === 'system') {
      if (typeof window.matchMedia !== 'function') {
        root.dataset.theme = 'light';
        return undefined;
      }
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      if (!media) {
        root.dataset.theme = 'light';
        return undefined;
      }
      const applySystemTheme = () => {
        root.dataset.theme = media.matches ? 'dark' : 'light';
      };
      applySystemTheme();
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', applySystemTheme);
        return () => media.removeEventListener('change', applySystemTheme);
      }
      return undefined;
    }

    root.dataset.theme = theme;
    return undefined;
  }, [locale, theme]);

  async function handleRetry() {
    if (checking) return;
    setChecking(true);
    setRetryFailed(false);

    let controller: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      let signal: AbortSignal | undefined;
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        signal = AbortSignal.timeout(6000);
      } else if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        signal = controller.signal;
        timeoutId = setTimeout(() => controller?.abort(), 6000);
      }

      const res = await fetch('/api/status', {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      if (res.status > 0) {
        setIsOnline(true);
        if (window.location.pathname === '/offline') {
          window.location.assign('/');
        } else {
          window.location.reload();
        }
        return;
      }
      setIsOnline(false);
      setRetryFailed(true);
    } catch {
      setIsOnline(false);
      setRetryFailed(true);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      setChecking(false);
    }
  }

  const copy = COPY[locale];
  const statusLabel = checking
    ? copy.statusChecking
    : isOnline
      ? copy.statusOnline
      : copy.statusOffline;
  const heading = isOnline ? copy.headingOnline : copy.headingOffline;

  return (
    <main className="offline-page">
      <section className="offline-card" aria-labelledby="offline-title">
        <div className="offline-topbar">
          <div
            className="offline-status"
            data-online={isOnline ? 'true' : 'false'}
            role="status"
            aria-live="polite"
          >
            <span className={isOnline ? 'dot ready' : 'dot'} aria-hidden="true" />
            <span>{statusLabel}</span>
          </div>
          <button
            type="button"
            className="offline-lang-toggle"
            aria-label={copy.switchLang}
            onClick={() => setLocale((prev) => (prev === 'zh-CN' ? 'en' : 'zh-CN'))}
          >
            <Globe size={16} aria-hidden="true" />
            <span>{locale === 'zh-CN' ? 'EN' : '中文'}</span>
          </button>
        </div>

        <header className="offline-header">
          <Emblem />
          <div className="offline-header-text">
            <p className="eyebrow offline-eyebrow">{copy.eyebrow}</p>
            <h1 id="offline-title">{heading}</h1>
          </div>
        </header>

        <Ornament />

        <p className="offline-description">{isOnline ? copy.bodyOnline : copy.body}</p>

        <div className="offline-safe-note">
          <strong>{copy.safeTitle}</strong>
          <p>{copy.safeBody}</p>
        </div>

        {retryFailed ? (
          <p className="offline-feedback" role="alert">
            {copy.stillOffline}
          </p>
        ) : null}

        <div className="offline-actions">
          <button
            type="button"
            className="primary offline-action-primary"
            disabled={checking}
            onClick={() => void handleRetry()}
          >
            <ArrowClockwise
              size={18}
              aria-hidden="true"
              className={checking ? 'offline-spinning' : undefined}
            />
            <span>{checking ? copy.retrying : copy.retry}</span>
          </button>
          <a href="/" className="offline-action-secondary">
            <HomeIcon />
            <span>{copy.home}</span>
          </a>
        </div>
      </section>
    </main>
  );
}
