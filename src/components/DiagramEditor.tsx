import { useEffect, useRef } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { DiagramScene } from '../lib/types';
import { configureExcalidrawAssets } from '../lib/excalidrawAssets';
import { sanitizeDiagramScene } from '../lib/diagramScene';
import { renderSceneToPng } from '../lib/diagramSnapshot';
import { registerDiagramFlusher } from '../lib/diagramFlush';
import { getTheme } from '../lib/theme';

configureExcalidrawAssets();

export interface DiagramEditorProps {
  initialScene: DiagramScene | null;
  disabled?: boolean;
  onSaveDiagram: (scene: DiagramScene, pngDataUrl: string | null) => void;
}

/**
 * Excalidraw canvas wrapper.
 * IMPORTANT: Excalidraw's unmount swaps in an empty scene before parent cleanup runs, so we NEVER read
 * from the imperative API on unmount. Instead, we always persist from the latest `onChange` snapshot.
 */
export default function DiagramEditor({ initialScene, disabled, onSaveDiagram }: DiagramEditorProps) {
  const latestSceneRef = useRef<DiagramScene | null>(initialScene);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const onSaveRef = useRef(onSaveDiagram);
  onSaveRef.current = onSaveDiagram;

  const commitLatest = async () => {
    if (!dirtyRef.current || !latestSceneRef.current) return;
    dirtyRef.current = false;
    const scene = latestSceneRef.current;
    try {
      const png = await renderSceneToPng(scene);
      onSaveRef.current(scene, png);
    } catch {
      onSaveRef.current(scene, null);
    }
  };

  useEffect(() => {
    const unregister = registerDiagramFlusher(async () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      await commitLatest();
    });
    return () => {
      unregister();
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      void commitLatest();
    };
  }, []);

  const theme = getTheme();

  return (
    <div className="h-[520px] w-full overflow-hidden rounded-lg border border-slate-300 bg-surface">
      <Excalidraw
        theme={theme}
        viewModeEnabled={Boolean(disabled)}
        initialData={
          initialScene
            ? {
                elements: (initialScene.elements ?? []) as never,
                appState: (initialScene.appState ?? {}) as never,
                files: (initialScene.files ?? {}) as never,
              }
            : undefined
        }
        onChange={(elements, appState, files) => {
          if (disabled) return;
          latestSceneRef.current = sanitizeDiagramScene(
            elements as readonly Record<string, unknown>[],
            appState as unknown as Record<string, unknown>,
            files as unknown as Record<string, unknown>,
          );
          dirtyRef.current = true;
          if (timerRef.current) window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            void commitLatest();
          }, 1200);
        }}
      />
    </div>
  );
}
