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

/** Reactive hook so editors (CodeMirror, Excalidraw) update immediately when the user toggles light/dark theme. */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(getTheme);
  useEffect(() => {
    const onChange = (ev: Event) => {
      const detail = (ev as CustomEvent<Theme>).detail;
      setTheme(detail === 'dark' || detail === 'light' ? detail : getTheme());
    };
    window.addEventListener(THEME_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onChange);
  }, []);
  return theme;
}
