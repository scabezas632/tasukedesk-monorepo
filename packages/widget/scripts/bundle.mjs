// The single-file builds for plain HTML hosts: dist/tasuke-widget.js and dist/tasuke-academy.js (ADR-0170 §8) are each one ES module with Lit and the SDK inside, with
// no chunk between them, loaded with <script type="module" src=".../tasuke-widget.js">. Bundlers use the per-module build in dist/ (tsc) instead. Paths go
// through fileURLToPath: `.pathname` keeps percent-encoding (a folder with a space) and breaks on Windows.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { widgetVersionOf } from './widget-version.mjs';

const pathOf = (relative) => fileURLToPath(new URL(relative, import.meta.url));

export function bundleOptions(env) {
  return {
    entryPoints: { 'tasuke-widget': pathOf('../src/index.ts'), 'tasuke-academy': pathOf('../src/academy.ts') },
    outdir: pathOf('../dist'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    sourcemap: true,
    legalComments: 'eof',
    logLevel: 'warning',
    // The version a new ticket reports in its system context (ADR-0118 §8); src/context/widget-version.ts reads it through `typeof`.
    define: { __TASUKE_WIDGET_VERSION__: JSON.stringify(widgetVersionOf(env)) },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build(bundleOptions(process.env));
