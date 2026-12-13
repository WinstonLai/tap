import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import LoginBackdrop from './LoginBackdrop';

describe('LoginBackdrop animated wellness background', () => {
  it('renders children in front of an aria-hidden, pointer-events-none decorative backdrop', () => {
    const html = renderToStaticMarkup(
      createElement(LoginBackdrop, null, createElement('div', { 'data-testid': 'child' }, 'Sign in form')),
    );
    expect(html).toContain('Sign in form');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('pointer-events-none');
  });

  it('evokes daily wellness themes without explicitly naming Healthy 365 or H365', () => {
    const html = renderToStaticMarkup(createElement(LoginBackdrop, null, createElement('span', null, 'Portal')));
    expect(html).not.toMatch(/healthy\s*365|h365|hpb/i);
    expect(html).toContain('10,000');
    expect(html).toContain('7d streak');
    expect(html).toContain('142');
    expect(html).toContain('0% Sugar');
    expect(html).toContain('7h 45m');
    expect(html).toContain('+50 pts');
  });

  it('supports adaptive light and dark themes across backdrop canvas, cards, and SVG tokens', () => {
    const html = renderToStaticMarkup(createElement(LoginBackdrop, null, createElement('span', null, 'Portal')));
    expect(html).toContain('bg-[#f4fbf8]');
    expect(html).toContain('dark:bg-[#041114]');
    expect(html).toContain('login-bg-wash');
    expect(html).toContain('login-vignette');
    expect(html).toContain('var(--login-ecg-1)');

    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('--login-bg-wash');
    expect(css).toContain('--login-ecg-1');
    expect(css).toContain('.dark .login-dot-grid');
  });

  it('disables landing animations cleanly under prefers-reduced-motion: reduce', () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('.login-aurora-a');
    expect(css).toContain('.login-ecg-flow');
    expect(css).toContain('.login-ring-breathe');
  });
});
