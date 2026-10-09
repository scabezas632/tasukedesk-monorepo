// The single-file build for plain HTML hosts: dist/tasuke-widget.js is one ES module with Lit and the SDK inside, loaded with
// <script type="module" src=".../tasuke-widget.js">. Bundlers use the per-module build in dist/ (tsc) instead.
import { build } from 'esbuild';

await build({
  entryPoints: [new URL('../src/index.ts', import.meta.url).pathname],
  outfile: new URL('../dist/tasuke-widget.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  legalComments: 'eof',
  logLevel: 'warning',
});
