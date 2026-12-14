import type { DiagramScene } from './types';

export function sanitizeDiagramScene(
  elements: readonly Record<string, unknown>[] | unknown,
  appState?: Record<string, unknown>,
  files?: Record<string, unknown>,
): DiagramScene {
  const active = Array.isArray(elements)
    ? elements.filter((el): el is Record<string, unknown> => Boolean(el && typeof el === 'object' && !(el as Record<string, unknown>).isDeleted))
    : [];
  const minimalState: Record<string, unknown> = {};
  if (appState && typeof appState.viewBackgroundColor === 'string') {
    minimalState.viewBackgroundColor = appState.viewBackgroundColor;
  }

  // Prune orphaned file blobs (e.g. deleted pasted images) so shrinking a diagram actually frees DB budget.
  const prunedFiles: Record<string, unknown> = {};
  if (files && typeof files === 'object') {
    const usedFileIds = new Set<string>();
    for (const el of active) {
      if (typeof el.fileId === 'string' && el.fileId) {
        usedFileIds.add(el.fileId);
      }
    }
    for (const id of usedFileIds) {
      if (Object.prototype.hasOwnProperty.call(files, id)) {
        prunedFiles[id] = files[id];
      }
    }
  }

  return {
    elements: active,
    appState: minimalState,
    files: prunedFiles,
  };
}

export function hasDiagramContent(scene: DiagramScene | null | undefined): boolean {
  return Boolean(
    Array.isArray(scene?.elements) &&
      scene.elements.some((el) => Boolean(el && typeof el === 'object' && !el.isDeleted)),
  );
}
