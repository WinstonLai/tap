// Re-renders an Excalidraw DiagramScene to a light-background PNG data URL in the browser.
// Used on ReviewPage & Word export so reviewers never trust candidate-uploaded diagram_png directly.
import type { DiagramScene } from '../types';
import { hasDiagramContent } from './diagramScene';
import { prepareViewerScene } from './diagramViewer';
import { configureExcalidrawAssets } from './excalidrawAssets';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read PNG blob'));
    reader.readAsDataURL(blob);
  });
}

export async function renderSceneToPng(scene: DiagramScene | null | undefined): Promise<string | null> {
  if (!hasDiagramContent(scene)) return null;
  const safeScene = prepareViewerScene(scene);
  if (!hasDiagramContent(safeScene)) return null;
  configureExcalidrawAssets();
  const { exportToBlob } = await import('@excalidraw/excalidraw');
  const blob = await exportToBlob({
    elements: safeScene.elements as never,
    appState: {
      exportBackground: true,
      viewBackgroundColor: '#ffffff',
      exportWithDarkMode: false,
    },
    files: (safeScene.files ?? {}) as never,
    mimeType: 'image/png',
    maxWidthOrHeight: 1600,
  });
  return blobToDataUrl(blob);
}
