import { describe, expect, it } from 'vitest';
import {
  clampZoom,
  computeCenteredZoom,
  prepareViewerScene,
  stepZoom,
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  VIEWER_ZOOM_STOPS,
} from './diagramViewer';

describe('diagramViewer helpers', () => {
  it('sanitizes candidate diagram scenes for read-only viewing', () => {
    const prepared = prepareViewerScene({
      elements: [
        { id: 'keep-1', type: 'rectangle', isDeleted: false },
        { id: 'drop-1', type: 'text', isDeleted: true },
        { id: 'keep-2', type: 'arrow' },
      ],
      appState: {
        viewBackgroundColor: '#000000',
        openDialog: { name: 'settings' },
      },
      files: {
        img1: { id: 'img1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==' },
      },
    });

    expect(prepared.elements).toHaveLength(2);
    expect(prepared.elements.map((e) => e.id)).toEqual(['keep-1', 'keep-2']);
    expect(prepared.appState).toEqual({ viewBackgroundColor: '#ffffff' });
    expect(prepared.files).toHaveProperty('img1');

    const empty = prepareViewerScene(null);
    expect(empty.elements).toEqual([]);
    expect(empty.appState).toEqual({ viewBackgroundColor: '#ffffff' });
    expect(empty.files).toEqual({});
  });

  it('steps cleanly through zoom presets in both directions', () => {
    expect(stepZoom(1, 'in')).toBe(1.25);
    expect(stepZoom(1, 'out')).toBe(0.75);

    // Arbitrary wheel/pinch zoom snaps to the next clean stop
    expect(stepZoom(0.87, 'in')).toBe(1);
    expect(stepZoom(0.87, 'out')).toBe(0.75);

    // Clamps at endpoints
    expect(stepZoom(VIEWER_ZOOM_STOPS[VIEWER_ZOOM_STOPS.length - 1], 'in')).toBe(
      VIEWER_ZOOM_STOPS[VIEWER_ZOOM_STOPS.length - 1],
    );
    expect(stepZoom(VIEWER_ZOOM_STOPS[0], 'out')).toBe(VIEWER_ZOOM_STOPS[0]);
  });

  it('keeps the viewport center pinned to the same scene coordinate when zooming', () => {
    const viewport = {
      width: 1200,
      height: 800,
      scrollX: -140,
      scrollY: 60,
      zoom: 1,
    };
    const centerSceneBefore = {
      x: viewport.width / 2 / viewport.zoom - viewport.scrollX,
      y: viewport.height / 2 / viewport.zoom - viewport.scrollY,
    };

    const next = computeCenteredZoom(viewport, 2);
    expect(next.zoom.value).toBe(2);

    const centerSceneAfter = {
      x: viewport.width / 2 / next.zoom.value - next.scrollX,
      y: viewport.height / 2 / next.zoom.value - next.scrollY,
    };

    expect(centerSceneAfter.x).toBeCloseTo(centerSceneBefore.x, 6);
    expect(centerSceneAfter.y).toBeCloseTo(centerSceneBefore.y, 6);
  });

  it('clamps extreme and non-finite zoom inputs safely', () => {
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampZoom(0.01)).toBe(VIEWER_MIN_ZOOM);
    expect(clampZoom(99)).toBe(VIEWER_MAX_ZOOM);

    const safe = computeCenteredZoom(
      { width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: 0 },
      10,
    );
    expect(safe.zoom.value).toBe(VIEWER_MAX_ZOOM);
    expect(Number.isFinite(safe.scrollX)).toBe(true);
    expect(Number.isFinite(safe.scrollY)).toBe(true);
  });
});
