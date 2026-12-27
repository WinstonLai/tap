import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import { Alert, Badge, Button } from '../components/ui';
import { applySystemThemeIfUnset, applyTheme, getTheme, toggleTheme } from './theme';

// Standard Tailwind sRGB hex equivalents for the light palette shades used across the UI.
const LIGHT_PALETTE: Record<string, string> = {
  white: '#ffffff',
  'slate-50': '#f8fafc',
  'slate-100': '#f1f5f9',
  'slate-200': '#e2e8f0',
  'slate-300': '#cbd5e1',
  'slate-400': '#94a3b8',
  'slate-500': '#64748b',
  'slate-600': '#475569',
  'slate-700': '#334155',
  'slate-800': '#1e293b',
  'slate-900': '#0f172a',
  'emerald-50': '#ecfdf5',
  'emerald-100': '#d1fae5',
  'emerald-200': '#a7f3d0',
  'emerald-300': '#6ee7b7',
  'emerald-400': '#34d399',
  'emerald-600': '#059669',
  'emerald-700': '#047857',
  'emerald-800': '#065f46',
  'emerald-900': '#064e3b',
  'amber-50': '#fffbeb',
  'amber-100': '#fef3c7',
  'amber-200': '#fde68a',
  'amber-300': '#fcd34d',
  'amber-400': '#fbbf24',
  'amber-700': '#b45309',
  'amber-800': '#92400e',
  'amber-900': '#78350f',
  'rose-50': '#fff1f2',
  'rose-100': '#ffe4e6',
  'rose-200': '#fecdd3',
  'rose-300': '#fda4af',
  'rose-400': '#fb7185',
  'rose-600': '#e11d48',
  'rose-700': '#be123c',
  'rose-800': '#9f1239',
  'rose-900': '#881337',
  'indigo-50': '#eef2ff',
  'indigo-100': '#e0e7ff',
  'indigo-200': '#c7d2fe',
  'indigo-300': '#a5b4fc',
  'indigo-400': '#818cf8',
  'indigo-700': '#4338ca',
  'indigo-800': '#3730a3',
  'sky-50': '#f0f9ff',
  'sky-100': '#e0f2fe',
  'sky-200': '#bae6fd',
  'sky-300': '#7dd3fc',
  'sky-400': '#38bdf8',
  'sky-700': '#0369a1',
  'sky-800': '#075985',
  'sky-900': '#0c4a6e',
};

function parseCssVariables(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const m of block.matchAll(/--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[m[1]] = m[2].toLowerCase();
  }
  return vars;
}

