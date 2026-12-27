import { useEffect, useRef, useState } from 'react';

export const WARN_WINDOW_MS = 30 * 60 * 1000;
export const CRITICAL_WINDOW_MS = 5 * 60 * 1000;

export function formatRemainingWindow(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

/**
 * Tracks the live countdown to `accessExpiresAt` (30s cadence normally, 1s cadence within the final hour)
 * and triggers a one-shot `refreshCandidate()` once the client clock reaches expiry.
 */
export function useAccessCountdown(
  accessExpiresAt: string | undefined,
  refreshCandidate: () => Promise<unknown>,
) {
  const [serverExpired, setServerExpired] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiryRefreshedRef = useRef(false);

  const expiresAtMs = accessExpiresAt ? Date.parse(accessExpiresAt) : Number.NaN;
  const remainingMs = Number.isFinite(expiresAtMs) ? expiresAtMs - nowMs : null;
  const isFinalHour = remainingMs !== null && remainingMs <= 60 * 60 * 1000;

  // Reset serverExpired only when the candidate's actual access_expires_at window changes (e.g. admin extension)
  useEffect(() => {
    expiryRefreshedRef.current = false;
    setServerExpired(false);
  }, [expiresAtMs]);

  useEffect(() => {
    if (!Number.isFinite(expiresAtMs)) return;
    setNowMs(Date.now());
    const tickMs = expiresAtMs - Date.now() <= 60 * 60 * 1000 ? 1000 : 30_000;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= expiresAtMs && !expiryRefreshedRef.current) {
        expiryRefreshedRef.current = true;
        void refreshCandidate();
      }
    }, tickMs);
    return () => window.clearInterval(id);
  }, [expiresAtMs, isFinalHour, refreshCandidate]);

  return { remainingMs, serverExpired, setServerExpired };
}
