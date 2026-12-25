import type { BuildOptions } from 'esbuild';

/** What scripts/bundle.mjs builds: the widget's file and the academy's, into dist/. */
export function bundleOptions(env: Readonly<Record<string, string | undefined>>): BuildOptions;
