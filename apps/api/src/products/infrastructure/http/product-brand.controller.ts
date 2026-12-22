import { Body, Controller, Delete, Get, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { brandOptionsSchema, productBrandSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { BrandOptions, ProductBrand } from '@tasuke/contracts';
import type { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChangeProductBrandLogo, ConfigureProductBrand, GetProductBrand, GetProductBrandLogo } from '../../application/product-brand.js';
import type { ProductBrandView } from '../../application/product-brand.js';
import { productPath } from './products.controller.js';
import { uploadedLogoBytes, WidgetLogoUploadInterceptor } from './widget-logo-upload.interceptor.js';
import type { UploadedWidgetLogoPart } from './widget-logo-upload.interceptor.js';
import { ApiWidgetLogo, PRIVATE_REVALIDATE, sendWidgetLogo, WIDGET_LOGO_UPLOAD_BODY, widgetLogoThemePath } from './widget-logo.response.js';
import type { LogoHeaderSink } from './widget-logo.response.js';

const logoPath = productPath.extend(widgetLogoThemePath.shape);
type LogoPath = z.infer<typeof logoPath>;
type ProductPath = z.infer<typeof productPath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: ProductBrandView): ProductBrand => JSON.parse(JSON.stringify(view)) as ProductBrand;

/**
 * ADR-0163 §1, §4: the brand of a product (colours, radius, logos), which its widget and its public pages use. The PRODUCT_ADMIN changes it; every agent with a role in
 * the product and the tenant admin read it. Agent tokens only; the use cases decide (golden rule 9).
 */
@Controller({ path: 'products', version: '1' })
@UseGuards(AgentAuthGuard)
export class ProductBrandController {
  constructor(
    private readonly getBrand: GetProductBrand,
    private readonly configureBrand: ConfigureProductBrand,
    private readonly changeLogo: ChangeProductBrandLogo,
    private readonly getLogo: GetProductBrandLogo,
  ) {}

  /** The product's own brand (empty: it inherits everything), the organization's, and what they resolve to over the Tasuke defaults. */
  @Get(':productId/brand')
  @ApiOk(productBrandSchema)
  @ApiProblems(401, 403, 404, 500)
  async show(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductBrand> {
    return toWire(orProblem(await this.getBrand.execute({ actor, productId: path.productId })));
  }

  /**
   * Replaces the product's own brand (an option left out inherits the organization's). The pairs below their contrast come back in `contrastWarnings`: it is saved
   * anyway. Audited with the names of the options that changed. A `logo` in the body is ignored: the logos change through `.../brand/logos/{theme}`.
   */
  @Put(':productId/brand')
  @ApiOk(productBrandSchema, { description: 'The brand of the product as it is now' })
  @ApiProblems(401, 403, 404, 409, 500)
  @ApiResponse({ status: 422, description: 'Unprocessable Content', standardSchema: validationProblemDetailsSchema })
  async configure(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: brandOptionsSchema }) body: BrandOptions, @CurrentActor() actor: AgentActorRef): Promise<ProductBrand> {
    return toWire(orProblem(await this.configureBrand.execute({ actor, productId: path.productId, options: body })));
  }

  /** Uploads the logo of the product's brand for a theme, as the multipart field `file`, with the limits and refusals of a widget logo (ADR-0107 §21). Answers the brand. */
  @Put(':productId/brand/logos/:theme')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(productBrandSchema, { description: 'The brand of the product as it is now' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500)
  async uploadLogo(@Param({ schema: logoPath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<ProductBrand> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the logo of the product's own brand for a theme, which then inherits the organization's (a missing dark one is the light one). Idempotent; answers the view. */
  @Delete(':productId/brand/logos/:theme')
  @ApiOk(productBrandSchema, { description: 'The brand of the product as it is now' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeLogo(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<ProductBrand> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, productId: path.productId, theme: path.theme, bytes: null })));
  }

  /** The logo the product's brand resolves to in a theme (its own or the organization's), for the previews; 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use. */
  @Get(':productId/brand/logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async readLogo(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, productId: path.productId, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
