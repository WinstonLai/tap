import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

interface SparkSpec {
  left: string;
  top: string;
  size: number;
  color: string;
  dur: string;
  delay: string;
  kind: 'dot' | 'star';
}

const SPARKS: SparkSpec[] = [
  { left: '12%', top: '34%', size: 5, color: 'bg-emerald-500/70 dark:bg-emerald-300', dur: '11s', delay: '0s', kind: 'dot' },
  { left: '22%', top: '72%', size: 10, color: 'text-lime-500 dark:text-lime-300', dur: '13s', delay: '-3s', kind: 'star' },
  { left: '31%', top: '18%', size: 4, color: 'bg-cyan-500/70 dark:bg-cyan-300', dur: '9.5s', delay: '-5s', kind: 'dot' },
  { left: '44%', top: '86%', size: 9, color: 'text-emerald-500 dark:text-emerald-300', dur: '12s', delay: '-2s', kind: 'star' },
  { left: '58%', top: '12%', size: 5, color: 'bg-lime-500/70 dark:bg-lime-300', dur: '10.5s', delay: '-7s', kind: 'dot' },
  { left: '69%', top: '26%', size: 10, color: 'text-cyan-500 dark:text-cyan-300', dur: '14s', delay: '-4s', kind: 'star' },
  { left: '78%', top: '64%', size: 5, color: 'bg-rose-500/65 dark:bg-rose-300', dur: '11.5s', delay: '-1.5s', kind: 'dot' },
  { left: '86%', top: '38%', size: 9, color: 'text-amber-500 dark:text-amber-300', dur: '12.5s', delay: '-6s', kind: 'star' },
  { left: '16%', top: '54%', size: 4, color: 'bg-violet-500/65 dark:bg-violet-300', dur: '10s', delay: '-8s', kind: 'dot' },
  { left: '91%', top: '76%', size: 5, color: 'bg-emerald-500/70 dark:bg-emerald-300', dur: '13.5s', delay: '-2.5s', kind: 'dot' },
  { left: '37%', top: '78%', size: 4, color: 'bg-cyan-500/70 dark:bg-cyan-300', dur: '9s', delay: '-4.5s', kind: 'dot' },
  { left: '64%', top: '84%', size: 8, color: 'text-violet-500 dark:text-violet-300', dur: '15s', delay: '-9s', kind: 'star' },
];

const EQ_BARS = [
  { height: '55%', delay: '0s', tone: 'from-rose-500 to-amber-400 dark:from-rose-400 dark:to-amber-300' },
  { height: '90%', delay: '0.18s', tone: 'from-rose-500 to-emerald-500 dark:from-rose-400 dark:to-emerald-300' },
  { height: '70%', delay: '0.36s', tone: 'from-emerald-500 to-lime-400 dark:from-emerald-400 dark:to-lime-300' },
  { height: '100%', delay: '0.12s', tone: 'from-emerald-500 to-cyan-500 dark:from-emerald-400 dark:to-cyan-300' },
  { height: '65%', delay: '0.44s', tone: 'from-cyan-500 to-lime-400 dark:from-cyan-400 dark:to-lime-300' },
  { height: '82%', delay: '0.26s', tone: 'from-lime-500 to-emerald-500 dark:from-lime-400 dark:to-emerald-300' },
];

