// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './ui';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('Modal accessibility, focus trap & Escape stacking', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('links aria-labelledby to heading, moves initial focus inside, traps Tab, and restores focus on close', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        'div',
        null,
        createElement('button', { id: 'trigger', type: 'button', onClick: () => setOpen(true) }, 'Open'),
        createElement(
          Modal,
          { open, title: 'Dialog Title', onClose: () => setOpen(false) },
          createElement('input', { id: 'first-input', 'data-autofocus': '' }),
          createElement('button', { id: 'last-btn', type: 'button', onClick: () => setOpen(false) }, 'Done'),
        ),
      );
    }

    act(() => {
      root.render(createElement(Harness));
    });

    const trigger = container.querySelector('#trigger') as HTMLButtonElement;
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    act(() => {
      trigger.click();
    });

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    const labelId = dialog.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    expect(document.getElementById(labelId!)?.textContent).toBe('Dialog Title');

    // Initial focus goes to [data-autofocus] input
    const input = container.querySelector('#first-input') as HTMLInputElement;
    const lastBtn = container.querySelector('#last-btn') as HTMLButtonElement;
    const closeBtn = dialog.querySelector('button[aria-label="Close modal"]') as HTMLButtonElement;
    expect(document.activeElement).toBe(input);

    // Tab from last focusable wraps to first focusable (Close button)
    lastBtn.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(closeBtn);

    // Shift+Tab from first focusable wraps to last focusable
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(lastBtn);

    // Escape closes modal and restores focus to trigger
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes only the top-most modal on Escape when multiple modals are open', () => {
    const closeBottom = vi.fn();
    const closeTop = vi.fn();

    function StackedHarness({ showTop }: { showTop: boolean }) {
      return createElement(
        'div',
        null,
        createElement(Modal, { open: true, title: 'Bottom Modal', onClose: closeBottom }, 'Bottom'),
        createElement(Modal, { open: showTop, title: 'Top Modal', onClose: closeTop }, 'Top'),
      );
    }

    act(() => {
      root.render(createElement(StackedHarness, { showTop: true }));
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

    expect(closeTop).toHaveBeenCalledTimes(1);
    expect(closeBottom).toHaveBeenCalledTimes(0);

    // Once top closes, next Escape closes the bottom modal
    act(() => {
      root.render(createElement(StackedHarness, { showTop: false }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(closeBottom).toHaveBeenCalledTimes(1);
  });
});
