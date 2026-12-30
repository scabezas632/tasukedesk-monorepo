import { Controller, Get, Headers, Inject, Res, UseGuards } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { publicWidgetAppearanceSchema } from '@tasuke/contracts';
import type { PublicWidgetAppearance } from '@tasuke/contracts';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from '../../../contacts/infrastructure/http/widget-key.headers.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { PortalAddress } from '../../../shared/infrastructure/http/portal-address.js';
import { GetPublicWidgetAppearance } from '../../application/public-widget-appearance.js';
import type { PublicWidgetAppearanceView } from '../../application/public-widget-appearance.js';
import { WIDGET_LOGO_URLS } from '../../products.tokens.js';
import { WidgetAppearanceAddressGuard } from './widget-appearance-address.guard.js';
import { matchesIfNoneMatch, widgetAppearanceEtagOf } from './widget-appearance-etag.js';
import { WidgetLogoUrls } from './widget-logo-urls.js';

type AppearanceResponse = { status(code: number): unknown; setHeader(name: string, value: string): unknown };

/**
 * The public form of a resolved appearance: logo references are internal, so each theme's logo is the absolute URL that serves it (ADR-0107 §21), or `null`. The
 * URL carries the product (or group) id the widget already sends as its key, and the content hash: the ETag changes with the logo. The product's (or group's)
 * name is in the body as `productName`, so the ETag changes with a rename too.
 */
const toPublic = ({ ownerId, name, resolved }: PublicWidgetAppearanceView, urls: WidgetLogoUrls): PublicWidgetAppearance => ({
  colors: { light: { ...resolved.colors.light }, dark: { ...resolved.colors.dark } },
  radius: resolved.radius,
  font: resolved.font,
  variant: resolved.variant,
  tasu: resolved.tasu,
  seal: resolved.seal,
  theme: resolved.theme,
  logo: { light: urls.urlOf(ownerId, resolved.logo.light), dark: urls.urlOf(ownerId, resolved.logo.dark) },
  tasuCategory: resolved.tasuCategory,
  productName: name,
});

/**
 * ADR-0107 §18, §22: the widget reads the appearance of its product at start, before anyone signs in. No guard authenticates (the appearance is not secret and
 * holds no personal data): the route requires the `product-key` itself, the CORS middleware answers only the product's own origins (ADR-0044) and an address
 * guard limits the rate. A group's widget sends its `group-key` instead (ADR-0116 §5): the group's options over the organization's, named by the group; both keys
 * together are the same 404 as none. Answers the resolved appearance with a strong `ETag`; a matching `If-None-Match` is a 304 without a body. `no-cache`: every use
 * revalidates, since an administrator's save changes the answer. The academy of a portal gets the logos at the address of the portal, whose page loads nothing of another (ADR-0176 §5).
 */
@Controller({ path: 'widget', version: '1' })
export class PublicWidgetAppearanceController {
  constructor(
    private readonly appearance: GetPublicWidgetAppearance,
    @Inject(WIDGET_LOGO_URLS) private readonly urls: WidgetLogoUrls,
  ) {}

  @Get('appearance')
  @UseGuards(WidgetAppearanceAddressGuard)
  @ApiHeader({ name: PRODUCT_KEY_HEADER, required: false, description: 'The key of the product whose widget asks (for now, the product id). Exactly one of product-key and group-key' })
  @ApiHeader({ name: GROUP_KEY_HEADER, required: false, description: 'ADR-0116: the key of the product group whose widget asks (the group id), in place of product-key' })
  @ApiHeader({ name: 'If-None-Match', required: false, description: 'The ETag of the appearance the widget holds: a 304 without a body when it is still current' })
  @ApiOk(publicWidgetAppearanceSchema, { description: 'The appearance resolved product (or group) > organization > Tasuke defaults, with its ETag. 304 without a body when If-None-Match names it' })
  @ApiProblems(403, 404, 500) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044); 404: no active product or group for that key (or both keys), whatever the reason
  @ApiRateLimited()
  async read(
    @Headers(PRODUCT_KEY_HEADER) productKey: string | undefined,
    @Headers(GROUP_KEY_HEADER) groupKey: string | undefined,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @PortalAddress() portal: string | undefined,
    @Res({ passthrough: true }) response: AppearanceResponse,
  ): Promise<PublicWidgetAppearance | undefined> {
    const body = toPublic(orProblem(await this.appearance.execute({ productKey, groupKey })), portal === undefined ? this.urls : new WidgetLogoUrls(portal));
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
