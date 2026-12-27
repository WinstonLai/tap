import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { trackPendingTimerPause } from './timerSync';
import type { Candidate } from '../types';

const HEARTBEAT_INTERVAL_MS = 30_000;
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const RETRY_COOLDOWN_MS = 5_000;

export type AccessErrorCode = 'ACCESS_EXPIRED' | 'ACCESS_NOT_STARTED' | 'ASSESSMENT_UNAVAILABLE';

export interface ActiveTimerOptions {
  enabled: boolean;
  initialSeconds: number;
  onCandidateUpdate?: (c: Candidate) => void;
  onAccessError?: (code: AccessErrorCode) => void;
}

export function useActiveTimer({
  enabled,
  initialSeconds,
  onCandidateUpdate,
  onAccessError,
}: ActiveTimerOptions) {
  const [activeSeconds, setActiveSeconds] = useState(initialSeconds);
  const [isPaused, setIsPaused] = useState(false);

  const lastActivityRef = useRef<number>(Date.now());
  const lastFailedAtRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  const heartbeatOfflineRef = useRef<boolean>(false);
  const hasActiveHeartbeatRef = useRef<boolean>(false);
  const heartbeatInFlightRef = useRef<boolean>(false);
  const pendingResumeRef = useRef<boolean>(false);
  const pauseSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const enabledRef = useRef<boolean>(enabled);
  enabledRef.current = enabled;
  const onUpdateRef = useRef(onCandidateUpdate);
  const onAccessErrorRef = useRef(onAccessError);
  onUpdateRef.current = onCandidateUpdate;
  onAccessErrorRef.current = onAccessError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Bank active time on SPA unmount (e.g. browser Back button) if a heartbeat session was active
      if (enabledRef.current && hasActiveHeartbeatRef.current && !isPausedRef.current) {
        isPausedRef.current = true;
        trackPendingTimerPause(Promise.resolve(supabase.rpc('pause_timer')));
      }
    };
  }, []);

  useEffect(() => {
    setActiveSeconds(initialSeconds);
  }, [initialSeconds]);

  const sendHeartbeat = useCallback(async () => {
    if (!enabled || heartbeatInFlightRef.current) return;
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - lastActivityRef.current > IDLE_TIMEOUT_MS) return;
    if (now - lastFailedAtRef.current < RETRY_COOLDOWN_MS) return;

    heartbeatInFlightRef.current = true;
    pendingResumeRef.current = false;
    const seqAtStart = pauseSeqRef.current;
    let shouldReHeartbeat = false;
    try {
      const { data, error } = await supabase.rpc('heartbeat');
      if (!mountedRef.current) return;
      if (error) {
        lastFailedAtRef.current = Date.now();
        heartbeatOfflineRef.current = true;
        const msg = String(error.message ?? '');
        if (msg.includes('ACCESS_EXPIRED')) onAccessErrorRef.current?.('ACCESS_EXPIRED');
        if (msg.includes('ACCESS_NOT_STARTED')) onAccessErrorRef.current?.('ACCESS_NOT_STARTED');
        if (msg.includes('ASSESSMENT_UNAVAILABLE')) onAccessErrorRef.current?.('ASSESSMENT_UNAVAILABLE');
        return;
      }
      // If pause() ran or the tab hid while heartbeat() was in flight, check whether the user
      // already returned to the tab before deciding whether to re-issue pause_timer() or resume.
      if (seqAtStart !== pauseSeqRef.current || document.visibilityState !== 'visible') {
        if (pendingResumeRef.current && document.visibilityState === 'visible') {
          shouldReHeartbeat = true;
        } else {
          Promise.resolve(supabase.rpc('pause_timer')).catch(() => undefined);
        }
        return;
      }
      if (data) {
        const c = data as Candidate;
        heartbeatOfflineRef.current = false;
        hasActiveHeartbeatRef.current = true;
        setActiveSeconds(c.active_seconds);
        isPausedRef.current = false;
        setIsPaused(false);
        onUpdateRef.current?.(c);
      }
    } catch {
      lastFailedAtRef.current = Date.now();
      heartbeatOfflineRef.current = true;
    } finally {
      heartbeatInFlightRef.current = false;
      if (shouldReHeartbeat && mountedRef.current && enabledRef.current) {
        queueMicrotask(() => {
          if (mountedRef.current && enabledRef.current) {
            void sendHeartbeat();
          }
        });
      }
    }
  }, [enabled]);

  const pause = useCallback(async () => {
    if (!enabled) return;
    pauseSeqRef.current += 1;
    pendingResumeRef.current = false;
    isPausedRef.current = true;
    if (mountedRef.current) setIsPaused(true);
    try {
      const { data } = await supabase.rpc('pause_timer');
      if (data && mountedRef.current) {
        const c = data as Candidate;
        setActiveSeconds(c.active_seconds);
        onUpdateRef.current?.(c);
      }
    } catch {
      // Best-effort pause: never throw on network errors (e.g. offline Save & exit or tab close)
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    // Immediate opening heartbeat
    void sendHeartbeat();

    const onActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (isPausedRef.current && document.visibilityState === 'visible') {
        if (now - lastFailedAtRef.current >= RETRY_COOLDOWN_MS) {
          void sendHeartbeat();
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void pause();
      } else {
        lastActivityRef.current = Date.now();
        if (heartbeatInFlightRef.current) {
          pendingResumeRef.current = true;
        } else {
          void sendHeartbeat();
        }
      }
    };

    const onOnline = () => {
      if (document.visibilityState === 'visible' && !isPausedRef.current) {
        lastFailedAtRef.current = 0;
        lastActivityRef.current = Date.now();
        void sendHeartbeat();
      }
    };

    const events = ['keydown', 'mousedown', 'mousemove', 'touchstart', 'scroll'] as const;
    for (const ev of events) window.addEventListener(ev, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityRef.current > IDLE_TIMEOUT_MS) {
        if (!isPausedRef.current) void pause();
      } else {
        void sendHeartbeat();
      }
    }, HEARTBEAT_INTERVAL_MS);

    // Local 1s visual tick while active, unpaused, and online (stops drifting when heartbeats are failing offline)
    const ticker = window.setInterval(() => {
      if (
        !isPausedRef.current &&
        !heartbeatOfflineRef.current &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        setActiveSeconds((s) => s + 1);
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
      window.clearInterval(ticker);
      for (const ev of events) window.removeEventListener(ev, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [enabled, sendHeartbeat, pause]);

  return { activeSeconds, isPaused, pause };
}
