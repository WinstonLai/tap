// Keeps DiagramEditor flush callbacks decoupled so Excalidraw stays out of the main bundle.
type FlushFn = () => Promise<void>;

const flushers = new Set<FlushFn>();

export function registerDiagramFlusher(fn: FlushFn): () => void {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}

export async function flushAllDiagrams(): Promise<void> {
  await Promise.all([...flushers].map((fn) => fn().catch(() => undefined)));
}
