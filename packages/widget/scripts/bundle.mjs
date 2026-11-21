// The single-file build for plain HTML hosts: dist/tasuke-widget.js is one ES module with Lit and the SDK inside, loaded with
// <script type="module" src=".../tasuke-widget.js">. Bundlers use the per-module build in dist/ (tsc) instead. Paths go
// through fileURLToPath: `.pathname` keeps percent-encoding (a folder with a space) and breaks on Windows.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { widgetVersionOf } from './widget-version.mjs';

await build({
  entryPoints: [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../dist/tasuke-widget.js', import.meta.url)),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  legalComments: 'eof',
  logLevel: 'warning',
  // The version a new ticket reports in its system context (ADR-0118 §8); src/context/widget-version.ts reads it through `typeof`.
  define: { __TASUKE_WIDGET_VERSION__: JSON.stringify(widgetVersionOf(process.env)) },
});
