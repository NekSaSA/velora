import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('dist-electron');
fs.mkdirSync(outDir, { recursive: true });

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
};

await Promise.all([
  build({
    ...shared,
    entryPoints: ['electron/main.ts'],
    outfile: 'dist-electron/main.cjs',
  }),
  build({
    ...shared,
    entryPoints: ['electron/preload.ts'],
    outfile: 'dist-electron/preload.cjs',
  }),
  build({
    ...shared,
    entryPoints: ['electron/miniPreload.ts'],
    outfile: 'dist-electron/miniPreload.cjs',
  }),
  build({
    ...shared,
    entryPoints: ['electron/engine/enginePreload.ts'],
    outfile: 'dist-electron/enginePreload.cjs',
  }),
]);
