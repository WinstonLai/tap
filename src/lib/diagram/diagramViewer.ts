import type { DiagramScene } from '../types';
import { sanitizeDiagramScene } from './diagramScene';

export const VIEWER_ZOOM_STOPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4] as const;
export const VIEWER_MIN_ZOOM = 0.1;
export const VIEWER_MAX_ZOOM = 5;

export interface ViewerViewportState {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  zoom: number;
}

/**
 * Clamps a zoom factor within safe interactive bounds.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, zoom));
}

/**
 * Picks the next clean zoom preset in the requested direction so toolbar +/-
 * clicks land on predictable percentages regardless of freehand wheel/pinch zoom.
 */
export function stepZoom(currentZoom: number, direction: 'in' | 'out'): number {
  const safe = clampZoom(currentZoom);
  const eps = 0.015;
  if (direction === 'in') {
    for (const stop of VIEWER_ZOOM_STOPS) {
      if (stop > safe + eps) return stop;
    }
    return VIEWER_ZOOM_STOPS[VIEWER_ZOOM_STOPS.length - 1];
  }
  for (let i = VIEWER_ZOOM_STOPS.length - 1; i >= 0; i -= 1) {
    if (VIEWER_ZOOM_STOPS[i] < safe - eps) return VIEWER_ZOOM_STOPS[i];
  }
  return VIEWER_ZOOM_STOPS[0];
}

/**
 * Computes new scrollX / scrollY so changing zoom keeps the viewport center pinned
 * to the same scene coordinate (matching Excalidraw's centered zoom math).
 */
export function computeCenteredZoom(
  state: ViewerViewportState,
  targetZoom: number,
): { scrollX: number; scrollY: number; zoom: { value: number } } {
  const prevZoom = state.zoom > 0 && Number.isFinite(state.zoom) ? state.zoom : 1;
  const nextZoom = clampZoom(targetZoom);
  const cx = Number.isFinite(state.width) ? state.width / 2 : 0;
  const cy = Number.isFinite(state.height) ? state.height / 2 : 0;
  const scrollX = (Number.isFinite(state.scrollX) ? state.scrollX : 0) + (cx / nextZoom - cx / prevZoom);
  const scrollY = (Number.isFinite(state.scrollY) ? state.scrollY : 0) + (cy / nextZoom - cy / prevZoom);
  return {
    scrollX,
    scrollY,
    zoom: { value: nextZoom },
  };
}

const SAFE_VIEWER_ELEMENT_TYPES = new Set([
  'rectangle',
  'diamond',
  'ellipse',
  'arrow',
  'line',
  'freedraw',
  'text',
  'image',
  'frame',
]);

/**
 * Sanitizes a candidate-submitted DiagramScene for read-only reviewer inspection:
 * strips deleted elements, drops non-drawing elements (iframe/embeddable/magicframe),
 * strips customData & external links, and normalizes the base background color to white.
 */
export function prepareViewerScene(scene: DiagramScene | null | undefined): DiagramScene {
  const cleaned = sanitizeDiagramScene(scene?.elements ?? [], undefined, scene?.files);
  const safeElements = cleaned.elements
    .filter((el) => typeof el.type === 'string' && SAFE_VIEWER_ELEMENT_TYPES.has(el.type))
    .filter((el) => {
      // Drop image elements whose referenced file was stripped (e.g. SVG / external URL / missing file)
      if (el.type === 'image') {
        const fid = typeof el.fileId === 'string' ? el.fileId : '';
        return Boolean(fid && cleaned.files && Object.prototype.hasOwnProperty.call(cleaned.files, fid));
      }
      return true;
    })
    .map((el) => {
      const copy = { ...el };
      delete copy.customData;
      delete copy.link;
      return copy;
    });
  // Re-run file pruning against surviving elements only
  const finalCleaned = sanitizeDiagramScene(safeElements, { viewBackgroundColor: '#ffffff' }, cleaned.files);
  return {
    elements: finalCleaned.elements,
    appState: {
      viewBackgroundColor: '#ffffff',
    },
    files: finalCleaned.files ?? {},
  };
}
