import { Controller, Get, Headers, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiHeader, ApiParam, ApiResponse } from '@nestjs/swagger';
import { matchesIfNoneMatch } from '../../../products/infrastructure/http/widget-appearance-etag.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTasuImage } from '../../application/tasu-image.js';
import type { BundleHeaderSink } from './widget-bundle.response.js';

/** An image changes with a version of Tasuke at most, and one that is a day old is still Tasu. */
const ONE_DAY = 'public, max-age=86400';

/** ADR-0185 §4: the images of Tasu that the widget does not carry. As public as its file (ADR-0113): no guard, no limit of requests, nothing per product or per organization. */
@Controller({ path: 'widget/tasu', version: '1' })
export class TasuImageController {
  constructor(private readonly images: GetTasuImage) {}

  /** The image of a pose in a category. 404 `WIDGET_BUNDLE_NOT_FOUND` for one that does not exist, General included, which the widget carries. */
  @Get(':category/:file')
  @ApiParam({ name: 'category', description: 'A category of Tasu other than `general`, for example `construction`' })
  @ApiParam({ name: 'file', description: '`inbox-zero.webp`, `fixing.webp` or `searching.webp`' })
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'The ETag of the image the browser holds: a 304 without a body while it is still current' })
  @ApiResponse({ status: 200, description: 'The image, as WebP, with its ETag. 304 without a body when If-None-Match names it', content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(404, 500)
  read(
    @Param('category') category: string,
    @Param('file') file: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: BundleHeaderSink,
  ): StreamableFile | undefined {
    for (const [name, value] of [
      ['Access-Control-Allow-Origin', '*'],
      ['Cross-Origin-Resource-Policy', 'cross-origin'],
      ['X-Content-Type-Options', 'nosniff'],
      ['Content-Security-Policy', "default-src 'none'"], // opened on its own it runs and loads nothing
    ] as const) response.setHeader(name, value);
    const { bytes, hash } = orProblem(this.images.execute({ category, file }));
    const etag = `"${hash}"`;
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', ONE_DAY);
    if (matchesIfNoneMatch(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Content-Length', String(bytes.length));
    return new StreamableFile(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  }
}