function loadThemePalettes(): { light: Record<string, string>; dark: Record<string, string> } {
  const css = readFileSync(resolve('src/index.css'), 'utf8');
  const themeBlock = css.match(/@theme\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const darkBlock = css.match(/\.dark\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const light = { ...LIGHT_PALETTE, ...parseCssVariables(themeBlock) };
  const dark = { ...light, ...parseCssVariables(darkBlock) };
  return { light, dark };
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractClassTokens(html: string): string[] {
  const match = html.match(/class="([^"]+)"/);
  return match ? match[1].trim().split(/\s+/) : [];
}

function resolveColorTokens(
  classes: string[],
  mode: 'light' | 'dark',
  palette: Record<string, string>,
  fallbackBg = 'surface',
): { fg: string; bg: string } {
  let fgToken = 'slate-800';
  let bgToken = fallbackBg;
  for (const cls of classes) {
    if (cls.startsWith('text-') && !cls.startsWith('text-xs') && !cls.startsWith('text-sm') && !cls.startsWith('text-lg')) {
      const token = cls.slice(5);
      if (palette[token]) fgToken = token;
    }
    if (cls.startsWith('bg-')) {
      const token = cls.slice(3);
      if (palette[token]) bgToken = token;
    }
  }
  if (mode === 'dark') {
    for (const cls of classes) {
      if (cls.startsWith('dark:text-')) {
        const token = cls.slice(10);
        if (palette[token]) fgToken = token;
      }
      if (cls.startsWith('dark:bg-')) {
        const token = cls.slice(8);
        if (palette[token]) bgToken = token;
      }
    }
  }
  return { fg: palette[fgToken], bg: palette[bgToken] };
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('UI theme isolation and WCAG AA contrast checks', () => {
  it('compiles Tailwind v4 dark: variants strictly to .dark class selectors (never prefers-color-scheme)', async () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('@custom-variant dark (&:where(.dark, .dark *));');

    const compiled = await compile(css, {
      loadStylesheet: async (id) => {
        if (id === 'tailwindcss') {
          return {
            content: readFileSync(resolve('node_modules/tailwindcss/index.css'), 'utf8'),
            base: resolve('node_modules/tailwindcss'),
          };
        }
        throw new Error(`Unexpected stylesheet import: ${id}`);
      },
      loadModule: async (id) => ({
        module: (await import(id)).default,
        base: process.cwd(),
      }),
    });

    const generated = compiled.build([
      'dark:text-rose-300',
      'dark:text-emerald-300',
      'dark:text-amber-300',
      'dark:text-sky-300',
      'dark:prose-invert',
      'prose-pre:bg-code-bg',
      'prose-pre:text-code-fg',
    ]);
    expect(generated).toContain(':where(.dark');
    expect(generated).not.toContain('prefers-color-scheme');
    expect(generated).toContain('var(--color-code-bg)');
    expect(generated).toContain('var(--color-code-fg)');
  });

  it('meets WCAG 2.1 AA contrast (>= 4.5:1) for all rendered Button, Badge, and Alert variants in light and dark themes', () => {
    const { light, dark } = loadThemePalettes();

    const buttonVariants = ['primary', 'secondary', 'danger', 'ghost'] as const;
    for (const variant of buttonVariants) {
      const html = renderToStaticMarkup(createElement(Button, { variant }, 'Action'));
      const classes = extractClassTokens(html);
      for (const [mode, palette] of [['light', light], ['dark', dark]] as const) {
        const { fg, bg } = resolveColorTokens(classes, mode, palette, 'surface');
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `Button(${variant}) in ${mode} mode (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const badgeTones = ['slate', 'emerald', 'amber', 'rose', 'indigo', 'sky'] as const;
    for (const tone of badgeTones) {
      const html = renderToStaticMarkup(createElement(Badge, { tone }, 'Label'));
      const classes = extractClassTokens(html);
      for (const [mode, palette] of [['light', light], ['dark', dark]] as const) {
        const { fg, bg } = resolveColorTokens(classes, mode, palette);
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `Badge(${tone}) in ${mode} mode (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const alertTones = ['rose', 'amber', 'emerald', 'sky'] as const;
    for (const tone of alertTones) {
      const html = renderToStaticMarkup(createElement(Alert, { tone }, 'Notice message'));
      const classes = extractClassTokens(html);
      for (const [mode, palette] of [['light', light], ['dark', dark]] as const) {
        const { fg, bg } = resolveColorTokens(classes, mode, palette);
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `Alert(${tone}) in ${mode} mode (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('meets WCAG 2.1 AA contrast (>= 4.5:1) for core body and semantic text tokens in both themes', () => {
    const { light, dark } = loadThemePalettes();

    const lightPairs: Array<[string, string]> = [
      ['slate-800', 'surface'],
      ['slate-700', 'surface'],
      ['slate-600', 'surface'],
      ['slate-500', 'surface'],
      ['slate-500', 'slate-50'],
      ['emerald-700', 'surface'],
      ['rose-700', 'surface'],
      ['amber-800', 'surface'],
      ['code-fg', 'code-bg'],
    ];
    for (const [fg, bg] of lightPairs) {
      const ratio = contrastRatio(light[fg], light[bg]);
      expect(ratio, `Light ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }

    const darkPairs: Array<[string, string]> = [
      ['slate-800', 'surface'],
      ['slate-700', 'surface'],
      ['slate-600', 'surface'],
      ['slate-500', 'surface'],
      ['slate-500', 'slate-50'],
      ['emerald-400', 'surface'],
      ['rose-400', 'surface'],
      ['amber-300', 'surface'],
      ['code-fg', 'code-bg'],
    ];
    for (const [fg, bg] of darkPairs) {
      const ratio = contrastRatio(dark[fg], dark[bg]);
      expect(ratio, `Dark ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }

    // Markdown component must use semantic code-bg/code-fg (never remapped text-slate-100)
    const uiSrc = readFileSync(resolve('src/components/ui.tsx'), 'utf8');
    expect(uiSrc).toContain('prose-pre:bg-code-bg');
    expect(uiSrc).toContain('prose-pre:text-code-fg');
    expect(uiSrc).not.toContain('prose-pre:text-slate-100');
  });

  it('prevents contrast regressions across src/ (no remapped dark text, invisible code blocks, or sub-AA badges/buttons)', () => {
    const files = collectSourceFiles(resolve('src'));
    const remappedDarkText = /\bdark:text-(?:emerald|amber|rose|indigo|sky)-[12]00\b/;
    const lowContrastHueText = /\btext-(?:emerald|amber|rose|indigo|sky)-600\b/;
    const remappedLightSlateText = /\b(?:prose-pre:)?text-slate-[123]00\b/;
    const lowContrastSlate400 = /\btext-slate-400\b/;
    const subAaWhiteOnEmeraldOrRose600 = /bg-(?:emerald|rose)-600[^\n"']*text-white|text-white[^\n"']*bg-(?:emerald|rose)-600/;

    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      expect(remappedDarkText.test(src), `${file} uses a remapped dark border shade as dark text`).toBe(false);
      expect(lowContrastHueText.test(src), `${file} uses low-contrast -600 hue text (use -700/-800 with dark: variant)`).toBe(false);
      expect(remappedLightSlateText.test(src), `${file} uses text-slate-100/200/300 which inverts to dark-on-dark in .dark (use text-code-fg or text-white)`).toBe(false);
      expect(lowContrastSlate400.test(src), `${file} uses text-slate-400 (2.5:1 in light mode — use text-slate-500)`).toBe(false);
      expect(subAaWhiteOnEmeraldOrRose600.test(src), `${file} uses white text on emerald-600/rose-600 (<4.5:1 — use -700)`).toBe(false);
    }
  });

  it('toggles .dark class on documentElement cleanly and persists theme preference', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });

    try {
      applyTheme('light');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);
      expect(getTheme()).toBe('light');

      expect(toggleTheme()).toBe('dark');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(true);
      expect(dom.window.localStorage.getItem('theme')).toBe('dark');

      expect(toggleTheme()).toBe('light');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);
      expect(dom.window.localStorage.getItem('theme')).toBe('light');

      // Explicit saved preference should not be overridden by OS theme changes
      expect(applySystemThemeIfUnset(true)).toBeNull();
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);

      // Without a saved preference, OS theme changes sync live
      dom.window.localStorage.removeItem('theme');
      expect(applySystemThemeIfUnset(true)).toBe('dark');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(true);
      expect(applySystemThemeIfUnset(false)).toBe('light');
      expect(dom.window.document.documentElement.classList.contains('dark')).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
      Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true });
    }
  });

  it('confines Excalidraw loading overlay inside a positioned host and provides full-screen toggle controls', () => {
    const editorSrc = readFileSync(resolve('src/components/DiagramEditor.tsx'), 'utf8');
    expect(editorSrc).toContain('excalidraw-host relative isolate');
    expect(editorSrc).toContain('Exit full screen');
    expect(editorSrc).toContain('Full screen');

    const viewerSrc = readFileSync(resolve('src/components/DiagramViewerModal.tsx'), 'utf8');
    expect(viewerSrc).toContain('excalidraw-host relative isolate');
    expect(viewerSrc).toContain('viewModeEnabled={true}');
    expect(viewerSrc).toContain('onLinkOpen=');
    expect(viewerSrc).not.toContain('onChange=');
    expect(viewerSrc).toContain('Exit full screen');

    const reviewSrc = readFileSync(resolve('src/pages/admin/CandidateReviewPage.tsx'), 'utf8');
    expect(reviewSrc).toContain('DiagramViewerModal');
    const reviewCardSrc = readFileSync(resolve('src/pages/admin/components/ReviewQuestionCard.tsx'), 'utf8');
    expect(reviewCardSrc).toContain('Full screen');
  });
});
