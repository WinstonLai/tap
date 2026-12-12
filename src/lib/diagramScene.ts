import type { DiagramScene } from './types';

export function sanitizeDiagramScene(
  elements: readonly Record<string, unknown>[],
  appState?: Record<string, unknown>,
  files?: Record<string, unknown>,
): DiagramScene {
  const active = elements.filter((el) => el && !el.isDeleted);
  const minimalState: Record<string, unknown> = {};
  if (appState && typeof appState.viewBackgroundColor === 'string') {
    minimalState.viewBackgroundColor = appState.viewBackgroundColor;
  }
  return {
    elements: active,
    appState: minimalState,
    files: files ?? {},
  };
}

export function hasDiagramContent(scene: DiagramScene | null | undefined): boolean {
  return Boolean(scene?.elements && scene.elements.some((el) => el && !el.isDeleted));
}
