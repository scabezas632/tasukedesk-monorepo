// The files the API serves at /v1/widget/tasuke-widget.js and /v1/widget/tasuke-academy.js (ADR-0113 §3, ADR-0170 §8): dist/served/ holds each file without its
// sourceMappingURL line (the API serves no map, decision 3), its gzip and brotli forms (decision 2) and its subresource
// integrity value (<file>.sha384, `sha384-<base64>`, attached to the GitHub Release with the file and the map,
// §4). Run after scripts/bundle.mjs; the package's `build` does both. The API image copies dist/served/ (apps/api/Dockerfile).
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/** The comment esbuild appends as the last line of a bundle built with `sourcemap: true`. */
const SOURCE_MAP_LINE = /(^|\n)\/\/# sourceMappingURL=[^\n]*\n?$/;

/** The served file, its precompressed forms and its integrity value, from the bytes of one bundle of dist/. */
export function servedBundle(source) {
  const js = Buffer.from(source.toString('utf8').replace(SOURCE_MAP_LINE, '$1'), 'utf8');
  const gzip = gzipSync(js, { level: constants.Z_BEST_COMPRESSION });
  const brotli = brotliCompressSync(js, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: js.length,
    },
  });
  return { js, gzip, brotli, sri: `sha384-${createHash('sha384').update(js).digest('base64')}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = new URL('../dist/', import.meta.url);
  const out = new URL('served/', dist);
  mkdirSync(out, { recursive: true });
  for (const file of ['tasuke-widget.js', 'tasuke-academy.js']) {
    const { js, gzip, brotli, sri } = servedBundle(readFileSync(new URL(file, dist)));
    writeFileSync(new URL(file, out), js);
    writeFileSync(new URL(`${file}.gz`, out), gzip);
    writeFileSync(new URL(`${file}.br`, out), brotli);
    writeFileSync(new URL(`${file}.sha384`, out), `${sri}\n`);
  }
  // The images of Tasu that no bundle carries, by category (ADR-0185 §4).
  cpSync(new URL('../src/brand/tasu/', import.meta.url), new URL('tasu/', out), { recursive: true });
}
