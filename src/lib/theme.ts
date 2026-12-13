import { useEffect, useState } from 'react';
import { safeStorage } from './safeStorage';

export type Theme = 'light' | 'dark';

const THEME_CHANGE_EVENT = 'tap-theme-change';

export function getTheme(): Theme {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  const saved = safeStorage.getItem('theme');
  if (saved === 'dark' || saved === 'light') return saved;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function applyTheme(theme: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
  safeStorage.setItem('theme', theme);
  if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
    window.dispatchEvent(new window.CustomEvent<Theme>(THEME_CHANGE_EVENT, { detail: theme }));
  }
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

export function hasSavedThemePreference(): boolean {
  const saved = safeStorage.getItem('theme');
  return saved === 'dark' || saved === 'light';
}

export function applySystemThemeIfUnset(prefersDark: boolean): Theme | null {
  if (hasSavedThemePreference()) return null;
  const next: Theme = prefersDark ? 'dark' : 'light';
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', next === 'dark');
  }
  if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
    window.dispatchEvent(new window.CustomEvent<Theme>(THEME_CHANGE_EVENT, { detail: next }));
  }
  return next;
}

/** Reactive hook so editors, headers, and landing views update on manual toggle or OS theme changes. */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(getTheme);
  useEffect(() => {
    const onChange = (ev: Event) => {
      const detail = (ev as CustomEvent<Theme>).detail;
      setTheme(detail === 'dark' || detail === 'light' ? detail : getTheme());
    };
    window.addEventListener(THEME_CHANGE_EVENT, onChange);

    const media =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const onMediaChange = (ev: MediaQueryListEvent) => {
      const synced = applySystemThemeIfUnset(ev.matches);
      if (synced) setTheme(synced);
    };
    media?.addEventListener?.('change', onMediaChange);

    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onChange);
      media?.removeEventListener?.('change', onMediaChange);
    };
  }, []);
  return theme;
}
