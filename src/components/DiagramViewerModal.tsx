import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import type { DiagramScene, RubricHit } from '../lib/types';
import { configureExcalidrawAssets } from '../lib/excalidrawAssets';
import { computeCenteredZoom, prepareViewerScene, stepZoom, VIEWER_ZOOM_STOPS } from '../lib/diagramViewer';
import { useTheme } from '../lib/theme';
import { Badge, Button, Markdown } from './ui';

configureExcalidrawAssets();

const VIEWER_UI_OPTIONS = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: false,
    export: false,
    loadScene: false,
    saveToActiveFile: false,
    toggleTheme: false,
    saveAsImage: true,
  },
} as const;

export interface DiagramViewerModalProps {
  scene: DiagramScene;
  title: string;
  subtitle?: string;
  modelAnswerMd?: string | null;
  rubricHits?: RubricHit[] | null;
  onClose: () => void;
}

function FitScreenIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M4 9V5a1 1 0 0 1 1-1h4" />
      <path d="M20 9V5a1 1 0 0 0-1-1h-4" />
      <path d="M4 15v4a1 1 0 0 0 1 1h4" />
      <path d="M20 15v4a1 1 0 0 1-1 1h-4" />
    </svg>
  );
}

function MinimizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M4 14h6v6" />
      <path d="M20 10h-6V4" />
      <path d="M14 10l7-7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

function SidebarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </svg>
  );
}

/**
 * Full-screen read-only interactive Excalidraw viewer for interviewers marking candidate diagrams.
 * Supports smooth pan, mouse-wheel/pinch zoom, quick fit-to-screen, light/dark canvas toggle,
 * and an optional collapsible Model Answer & Rubric reference sidebar.
 */
