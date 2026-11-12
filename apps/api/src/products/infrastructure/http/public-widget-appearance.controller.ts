import { Controller, Get, Headers, Inject, Res, UseGuards } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { publicWidgetAppearanceSchema } from '@tasuke/contracts';
import type { PublicWidgetAppearance } from '@tasuke/contracts';
import { PRODUCT_KEY_HEADER } from '../../../contacts/infrastructure/http/product-key.header.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { GetPublicWidgetAppearance } from '../../application/public-widget-appearance.js';
import type { PublicWidgetAppearanceView } from '../../application/public-widget-appearance.js';
import { WIDGET_LOGO_URLS } from '../../products.tokens.js';
import { WidgetAppearanceAddressGuard } from './widget-appearance-address.guard.js';
import { matchesIfNoneMatch, widgetAppearanceEtagOf } from './widget-appearance-etag.js';
import type { WidgetLogoUrls } from './widget-logo-urls.js';

type AppearanceResponse = { status(code: number): unknown; setHeader(name: string, value: string): unknown };

/**
 * The public form of a resolved appearance: logo references are internal, so each theme's logo is the absolute URL that serves it (ADR-0107 §21), or `null`. The
 * URL carries the product id the widget already sends as its key, and the content hash: the ETag changes with the logo. The product's name is in the body, so the
 * ETag changes with a rename too.
 */
const toPublic = ({ productId, productName, resolved }: PublicWidgetAppearanceView, urls: WidgetLogoUrls): PublicWidgetAppearance => ({
  colors: { light: { ...resolved.colors.light }, dark: { ...resolved.colors.dark } },
  radius: resolved.radius,
  font: resolved.font,
  variant: resolved.variant,
  tasu: resolved.tasu,
  seal: resolved.seal,
  theme: resolved.theme,
  logo: { light: urls.urlOf(productId, resolved.logo.light), dark: urls.urlOf(productId, resolved.logo.dark) },
  productName,
});

/**
 * ADR-0107 §18, §22: the widget reads the appearance of its product at start, before anyone signs in. No guard authenticates (the appearance is not secret and
 * holds no personal data): the route requires the `product-key` itself, the CORS middleware answers only the product's own origins (ADR-0044) and an address
 * guard limits the rate. Answers the resolved appearance with a strong `ETag`; a matching `If-None-Match` is a 304 without a body. `no-cache`: every use
 * revalidates, since an administrator's save changes the answer.
 */
@Controller({ path: 'widget', version: '1' })
export class PublicWidgetAppearanceController {
  constructor(
    private readonly appearance: GetPublicWidgetAppearance,
    @Inject(WIDGET_LOGO_URLS) private readonly urls: WidgetLogoUrls,
  ) {}

  @Get('appearance')
  @UseGuards(WidgetAppearanceAddressGuard)
  @ApiHeader({ name: PRODUCT_KEY_HEADER, required: true, description: 'The key of the product whose widget asks (for now, the product id)' })
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'The ETag of the appearance the widget holds: a 304 without a body when it is still current' })
  @ApiOk(publicWidgetAppearanceSchema, { description: 'The appearance resolved product > organization > Tasuke defaults, with its ETag. 304 without a body when If-None-Match names it' })
  @ApiProblems(403, 404, 500) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044); 404: no active product for that key, whatever the reason
  @ApiRateLimited()
  async read(
    @Headers(PRODUCT_KEY_HEADER) productKey: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) response: AppearanceResponse,
  ): Promise<PublicWidgetAppearance | undefined> {
    const body = toPublic(orProblem(await this.appearance.execute({ productKey })), this.urls);
    const etag = widgetAppearanceEtagOf(body);
    response.setHeader('ETag', etag);
    response.setHeader('Cache-Control', 'no-cache');
    if (matchesIfNoneMatch(ifNoneMatch, etag)) {
      response.status(304);
      return undefined;
    }
    return body;
  }
}
