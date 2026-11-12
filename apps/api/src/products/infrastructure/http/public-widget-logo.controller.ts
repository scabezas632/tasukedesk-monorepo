import { Controller, Get, Param, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetPublicWidgetLogo } from '../../application/public-widget-appearance.js';
import { WidgetLogoAddressGuard } from './widget-logo-address.guard.js';
import { ApiWidgetLogo, PUBLIC_IMMUTABLE, sendWidgetLogo } from './widget-logo.response.js';
import type { LogoHeaderSink } from './widget-logo.response.js';

/** Bounded text only: anything else in the path is the same 404 of the use case, never a validation answer that tells a reference apart. */
const publicLogoPath = z.object({ productId: z.string().min(1).max(100), ref: z.string().min(1).max(200) });
type PublicLogoPath = z.infer<typeof publicLogoPath>;

/**
 * ADR-0107 §21: the logos of the widgets, at the content-addressed URL the public appearance names, for an `<img>` on any page. An `<img>` sends no `product-key`,
 * so the path carries the product, which resolves the organization. No guard authenticates; an address guard limits the rate. Not a customer route: an image needs
 * no CORS answer.
 */
@Controller({ path: 'widget', version: '1' })
export class PublicWidgetLogoController {
  constructor(private readonly getLogo: GetPublicWidgetLogo) {}

  /**
   * A logo the product's widget shows now (its own, or the organization's it inherits), as WebP, cacheable forever (`public, immutable`: a new logo is a new URL).
   * Any other reference, product or state is the same 404 `WIDGET_LOGO_NOT_FOUND`.
   */
  @Get('logos/:productId/:ref')
  @UseGuards(WidgetLogoAddressGuard)
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(404, 500)
  @ApiRateLimited()
  async read(@Param({ schema: publicLogoPath }) path: PublicLogoPath, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ productId: path.productId, ref: path.ref })), PUBLIC_IMMUTABLE);
  }
}
