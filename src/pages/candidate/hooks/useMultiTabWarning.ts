import { useEffect, useState } from 'react';

/**
 * Detects duplicate browser tabs open for the same candidate assessment via BroadcastChannel.
 */
export function useMultiTabWarning(
  canEdit: boolean,
  candidateId: string | undefined,
  assessmentId: string | undefined,
) {
  const [otherTabOpen, setOtherTabOpen] = useState(false);

  useEffect(() => {
    if (!canEdit || !candidateId || !assessmentId) return;
    if (typeof BroadcastChannel === 'undefined') return;
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = new BroadcastChannel(`h365_active_${candidateId}_${assessmentId}`);
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; tabId?: string } | null;
      if (!data || data.tabId === tabId) return;
      if (data.type === 'ping') {
        setOtherTabOpen(true);
        channel.postMessage({ type: 'pong', tabId });
      } else if (data.type === 'pong') {
        setOtherTabOpen(true);
      } else if (data.type === 'bye') {
        setOtherTabOpen(false);
        channel.postMessage({ type: 'ping', tabId });
      }
    };
    channel.addEventListener('message', onMessage);
    channel.postMessage({ type: 'ping', tabId });
    return () => {
      try {
        channel.postMessage({ type: 'bye', tabId });
      } catch {
        // channel may already be closed
      }
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  }, [canEdit, candidateId, assessmentId]);

  return { otherTabOpen, dismissOtherTabWarning: () => setOtherTabOpen(false) };
}