export default function DiagramViewerModal({
  scene,
  title,
  subtitle,
  modelAnswerMd,
  rubricHits,
  onClose,
}: DiagramViewerModalProps) {
  const portalTheme = useTheme();
  const [canvasTheme, setCanvasTheme] = useState<'light' | 'dark'>(portalTheme);
  const [canvasReady, setCanvasReady] = useState(false);
  const [zoomValue, setZoomValue] = useState(1);
  const [showReference, setShowReference] = useState(false);

  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const readyScheduledRef = useRef(false);
  const readyRafRef = useRef<[number, number]>([0, 0]);
  const mountedRef = useRef(true);
  const initialThemeRef = useRef(canvasTheme);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (readyRafRef.current[0]) window.cancelAnimationFrame(readyRafRef.current[0]);
      if (readyRafRef.current[1]) window.cancelAnimationFrame(readyRafRef.current[1]);
    };
  }, []);

  const hasReference = Boolean(modelAnswerMd?.trim() || (rubricHits && rubricHits.length > 0));

  const initialData = useMemo(() => {
    const prepared = prepareViewerScene(scene);
    return {
      elements: prepared.elements as never,
      appState: {
        ...prepared.appState,
        theme: initialThemeRef.current,
      } as never,
      files: (prepared.files ?? {}) as never,
      scrollToContent: true,
    };
    // Mounted fresh per diagram via key; keep initialData referentially stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fitToScreen = useCallback((animate = true) => {
    const api = apiRef.current;
    if (!api) return;
    api.scrollToContent(undefined, {
      fitToViewport: true,
      viewportZoomFactor: 0.9,
      maxZoom: 1.5,
      animate,
    });
    const nextZoom = api.getAppState().zoom?.value;
    if (typeof nextZoom === 'number' && Number.isFinite(nextZoom)) {
      setZoomValue(nextZoom);
    }
  }, []);

  const applyZoom = useCallback((targetZoom: number) => {
    const api = apiRef.current;
    if (!api) return;
    const state = api.getAppState();
    const next = computeCenteredZoom(
      {
        width: state.width,
        height: state.height,
        scrollX: state.scrollX,
        scrollY: state.scrollY,
        zoom: state.zoom.value,
      },
      targetZoom,
    );
    api.updateScene({ appState: next as never });
    setZoomValue(next.zoom.value);
  }, []);

  // Lock page scrolling while full-screen viewer is active.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Close on Escape unless Excalidraw itself has an inner dialog open.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (apiRef.current?.getAppState().openDialog) return;
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Fallback timer so the canvas always becomes visible even if mount callbacks are delayed.
  useEffect(() => {
    const fallback = window.setTimeout(() => setCanvasReady(true), 450);
    return () => window.clearTimeout(fallback);
  }, []);

  // Refresh Excalidraw layout offsets whenever the reference side panel toggles.
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      apiRef.current?.refresh();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [showReference]);

  const zoomPercent = Math.round(zoomValue * 100);
  const minStop = VIEWER_ZOOM_STOPS[0];
  const maxStop = VIEWER_ZOOM_STOPS[VIEWER_ZOOM_STOPS.length - 1];

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col gap-2 bg-slate-50 p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Full screen diagram viewer: ${title}`}
    >
      {/* Top interactive toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 bg-surface px-3 py-2 shadow-sm">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-slate-800">{title}</h2>
            <Badge tone="sky">Read-only</Badge>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {subtitle ? `${subtitle} · ` : ''}
            Drag to pan · Ctrl/Cmd + scroll or pinch to zoom · Esc to close
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Zoom controls */}
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-300 bg-surface">
            <button
              type="button"
              onClick={() => applyZoom(stepZoom(zoomValue, 'out'))}
              disabled={zoomValue <= minStop + 0.005}
              aria-label="Zoom out"
              title="Zoom out"
              className="h-8 px-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => applyZoom(1)}
              aria-label={`Current zoom ${zoomPercent} percent, click to reset to 100 percent`}
              title="Reset zoom to 100%"
              className="h-8 min-w-[54px] border-x border-slate-200 px-2 font-mono text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              onClick={() => applyZoom(stepZoom(zoomValue, 'in'))}
              disabled={zoomValue >= maxStop - 0.005}
              aria-label="Zoom in"
              title="Zoom in"
              className="h-8 px-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              +
            </button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 whitespace-nowrap"
            onClick={() => fitToScreen(true)}
            title="Fit entire diagram to viewport"
          >
            <FitScreenIcon />
            <span>Fit</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 whitespace-nowrap"
            onClick={() => setCanvasTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Toggle diagram canvas light or dark background"
          >
            {canvasTheme === 'dark' ? '☀ Light canvas' : '☾ Dark canvas'}
          </Button>

          {hasReference && (
            <Button
              type="button"
              size="sm"
              variant={showReference ? 'primary' : 'secondary'}
              className="h-8 whitespace-nowrap"
              onClick={() => setShowReference((prev) => !prev)}
              aria-pressed={showReference}
              title="Toggle model answer & rubric reference panel"
            >
              <SidebarIcon />
              <span>{showReference ? 'Hide model answer' : 'Model answer'}</span>
            </Button>
          )}

          <span className="hidden h-5 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />

          <Button
            type="button"
            size="sm"
            variant="primary"
            className="h-8 whitespace-nowrap"
            onClick={onClose}
            aria-label="Exit full screen diagram viewer"
            title="Exit full screen (Esc)"
          >
            <MinimizeIcon />
            <span>Exit full screen</span>
          </Button>
        </div>
      </div>

      {/* Main interactive canvas + optional side-by-side marking reference */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row">
        <div
          className={`excalidraw-host relative isolate min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-300 ${
            canvasTheme === 'dark' ? 'bg-[#121212]' : 'bg-white'
          }`}
        >
          {!canvasReady && (
            <div
              className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center text-sm text-slate-500 ${
                canvasTheme === 'dark' ? 'bg-[#121212]' : 'bg-white'
              }`}
            >
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600" />
              <span className="ml-2.5">Loading interactive diagram…</span>
            </div>
          )}

          <div className={`h-full w-full transition-opacity duration-150 ${canvasReady ? 'opacity-100' : 'opacity-0'}`}>
            <Excalidraw
              excalidrawAPI={(api) => {
                apiRef.current = api;
                if (!readyScheduledRef.current) {
                  readyScheduledRef.current = true;
                  readyRafRef.current[0] = window.requestAnimationFrame(() => {
                    readyRafRef.current[1] = window.requestAnimationFrame(() => {
                      if (!mountedRef.current) return;
                      api.refresh();
                      api.scrollToContent(undefined, {
                        fitToViewport: true,
                        viewportZoomFactor: 0.9,
                        maxZoom: 1.5,
                        animate: false,
                      });
                      const currentZoom = api.getAppState().zoom?.value;
                      if (typeof currentZoom === 'number' && Number.isFinite(currentZoom)) {
                        setZoomValue(currentZoom);
                      }
                      setCanvasReady(true);
                    });
                  });
                }
              }}
              theme={canvasTheme}
              viewModeEnabled={true}
              aiEnabled={false}
              validateEmbeddable={false}
              autoFocus={true}
              UIOptions={VIEWER_UI_OPTIONS}
              initialData={initialData}
              onScrollChange={(_scrollX, _scrollY, zoom) => {
                if (typeof zoom?.value === 'number' && Number.isFinite(zoom.value)) {
                  setZoomValue(zoom.value);
                }
              }}
              onLinkOpen={(_element, event) => {
                event.preventDefault();
              }}
            />
          </div>
        </div>

        {showReference && hasReference && (
          <aside
            aria-label="Model answer and rubric reference"
            className="flex max-h-[40vh] w-full shrink-0 flex-col gap-4 overflow-y-auto rounded-lg border border-slate-300 bg-surface p-4 lg:max-h-none lg:w-[420px] xl:w-[460px]"
          >
            {modelAnswerMd?.trim() && (
              <div>
                <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Model Answer</h3>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <Markdown md={modelAnswerMd} />
                </div>
              </div>
            )}

            {rubricHits && rubricHits.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Keyword Rubric Checks</h3>
                <ul className="space-y-1 text-xs">
                  {rubricHits.map((h) => (
                    <li key={h.id} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5">
                      <span>
                        <span
                          className={
                            h.matched
                              ? 'mr-1.5 font-bold text-emerald-700 dark:text-emerald-400'
                              : 'mr-1.5 font-bold text-rose-700 dark:text-rose-400'
                          }
                        >
                          {h.matched ? '✓' : '✗'}
                        </span>
                        {h.label}
                      </span>
                      <span className="font-mono text-slate-500">
                        {h.matched ? h.points : 0}/{h.points}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
