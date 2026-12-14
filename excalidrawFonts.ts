import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Copies Excalidraw's bundled .woff2 fonts into `excalidraw-assets/fonts/` during production builds
 * so no external font CDN is contacted or needed in the CSP.
 */
export function excalidrawFontsPlugin(): Plugin {
  let root = process.cwd();
  return {
    name: 'excalidraw-fonts',
    apply: 'build',
    configResolved(config) {
      root = config.root;
    },
    generateBundle() {
      const fonts = join(root, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts');
      if (!existsSync(fonts)) {
        throw new Error(`Excalidraw fonts directory not found at ${fonts}. Check @excalidraw/excalidraw installation.`);
      }
      const walk = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
          e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
        );
      let emitted = 0;
      for (const file of walk(fonts)) {
        if (!file.endsWith('.woff2')) continue;
        this.emitFile({
          type: 'asset',
          fileName: `excalidraw-assets/fonts/${relative(fonts, file).split(sep).join('/')}`,
          source: readFileSync(file),
        });
        emitted += 1;
      }
      if (emitted === 0) {
        throw new Error(`No .woff2 font files found in ${fonts}.`);
      }
    },
  };
}
