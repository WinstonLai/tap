import type { DiagramScene } from '../types';

const FORBIDDEN_FILE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const validatedFileEntries = new WeakMap<object, string>();

export function isSafeDiagramFileEntry(entry: unknown): entry is Record<string, unknown> {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const dataURL = (entry as Record<string, unknown>).dataURL;
  if (typeof dataURL !== 'string') return false;
  if (validatedFileEntries.get(entry) === dataURL) return true;
  if (!SAFE_IMAGE_DATA_URL_RE.test(dataURL)) return false;
  validatedFileEntries.set(entry, dataURL);
  return true;
}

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

  // Prune orphaned or unsafe file blobs (e.g. deleted pasted images, SVG payloads, external URLs, or prototype keys)
  const prunedFiles: Record<string, unknown> = {};
  if (files && typeof files === 'object' && !Array.isArray(files)) {
    const usedFileIds = new Set<string>();
    for (const el of active) {
      if (typeof el.fileId === 'string' && el.fileId && !FORBIDDEN_FILE_KEYS.has(el.fileId)) {
        usedFileIds.add(el.fileId);
      }
    }
    for (const id of usedFileIds) {
      if (!Object.prototype.hasOwnProperty.call(files, id)) continue;
      const entry = files[id];
      if (!isSafeDiagramFileEntry(entry)) continue;
      Object.defineProperty(prunedFiles, id, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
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
