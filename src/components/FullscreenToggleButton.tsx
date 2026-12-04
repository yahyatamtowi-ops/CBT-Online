import React, { useCallback, useEffect, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozFullScreenElement?: Element | null;
  mozCancelFullScreen?: () => Promise<void> | void;
  msFullscreenElement?: Element | null;
  msExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
}

// Tracks whether the user explicitly exited fullscreen via the toggle button or Escape key,
// so auto-fullscreen never fights manual user preference.
let userManuallyExitedFullscreen = false;
let hasAutoEnteredOnce = false;

export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as WebkitDocument;
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement as WebkitElement;
  return Boolean(
    root.requestFullscreen ||
      root.webkitRequestFullscreen ||
      root.mozRequestFullScreen ||
      root.msRequestFullscreen
  );
}

/**
 * Synchronously invokes the browser's Fullscreen API (zero delay) so it stays
 * inside the active user-activation call stack on both desktop & mobile browsers.
 */
export function requestDocumentFullscreenSync(): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (getFullscreenElement()) return Promise.resolve(true);

  const root = document.documentElement as WebkitElement;
  try {
    let result: Promise<void> | void;
    if (root.requestFullscreen) {
      result = root.requestFullscreen();
    } else if (root.webkitRequestFullscreen) {
      result = root.webkitRequestFullscreen();
    } else if (root.mozRequestFullScreen) {
      result = root.mozRequestFullScreen();
    } else if (root.msRequestFullscreen) {
      result = root.msRequestFullscreen();
    } else {
      return Promise.resolve(false);
    }

    if (result && typeof (result as Promise<void>).then === 'function') {
      return (result as Promise<void>)
        .then(() => true)
        .catch(() => false);
    }
    return Promise.resolve(Boolean(getFullscreenElement()));
  } catch {
    return Promise.resolve(false);
  }
}

export async function exitDocumentFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (!getFullscreenElement()) return true;
  const doc = document as WebkitDocument;
  try {
    if (doc.exitFullscreen) {
      await doc.exitFullscreen();
    } else if (doc.webkitExitFullscreen) {
      await doc.webkitExitFullscreen();
    } else if (doc.mozCancelFullScreen) {
      await doc.mozCancelFullScreen();
    } else if (doc.msExitFullscreen) {
      await doc.msExitFullscreen();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Mounted once at the root of the application.
 * Attempts instant zero-delay fullscreen on initial page mount (works directly in
 * PWA/kiosk/permissive environments) and synchronously enters fullscreen on the
 * very first user gesture anywhere in the app (pointerdown/touchstart/click/keydown),
 * while respecting manual fullscreen exit.
 */
export function AutoFullscreenController(): null {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!isFullscreenSupported()) return;

    let wasFullscreen = Boolean(getFullscreenElement());

    const onFullscreenChange = () => {
      const nowFullscreen = Boolean(getFullscreenElement());
      if (nowFullscreen) {
        hasAutoEnteredOnce = true;
        userManuallyExitedFullscreen = false;
      } else if (wasFullscreen && !nowFullscreen) {
        // User exited fullscreen (e.g. Escape key or system back gesture)
        userManuallyExitedFullscreen = true;
      }
      wasFullscreen = nowFullscreen;
    };

    const tryAutoEnter = (event?: Event) => {
      if (userManuallyExitedFullscreen || hasAutoEnteredOnce) return;
      if (getFullscreenElement()) {
        hasAutoEnteredOnce = true;
        return;
      }

      // Never intercept a direct click on the fullscreen toggle button itself
      if (event?.target instanceof Element) {
        if (event.target.closest('[data-testid="fullscreen-toggle-btn"]')) {
          return;
        }
      }

      void requestDocumentFullscreenSync().then((ok) => {
        if (ok) {
          hasAutoEnteredOnce = true;
        }
      });
    };

    // 1. Immediate zero-delay attempt on first access
    tryAutoEnter();

    // 2. Synchronous capture-phase fallback on the earliest possible user gesture
    const captureOpts: AddEventListenerOptions = { capture: true, passive: true };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('pointerdown', tryAutoEnter, captureOpts);
    window.addEventListener('touchstart', tryAutoEnter, captureOpts);
    window.addEventListener('click', tryAutoEnter, captureOpts);
    window.addEventListener('keydown', tryAutoEnter, captureOpts);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      window.removeEventListener('pointerdown', tryAutoEnter, true);
      window.removeEventListener('touchstart', tryAutoEnter, true);
      window.removeEventListener('click', tryAutoEnter, true);
      window.removeEventListener('keydown', tryAutoEnter, true);
    };
  }, []);

  return null;
}

