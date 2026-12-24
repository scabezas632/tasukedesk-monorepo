import { Readable } from 'node:stream';
import { StreamableFile } from '@nestjs/common';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import type { ArticleImageContent } from '../../application/ports/article-images.js';

/** The one response header sink the image routes need, so they do not depend on the HTTP server's types. */
export interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** The bytes of an id never change, so the browser of the reader keeps them. `nosniff`, `inline` and a CSP that loads nothing keep it an image wherever it is opened. */
export function articleImageResponse({ size, content }: ArticleImageContent, response: HeaderSink): StreamableFile {
  response.setHeader('Content-Type', ARTICLE_IMAGE_CONTENT_TYPE);
  response.setHeader('Content-Length', String(size));
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Disposition', 'inline');
  response.setHeader('Content-Security-Policy', "default-src 'none'");
  response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  return new StreamableFile(content instanceof Readable ? content : Readable.from(content));
}
