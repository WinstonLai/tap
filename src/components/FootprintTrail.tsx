import { useEffect, useRef, useState, type CSSProperties } from 'react';

export type FootSide = 'left' | 'right';
export type StepPace = 'walk' | 'run';
export type FootprintVariant = 'human' | 'cat';

export interface FootprintStep {
  id: number;
  x: number;
  y: number;
  angleDeg: number;
  side: FootSide;
  pace: StepPace;
  variant: FootprintVariant;
  durationMs: number;
  createdAt: number;
}

export interface PointerSample {
  x: number;
  y: number;
  time: number;
}

export type NextFootprintResult =
  | { action: 'wait' }
  | { action: 'reset' }
  | { action: 'step'; step: FootprintStep };

export const MAX_FOOTPRINTS = 18;
export const WALK_STRIDE_PX = 46;
export const MIN_RUN_STRIDE_PX = 54;
export const MAX_RUN_STRIDE_PX = 68;
export const RUN_SPEED_THRESHOLD_PX_PER_MS = 0.75;
export const MAX_TELEPORT_DISTANCE_PX = 320;
export const WALK_LIFETIME_MS = 1500;
export const RUN_LIFETIME_MS = 1150;

/**
 * Pure stride & gait calculator for cursor-driven walking/running footprints.
 * Converts pointer delta & velocity into alternating left/right anatomical steps.
 */
export function computeNextFootprint(
  prev: PointerSample,
  curr: PointerSample,
  side: FootSide,
  id: number,
  variant: FootprintVariant = 'human',
): NextFootprintResult {
  const dx = curr.x - prev.x;
  const dy = curr.y - prev.y;
  const dist = Math.hypot(dx, dy);

  if (dist > MAX_TELEPORT_DISTANCE_PX) {
    return { action: 'reset' };
  }

  const dt = Math.max(curr.time - prev.time, 1);
  const speed = dist / dt;
  const pace: StepPace = speed >= RUN_SPEED_THRESHOLD_PX_PER_MS ? 'run' : 'walk';

  const stridePx =
    pace === 'run'
      ? MIN_RUN_STRIDE_PX +
        Math.min(1, (speed - RUN_SPEED_THRESHOLD_PX_PER_MS) / 1.5) *
          (MAX_RUN_STRIDE_PX - MIN_RUN_STRIDE_PX)
      : WALK_STRIDE_PX;

  if (dist < stridePx) {
    return { action: 'wait' };
  }

  const angleRad = Math.atan2(dy, dx);
  // 0deg points straight up (toes at top of SVG), matching travel direction.
  const angleDeg = (angleRad * 180) / Math.PI + 90;

  // Screen-space left perpendicular vector for unit direction (ux, uy) is (uy, -ux).
  const ux = dx / dist;
  const uy = dy / dist;
  const lateralPx = pace === 'run' ? 8 : 11;
  const perpSign = side === 'left' ? 1 : -1;

  return {
    action: 'step',
    step: {
      id,
      x: curr.x + uy * lateralPx * perpSign,
      y: curr.y - ux * lateralPx * perpSign,
      angleDeg,
      side,
      pace,
      variant,
      durationMs: pace === 'run' ? RUN_LIFETIME_MS : WALK_LIFETIME_MS,
      createdAt: curr.time,
    },
  };
}

/**
 * Left cat paw silhouette in a 26x26 coordinate space (4 toe beans + tri-lobed main pad).
 * Pass mirrored={true} for the right paw.
 */
export function CatPawSilhouette({ mirrored = false }: { mirrored?: boolean }) {
  return (
    <g transform={mirrored ? 'translate(26 0) scale(-1 1)' : undefined}>
      {/* 4 toe beans */}
      <ellipse cx="4.8" cy="11.2" rx="2.3" ry="3.0" transform="rotate(-24 4.8 11.2)" />
      <ellipse cx="9.8" cy="6.4" rx="2.45" ry="3.3" transform="rotate(-8 9.8 6.4)" />
      <ellipse cx="15.8" cy="6.0" rx="2.45" ry="3.3" transform="rotate(7 15.8 6.0)" />
      <ellipse cx="21.0" cy="10.4" rx="2.3" ry="3.0" transform="rotate(22 21.0 10.4)" />
      {/* Tri-lobed main paw pad */}
      <path d="M13 12.4 C15.6 12.4, 17.6 14.0, 18.8 16.4 C19.8 18.4, 19.3 21.4, 17.0 22.0 C15.5 22.4, 14.4 21.4, 13.0 21.4 C11.6 21.4, 10.5 22.4, 9.0 22.0 C6.7 21.4, 6.2 18.4, 7.2 16.4 C8.4 14.0, 10.4 12.4, 13 12.4 Z" />
    </g>
  );
}

