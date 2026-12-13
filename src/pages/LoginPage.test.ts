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

  it('flips the landing BrandMark to a waving cat saying Hi! on click and flips back on a second click', () => {
    act(() => {
      root.render(createElement(LoginPage));
    });

    const btn = container.querySelector('button[aria-pressed]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('aria-pressed')).toBe('false');

    const card = btn?.querySelector('.brand-flip-card');
    expect(card?.getAttribute('data-flipped')).toBe('false');
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('.brand-cat-wave')).toBeNull();

    // First click: flip to the waving cat
    act(() => {
      btn?.click();
    });

    expect(btn?.getAttribute('aria-pressed')).toBe('true');
    expect(card?.getAttribute('data-flipped')).toBe('true');
    expect(btn?.textContent).toContain('🐱');
    expect(btn?.textContent).toContain('👋');
    expect(container.querySelector('.brand-cat-wave')?.textContent).toBe('👋');

    const hiBubble = container.querySelector('[role="status"]');
    expect(hiBubble).not.toBeNull();
    expect(hiBubble?.textContent).toContain('Hi!');

    // Second click: flip back to the Healthy 365 logo
    act(() => {
      btn?.click();
    });

    expect(btn?.getAttribute('aria-pressed')).toBe('false');
    expect(card?.getAttribute('data-flipped')).toBe('false');
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('.brand-cat-wave')).toBeNull();
  });

  it('defines 3D flip and waving animations in CSS and respects prefers-reduced-motion', () => {
    const css = readFileSync(resolve('src/index.css'), 'utf8');
    expect(css).toContain('.brand-flip-scene');
    expect(css).toContain(".brand-flip-card[data-flipped='true']");
    expect(css).toContain('@keyframes brand-cat-wave');
    expect(css).toContain('@keyframes brand-hi-pop');

    const reducedMotionBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reducedMotionBlock).toContain('.brand-flip-card');
    expect(reducedMotionBlock).toContain('.brand-cat-wave');
    expect(reducedMotionBlock).toContain('.brand-hi-pop');
  });
});
