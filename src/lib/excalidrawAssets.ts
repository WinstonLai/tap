// Points Excalidraw at the self-hosted fonts copied into dist/excalidraw-assets/fonts/ by excalidrawFonts.ts.
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

export function configureExcalidrawAssets(): void {
  // Only override in production builds where excalidrawFontsPlugin emits dist/excalidraw-assets/fonts/
  if (import.meta.env.PROD && typeof window !== 'undefined' && !window.EXCALIDRAW_ASSET_PATH) {
    window.EXCALIDRAW_ASSET_PATH = `${import.meta.env.BASE_URL}excalidraw-assets/`;
  }
}