export default function FootprintTrail({
  variant = 'human',
}: {
  variant?: FootprintVariant;
} = {}) {
  const [steps, setSteps] = useState<FootprintStep[]>([]);
  const lastSampleRef = useRef<PointerSample | null>(null);
  const nextSideRef = useRef<FootSide>('left');
  const nextIdRef = useRef(1);
  const pruneTimerRef = useRef<number | null>(null);
  const variantRef = useRef<FootprintVariant>(variant);

  useEffect(() => {
    variantRef.current = variant;
  }, [variant]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    if (reducedMotion || !finePointer) return;

    const schedulePrune = (list: FootprintStep[], now: number) => {
      if (pruneTimerRef.current !== null) {
        window.clearTimeout(pruneTimerRef.current);
        pruneTimerRef.current = null;
      }
      if (list.length === 0) return;

      let soonestMs = Infinity;
      for (const item of list) {
        const remaining = item.createdAt + item.durationMs - now;
        if (remaining < soonestMs) soonestMs = remaining;
      }

      pruneTimerRef.current = window.setTimeout(() => {
        pruneTimerRef.current = null;
        const currentNow = performance.now();
        setSteps((prev) => {
          const alive = prev.filter((item) => currentNow - item.createdAt < item.durationMs);
          schedulePrune(alive, currentNow);
          return alive;
        });
      }, Math.max(40, Math.ceil(soonestMs) + 20));
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      const now = performance.now();
      const curr: PointerSample = { x: e.clientX, y: e.clientY, time: now };

      const prev = lastSampleRef.current;
      if (!prev) {
        lastSampleRef.current = curr;
        return;
      }

      const result = computeNextFootprint(
        prev,
        curr,
        nextSideRef.current,
        nextIdRef.current,
        variantRef.current,
      );
      if (result.action === 'wait') return;
      if (result.action === 'reset') {
        lastSampleRef.current = curr;
        return;
      }

      lastSampleRef.current = curr;
      nextSideRef.current = nextSideRef.current === 'left' ? 'right' : 'left';
      nextIdRef.current += 1;

      setSteps((prevSteps) => {
        const alive = prevSteps.filter((item) => now - item.createdAt < item.durationMs);
        const next = [...alive, result.step].slice(-MAX_FOOTPRINTS);
        schedulePrune(next, now);
        return next;
      });
    };

    const resetOrigin = () => {
      lastSampleRef.current = null;
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', resetOrigin);
    window.addEventListener('blur', resetOrigin);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', resetOrigin);
      window.removeEventListener('blur', resetOrigin);
      if (pruneTimerRef.current !== null) {
        window.clearTimeout(pruneTimerRef.current);
        pruneTimerRef.current = null;
      }
    };
  }, []);

  if (steps.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-0 overflow-hidden select-none"
      aria-hidden="true"
      data-testid="footprint-trail"
    >
      {steps.map((step) => {
        const wrapperStyle: CSSProperties = {
          left: `${step.x.toFixed(1)}px`,
          top: `${step.y.toFixed(1)}px`,
          transform: `translate(-50%, -50%) rotate(${step.angleDeg.toFixed(1)}deg)`,
        };
        const svgStyle = {
          '--fp-dur': `${step.durationMs}ms`,
          '--fp-scale': step.pace === 'run' ? '1.08' : '1',
          color: step.pace === 'run' ? 'var(--login-footprint-run)' : 'var(--login-footprint-walk)',
        } as CSSProperties;

        return (
          <span key={step.id} className="absolute block" style={wrapperStyle}>
            {step.variant === 'cat' ? (
              <svg
                width="24"
                height="24"
                viewBox="0 0 26 26"
                fill="currentColor"
                style={svgStyle}
                className="login-footprint block"
                data-side={step.side}
                data-pace={step.pace}
                data-variant="cat"
              >
                <CatPawSilhouette mirrored={step.side === 'right'} />
              </svg>
            ) : (
              <svg
                width="20"
                height="32"
                viewBox="0 0 24 38"
                fill="currentColor"
                style={svgStyle}
                className="login-footprint block"
                data-side={step.side}
                data-pace={step.pace}
                data-variant="human"
              >
                {/* Left foot silhouette; mirrored horizontally for right foot */}
                <g transform={step.side === 'right' ? 'translate(24 0) scale(-1 1)' : undefined}>
                  {/* 5 toes (big toe on inner right side of left foot) */}
                  <ellipse cx="16.4" cy="5.6" rx="2.65" ry="3.35" transform="rotate(-6 16.4 5.6)" />
                  <ellipse cx="12.1" cy="4.7" rx="1.75" ry="2.55" transform="rotate(-3 12.1 4.7)" />
                  <ellipse cx="8.6" cy="5.7" rx="1.5" ry="2.25" transform="rotate(4 8.6 5.7)" />
                  <ellipse cx="5.7" cy="7.5" rx="1.3" ry="1.95" transform="rotate(10 5.7 7.5)" />
                  <ellipse cx="3.4" cy="10.0" rx="1.1" ry="1.65" transform="rotate(16 3.4 10.0)" />
                  {/* Forefoot & arched midfoot */}
                  <path d="M5.2 12.5 C7.5 10.2, 14.5 9.8, 17.8 12.4 C19.8 14.1, 19.6 17.6, 17.4 19.8 C15.4 21.8, 14.8 23.8, 15.1 25.8 L8.4 26.2 C6.4 22.8, 3.2 16.2, 5.2 12.5 Z" />
                  {/* Rounded heel */}
                  <ellipse cx="11.6" cy="31.5" rx="4.4" ry="5.1" transform="rotate(-4 11.6 31.5)" />
                </g>
              </svg>
            )}
          </span>
        );
      })}
    </div>
  );
}
