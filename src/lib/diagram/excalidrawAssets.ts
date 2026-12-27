// Points Excalidraw at the self-hosted fonts copied into dist/excalidraw-assets/fonts/ by vite-plugins/excalidrawFontsPlugin.ts,
// and provides the shared mount/ready lifecycle hook used by DiagramEditor & DiagramViewerModal.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

export function configureExcalidrawAssets(): void {
  // Only override in production builds where excalidrawFontsPlugin emits dist/excalidraw-assets/fonts/
  if (import.meta.env.PROD && typeof window !== 'undefined' && !window.EXCALIDRAW_ASSET_PATH) {
    window.EXCALIDRAW_ASSET_PATH = `${import.meta.env.BASE_URL}excalidraw-assets/`;
  }
}

export function useExcalidrawMount(onReady?: (api: ExcalidrawImperativeAPI) => void) {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);
  const readyScheduledRef = useRef(false);
  const readyRafRef = useRef<[number, number]>([0, 0]);
  const mountedRef = useRef(true);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    mountedRef.current = true;
    const fallback = window.setTimeout(() => setCanvasReady(true), 450);
    return () => {
      mountedRef.current = false;
      window.clearTimeout(fallback);
      if (readyRafRef.current[0]) window.cancelAnimationFrame(readyRafRef.current[0]);
      if (readyRafRef.current[1]) window.cancelAnimationFrame(readyRafRef.current[1]);
    };
  }, []);

  const handleExcalidrawAPI = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    if (!readyScheduledRef.current) {
      readyScheduledRef.current = true;
      readyRafRef.current[0] = window.requestAnimationFrame(() => {
        readyRafRef.current[1] = window.requestAnimationFrame(() => {
          if (!mountedRef.current) return;
          onReadyRef.current?.(api);
          setCanvasReady(true);
        });
      });
    }
  }, []);

  return { apiRef, canvasReady, handleExcalidrawAPI };
}
