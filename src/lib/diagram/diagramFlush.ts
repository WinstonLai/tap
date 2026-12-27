// Keeps DiagramEditor flush callbacks decoupled so Excalidraw stays out of the main bundle.
type FlushFn = () => Promise<void>;
type DirtyFn = () => boolean;

interface FlusherEntry {
  flush: FlushFn;
  isDirty?: DirtyFn;
}

const flushers = new Set<FlusherEntry>();

export function registerDiagramFlusher(flush: FlushFn, isDirty?: DirtyFn): () => void {
  const entry: FlusherEntry = { flush, isDirty };
  flushers.add(entry);
  return () => {
    flushers.delete(entry);
  };
}

export function hasDirtyDiagrams(): boolean {
  for (const entry of flushers) {
    if (entry.isDirty?.()) return true;
  }
  return false;
}

export async function flushAllDiagrams(): Promise<void> {
  await Promise.all([...flushers].map((entry) => entry.flush().catch(() => undefined)));
}
