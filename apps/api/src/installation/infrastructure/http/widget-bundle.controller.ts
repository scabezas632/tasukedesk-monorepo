import { Controller, Get, Headers, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiHeader, ApiParam } from '@nestjs/swagger';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { WidgetBundleFile } from '../../application/ports/widget-bundle.js';
import { GetWidgetBundle } from '../../application/widget-bundle.js';
import { ApiWidgetBundle, sendWidgetBundle, STABLE_CACHE_CONTROL, VERSIONED_CACHE_CONTROL, writeBundleRouteHeaders } from './widget-bundle.response.js';
import type { BundleHeaderSink } from './widget-bundle.response.js';

const IF_NONE_MATCH = { name: 'If-None-Match', required: false, description: 'The ETag of the bundle the browser holds: a 304 without a body while it is still current' } as const;
const ACCEPT_ENCODING = { name: 'Accept-Encoding', required: false, description: 'br and gzip are served precompressed (br first); the file as it is otherwise' } as const;

/**
 * ADR-0113: the widget bundle, and the academy's beside it (ADR-0170 §8), served by the API on the origin a product already puts in `api-url`, so the widget always matches the API it talks to. Public:
 * no guard authenticates and none limits the rate (decision 6); nothing is per product or per organization. Not a customer route: the answer carries its own
 * CORS (`*`, ADR-0044 §2 as amended), set before anything can fail so a 404 reaches the page's console too. HEAD is answered as GET without the body.
 */
@Controller({ path: 'widget', version: '1' })
export class WidgetBundleController {
  constructor(private readonly bundles: GetWidgetBundle) {}

  /** The bundle of the version that runs: it follows the installation, cached five minutes and revalidated with its ETag. 404 `WIDGET_BUNDLE_NOT_FOUND` without one. */
  @Get('tasuke-widget.js')
  @ApiHeader(IF_NONE_MATCH)
  @ApiHeader(ACCEPT_ENCODING)
  @ApiWidgetBundle('The widget bundle of the running version, with its ETag. 304 without a body when If-None-Match names it')
  @ApiProblems(404, 500)
  stable(
    @Headers('accept-encoding') acceptEncoding: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: BundleHeaderSink,
  ): StreamableFile | undefined {
    return this.send(response, 'tasuke-widget.js', undefined, acceptEncoding, ifNoneMatch);
  }

  /**
   * The bundle pinned to a version, for a page that loads it with subresource integrity: it exists only for the version that runs (`TASUKE_VERSION`) and never
   * changes, so it is cached for a year. Any other version, or an installation without `TASUKE_VERSION`, is 404 `WIDGET_BUNDLE_NOT_FOUND`.
   */
  @Get(':version/tasuke-widget.js')
  @ApiParam({ name: 'version', description: 'The version that runs, as released (for example 0.10.0)' })
  @ApiHeader(IF_NONE_MATCH)
  @ApiHeader(ACCEPT_ENCODING)
  @ApiWidgetBundle('The widget bundle of that version, immutable. 304 without a body when If-None-Match names it')
  @ApiProblems(404, 500)
  versioned(
    @Param('version') version: string,
    @Headers('accept-encoding') acceptEncoding: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: BundleHeaderSink,
  ): StreamableFile | undefined {
    return this.send(response, 'tasuke-widget.js', version, acceptEncoding, ifNoneMatch);
  }

  /** The academy's file of the version that runs, served as the widget's (`stable`). */
  @Get('tasuke-academy.js')
  @ApiHeader(IF_NONE_MATCH)
  @ApiHeader(ACCEPT_ENCODING)
  @ApiWidgetBundle('The academy bundle of the running version, with its ETag. 304 without a body when If-None-Match names it')
  @ApiProblems(404, 500)
  academy(
    @Headers('accept-encoding') acceptEncoding: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: BundleHeaderSink,
  ): StreamableFile | undefined {
    return this.send(response, 'tasuke-academy.js', undefined, acceptEncoding, ifNoneMatch);
  }

  /** The academy's file pinned to a version, served as the widget's (`versioned`). */
  @Get(':version/tasuke-academy.js')
  @ApiParam({ name: 'version', description: 'The version that runs, as released (for example 0.10.0)' })
  @ApiHeader(IF_NONE_MATCH)
  @ApiHeader(ACCEPT_ENCODING)
  @ApiWidgetBundle('The academy bundle of that version, immutable. 304 without a body when If-None-Match names it')
  @ApiProblems(404, 500)
  versionedAcademy(
    @Param('version') version: string,
    @Headers('accept-encoding') acceptEncoding: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: BundleHeaderSink,
  ): StreamableFile | undefined {
    return this.send(response, 'tasuke-academy.js', version, acceptEncoding, ifNoneMatch);
  }

  private send(
    response: BundleHeaderSink,
    file: WidgetBundleFile,
    version: string | undefined,
    acceptEncoding: string | undefined,
    ifNoneMatch: string | undefined,
  ): StreamableFile | undefined {
    writeBundleRouteHeaders(response);
    const query = version === undefined ? { file } : { file, version };
    const cacheControl = version === undefined ? STABLE_CACHE_CONTROL : VERSIONED_CACHE_CONTROL;
    return sendWidgetBundle(response, orProblem(this.bundles.execute(query)), { acceptEncoding, ifNoneMatch, cacheControl });
  }
}
