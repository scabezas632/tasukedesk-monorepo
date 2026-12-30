import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { problemDetailsSchema } from '@tasuke/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';

const JS = Buffer.from(`var t="tasuke";export{t};\n${'/* filler */\n'.repeat(200)}`);
const HASH = createHash('sha256').update(JS).digest('base64url');
const PAGE = 'https://shop.unrelated.example';

interface Raw {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Buffer;
}

/** The bytes exactly as the API wrote them: supertest and fetch both decode a compressed body, which would hide the form that was sent. */
function raw(app: TestApp, method: 'GET' | 'HEAD', path: string, headers: Record<string, string> = {}): Promise<Raw> {
  const { port } = app.app.getHttpServer().address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const sent = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    sent.on('error', reject);
    sent.end();
  });
}

const expectNotFound = (res: Raw): void => {
  expect(res.status).toBe(404);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(problemDetailsSchema.parse(JSON.parse(res.body.toString('utf8')))).toMatchObject({ code: 'WIDGET_BUNDLE_NOT_FOUND', detail: 'Widget bundle not found' });
  // The page's console says 404, not a CORS failure.
  expect(res.headers['access-control-allow-origin']).toBe('*');
};

/** ADR-0113 through the real app: the widget bundle at its stable and versioned URLs, public and with its own CORS. */
describe('the widget bundle: GET /v1/widget/tasuke-widget.js and /v1/widget/{version}/tasuke-widget.js', () => {
  let directory: string;
  let app: TestApp;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tasuke-widget-e2e-'));
    writeFileSync(join(directory, 'tasuke-widget.js'), JS);
    writeFileSync(join(directory, 'tasuke-widget.js.br'), brotliCompressSync(JS));
    writeFileSync(join(directory, 'tasuke-widget.js.gz'), gzipSync(JS));
    app = await createTestApp({ widgetBundle: { directory, version: '0.10.0' } });
    await app.app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves the file to any page, without a token or a product key, cached five minutes with a strong ETag', async () => {
    const res = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { Origin: PAGE });
    expect(res.status).toBe(200);
    expect(res.body.equals(JS)).toBe(true);
    expect(res.headers).toMatchObject({
      'content-type': 'text/javascript; charset=utf-8',
      'content-length': String(JS.length),
      'cache-control': 'public, max-age=300',
      etag: `"${HASH}"`,
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
      vary: 'Accept-Encoding',
    });
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('sends the brotli form to a browser that accepts it, then gzip, each decoding to the file', async () => {
    const br = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'gzip, deflate, br, zstd' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers.etag).toBe(`"${HASH}-br"`);
    expect(Number(br.headers['content-length'])).toBe(br.body.length);
    expect(brotliDecompressSync(br.body).equals(JS)).toBe(true);

    const gzip = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'br;q=0, gzip' });
    expect(gzip.headers['content-encoding']).toBe('gzip');
    expect(gunzipSync(gzip.body).equals(JS)).toBe(true);
  });

  it('answers 304 without a body while the ETag the browser holds is current', async () => {
    const first = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'br' });
    const again = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'br', 'If-None-Match': String(first.headers.etag) });
    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
    expect(again.headers).toMatchObject({ etag: first.headers.etag, 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' });
    expect((await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'If-None-Match': '"an-older-bundle"' })).status).toBe(200);
  });

  it('serves the versioned URL of the running version as immutable', async () => {
    const res = await raw(app, 'GET', '/v1/widget/0.10.0/tasuke-widget.js');
    expect(res.status).toBe(200);
    expect(res.body.equals(JS)).toBe(true);
    expect(res.headers).toMatchObject({ 'cache-control': 'public, max-age=31536000, immutable', etag: `"${HASH}"`, 'access-control-allow-origin': '*', 'content-type': 'text/javascript; charset=utf-8' });
  });

  it.each(['0.9.1', '0.10.0-rc.1', 'v0.10.0', 'logos'])('answers 404 WIDGET_BUNDLE_NOT_FOUND for the versioned URL of %s', async (version) => {
    expectNotFound(await raw(app, 'GET', `/v1/widget/${version}/tasuke-widget.js`));
  });

  it('answers HEAD with the headers of the file and no body', async () => {
    const res = await raw(app, 'HEAD', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'gzip' });
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(0);
    expect(res.headers).toMatchObject({ 'content-encoding': 'gzip', 'content-type': 'text/javascript; charset=utf-8', etag: `"${HASH}-gzip"` });
  });

  it('leaves the routes of the widget appearance and the customer CORS as they were', async () => {
    const appearance = await raw(app, 'GET', '/v1/widget/appearance', { Origin: PAGE });
    expect(appearance.status).toBe(404);
    expect(appearance.headers['access-control-allow-origin']).toBeUndefined();
  });
});