export function FullscreenToggleButton({
  variant = 'header',
  className = '',
}: {
  variant?: 'landing' | 'header' | 'icon';
  className?: string;
}) {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    Boolean(getFullscreenElement())
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const syncState = () => {
      setIsFullscreen(Boolean(getFullscreenElement()));
    };
    document.addEventListener('fullscreenchange', syncState);
    document.addEventListener('webkitfullscreenchange', syncState);
    return () => {
      document.removeEventListener('fullscreenchange', syncState);
      document.removeEventListener('webkitfullscreenchange', syncState);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleToggleFullscreen = useCallback(async () => {
    setNotice(null);

    if (getFullscreenElement()) {
      userManuallyExitedFullscreen = true;
      const exited = await exitDocumentFullscreen();
      if (exited) {
        setIsFullscreen(false);
      }
      return;
    }

    if (!isFullscreenSupported()) {
      setNotice('Browser perangkat ini belum mendukung mode layar penuh.');
      return;
    }

    userManuallyExitedFullscreen = false;
    const entered = await requestDocumentFullscreenSync();
    if (entered) {
      hasAutoEnteredOnce = true;
      setIsFullscreen(true);
    } else {
      setNotice('Layar penuh dibatasi browser. Tekan F11 atau buka di tab baru.');
    }
  }, []);

  const baseStyle =
    variant === 'icon'
      ? isFullscreen
        ? 'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/95 dark:bg-indigo-950/90 text-indigo-700 dark:text-indigo-300 shadow-xs backdrop-blur transition hover:bg-indigo-100 dark:hover:bg-indigo-900'
        : 'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 shadow-xs backdrop-blur transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 dark:hover:border-indigo-500 dark:hover:bg-slate-800'
      : variant === 'landing'
        ? isFullscreen
          ? 'inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/95 dark:bg-indigo-950/80 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-200 shadow-xs backdrop-blur-sm transition-colors hover:bg-indigo-100 dark:hover:bg-indigo-900/80 whitespace-nowrap'
          : 'inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-xs backdrop-blur-sm transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-700 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300 whitespace-nowrap'
        : isFullscreen
          ? 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/70 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-200 transition-colors hover:bg-indigo-100 dark:hover:bg-indigo-900/80 whitespace-nowrap'
          : 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap';

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        onClick={handleToggleFullscreen}
        aria-pressed={isFullscreen}
        aria-label={
          isFullscreen
            ? 'Keluar dari Mode Layar Penuh'
            : 'Aktifkan Mode Layar Penuh'
        }
        title={isFullscreen ? 'Keluar Layar Penuh (Esc)' : 'Mode Layar Penuh (Fullscreen)'}
        data-testid="fullscreen-toggle-btn"
        className={`${baseStyle} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`}
      >
        {isFullscreen ? (
          <Minimize2
            className={variant === 'icon' ? 'h-4.5 w-4.5 shrink-0' : 'h-3.5 w-3.5 shrink-0'}
            aria-hidden="true"
          />
        ) : (
          <Maximize2
            className={variant === 'icon' ? 'h-4.5 w-4.5 shrink-0' : 'h-3.5 w-3.5 shrink-0'}
            aria-hidden="true"
          />
        )}
        {variant !== 'icon' && (
          <>
            <span className="hidden sm:inline">
              {isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
            </span>
            <span className="sm:hidden">
              {isFullscreen ? 'Normal' : 'Fullscreen'}
            </span>
          </>
        )}
      </button>

      {notice && (
        <div
          role="status"
          className={`absolute ${variant === 'landing' ? 'left-0' : 'right-0'} top-full z-50 mt-2 w-64 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/95 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200 shadow-lg`}
        >
          {notice}
        </div>
      )}
    </div>
  );
}
