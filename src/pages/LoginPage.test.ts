// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import LoginPage from './LoginPage';

// Tell React we are inside an act()-enabled test environment.
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('LoginPage brand icon Easter egg', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('flips the landing BrandMark to a smoothly blinking SVG cat on click and flips back on a second click', () => {
    act(() => {
      root.render(createElement(LoginPage));
    });

    const btn = container.querySelector('button[aria-pressed]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('aria-pressed')).toBe('false');

    const card = btn?.querySelector('.brand-flip-card');
    expect(card?.getAttribute('data-flipped')).toBe('false');
    expect(container.querySelectorAll('.brand-cat-eye').length).toBe(0);
    expect(container.querySelector('.brand-cat-head')).toBeNull();

    // First click: flip to the animated blinking cat SVG (no emojis or Hi! text bubble)
    act(() => {
      btn?.click();
    });

    expect(btn?.getAttribute('aria-pressed')).toBe('true');
    expect(card?.getAttribute('data-flipped')).toBe('true');
    expect(btn?.querySelectorAll('svg').length).toBe(2);
    expect(btn?.querySelectorAll('.brand-cat-eye').length).toBe(2);
    expect(btn?.querySelector('.brand-cat-head')).not.toBeNull();
    expect(btn?.querySelector('.brand-cat-ear')).not.toBeNull();
    expect(container.textContent).not.toContain('🐱');
    expect(container.textContent).not.toContain('👋');
    expect(container.querySelector('[role="status"]')).toBeNull();

    // Second click: flip back to the Healthy 365 logo and pause cat animations
    act(() => {
      btn?.click();
    });

    expect(btn?.getAttribute('aria-pressed')).toBe('false');
    expect(card?.getAttribute('data-flipped')).toBe('false');
    expect(container.querySelectorAll('.brand-cat-eye').length).toBe(0);
    expect(container.querySelector('.brand-cat-head')).toBeNull();
  });

  it('defines smooth blinking cat animations in CSS and respects prefers-reduced-motion', () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('.brand-flip-scene');
    expect(css).toContain(".brand-flip-card[data-flipped='true']");
    expect(css).toContain('@keyframes brand-cat-blink');
    expect(css).toContain('@keyframes brand-cat-head-bob');
    expect(css).toContain('@keyframes brand-cat-ear-twitch');

    const reducedMotionBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reducedMotionBlock).toContain('.brand-flip-card');
    expect(reducedMotionBlock).toContain('.brand-cat-eye');
    expect(reducedMotionBlock).toContain('.brand-cat-head');
    expect(reducedMotionBlock).toContain('.brand-cat-ear');
  });
});
