import { describe, expect, it } from 'vitest';
import { sanitizeDiagramScene, hasDiagramContent } from './diagramScene';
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
  it('sanitizes candidate diagram scenes for read-only viewing and prunes orphaned files & dangerous elements', () => {
    const prepared = prepareViewerScene({
      elements: [
        { id: 'keep-1', type: 'rectangle', isDeleted: false, link: 'https://evil.example', customData: { x: 1 } },
        { id: 'drop-1', type: 'text', isDeleted: true },
        { id: 'keep-2', type: 'arrow' },
        { id: 'keep-img', type: 'image', fileId: 'img1', isDeleted: false },
        { id: 'drop-iframe', type: 'iframe', isDeleted: false, customData: { generationData: { html: '<script>alert(1)</script>' } } },
        { id: 'drop-embed', type: 'embeddable', isDeleted: false, link: 'https://evil.example' },
        { id: 'drop-magic', type: 'magicframe', isDeleted: false },
      ],
      appState: {
        viewBackgroundColor: '#000000',
        openDialog: { name: 'settings' },
      },
      files: {
        img1: { id: 'img1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==' },
        orphanImg: { id: 'orphanImg', mimeType: 'image/png', dataURL: 'data:image/png;base64,BBBB' },
      },
    });

    expect(prepared.elements).toHaveLength(3);
    expect(prepared.elements.map((e) => e.id)).toEqual(['keep-1', 'keep-2', 'keep-img']);
    expect(prepared.elements[0]).not.toHaveProperty('customData');
    expect(prepared.elements[0]).not.toHaveProperty('link');
    expect(prepared.appState).toEqual({ viewBackgroundColor: '#ffffff' });
    expect(prepared.files).toHaveProperty('img1');
    expect(prepared.files).not.toHaveProperty('orphanImg');

    const empty = prepareViewerScene(null);
    expect(empty.elements).toEqual([]);
    expect(empty.appState).toEqual({ viewBackgroundColor: '#ffffff' });
    expect(empty.files).toEqual({});

    // Malformed non-array elements from REST API do not crash sanitizeDiagramScene or hasDiagramContent
    const malformed = { elements: {} as unknown as Record<string, unknown>[] };
    expect(sanitizeDiagramScene(malformed.elements).elements).toEqual([]);
    expect(hasDiagramContent(malformed)).toBe(false);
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

  it('strips SVG data URLs, external file URLs, and __proto__ file keys from diagram scenes', () => {
    const craftedFiles = JSON.parse(
      JSON.stringify({
        svgFile: { id: 'svgFile', mimeType: 'image/svg+xml', dataURL: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
        extFile: { id: 'extFile', mimeType: 'image/png', dataURL: 'https://attacker.example/track.png' },
        safeFile: { id: 'safeFile', mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==' },
        __proto__: { id: '__proto__', mimeType: 'image/png', dataURL: 'data:image/png;base64,AA==' },
      }),
    ) as Record<string, unknown>;

    const prepared = prepareViewerScene({
      elements: [
        { id: 'img-svg', type: 'image', fileId: 'svgFile' },
        { id: 'img-ext', type: 'image', fileId: 'extFile' },
        { id: 'img-safe', type: 'image', fileId: 'safeFile' },
        { id: 'img-proto', type: 'image', fileId: '__proto__' },
      ],
      files: craftedFiles,
    });

    expect(prepared.elements.map((e) => e.id)).toEqual(['img-safe']);
    expect(Object.keys(prepared.files ?? {})).toEqual(['safeFile']);
    expect(Object.getPrototypeOf(prepared.files)).toBe(Object.prototype);
  });
});
