import { Controller, Delete, Get, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { productWidgetAppearanceSchema } from '@tasuke/contracts';
import type { ProductWidgetAppearance } from '@tasuke/contracts';
import type { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from '../../application/product-widget-logo.js';
import type { ProductWidgetAppearanceView } from '../../application/product-widget-appearance.js';
import { productPath } from './products.controller.js';
import { uploadedLogoBytes, WidgetLogoUploadInterceptor } from './widget-logo-upload.interceptor.js';
import type { UploadedWidgetLogoPart } from './widget-logo-upload.interceptor.js';
import { ApiWidgetLogo, PRIVATE_REVALIDATE, sendWidgetLogo, WIDGET_LOGO_UPLOAD_BODY, widgetLogoThemePath } from './widget-logo.response.js';
import type { LogoHeaderSink } from './widget-logo.response.js';

const logoPath = productPath.extend(widgetLogoThemePath.shape);
type LogoPath = z.infer<typeof logoPath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: ProductWidgetAppearanceView): ProductWidgetAppearance => JSON.parse(JSON.stringify(view)) as ProductWidgetAppearance;

/**
 * ADR-0107 §21, §22: the product's own widget logo, one per theme. The PRODUCT_ADMIN uploads and removes it; the readers of the product's appearance stream the logo
 * its widget shows, for the panel's preview (through the BFF, with the agent's session). Agent tokens only; the use cases decide (golden rule 9).
 */
@Controller({ path: 'products', version: '1' })
@UseGuards(AgentAuthGuard)
export class ProductWidgetLogosController {
  constructor(
    private readonly changeLogo: ChangeProductWidgetLogo,
    private readonly getLogo: GetProductWidgetLogo,
  ) {}

  /**
   * Uploads the product's logo for a theme, as the multipart field `file`: at most 256 KB (413 `WIDGET_LOGO_TOO_LARGE`, cut while it streams), PNG, WebP or JPEG by
   * its bytes (415 `UNSUPPORTED_WIDGET_LOGO_TYPE`, SVG included), at most 1024 px on its longer side (422 `WIDGET_LOGO_DIMENSIONS_TOO_LARGE`, never shrunk), not
   * animated (422 `WIDGET_LOGO_ANIMATED`); 422 `INVALID_WIDGET_LOGO_IMAGE` for no file or bytes that cannot be decoded. Re-encoded as WebP without metadata; the
   * replaced logo is deleted. Answers the same view as the GET of the appearance.
   */
  @Put(':productId/widget-appearance/logos/:theme')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(productWidgetAppearanceSchema, { description: 'The widget appearance of the product as it is now' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500)
  async upload(@Param({ schema: logoPath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<ProductWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the product's own logo of a theme, which then inherits the organization's (a missing dark one is the light one). Idempotent; answers the view. */
  @Delete(':productId/widget-appearance/logos/:theme')
  @ApiOk(productWidgetAppearanceSchema, { description: 'The widget appearance of the product as it is now' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<ProductWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: null })));
  }

  /** The logo the product's widget shows in a theme (its own or the organization's), for the preview; 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use. */
  @Get(':productId/widget-appearance/logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, productId: path.productId, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