export default function LoginBackdrop({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof window === 'undefined' || !window.matchMedia) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = window.matchMedia('(pointer: fine)').matches;
    if (reducedMotion || !finePointer) return;

    let rafId = 0;
    let targetX = 0;
    let targetY = 0;

    const flush = () => {
      rafId = 0;
      el.style.setProperty('--px', targetX.toFixed(3));
      el.style.setProperty('--py', targetY.toFixed(3));
    };

    const onMove = (e: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w - 0.5) * 2;
      targetY = (e.clientY / h - 0.5) * 2;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onLeave = () => {
      targetX = 0;
      targetY = 0;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#f4fbf8] px-4 py-10 text-slate-900 transition-colors duration-300 dark:bg-[#041114] dark:text-white"
    >
      {/* Decorative animated wellness & Gen-Z aura backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden select-none" aria-hidden="true">
        {/* Base atmospheric radial wash */}
        <div className="login-bg-wash absolute inset-0" />

        {/* Subtle kinetic telemetry dot-grid */}
        <div className="login-dot-grid absolute inset-0 opacity-75" />

        {/* Liquid aurora mesh blobs (parallax depth -1) */}
        <div
          className="absolute inset-0 transition-transform duration-700 ease-out"
          style={{
            transform: 'translate3d(calc(var(--px, 0) * -14px), calc(var(--py, 0) * -14px), 0)',
          }}
        >
          <div className="login-aurora-a absolute -top-32 -left-24 h-[28rem] w-[28rem] rounded-full bg-emerald-300/35 blur-3xl dark:bg-emerald-400/25" />
          <div
            className="login-aurora-b absolute -top-20 right-[12%] h-[22rem] w-[22rem] rounded-full bg-lime-300/30 blur-3xl dark:bg-lime-400/18"
            style={{ animationDelay: '-4s' }}
          />
          <div className="login-aurora-b absolute -right-28 -bottom-28 h-[30rem] w-[30rem] rounded-full bg-cyan-300/30 blur-3xl dark:bg-cyan-400/22" />
          <div
            className="login-aurora-a absolute bottom-[6%] left-[10%] h-[22rem] w-[22rem] rounded-full bg-rose-300/22 blur-3xl dark:bg-rose-400/15"
            style={{ animationDelay: '-9s' }}
          />
          <div
            className="login-aurora-b absolute top-[40%] right-[18%] h-[18rem] w-[18rem] rounded-full bg-violet-300/22 blur-3xl dark:bg-violet-500/16"
            style={{ animationDelay: '-12s' }}
          />
        </div>

        {/* Sweeping heartbeat / active-zone pulse wave & concentric activity rings */}
        <div
          className="absolute inset-0 transition-transform duration-500 ease-out"
          style={{
            transform: 'translate3d(calc(var(--px, 0) * 6px), calc(var(--py, 0) * 6px), 0)',
          }}
        >
          <svg
            className="h-full w-full opacity-90"
            viewBox="0 0 1440 900"
            fill="none"
            preserveAspectRatio="xMidYMid slice"
          >
            <defs>
              <linearGradient id="pulse-grad-main" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" style={{ stopColor: 'var(--login-ecg-1)' }} stopOpacity="0" />
                <stop offset="25%" style={{ stopColor: 'var(--login-ecg-1)' }} stopOpacity="0.85" />
                <stop offset="55%" style={{ stopColor: 'var(--login-ecg-2)' }} stopOpacity="0.95" />
                <stop offset="80%" style={{ stopColor: 'var(--login-ecg-3)' }} stopOpacity="0.85" />
                <stop offset="100%" style={{ stopColor: 'var(--login-ecg-3)' }} stopOpacity="0" />
              </linearGradient>
              <linearGradient id="pulse-grad-echo" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" style={{ stopColor: 'var(--login-echo-1)' }} stopOpacity="0" />
                <stop offset="40%" style={{ stopColor: 'var(--login-echo-1)' }} stopOpacity="0.48" />
                <stop offset="75%" style={{ stopColor: 'var(--login-echo-2)' }} stopOpacity="0.48" />
                <stop offset="100%" style={{ stopColor: 'var(--login-echo-2)' }} stopOpacity="0" />
              </linearGradient>
              <filter id="neon-glow" x="-10%" y="-40%" width="120%" height="180%">
                <feGaussianBlur stdDeviation="3.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Distant rotating movement-ring arcs */}
            <g style={{ opacity: 'var(--login-ring-opacity)' }}>
              <circle
                cx="140"
                cy="170"
                r="165"
                stroke="var(--login-ring-1)"
                strokeWidth="1.5"
                strokeDasharray="110 42 36 60"
                className="login-spin-slow"
              />
              <circle
                cx="140"
                cy="170"
                r="130"
                stroke="var(--login-ring-2)"
                strokeWidth="1.2"
                strokeDasharray="72 56 24 80"
                className="login-spin-reverse"
              />
              <circle
                cx="1310"
                cy="740"
                r="190"
                stroke="var(--login-ring-3)"
                strokeWidth="1.5"
                strokeDasharray="140 50 40 70"
                className="login-spin-reverse"
              />
              <circle
                cx="1310"
                cy="740"
                r="148"
                stroke="var(--login-ring-4)"
                strokeWidth="1.2"
                strokeDasharray="85 45 30 65"
                className="login-spin-slow"
              />
            </g>

            {/* Subtle static heartbeat baseline */}
            <path
              d="M -40 520 L 210 520 L 245 495 L 272 548 L 302 435 L 330 578 L 358 490 L 385 520 L 660 520 L 692 500 L 716 544 L 742 448 L 768 568 L 796 496 L 824 520 L 1110 520 L 1144 494 L 1170 550 L 1200 438 L 1228 574 L 1256 492 L 1284 520 L 1480 520"
              stroke="var(--login-ecg-base)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Animated glowing ECG pulse */}
            <path
              d="M -40 520 L 210 520 L 245 495 L 272 548 L 302 435 L 330 578 L 358 490 L 385 520 L 660 520 L 692 500 L 716 544 L 742 448 L 768 568 L 796 496 L 824 520 L 1110 520 L 1144 494 L 1170 550 L 1200 438 L 1228 574 L 1256 492 L 1284 520 L 1480 520"
              stroke="url(#pulse-grad-main)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              filter="url(#neon-glow)"
              className="login-ecg-flow"
            />

            {/* Secondary flowing pace/recovery sine ribbon */}
            <path
              d="M -40 340 C 180 280, 320 400, 560 340 C 800 280, 960 400, 1200 330 C 1320 295, 1400 325, 1480 340"
              stroke="url(#pulse-grad-echo)"
              strokeWidth="1.75"
              strokeLinecap="round"
              className="login-ecg-flow-slow"
            />
          </svg>
        </div>

        {/* Rising ambient sparks & 4-point sparkles */}
        <div className="absolute inset-0">
          {SPARKS.map((s, idx) => {
            const style = {
              left: s.left,
              top: s.top,
              '--spark-dur': s.dur,
              '--spark-delay': s.delay,
            } as CSSProperties;

            if (s.kind === 'star') {
              return (
                <svg
                  key={idx}
                  style={style}
                  width={s.size}
                  height={s.size}
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className={`login-spark absolute ${s.color}`}
                >
                  <path d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z" />
                </svg>
              );
            }
            return (
              <span
                key={idx}
                style={{ ...style, width: s.size, height: s.size }}
                className={`login-spark absolute rounded-full ${s.color} shadow-[0_0_12px_currentColor]`}
              />
            );
          })}
        </div>

        {/* Floating glassmorphic wellness cards (parallax depth +1) */}
        <div
          className="absolute inset-0 transition-transform duration-500 ease-out"
          style={{
            transform: 'translate3d(calc(var(--px, 0) * 14px), calc(var(--py, 0) * 14px), 0)',
          }}
        >
          {/* TOP-LEFT: Daily Step Goal Ring & Streak */}
          <div className="login-float-a absolute top-[8%] left-[4%] hidden md:block lg:top-[10%] lg:left-[7%]">
            <div className="flex items-center gap-3.5 rounded-2xl border border-emerald-900/10 bg-white/75 px-4 py-3.5 shadow-[0_14px_36px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/15 dark:bg-white/[0.06] dark:shadow-[0_16px_48px_rgba(0,0,0,0.35)]">
              <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                <svg className="h-14 w-14 -rotate-90" viewBox="0 0 68 68" fill="none">
                  <defs>
                    <linearGradient id="step-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" style={{ stopColor: 'var(--login-ecg-1)' }} />
                      <stop offset="100%" style={{ stopColor: 'var(--login-ecg-2)' }} />
                    </linearGradient>
                  </defs>
                  <circle cx="34" cy="34" r="30" stroke="var(--login-step-track)" strokeWidth="5" />
                  <circle
                    cx="34"
                    cy="34"
                    r="30"
                    stroke="url(#step-ring-grad)"
                    strokeWidth="5"
                    strokeLinecap="round"
                    className="login-ring-breathe"
                  />
                </svg>
                {/* Crisp footsteps icon */}
                <svg className="absolute h-5 w-5 text-emerald-700 dark:text-lime-300" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8.5 3.5c1.7 0 2.8 1.6 2.5 3.8-.3 2.1-1.3 4.2-2.7 4.2-1.5 0-2.3-1.7-2.1-4.1.2-2.2 1-3.9 2.3-3.9zm-.4 9.5c1.2 0 2.1.9 2 2.1-.1 1.3-1 2.4-2.1 2.4-1.1 0-1.9-.9-1.8-2.2.1-1.3.8-2.3 1.9-2.3zm7.4-5.5c1.7 0 2.8 1.6 2.5 3.8-.3 2.1-1.3 4.2-2.7 4.2-1.5 0-2.3-1.7-2.1-4.1.2-2.2 1-3.9 2.3-3.9zm-.4 9.5c1.2 0 2.1.9 2 2.1-.1 1.3-1 2.4-2.1 2.4-1.1 0-1.9-.9-1.8-2.2.1-1.3.8-2.3 1.9-2.3z" />
                </svg>
              </div>

              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-lg font-bold tracking-tight text-slate-900 tabular-nums dark:text-white">10,000</span>
                  <span className="text-xs font-medium text-slate-600 dark:text-white/65">steps</span>
                </div>
                <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-lime-500/35 bg-lime-100/90 px-2 py-0.5 text-[11px] font-semibold text-lime-800 dark:border-lime-300/30 dark:bg-lime-400/15 dark:text-lime-300">
                  <svg className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M10.7 2.2c.2 2.2-1.2 3.7-2.1 4.8-1 1.2-1.6 2.3-1.6 3.8 0 2 1.4 3.7 3.3 3.9-1.1-.7-1.6-1.8-1.3-3 .2-1 .9-1.8 1.7-2.6.6 1.2 1.8 2 1.8 3.6 0 1.3-.7 2.4-1.8 3.1 2.7-.4 4.8-2.8 4.8-5.7 0-2.7-1.6-5.2-4.8-7.9z" />
                  </svg>
                  <span>7d streak</span>
                </div>
              </div>
            </div>
          </div>

          {/* TOP-RIGHT: Smart Meal / Grade A 0% Sugar Card */}
          <div className="login-float-b absolute top-[9%] right-[4%] hidden md:block lg:top-[11%] lg:right-[7%]">
            <div className="rounded-2xl border border-emerald-900/10 bg-white/75 px-4 py-3.5 shadow-[0_14px_36px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/15 dark:bg-white/[0.06] dark:shadow-[0_16px_48px_rgba(0,0,0,0.35)]">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/20 dark:text-emerald-300 dark:ring-emerald-300/30">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
                    <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
                  </svg>
                </span>
                <div>
                  <p className="text-xs font-semibold tracking-wide text-slate-900 dark:text-white">0% Sugar • Logged</p>
                  <p className="text-[11px] text-slate-600 dark:text-white/65">Fresh daily choice</p>
                </div>
              </div>

              {/* Iconic A / B / C / D nutrition grade pill strip */}
              <div className="mt-2.5 flex items-center gap-1.5">
                <span className="flex h-6 w-8 items-center justify-center rounded-md bg-emerald-700 text-xs font-extrabold text-white shadow-[0_2px_12px_rgba(5,150,105,0.35)] dark:bg-emerald-400 dark:text-slate-950 dark:shadow-[0_0_16px_rgba(52,211,153,0.65)]">
                  A
                </span>
                <span className="flex h-5 w-6 items-center justify-center rounded-md bg-lime-100 text-[11px] font-bold text-lime-800 dark:bg-lime-400/25 dark:text-lime-300/80">
                  B
                </span>
                <span className="flex h-5 w-6 items-center justify-center rounded-md bg-amber-100 text-[11px] font-bold text-amber-800 dark:bg-amber-400/20 dark:text-amber-300/70">
                  C
                </span>
                <span className="flex h-5 w-6 items-center justify-center rounded-md bg-rose-100 text-[11px] font-bold text-rose-800 dark:bg-rose-400/20 dark:text-rose-300/70">
                  D
                </span>
              </div>
            </div>
          </div>

          {/* BOTTOM-LEFT: Active Heart Rate Zone & Live Equalizer */}
          <div className="login-float-c absolute bottom-[9%] left-[4%] hidden md:block lg:bottom-[11%] lg:left-[8%]">
            <div className="rounded-2xl border border-emerald-900/10 bg-white/75 px-4 py-3.5 shadow-[0_14px_36px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/15 dark:bg-white/[0.06] dark:shadow-[0_16px_48px_rgba(0,0,0,0.35)]">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-100 text-rose-700 ring-1 ring-rose-500/20 dark:bg-rose-400/20 dark:text-rose-300 dark:ring-rose-300/30">
                    <svg className="login-heartbeat h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                    </svg>
                  </span>
                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-base font-bold text-slate-900 tabular-nums dark:text-white">142</span>
                      <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">bpm</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-white/65">Active zone • 30m</p>
                  </div>
                </div>

                {/* Live animated bar equalizer */}
                <div className="flex h-8 items-end gap-1">
                  {EQ_BARS.map((bar, idx) => (
                    <span
                      key={idx}
                      style={{ height: bar.height, animationDelay: bar.delay }}
                      className={`login-eq-bar w-1.5 rounded-full bg-gradient-to-t ${bar.tone}`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* BOTTOM-RIGHT: Sleep Wellness & Floating Points Reward Chip */}
          <div className="login-float-a absolute right-[4%] bottom-[9%] hidden md:block lg:right-[8%] lg:bottom-[11%]" style={{ animationDelay: '-3.2s' }}>
            <div className="relative rounded-2xl border border-emerald-900/10 bg-white/75 px-4 py-3.5 shadow-[0_14px_36px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/15 dark:bg-white/[0.06] dark:shadow-[0_16px_48px_rgba(0,0,0,0.35)]">
              {/* Pop-out floating points badge */}
              <div className="login-float-chip absolute -top-3.5 -right-3 inline-flex items-center gap-1 rounded-full border border-emerald-600/20 bg-gradient-to-r from-emerald-400 to-lime-300 px-2.5 py-0.5 text-[11px] font-extrabold text-slate-950 shadow-[0_4px_16px_rgba(16,185,129,0.3)] dark:border-amber-300/40 dark:from-emerald-500/85 dark:to-lime-500/85 dark:shadow-[0_0_20px_rgba(163,230,53,0.45)]">
                <svg className="h-3 w-3" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 0.5 L10 5.8 L15.5 6.3 L11.3 10 L12.6 15.4 L8 12.5 L3.4 15.4 L4.7 10 L0.5 6.3 L6 5.8 Z" />
                </svg>
                <span>+50 pts</span>
              </div>

              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 ring-1 ring-violet-500/20 dark:bg-violet-400/20 dark:text-violet-300 dark:ring-violet-300/30">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                </span>
                <div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-base font-bold text-slate-900 tabular-nums dark:text-white">7h 45m</span>
                    <span className="text-[11px] font-medium text-violet-700 dark:text-violet-300">sleep</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-white/65">Recharge goal hit</p>
                </div>
              </div>
            </div>
          </div>

          {/* WIDE-SCREEN MID-EDGE MICRO-PILLS */}
          <div className="login-float-chip absolute top-[46%] left-[3%] hidden items-center gap-2 rounded-full border border-emerald-900/10 bg-white/75 px-3.5 py-2 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md xl:flex dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:shadow-none" style={{ animationDelay: '-1.8s' }}>
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75 dark:bg-emerald-400" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500 dark:bg-emerald-300" />
            </span>
            <span>150m/wk active goal</span>
          </div>

          <div className="login-float-chip absolute top-[47%] right-[3%] hidden items-center gap-2 rounded-full border border-emerald-900/10 bg-white/75 px-3.5 py-2 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md xl:flex dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:shadow-none" style={{ animationDelay: '-3.4s' }}>
            <svg className="h-3.5 w-3.5 text-cyan-700 dark:text-cyan-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7V5a2 2 0 0 1 2-2h2" />
              <path d="M17 3h2a2 2 0 0 1 2 2v2" />
              <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
              <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
              <rect x="8" y="8" width="8" height="8" rx="1" />
            </svg>
            <span>Scan • Earn • Level up</span>
          </div>

          {/* MOBILE AMBIENT MINI-PILLS (uncluttered, tucked near edges) */}
          <div className="login-float-chip absolute top-4 left-4 flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/80 px-3 py-1 text-[11px] font-semibold text-lime-800 shadow-sm backdrop-blur-md md:hidden dark:border-white/15 dark:bg-white/[0.06] dark:text-lime-300 dark:shadow-none">
            <span>10k steps</span>
            <span className="text-slate-500 dark:text-white/40">•</span>
            <span className="text-slate-700 dark:text-white/80">7d streak</span>
          </div>
          <div className="login-float-chip absolute top-4 right-4 flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/80 px-3 py-1 text-[11px] font-semibold text-emerald-800 shadow-sm backdrop-blur-md md:hidden dark:border-white/15 dark:bg-white/[0.06] dark:text-emerald-300 dark:shadow-none" style={{ animationDelay: '-2.2s' }}>
            <span>Grade A</span>
            <span className="text-slate-500 dark:text-white/40">•</span>
            <span className="text-slate-700 dark:text-white/80">0% sugar</span>
          </div>
          <div className="login-float-chip absolute bottom-4 left-4 flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/80 px-3 py-1 text-[11px] font-semibold text-rose-800 shadow-sm backdrop-blur-md md:hidden dark:border-white/15 dark:bg-white/[0.06] dark:text-rose-300 dark:shadow-none" style={{ animationDelay: '-1.1s' }}>
            <span>142 bpm</span>
            <span className="text-slate-500 dark:text-white/40">•</span>
            <span className="text-slate-700 dark:text-white/80">active</span>
          </div>
          <div className="login-float-chip absolute right-4 bottom-4 flex items-center gap-1.5 rounded-full border border-emerald-900/10 bg-white/80 px-3 py-1 text-[11px] font-semibold text-violet-800 shadow-sm backdrop-blur-md md:hidden dark:border-white/15 dark:bg-white/[0.06] dark:text-violet-300 dark:shadow-none" style={{ animationDelay: '-3.1s' }}>
            <span>7h 45m</span>
            <span className="text-slate-500 dark:text-white/40">•</span>
            <span className="text-emerald-800 dark:text-lime-300">+50 pts</span>
          </div>
        </div>

        {/* Soft center vignette scrim so the centered login card always reads crisply */}
        <div className="login-vignette absolute inset-0" />
      </div>

      {/* Main foreground content */}
      <div className="login-card-enter relative z-10 w-full max-w-md">{children}</div>
    </div>
  );
}
