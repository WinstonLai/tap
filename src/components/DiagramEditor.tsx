import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { convertToExcalidrawElements, Excalidraw } from '@excalidraw/excalidraw';
import type { LibraryItems } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import type { DiagramScene } from '../lib/types';
import { configureExcalidrawAssets, useExcalidrawMount } from '../lib/excalidrawAssets';
import { sanitizeDiagramScene } from '../lib/diagramScene';
import { formatByteSize, MAX_DIAGRAM_SCENE_BYTES, measureDiagramBytes } from '../lib/answerLimits';
import { registerDiagramFlusher } from '../lib/diagramFlush';
import { useTheme } from '../lib/theme';
import {
  bindArrowToSceneTables,
  buildCrowFootArrowSkeleton,
  buildDefaultErdLibrarySkeletons,
  buildErdTableSkeletons,
  CROWFOOT_PRESETS,
  defaultColumnsForKind,
  findNextTablePosition,
  listCanvasErdTables,
  parseColumnsText,
  shouldEscapeExitDiagramFullscreen,
  type CanvasErdTable,
  type CrowFootCardinality,
  type ErdColumn,
  type ErdKeyKind,
  type ErdTableKind,
} from '../lib/erdShapes';
import { MaximizeIcon, MinimizeIcon } from './icons';
import { Button, Modal } from './ui';

configureExcalidrawAssets();

export interface DiagramEditorProps {
  initialScene: DiagramScene | null;
  disabled?: boolean;
  saveError?: string | null;
  isPermanentError?: boolean;
  onSaveDiagram: (scene: DiagramScene) => void;
}

