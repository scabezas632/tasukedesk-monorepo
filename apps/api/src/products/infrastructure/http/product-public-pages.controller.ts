import { Body, Controller, Delete, Get, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { productPublicPagesSchema, publicPageOptionsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { ProductPublicPages, PublicPageOptions } from '@tasuke/contracts';
import type { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChangeProductPublicPagesLogo, ConfigureProductPublicPages, GetProductPublicPages, GetProductPublicPagesLogo } from '../../application/product-public-pages.js';
import type { ProductPublicPagesView } from '../../application/product-public-pages.js';
import { productPath } from './products.controller.js';
import { uploadedLogoBytes, WidgetLogoUploadInterceptor } from './widget-logo-upload.interceptor.js';
import type { UploadedWidgetLogoPart } from './widget-logo-upload.interceptor.js';
import { ApiWidgetLogo, PRIVATE_REVALIDATE, sendWidgetLogo, WIDGET_LOGO_UPLOAD_BODY, widgetLogoThemePath } from './widget-logo.response.js';
import type { LogoHeaderSink } from './widget-logo.response.js';

const logoPath = productPath.extend(widgetLogoThemePath.shape);
type LogoPath = z.infer<typeof logoPath>;
type ProductPath = z.infer<typeof productPath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: ProductPublicPagesView): ProductPublicPages => JSON.parse(JSON.stringify(view)) as ProductPublicPages;

/**
 * ADR-0163 §4, §5: the public pages of a product (the survey and the missing fields): what they set, and what they replace of the brand. The PRODUCT_ADMIN changes them;
 * every agent with a role in the product and the tenant admin read them. Agent tokens only; the use cases decide (golden rule 9).
 */
@Controller({ path: 'products', version: '1' })
@UseGuards(AgentAuthGuard)
export class ProductPublicPagesController {
  constructor(
    private readonly getPages: GetProductPublicPages,
    private readonly configurePages: ConfigureProductPublicPages,
    private readonly changeLogo: ChangeProductPublicPagesLogo,
    private readonly getLogo: GetProductPublicPagesLogo,
  ) {}

  /** The product's own options (empty: it inherits everything), every level they inherit from, and what they resolve to over the Tasuke defaults. */
  @Get(':productId/public-pages')
  @ApiOk(productPublicPagesSchema)
  @ApiProblems(401, 403, 404, 500)
  async show(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductPublicPages> {
    return toWire(orProblem(await this.getPages.execute({ actor, productId: path.productId })));
  }

  /**
   * Replaces the product's own options (one left out inherits, and so does each text of each language). The pairs below their contrast come back in `contrastWarnings`:
   * it is saved anyway. Audited with the names of the options that changed, never a text. A `logo` in the body is ignored: the logos change through
   * `.../public-pages/logos/{theme}`.
   */
  @Put(':productId/public-pages')
  @ApiOk(productPublicPagesSchema, { description: 'The public pages of the product as they are now' })
  @ApiProblems(401, 403, 404, 409, 500)
  @ApiResponse({ status: 422, description: 'Unprocessable Content', standardSchema: validationProblemDetailsSchema })
  async configure(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: publicPageOptionsSchema }) body: PublicPageOptions, @CurrentActor() actor: AgentActorRef): Promise<ProductPublicPages> {
    return toWire(orProblem(await this.configurePages.execute({ actor, productId: path.productId, options: body })));
  }

  /** Uploads the logo these pages replace the brand's with for a theme, as the multipart field `file`, with the limits and refusals of a widget logo (ADR-0107 §21). Answers the view. */
  @Put(':productId/public-pages/logos/:theme')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(productPublicPagesSchema, { description: 'The public pages of the product as they are now' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500)
  async uploadLogo(@Param({ schema: logoPath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<ProductPublicPages> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the pages' own logo for a theme, which then inherits (a missing dark one is the light one). Idempotent; answers the view. */
  @Delete(':productId/public-pages/logos/:theme')
  @ApiOk(productPublicPagesSchema, { description: 'The public pages of the product as they are now' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeLogo(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<ProductPublicPages> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: null })));
  }

  /** The logo the pages resolve to in a theme (their own or an inherited one), for the previews; 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use. */
  @Get(':productId/public-pages/logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async readLogo(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, productId: path.productId, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
