import { describe, expect, it } from 'vitest';
import type { WidgetBundle } from '../../../application/ports/widget-bundle.js';
import { bundleEtagOf, sendWidgetBundle, servedEncodingOf, STABLE_CACHE_CONTROL, writeBundleRouteHeaders } from '../widget-bundle.response.js';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const FULL: WidgetBundle = { identity: bytes('export{};'), encoded: { br: bytes('BR'), gzip: bytes('GZ') }, hash: 'abc' };
const PLAIN: WidgetBundle = { ...FULL, encoded: {} };

class Sink {
  readonly headers = new Map<string, string>();
  code = 200;
  setHeader(name: string, value: string): void {
    this.headers.set(name.toLowerCase(), value);
  }
  status(code: number): void {
    this.code = code;
  }
}

describe('servedEncodingOf (ADR-0113 decision 2)', () => {
  it.each([
    [undefined, 'identity'],
    ['', 'identity'],
    ['gzip, deflate, br, zstd', 'br'],
    ['gzip', 'gzip'],
    ['br;q=0, gzip', 'gzip'],
    ['BR;Q=0.5', 'br'],
    ['*', 'br'],
    ['*;q=0', 'identity'],
    ['gzip;q=0, *', 'br'],
    ['br;q=0, *', 'gzip'],
    ['deflate', 'identity'],
    ['br;q=nonsense', 'identity'],
  ])('answers %j with %s', (header, expected) => {
    expect(servedEncodingOf(header, FULL)).toBe(expected);
  });

  it('never picks a form the bundle does not carry', () => {
    expect(servedEncodingOf('br, gzip', PLAIN)).toBe('identity');
    expect(servedEncodingOf('br, gzip', { ...FULL, encoded: { gzip: bytes('GZ') } })).toBe('gzip');
  });
});

describe('sendWidgetBundle', () => {
  const send = (bundle: WidgetBundle, acceptEncoding?: string, ifNoneMatch?: string) => {
    const sink = new Sink();
    const file = sendWidgetBundle(sink, bundle, { acceptEncoding, ifNoneMatch, cacheControl: STABLE_CACHE_CONTROL });
    return { sink, file };
  };

  it('writes the file as JavaScript with its length, ETag and cache, without Content-Encoding', () => {
    const { sink, file } = send(FULL);
    expect(file).toBeDefined();
    expect(Object.fromEntries(sink.headers)).toEqual({
      etag: '"abc"',
      'cache-control': 'public, max-age=300',
      'content-type': 'text/javascript; charset=utf-8',
      'content-length': String(FULL.identity.length),
    });
  });

  it('writes the brotli form with its own ETag and Content-Encoding', () => {
    const { sink } = send(FULL, 'br');
    expect(sink.headers.get('content-encoding')).toBe('br');
    expect(sink.headers.get('etag')).toBe('"abc-br"');
    expect(sink.headers.get('content-length')).toBe('2');
  });

  it.each(['"abc"', '"abc-gzip"', 'W/"abc-br"', '"other", "abc"', '*'])('is a 304 without a body for If-None-Match %s', (header) => {
    const { sink, file } = send(FULL, 'br', header);
    expect(sink.code).toBe(304);
    expect(file).toBeUndefined();
    expect(sink.headers.get('etag')).toBe('"abc-br"');
    expect(sink.headers.has('content-length')).toBe(false);
  });

  it('answers the file again for an ETag of another bundle', () => {
    expect(send(FULL, undefined, '"older"').sink.code).toBe(200);
  });

  it('builds every ETag from the hash of the file', () => {
    expect([bundleEtagOf(FULL, 'identity'), bundleEtagOf(FULL, 'br'), bundleEtagOf(FULL, 'gzip')]).toEqual(['"abc"', '"abc-br"', '"abc-gzip"']);
  });
});

describe('writeBundleRouteHeaders (ADR-0113 §2)', () => {
  it('lets any page load the file across origins, and varies by encoding, never by origin', () => {
    const sink = new Sink();
    writeBundleRouteHeaders(sink);
    expect(Object.fromEntries(sink.headers)).toEqual({
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
      'x-content-type-options': 'nosniff',
      vary: 'Accept-Encoding',
    });
  });
});