function CrowFootGlyph({ id }: { id: CrowFootCardinality }) {
  return (
    <svg width="34" height="14" viewBox="0 0 34 14" fill="none" aria-hidden="true" className="shrink-0">
      <line x1="2" y1="7" x2="32" y2="7" stroke="currentColor" strokeWidth="1.5" />
      {/* Left end */}
      {id === 'many_to_many' ? (
        <>
          <line x1="2" y1="3" x2="9" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="2" y1="11" x2="9" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      ) : (
        <line x1="6" y1="3" x2="6" y2="11" stroke="currentColor" strokeWidth="1.5" />
      )}
      {/* Right end */}
      {id === 'one_to_one' && <line x1="28" y1="3" x2="28" y2="11" stroke="currentColor" strokeWidth="1.5" />}
      {id === 'one_to_many' && (
        <>
          <line x1="24" y1="3" x2="24" y2="11" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
      {id === 'zero_or_many' && (
        <>
          <circle cx="22.5" cy="7" r="2.2" fill="var(--color-surface)" stroke="currentColor" strokeWidth="1.4" />
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
      {id === 'many_to_many' && (
        <>
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
    </svg>
  );
}

function fingerprintRawOnChange(
  elements: readonly Record<string, unknown>[] | unknown,
  appState?: Record<string, unknown>,
  files?: Record<string, unknown>,
): string {
  const elParts: string[] = [];
  if (Array.isArray(elements)) {
    for (const raw of elements) {
      if (!raw || typeof raw !== 'object' || (raw as Record<string, unknown>).isDeleted) continue;
      const el = raw as Record<string, unknown>;
      elParts.push(`${String(el.id ?? '')}:${String(el.version ?? '')}:${String(el.versionNonce ?? '')}`);
    }
  }
  const filePart = files && typeof files === 'object' ? Object.keys(files).sort().join(',') : '';
  const bg = typeof appState?.viewBackgroundColor === 'string' ? appState.viewBackgroundColor : '';
  return `${elParts.join('|')}#${filePart}#${bg}`;
}

function hasPendingImageElements(
  elements: readonly Record<string, unknown>[],
  files?: Record<string, unknown>,
): boolean {
  for (const raw of elements) {
    if (!raw || typeof raw !== 'object' || raw.isDeleted) continue;
    if (raw.type !== 'image') continue;
    if (raw.status === 'pending') return true;
    if (typeof raw.fileId === 'string' && raw.fileId && (!files || !Object.prototype.hasOwnProperty.call(files, raw.fileId))) {
      return true;
    }
  }
  return false;
}

/**
 * Excalidraw canvas wrapper with ERD / Star Schema table builder and Crow's Foot notation helpers.
 * IMPORTANT: Excalidraw's unmount swaps in an empty scene before parent cleanup runs, so we NEVER read
 * from the imperative API on unmount. Instead, we always persist from the latest `onChange` snapshot.
 */
function DiagramEditor({ initialScene, disabled, saveError, isPermanentError, onSaveDiagram }: DiagramEditorProps) {
  const { apiRef, canvasReady, handleExcalidrawAPI } = useExcalidrawMount();
  const latestSceneRef = useRef<DiagramScene | null>(initialScene);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const onSaveRef = useRef(onSaveDiagram);
  onSaveRef.current = onSaveDiagram;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sceneBytes, setSceneBytes] = useState<number>(() => measureDiagramBytes(initialScene));
  const [hasEmbeddedFiles, setHasEmbeddedFiles] = useState<boolean>(() =>
    Boolean(initialScene?.files && Object.keys(initialScene.files).length > 0),
  );

  // ERD helper UI state
  const [activeCardinality, setActiveCardinality] = useState<CrowFootCardinality | null>(null);
  const [canvasTables, setCanvasTables] = useState<CanvasErdTable[]>(() =>
    listCanvasErdTables(initialScene?.elements ?? []),
  );

  // Table Builder modal state
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [tableKind, setTableKind] = useState<ErdTableKind>('entity');
  const [tableName, setTableName] = useState('');
  const [columns, setColumns] = useState<ErdColumn[]>(() => defaultColumnsForKind('entity'));
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState('');

  // Link Tables modal state
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [fromTableId, setFromTableId] = useState('');
  const [toTableId, setToTableId] = useState('');
  const [linkCardinality, setLinkCardinality] = useState<CrowFootCardinality>('one_to_many');
  const [linkLabel, setLinkLabel] = useState('1:N');

  const defaultLibraryItems = useMemo<LibraryItems>(() => {
    try {
      return buildDefaultErdLibrarySkeletons().map((item, idx) => ({
        id: item.id,
        status: 'published' as const,
        created: idx + 1,
        name: item.name,
        elements: convertToExcalidrawElements(item.skeletons, { regenerateIds: false }),
      }));
    } catch {
      return [];
    }
  }, []);

  const fingerprintScene = (scene: DiagramScene | null | undefined): string => {
    if (!scene || !Array.isArray(scene.elements)) return '';
    return fingerprintRawOnChange(scene.elements, scene.appState, scene.files);
  };

  const initialSanitizedFp = fingerprintScene(
    initialScene
      ? sanitizeDiagramScene(initialScene.elements, initialScene.appState, initialScene.files)
      : null,
  );
  const lastCommittedFingerprintRef = useRef<string>(initialSanitizedFp);
  const lastRawFingerprintRef = useRef<string>(
    initialScene ? fingerprintRawOnChange(initialScene.elements, initialScene.appState, initialScene.files) : '',
  );

  const scheduleCommit = (delayMs = 1200) => {
    dirtyRef.current = true;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void commitLatest();
    }, delayMs);
  };

  const commitLatest = () => {
    if (!dirtyRef.current || !latestSceneRef.current) return;
    dirtyRef.current = false;
    onSaveRef.current(latestSceneRef.current);
  };

  useEffect(() => {
    const unregister = registerDiagramFlusher(
      async () => {
        if (timerRef.current) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        commitLatest();
      },
      () => dirtyRef.current,
    );
    return () => {
      unregister();
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      commitLatest();
    };
  }, []);

  const openTableModal = (kind: ErdTableKind) => {
    setTableKind(kind);
    setTableName(kind === 'fact' ? 'fact_daily_activity' : kind === 'dimension' ? 'dim_user' : 'users');
    setColumns(defaultColumnsForKind(kind));
    setBulkMode(false);
    setBulkText('');
    setTableModalOpen(true);
  };

  const switchTableKind = (kind: ErdTableKind) => {
    setTableKind(kind);
    if (!tableName.trim() || ['users', 'fact_daily_activity', 'dim_user'].includes(tableName.trim())) {
      setTableName(kind === 'fact' ? 'fact_daily_activity' : kind === 'dimension' ? 'dim_user' : 'users');
    }
  };

  const toggleBulkMode = () => {
    if (!bulkMode) {
      setBulkText(
        columns
          .filter((c) => c.name.trim())
          .map((c) => [c.key, c.name, c.type].filter(Boolean).join(' '))
          .join('\n'),
      );
      setBulkMode(true);
    } else {
      const parsed = parseColumnsText(bulkText);
      if (parsed.length) setColumns(parsed);
      setBulkMode(false);
    }
  };

  const handleInsertTable = (e: FormEvent) => {
    e.preventDefault();
    const api = apiRef.current;
    if (!api || disabled) return;

    const finalCols = bulkMode ? parseColumnsText(bulkText) : columns.filter((c) => c.name.trim().length > 0);
    const existing = api.getSceneElements();
    const pos = findNextTablePosition(existing as unknown as readonly Record<string, unknown>[]);
    const built = buildErdTableSkeletons(
      { name: tableName.trim() || 'new_table', kind: tableKind, columns: finalCols },
      pos,
    );
    const converted = convertToExcalidrawElements(built.skeletons, { regenerateIds: false });
    const nextElements = [...existing, ...converted];

    api.updateScene({ elements: nextElements });
    api.setActiveTool({ type: 'selection' });
    setActiveCardinality(null);

    const nextScene = sanitizeDiagramScene(
      nextElements as unknown as readonly Record<string, unknown>[],
      api.getAppState() as unknown as Record<string, unknown>,
      api.getFiles() as unknown as Record<string, unknown>,
    );
    latestSceneRef.current = nextScene;
    const fp = fingerprintScene(nextScene);
    lastCommittedFingerprintRef.current = fp;
    lastRawFingerprintRef.current = fp;
    setCanvasTables(listCanvasErdTables(nextScene.elements));
    scheduleCommit();
    setTableModalOpen(false);
  };

  const activateCrowFootTool = (cardinality: CrowFootCardinality) => {
    const api = apiRef.current;
    if (!api || disabled) return;
    const preset = CROWFOOT_PRESETS.find((p) => p.id === cardinality);
    if (!preset) return;
    api.updateScene({
      appState: {
        currentItemStartArrowhead: preset.startArrowhead,
        currentItemEndArrowhead: preset.endArrowhead,
        currentItemRoughness: 0,
        currentItemStrokeWidth: 2,
      },
    });
    api.setActiveTool({ type: 'arrow' });
    setActiveCardinality(cardinality);
  };

  const openLinkModal = () => {
    const api = apiRef.current;
    const latestTables = api
      ? listCanvasErdTables(api.getSceneElements() as unknown as readonly Record<string, unknown>[])
      : canvasTables;
    setCanvasTables(latestTables);
    if (latestTables.length >= 2) {
      setFromTableId(latestTables[0].id);
      setToTableId(latestTables[1].id);
    }
    setLinkCardinality('one_to_many');
    setLinkLabel('1:N');
    setLinkModalOpen(true);
  };

  const handleInsertRelationship = (e: FormEvent) => {
    e.preventDefault();
    const api = apiRef.current;
    if (!api || disabled) return;

    const existing = api.getSceneElements();
    const tables = listCanvasErdTables(existing as unknown as readonly Record<string, unknown>[]);
    const fromTable = tables.find((t) => t.id === fromTableId);
    const toTable = tables.find((t) => t.id === toTableId);
    if (!fromTable || !toTable || fromTable.id === toTable.id) return;

    const arrowSkeleton = buildCrowFootArrowSkeleton({
      from: fromTable,
      to: toTable,
      cardinality: linkCardinality,
      label: linkLabel,
    });
    const convertedArrow = convertToExcalidrawElements([arrowSkeleton], { regenerateIds: false });
    const nextElements = bindArrowToSceneTables(
      existing as unknown as readonly Record<string, unknown>[],
      convertedArrow as unknown as readonly Record<string, unknown>[],
      fromTable.id,
      toTable.id,
    );

    api.updateScene({ elements: nextElements as never });
    api.setActiveTool({ type: 'selection' });
    setActiveCardinality(null);

    const nextScene = sanitizeDiagramScene(
      nextElements,
      api.getAppState() as unknown as Record<string, unknown>,
      api.getFiles() as unknown as Record<string, unknown>,
    );
    latestSceneRef.current = nextScene;
    const fp = fingerprintScene(nextScene);
    lastCommittedFingerprintRef.current = fp;
    lastRawFingerprintRef.current = fp;
    scheduleCommit();
    setLinkModalOpen(false);
  };

  const theme = useTheme();
  const initialThemeRef = useRef(theme);
  const initialData = useMemo(
    () => ({
      elements: (initialScene?.elements ?? []) as never,
      appState: {
        ...(initialScene?.appState ?? {}),
        theme: initialThemeRef.current,
      } as never,
      files: (initialScene?.files ?? {}) as never,
      libraryItems: defaultLibraryItems,
    }),
    // DiagramEditor is keyed per question; keep initialData stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Lock page scroll while full-screen, handle Escape cleanly (without interrupting Excalidraw edits/tools),
  // and refresh Excalidraw viewport offsets.
  useEffect(() => {
    if (isFullscreen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const appState = apiRef.current?.getAppState() as Record<string, unknown> | undefined;
        const shouldExit = shouldEscapeExitDiagramFullscreen({
          modalOpen: tableModalOpen || linkModalOpen,
          hasActiveCardinality: activeCardinality !== null,
          activeElementTag: activeEl?.tagName ?? null,
          activeElementEditable: Boolean(activeEl?.isContentEditable),
          appState: appState ?? null,
        });
        if (!shouldExit) {
          if (activeCardinality !== null && !tableModalOpen && !linkModalOpen) {
            setActiveCardinality(null);
          }
          return;
        }
        e.preventDefault();
        setIsFullscreen(false);
      };
      // Capture phase so we inspect Excalidraw's appState BEFORE Excalidraw clears selection/tools on Escape.
      window.addEventListener('keydown', onKeyDown, true);
      const raf = window.requestAnimationFrame(() => {
        apiRef.current?.refresh();
      });
      return () => {
        window.removeEventListener('keydown', onKeyDown, true);
        window.cancelAnimationFrame(raf);
        document.body.style.overflow = prevOverflow;
      };
    }
    const raf = window.requestAnimationFrame(() => {
      apiRef.current?.refresh();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeCardinality, isFullscreen, linkModalOpen, tableModalOpen]);

  const activePreset = activeCardinality ? CROWFOOT_PRESETS.find((p) => p.id === activeCardinality) : null;
  const isOverSizeLimit = sceneBytes > MAX_DIAGRAM_SCENE_BYTES;
  const showSizeChip = hasEmbeddedFiles || sceneBytes >= 1_000_000;
  const sizeChipTone = isOverSizeLimit
    ? 'border-rose-300 bg-rose-50 text-rose-800 dark:text-rose-300'
    : sceneBytes >= 10_000_000
      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:text-amber-300'
      : 'border-slate-200 bg-slate-50 text-slate-600';
  const inlineDiagramAlert = isOverSizeLimit
    ? `Diagram is ${formatByteSize(sceneBytes)} (limit: ${formatByteSize(MAX_DIAGRAM_SCENE_BYTES)}). Remove pasted images to save and enable submission.`
    : isPermanentError && saveError
      ? saveError
      : null;

  const fullscreenButton = (
    <Button
      type="button"
      size="sm"
      variant={isFullscreen ? 'primary' : 'secondary'}
      className="h-8 whitespace-nowrap"
      onClick={() => setIsFullscreen((prev) => !prev)}
      aria-label={isFullscreen ? 'Exit full screen diagram editor' : 'Open diagram editor in full screen'}
      title={isFullscreen ? 'Exit full screen' : 'Expand canvas to full screen'}
    >
      {isFullscreen ? (
        <>
          <MinimizeIcon />
          <span>Exit full screen</span>
        </>
      ) : (
        <>
          <MaximizeIcon />
          <span>Full screen</span>
        </>
      )}
    </Button>
  );

  return (
    <div
      className={isFullscreen ? 'fixed inset-0 z-40 flex flex-col gap-2 bg-slate-50 p-3' : 'space-y-2'}
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isFullscreen ? 'Full screen diagram editor' : undefined}
    >
      {!disabled ? (
        <div className="shrink-0 rounded-lg border border-slate-300 bg-surface px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">ERD Tables:</span>
              <Button type="button" size="sm" onClick={() => openTableModal('entity')}>
                + Table
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => openTableModal('fact')}>
                + Fact
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => openTableModal('dimension')}>
                + Dimension
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Crow&apos;s Foot:</span>
              {CROWFOOT_PRESETS.map((preset) => {
                const isActive = activeCardinality === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => activateCrowFootTool(preset.id)}
                    title={`${preset.label} — ${preset.description}`}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition ${
                      isActive
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <CrowFootGlyph id={preset.id} />
                    <span>{preset.shortLabel}</span>
                  </button>
                );
              })}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={canvasTables.length < 2}
                onClick={openLinkModal}
                title={
                  canvasTables.length < 2
                    ? 'Add at least 2 tables first to auto-connect them'
                    : 'Connect two tables with a labeled Crow’s Foot relationship'
                }
              >
                + Link Tables{canvasTables.length >= 2 ? ` (${canvasTables.length})` : ''}
              </Button>
              <span className="hidden h-5 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />
              {showSizeChip && (
                <span
                  className={`inline-flex h-8 items-center whitespace-nowrap rounded-md border px-2 font-mono text-xs font-medium ${sizeChipTone}`}
                  title="Serialized Excalidraw scene size (including embedded images) against the 15 MB limit"
                >
                  {formatByteSize(sceneBytes)} / {formatByteSize(MAX_DIAGRAM_SCENE_BYTES)}
                </span>
              )}
              {fullscreenButton}
            </div>
          </div>

          {inlineDiagramAlert && (
            <div
              role="alert"
              className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800 dark:text-rose-300"
            >
              {inlineDiagramAlert}
            </div>
          )}

          {activePreset && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-300">
              <span>
                <strong>{activePreset.label}</strong> Crow&apos;s Foot arrow active — click and drag between two tables on
                the canvas.
              </span>
              <button
                type="button"
                className="font-medium underline"
                onClick={() => {
                  apiRef.current?.setActiveTool({ type: 'selection' });
                  setActiveCardinality(null);
                }}
              >
                Done
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex shrink-0 items-center justify-end rounded-lg border border-slate-300 bg-surface px-3 py-1.5">
          {fullscreenButton}
        </div>
      )}

      <div
        className={`excalidraw-host relative isolate w-full overflow-hidden rounded-lg border border-slate-300 bg-surface dark:bg-[#121212] ${
          isFullscreen ? 'min-h-0 flex-1' : 'h-[540px]'
        }`}
      >
        {!canvasReady && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-surface text-sm text-slate-500 dark:bg-[#121212]">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600" />
            <span className="ml-2.5">Preparing diagram canvas…</span>
          </div>
        )}
        <div className={`h-full w-full transition-opacity duration-150 ${canvasReady ? 'opacity-100' : 'opacity-0'}`}>
          <Excalidraw
            excalidrawAPI={handleExcalidrawAPI}
            theme={theme}
            viewModeEnabled={Boolean(disabled)}
            aiEnabled={false}
            validateEmbeddable={false}
            onLinkOpen={(_element, event) => {
              event.preventDefault();
            }}
            initialData={initialData}
            onChange={(elements, appState, files) => {
              if (disabled) return;
              const rawElements = elements as readonly Record<string, unknown>[];
              const rawAppState = appState as unknown as Record<string, unknown>;
              const rawFiles = files as unknown as Record<string, unknown>;
              // Fast-path 60fps pan / zoom / hover / selection frames before sanitizing or scanning ERD tables
              const rawFp = fingerprintRawOnChange(rawElements, rawAppState, rawFiles);
              if (rawFp === lastRawFingerprintRef.current) return;
              lastRawFingerprintRef.current = rawFp;

              const nextScene = sanitizeDiagramScene(rawElements, rawAppState, rawFiles);
              const detected = listCanvasErdTables(nextScene.elements);
              setCanvasTables((prev) =>
                prev.length === detected.length && prev.every((t, i) => t.id === detected[i]?.id && t.name === detected[i]?.name)
                  ? prev
                  : detected,
              );
              const fp = fingerprintScene(nextScene);
              if (fp === lastCommittedFingerprintRef.current) return;
              lastCommittedFingerprintRef.current = fp;
              latestSceneRef.current = nextScene;
              const nextBytes = measureDiagramBytes(nextScene);
              const nextHasFiles = Boolean(nextScene.files && Object.keys(nextScene.files).length > 0);
              setSceneBytes(nextBytes);
              setHasEmbeddedFiles(nextHasFiles);
              const imagesPending = hasPendingImageElements(rawElements, rawFiles);
              const delayMs =
                nextBytes > MAX_DIAGRAM_SCENE_BYTES
                  ? 300
                  : imagesPending
                    ? 2000
                    : 1200;
              scheduleCommit(delayMs);
            }}
          />
        </div>
      </div>

      {/* Add ERD / Star Schema Table Modal */}
      <Modal
        open={tableModalOpen}
        title="Add ERD / Star Schema Table"
        onClose={() => setTableModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleInsertTable} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Table Role</label>
              <select
                value={tableKind}
                onChange={(e) => switchTableKind(e.target.value as ErdTableKind)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
              >
                <option value="entity">Entity Table (Operational ERD)</option>
                <option value="fact">Fact Table (Star Schema)</option>
                <option value="dimension">Dimension Table (Star Schema)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Table Name</label>
              <input
                type="text"
                required
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="e.g. users, fact_daily_activity, dim_user"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 font-mono text-sm text-slate-800"
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">Columns (PK / FK / Attributes)</span>
              <button
                type="button"
                onClick={toggleBulkMode}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                {bulkMode ? 'Switch to row editor' : 'Quick paste (one per line)'}
              </button>
            </div>

            {bulkMode ? (
              <div className="space-y-1.5">
                <textarea
                  rows={6}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={'PK user_id VARCHAR\nFK device_id VARCHAR\nstep_count INT\nactivity_date DATE'}
                  className="w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs text-slate-800"
                />
                <p className="text-xs text-slate-500">
                  Format: optional <code>PK</code> / <code>FK</code> / <code>PK, FK</code>, column name, and optional data
                  type.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {columns.map((col, idx) => (
                  <div key={idx} className="grid grid-cols-[92px_1fr_110px_32px] gap-1.5">
                    <select
                      aria-label={`Key for column ${idx + 1}`}
                      value={col.key ?? ''}
                      onChange={(e) =>
                        setColumns((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, key: e.target.value as ErdKeyKind } : c)),
                        )
                      }
                      className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 font-mono text-xs text-slate-800"
                    >
                      <option value="">—</option>
                      <option value="PK">PK</option>
                      <option value="FK">FK</option>
                      <option value="PK, FK">PK, FK</option>
                    </select>
                    <input
                      type="text"
                      value={col.name}
                      onChange={(e) =>
                        setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)))
                      }
                      placeholder="column_name"
                      className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 font-mono text-xs text-slate-800"
                    />
                    <input
                      type="text"
                      value={col.type ?? ''}
                      onChange={(e) =>
                        setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, type: e.target.value } : c)))
                      }
                      placeholder="VARCHAR"
                      className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 font-mono text-xs text-slate-800"
                    />
                    <button
                      type="button"
                      aria-label="Remove column"
                      onClick={() => setColumns((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                      className="rounded-md border border-slate-200 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setColumns((prev) => [...prev, { key: '', name: '', type: 'VARCHAR' }])}
                >
                  + Add column
                </Button>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTableModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Insert Table onto Canvas</Button>
          </div>
        </form>
      </Modal>

      {/* Link Two Tables with Crow's Foot Notation Modal */}
      <Modal
        open={linkModalOpen}
        title="Connect Tables with Crow's Foot Notation"
        onClose={() => setLinkModalOpen(false)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleInsertRelationship} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">From Table (Start)</label>
              <select
                value={fromTableId}
                onChange={(e) => setFromTableId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 font-mono text-xs text-slate-800"
              >
                {canvasTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">To Table (End)</label>
              <select
                value={toTableId}
                onChange={(e) => setToTableId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 font-mono text-xs text-slate-800"
              >
                {canvasTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Cardinality (Crow&apos;s Foot)</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {CROWFOOT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setLinkCardinality(preset.id);
                    if (!linkLabel.trim() || ['1:1', '1:N', '1:0..N', 'M:N'].includes(linkLabel.trim())) {
                      setLinkLabel(preset.defaultText);
                    }
                  }}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                    linkCardinality === preset.id
                      ? 'border-emerald-700 bg-emerald-50 text-emerald-800 dark:text-emerald-300'
                      : 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CrowFootGlyph id={preset.id} />
                  <span className="font-medium">{preset.shortLabel}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Relationship Label (optional)</label>
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="e.g. 1:N (user_id)"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>

          {fromTableId && fromTableId === toTableId && (
            <p className="text-xs text-rose-700 dark:text-rose-400">Choose two different tables to connect.</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setLinkModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!fromTableId || !toTableId || fromTableId === toTableId}>
              Insert Relationship
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default memo(DiagramEditor);
