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

  it('supports adaptive light and dark themes across backdrop canvas, cards, and footprint tokens', () => {
    const html = renderToStaticMarkup(createElement(LoginBackdrop, null, createElement('span', null, 'Portal')));
    expect(html).toContain('bg-[#f4fbf8]');
    expect(html).toContain('dark:bg-[#041114]');
    expect(html).toContain('login-bg-wash');
    expect(html).toContain('login-vignette');
    expect(html).toContain('var(--login-step-1)');

    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('--login-bg-wash');
    expect(css).toContain('--login-step-1');
    expect(css).toContain('--login-footprint-walk');
    expect(css).toContain('--login-footprint-run');
    expect(css).toContain('--login-footprint-glow');
    expect(css).toContain('@keyframes login-footprint-step');
    expect(css).toContain('.dark .login-dot-grid');
  });

  it('removes the heartbeat wave and cursor-following card parallax while keeping idle card bobbing', () => {
    const html = renderToStaticMarkup(createElement(LoginBackdrop, null, createElement('span', null, 'Portal')));
    expect(html).not.toContain('login-ecg-flow');
    expect(html).not.toContain('pulse-grad-main');
    expect(html).not.toContain('pulse-grad-echo');
    expect(html).not.toContain('--px');
    expect(html).not.toContain('--py');
    expect(html).toContain('login-float-a');
    expect(html).toContain('login-float-b');
    expect(html).toContain('login-float-c');
    expect(html).toContain('login-float-chip');

    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).not.toContain('login-ecg-flow');
    expect(css).not.toContain('landing-ecg-flow');
  });

  it('swaps the 10,000 steps ring icon between human footsteps and cat paw based on footprintVariant', () => {
    const humanHtml = renderToStaticMarkup(
      createElement(LoginBackdrop, null, createElement('span', null, 'Portal')),
    );
    expect(humanHtml).toContain('data-testid="step-ring-icon"');
    expect(humanHtml).toContain('data-variant="human"');
    expect(humanHtml).not.toContain('data-variant="cat"');

    const catHtml = renderToStaticMarkup(
      createElement(
        LoginBackdrop,
        { footprintVariant: 'cat' },
        createElement('span', null, 'Portal'),
      ),
    );
    expect(catHtml).toContain('data-testid="step-ring-icon"');
    expect(catHtml).toContain('data-variant="cat"');
    expect(catHtml).toContain('viewBox="0 0 26 26"');
  });

  it('disables landing animations cleanly under prefers-reduced-motion: reduce', () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const reducedMotionBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reducedMotionBlock).toContain('.login-aurora-a');
    expect(reducedMotionBlock).toContain('.login-footprint');
    expect(reducedMotionBlock).toContain('.login-ring-breathe');
  });
});