/** ADR-0170 §8: the academy's file is a second one, served exactly like the widget's (ADR-0113). */
describe("the academy's bundle: GET /v1/widget/tasuke-academy.js and /v1/widget/{version}/tasuke-academy.js", () => {
  const ACADEMY = Buffer.from(`var a="academy";export{a};\n${'/* filler */\n'.repeat(200)}`);
  const ACADEMY_HASH = createHash('sha256').update(ACADEMY).digest('base64url');
  let directory: string;
  let app: TestApp;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tasuke-widget-e2e-'));
    writeFileSync(join(directory, 'tasuke-academy.js'), ACADEMY);
    writeFileSync(join(directory, 'tasuke-academy.js.br'), brotliCompressSync(ACADEMY));
    writeFileSync(join(directory, 'tasuke-academy.js.gz'), gzipSync(ACADEMY));
    app = await createTestApp({ widgetBundle: { directory, version: '0.10.0' } });
    await app.app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves the file to any page at both URLs, each with its cache, and 304 while the ETag is current', async () => {
    for (const [path, cache] of [
      ['/v1/widget/tasuke-academy.js', 'public, max-age=300'],
      ['/v1/widget/0.10.0/tasuke-academy.js', 'public, max-age=31536000, immutable'],
    ] as const) {
      const res = await raw(app, 'GET', path, { Origin: PAGE });
      expect(res.status).toBe(200);
      expect(res.body.equals(ACADEMY)).toBe(true);
      expect(res.headers).toMatchObject({
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': String(ACADEMY.length),
        'cache-control': cache,
        etag: `"${ACADEMY_HASH}"`,
        'access-control-allow-origin': '*',
        'cross-origin-resource-policy': 'cross-origin',
        'x-content-type-options': 'nosniff',
        vary: 'Accept-Encoding',
      });
      const again = await raw(app, 'GET', path, { 'If-None-Match': `"${ACADEMY_HASH}"` });
      expect(again.status).toBe(304);
      expect(again.body.length).toBe(0);
    }
  });

  it('sends its precompressed forms, and HEAD with the headers and no body', async () => {
    const br = await raw(app, 'GET', '/v1/widget/tasuke-academy.js', { 'Accept-Encoding': 'gzip, br' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(br.body).equals(ACADEMY)).toBe(true);
    const head = await raw(app, 'HEAD', '/v1/widget/tasuke-academy.js', { 'Accept-Encoding': 'gzip' });
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
    expect(head.headers).toMatchObject({ 'content-encoding': 'gzip', etag: `"${ACADEMY_HASH}-gzip"` });
  });

  it('answers 404 WIDGET_BUNDLE_NOT_FOUND for another version, and for the widget file this directory lacks', async () => {
    expectNotFound(await raw(app, 'GET', '/v1/widget/0.9.1/tasuke-academy.js'));
    expectNotFound(await raw(app, 'GET', '/v1/widget/tasuke-widget.js'));
  });
});

/** ADR-0185 §4: the images of Tasu of a category, for a widget that carries only those of General. */
describe('the images of Tasu: GET /v1/widget/tasu/{category}/{pose}.webp', () => {
  const IMAGE = Buffer.from('RIFF\u0010\u0000\u0000\u0000WEBPVP8 tasu');
  const ETAG = `"${createHash('sha256').update(IMAGE).digest('base64url')}"`;
  const PATH = '/v1/widget/tasu/construction/searching.webp';
  let directory: string;
  let app: TestApp;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tasuke-widget-e2e-'));
    mkdirSync(join(directory, 'tasu/construction'), { recursive: true });
    writeFileSync(join(directory, 'tasu/construction/searching.webp'), IMAGE);
    app = await createTestApp({ widgetBundle: { directory } });
    await app.app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves one to any page, cached for a day, and 304 while the ETag is current', async () => {
    const res = await raw(app, 'GET', PATH, { Origin: PAGE });
    expect(res.status).toBe(200);
    expect(res.body.equals(IMAGE)).toBe(true);
    expect(res.headers).toMatchObject({
      'content-type': 'image/webp',
      'content-length': String(IMAGE.length),
      'cache-control': 'public, max-age=86400',
      etag: ETAG,
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
    });
    const again = await raw(app, 'GET', PATH, { 'If-None-Match': ETAG });
    expect([again.status, again.body.length]).toEqual([304, 0]);
  });

  it.each(['construction/fixing.webp', 'general/searching.webp', 'space/searching.webp', 'construction/searching.png', 'construction/..%2F..%2Ftasuke-widget.js', 'construction/constructor.webp'])('answers 404 for %s', async (path) => {
    expectNotFound(await raw(app, 'GET', `/v1/widget/tasu/${path}`));
  });
});

describe('the widget bundle routes without a bundle or a version (decision 7)', () => {
  let app: TestApp;

  beforeAll(async () => {
    // The test app's default: a directory that holds no bundle, and no TASUKE_VERSION.
    app = await createTestApp();
    await app.app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 404 at both URLs, and the API started anyway', async () => {
    expectNotFound(await raw(app, 'GET', '/v1/widget/tasuke-widget.js'));
    expectNotFound(await raw(app, 'GET', '/v1/widget/0.10.0/tasuke-widget.js'));
    expectNotFound(await raw(app, 'GET', '/v1/widget/tasuke-academy.js'));
    expectNotFound(await raw(app, 'GET', '/v1/widget/0.10.0/tasuke-academy.js'));
    expect((await raw(app, 'GET', '/v1/health')).status).toBe(200);
  });
});

describe('the versioned widget bundle URL without TASUKE_VERSION (decision 7)', () => {
  let directory: string;
  let app: TestApp;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'tasuke-widget-e2e-'));
    writeFileSync(join(directory, 'tasuke-widget.js'), JS);
    app = await createTestApp({ widgetBundle: { directory } });
    await app.app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('serves the stable URL only, uncompressed when the image carries no compressed forms', async () => {
    const stable = await raw(app, 'GET', '/v1/widget/tasuke-widget.js', { 'Accept-Encoding': 'br, gzip' });
    expect(stable.status).toBe(200);
    expect(stable.headers['content-encoding']).toBeUndefined();
    expect(stable.body.equals(JS)).toBe(true);
    expectNotFound(await raw(app, 'GET', '/v1/widget/0.10.0/tasuke-widget.js'));
  });
});
