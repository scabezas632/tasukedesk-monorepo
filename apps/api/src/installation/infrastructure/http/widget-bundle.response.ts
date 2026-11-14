import { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { matchesIfNoneMatch } from '../../../products/infrastructure/http/widget-appearance-etag.js';
import { WIDGET_BUNDLE_ENCODINGS } from '../../application/ports/widget-bundle.js';
import type { WidgetBundle, WidgetBundleEncoding } from '../../application/ports/widget-bundle.js';

/** ADR-0113 decision 4: the stable URL follows the installation, so a browser or a cache asks again after five minutes (a 304 while nothing changed). */
export const STABLE_CACHE_CONTROL = 'public, max-age=300';
/** ADR-0113 §1: the versioned URL never changes its answer, so any cache keeps it for a year. */
export const VERSIONED_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export type ServedEncoding = WidgetBundleEncoding | 'identity';

export interface BundleHeaderSink {
  setHeader(name: string, value: string): unknown;
  status(code: number): unknown;
}

/** The codings an `Accept-Encoding` header accepts, by its quality values (RFC 9110 §12.5.3): `q=0` refuses, `*` stands for every coding it does not name. */
function accepts(header: string, coding: WidgetBundleEncoding): boolean {
  const qualities = new Map<string, number>();
  for (const part of header.split(',')) {
    const [name = '', ...params] = part.split(';').map((piece) => piece.trim().toLowerCase());
    if (name === '') continue;
    const q = params.find((param) => param.startsWith('q='));
    const value = q === undefined ? 1 : Number(q.slice(2));
    qualities.set(name, Number.isFinite(value) ? value : 0);
  }
  const quality = qualities.get(coding) ?? qualities.get('*');
  return quality !== undefined && quality > 0;
}

/** ADR-0113 decision 2: brotli, then gzip, among the forms the bundle carries and the request accepts; the file as it is otherwise (and without the header). */
export function servedEncodingOf(acceptEncoding: string | undefined, bundle: WidgetBundle): ServedEncoding {
  if (acceptEncoding === undefined) return 'identity';
  return WIDGET_BUNDLE_ENCODINGS.find((encoding) => bundle.encoded[encoding] !== undefined && accepts(acceptEncoding, encoding)) ?? 'identity';
}

/** A strong ETag per form (RFC 9110 §8.8.3: each content coding is a representation of its own), all from the hash of the file. */
export function bundleEtagOf(bundle: WidgetBundle, encoding: ServedEncoding): string {
  return encoding === 'identity' ? `"${bundle.hash}"` : `"${bundle.hash}-${encoding}"`;
}

/**
 * ADR-0113 §2: what every answer of the bundle routes carries, a 404 included. `*`, never an origin: the file is the same for every page and holds no data, and a
 * `<script type="module">` is fetched in CORS mode with no credentials. `Cross-Origin-Resource-Policy` lets a page with `Cross-Origin-Embedder-Policy` load it.
 */
export function writeBundleRouteHeaders(response: BundleHeaderSink): void {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Vary', 'Accept-Encoding');
}

/**
 * Writes the bundle in the form the request accepts, with its ETag and the cache of its URL. An `If-None-Match` that names any form of this file is a 304 without
 * a body (the bytes are the same whatever their coding).
 */
export function sendWidgetBundle(
  response: BundleHeaderSink,
  bundle: WidgetBundle,
  request: { readonly acceptEncoding: string | undefined; readonly ifNoneMatch: string | undefined; readonly cacheControl: string },
): StreamableFile | undefined {
  const encoding = servedEncodingOf(request.acceptEncoding, bundle);
  const etag = bundleEtagOf(bundle, encoding);
  response.setHeader('ETag', etag);
  response.setHeader('Cache-Control', request.cacheControl);
  const forms: readonly ServedEncoding[] = ['identity', ...WIDGET_BUNDLE_ENCODINGS];
  if (forms.some((form) => matchesIfNoneMatch(request.ifNoneMatch, bundleEtagOf(bundle, form)))) {
    response.status(304);
    return undefined;
  }
  const body = encoding === 'identity' ? bundle.identity : (bundle.encoded[encoding] ?? bundle.identity);
  response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  if (encoding !== 'identity') response.setHeader('Content-Encoding', encoding);
  response.setHeader('Content-Length', String(body.length));
  return new StreamableFile(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
}

/** The OpenAPI description of a bundle answer: one ES module, as JavaScript text. */
export const ApiWidgetBundle = (description: string): MethodDecorator =>
  ApiResponse({ status: 200, description, content: { 'text/javascript': { schema: { type: 'string', description: 'The widget bundle: one ES module with Lit and the SDK inside' } } } });
