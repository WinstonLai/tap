// Coordinates unmount `pause_timer()` RPCs (e.g. browser Back navigation from AssessmentPage)
// so WelcomePage waits briefly for server active_seconds to bank before refreshing.

let pendingPause: Promise<unknown> | null = null;

export function trackPendingTimerPause(promise: Promise<unknown>): void {
  const wrapped = promise.catch(() => undefined).finally(() => {
    if (pendingPause === wrapped) {
      pendingPause = null;
    }
  });
  pendingPause = wrapped;
}

export async function waitForPendingTimerPause(timeoutMs = 2_000): Promise<void> {
  const current = pendingPause;
  if (!current) return;
  let timerId: number | null = null;
  try {
    await Promise.race([
      current,
      new Promise<void>((resolve) => {
        timerId = window.setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
  }
}
