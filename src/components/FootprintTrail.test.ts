// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FootprintTrail, {
  computeNextFootprint,
  MAX_FOOTPRINTS,
  MAX_TELEPORT_DISTANCE_PX,
  RUN_LIFETIME_MS,
  WALK_LIFETIME_MS,
  WALK_STRIDE_PX,
} from './FootprintTrail';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function mockMatchMedia(opts: { reducedMotion?: boolean; finePointer?: boolean }) {
  const { reducedMotion = false, finePointer = true } = opts;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches:
        query === '(prefers-reduced-motion: reduce)'
          ? reducedMotion
          : query === '(pointer: fine)'
            ? finePointer
            : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function dispatchMove(x: number, y: number) {
  const evt = new Event('pointermove') as PointerEvent;
  Object.defineProperties(evt, {
    clientX: { value: x },
    clientY: { value: y },
    pointerType: { value: 'mouse' },
  });
  window.dispatchEvent(evt);
}

describe('computeNextFootprint gait & geometry', () => {
  it('waits until pointer travels at least one walking stride', () => {
    const res = computeNextFootprint(
      { x: 100, y: 100, time: 0 },
      { x: 100 + WALK_STRIDE_PX - 1, y: 100, time: 200 },
      'left',
      1,
    );
    expect(res).toEqual({ action: 'wait' });
  });

  it('produces walking steps with correct heading angle and left/right lateral offset', () => {
    // Moving straight UP (dy = -50): heading should be 0deg, left foot offset -X, right foot offset +X
    const leftUp = computeNextFootprint(
      { x: 200, y: 200, time: 0 },
      { x: 200, y: 150, time: 200 },
      'left',
      1,
    );
    expect(leftUp.action).toBe('step');
    if (leftUp.action === 'step') {
      expect(leftUp.step.pace).toBe('walk');
      expect(leftUp.step.variant).toBe('human');
      expect(leftUp.step.durationMs).toBe(WALK_LIFETIME_MS);
      expect(leftUp.step.angleDeg).toBeCloseTo(0, 5);
      expect(leftUp.step.x).toBeLessThan(200);
      expect(leftUp.step.y).toBeCloseTo(150, 5);
    }

    const rightUp = computeNextFootprint(
      { x: 200, y: 150, time: 200 },
      { x: 200, y: 100, time: 400 },
      'right',
      2,
    );
    expect(rightUp.action).toBe('step');
    if (rightUp.action === 'step') {
      expect(rightUp.step.x).toBeGreaterThan(200);
      expect(rightUp.step.angleDeg).toBeCloseTo(0, 5);
    }

    // Moving straight RIGHT (dx = +50): heading should be 90deg
    const moveRight = computeNextFootprint(
      { x: 100, y: 100, time: 0 },
      { x: 150, y: 100, time: 200 },
      'left',
      3,
    );
    expect(moveRight.action).toBe('step');
    if (moveRight.action === 'step') {
      expect(moveRight.step.angleDeg).toBeCloseTo(90, 5);
      expect(moveRight.step.y).toBeLessThan(100);
    }
  });

  it('switches to running pace with longer stride and brisker lifetime on fast pointer movement', () => {
    // 50px in 40ms = 1.25 px/ms (running), which requires > 54px stride -> wait
    const tooShortForRun = computeNextFootprint(
      { x: 100, y: 100, time: 0 },
      { x: 150, y: 100, time: 40 },
      'left',
      1,
    );
    expect(tooShortForRun).toEqual({ action: 'wait' });

    // 70px in 40ms = 1.75 px/ms (running) -> step
    const runStep = computeNextFootprint(
      { x: 100, y: 100, time: 0 },
      { x: 170, y: 100, time: 40 },
      'right',
      2,
    );
    expect(runStep.action).toBe('step');
    if (runStep.action === 'step') {
      expect(runStep.step.pace).toBe('run');
      expect(runStep.step.durationMs).toBe(RUN_LIFETIME_MS);
    }
  });

  it('propagates the requested footprint variant onto spawned steps', () => {
    const catStep = computeNextFootprint(
      { x: 100, y: 100, time: 0 },
      { x: 160, y: 100, time: 200 },
      'left',
      7,
      'cat',
    );
    expect(catStep.action).toBe('step');
    if (catStep.action === 'step') {
      expect(catStep.step.variant).toBe('cat');
    }
  });

  it('resets origin instead of dropping a step on sudden teleport jumps', () => {
    const res = computeNextFootprint(
      { x: 10, y: 10, time: 0 },
      { x: 10 + MAX_TELEPORT_DISTANCE_PX + 20, y: 10, time: 16 },
      'left',
      1,
    );
    expect(res).toEqual({ action: 'reset' });
  });
});

describe('FootprintTrail component', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('spawns alternating left/right footprints on pointermove, caps count, and prunes expired steps', () => {
    mockMatchMedia({ reducedMotion: false, finePointer: true });
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    act(() => {
      root.render(createElement(FootprintTrail));
    });

    // Seed initial pointer position
    act(() => {
      dispatchMove(100, 300);
    });
    expect(container.querySelectorAll('.login-footprint').length).toBe(0);

    // Walk 3 steps smoothly
    act(() => {
      now += 150;
      dispatchMove(150, 300);
      now += 150;
      dispatchMove(200, 300);
      now += 150;
      dispatchMove(250, 300);
    });

    const prints = Array.from(container.querySelectorAll('.login-footprint'));
    expect(prints.length).toBe(3);
    expect(prints.map((el) => el.getAttribute('data-side'))).toEqual(['left', 'right', 'left']);
    expect(prints.map((el) => el.getAttribute('data-pace'))).toEqual(['walk', 'walk', 'walk']);
    // Right foot mirrors horizontally; left foot does not
    expect(prints[0].querySelector('g')?.getAttribute('transform')).toBeNull();
    expect(prints[1].querySelector('g')?.getAttribute('transform')).toContain('scale(-1 1)');

    // Spawn more than MAX_FOOTPRINTS rapid steps and ensure DOM count stays capped
    act(() => {
      for (let i = 0; i < MAX_FOOTPRINTS + 8; i++) {
        now += 40;
        dispatchMove(250 + (i % 2 === 0 ? 70 : 0), 300 + (i % 3) * 15);
      }
    });
    expect(container.querySelectorAll('.login-footprint').length).toBeLessThanOrEqual(MAX_FOOTPRINTS);

    // Advance past lifetime so prune timer clears all footprints
    act(() => {
      now += WALK_LIFETIME_MS + 200;
      vi.advanceTimersByTime(WALK_LIFETIME_MS + 200);
    });
    expect(container.querySelectorAll('.login-footprint').length).toBe(0);
  });

  it('switches spawned footprints between human and cat paw silhouettes when variant changes', () => {
    mockMatchMedia({ reducedMotion: false, finePointer: true });
    let now = 2000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    act(() => {
      root.render(createElement(FootprintTrail, { variant: 'human' }));
    });

    // Seed initial pointer position + 1 human step
    act(() => {
      dispatchMove(100, 300);
      now += 150;
      dispatchMove(160, 300);
    });

    let prints = Array.from(container.querySelectorAll('.login-footprint'));
    expect(prints.length).toBe(1);
    expect(prints[0].getAttribute('data-variant')).toBe('human');
    expect(prints[0].querySelectorAll('ellipse').length).toBe(6); // 5 toes + heel

    // Switch to cat paw prints and take 2 steps (right, then left)
    act(() => {
      root.render(createElement(FootprintTrail, { variant: 'cat' }));
    });
    act(() => {
      now += 150;
      dispatchMove(220, 300);
      now += 150;
      dispatchMove(280, 300);
    });

    prints = Array.from(container.querySelectorAll('.login-footprint'));
    expect(prints.map((el) => el.getAttribute('data-variant'))).toEqual(['human', 'cat', 'cat']);
    // Cat paw has 4 toe beans (ellipses) + 1 main pad (path), mirrored for right paw
    expect(prints[1].querySelectorAll('ellipse').length).toBe(4);
    expect(prints[1].querySelectorAll('path').length).toBe(1);
    expect(prints[1].getAttribute('data-side')).toBe('right');
    expect(prints[1].querySelector('g')?.getAttribute('transform')).toContain('scale(-1 1)');
    expect(prints[2].getAttribute('data-side')).toBe('left');
    expect(prints[2].querySelector('g')?.getAttribute('transform')).toBeNull();

    // Switch back to human footprints and take 1 step
    act(() => {
      root.render(createElement(FootprintTrail, { variant: 'human' }));
    });
    act(() => {
      now += 150;
      dispatchMove(340, 300);
    });

    prints = Array.from(container.querySelectorAll('.login-footprint'));
    expect(prints.map((el) => el.getAttribute('data-variant'))).toEqual(['human', 'cat', 'cat', 'human']);
  });

  it('does not spawn footprints when prefers-reduced-motion is enabled', () => {
    mockMatchMedia({ reducedMotion: true, finePointer: true });
    act(() => {
      root.render(createElement(FootprintTrail));
    });
    act(() => {
      dispatchMove(100, 100);
      dispatchMove(160, 100);
      dispatchMove(220, 100);
    });
    expect(container.querySelectorAll('.login-footprint').length).toBe(0);
  });

  it('does not spawn footprints on coarse-pointer (touch) devices', () => {
    mockMatchMedia({ reducedMotion: false, finePointer: false });
    act(() => {
      root.render(createElement(FootprintTrail));
    });
    act(() => {
      dispatchMove(100, 100);
      dispatchMove(160, 100);
    });
    expect(container.querySelectorAll('.login-footprint').length).toBe(0);
  });
});
