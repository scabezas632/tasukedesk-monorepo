// @vitest-environment node
import { createHash } from 'node:crypto';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { servedBundle } from '../served-bundle.mjs';
import type { ServedBundle } from '../served-bundle.mjs';

const serve = (source: string): ServedBundle => servedBundle(Buffer.from(source));

const BUNDLE = 'var a=1;export{a};\n/*! Lit | BSD-3-Clause */\n';

/** ADR-0113 §3 and decision 3: what the API image carries and the GitHub Release attaches, built once from dist/tasuke-widget.js. */
describe('the served widget bundle', () => {
  it('drops the trailing sourceMappingURL line, so the served file never points at a map the API does not serve', () => {
    const { js } = serve(`${BUNDLE}//# sourceMappingURL=tasuke-widget.js.map\n`);
    expect(js.toString()).toBe(BUNDLE);
  });

  it('drops the line without a final newline too', () => {
    expect(serve(`${BUNDLE}//# sourceMappingURL=tasuke-widget.js.map`).js.toString()).toBe(BUNDLE);
  });

  it('keeps a bundle that has no sourceMappingURL line as it is', () => {
    expect(serve(BUNDLE).js.toString()).toBe(BUNDLE);
  });

  it('keeps a sourceMappingURL text that is not the last line (it is code, not the comment)', () => {
    const source = `const s="//# sourceMappingURL=x.map";\n${BUNDLE}`;
    expect(serve(source).js.toString()).toBe(source);
  });

  it('precompresses the served file with gzip and brotli, each decoding to the same bytes', () => {
    const served = serve(`${BUNDLE.repeat(50)}//# sourceMappingURL=tasuke-widget.js.map\n`);
    expect(gunzipSync(served.gzip).equals(served.js)).toBe(true);
    expect(brotliDecompressSync(served.brotli).equals(served.js)).toBe(true);
    expect(served.gzip.length).toBeLessThan(served.js.length);
    expect(served.brotli.length).toBeLessThan(served.js.length);
  });

  it('answers the subresource integrity value of the served bytes, ready for `integrity`', () => {
    const served = serve(`${BUNDLE}//# sourceMappingURL=tasuke-widget.js.map\n`);
    expect(served.sri).toBe(`sha384-${createHash('sha384').update(BUNDLE).digest('base64')}`);
  });
});
