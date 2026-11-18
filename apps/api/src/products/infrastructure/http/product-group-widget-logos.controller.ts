import { Controller, Delete, Get, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { productGroupWidgetAppearanceSchema } from '@tasuke/contracts';
import type { ProductGroupWidgetAppearance } from '@tasuke/contracts';
import type { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { ProductGroupWidgetAppearanceView } from '../../application/product-group-widget-appearance.js';
import { ChangeProductGroupWidgetLogo, GetProductGroupWidgetLogo } from '../../application/product-group-widget-logo.js';
import { groupPath } from './product-groups.controller.js';
import { uploadedLogoBytes, WidgetLogoUploadInterceptor } from './widget-logo-upload.interceptor.js';
import type { UploadedWidgetLogoPart } from './widget-logo-upload.interceptor.js';
import { ApiWidgetLogo, PRIVATE_REVALIDATE, sendWidgetLogo, WIDGET_LOGO_UPLOAD_BODY, widgetLogoThemePath } from './widget-logo.response.js';
import type { LogoHeaderSink } from './widget-logo.response.js';

const logoPath = groupPath.extend(widgetLogoThemePath.shape);
type LogoPath = z.infer<typeof logoPath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: ProductGroupWidgetAppearanceView): ProductGroupWidgetAppearance => JSON.parse(JSON.stringify(view)) as ProductGroupWidgetAppearance;

/**
 * ADR-0116 §5 with ADR-0107 §21: the group's own widget logo, one per theme, with the rules of a product's. The TENANT_ADMIN uploads and removes it, and streams the logo
 * the group's widget shows, for the panel's preview (through the BFF, with the agent's session). Agent tokens only; the use cases decide (golden rule 9). The public read
 * is `GET /v1/widget/logos/{groupId}/{ref}`.
 */
@Controller({ path: 'product-groups', version: '1' })
@UseGuards(AgentAuthGuard)
export class ProductGroupWidgetLogosController {
  constructor(
    private readonly changeLogo: ChangeProductGroupWidgetLogo,
    private readonly getLogo: GetProductGroupWidgetLogo,
  ) {}

  /**
   * Uploads the group's logo for a theme, as the multipart field `file`: at most 256 KB (413 `WIDGET_LOGO_TOO_LARGE`, cut while it streams), PNG, WebP or JPEG by its
   * bytes (415 `UNSUPPORTED_WIDGET_LOGO_TYPE`, SVG included), at most 1024 px on its longer side (422 `WIDGET_LOGO_DIMENSIONS_TOO_LARGE`), not animated (422
   * `WIDGET_LOGO_ANIMATED`); 422 `INVALID_WIDGET_LOGO_IMAGE` for no file or bytes that cannot be decoded. Re-encoded as WebP without metadata; the replaced logo is
   * deleted. Answers the same view as the GET of the group's appearance.
   */
  @Put(':groupId/widget-appearance/logos/:theme')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(productGroupWidgetAppearanceSchema, { description: 'The widget appearance of the group as it is now' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500)
  async upload(@Param({ schema: logoPath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, groupId: path.groupId, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the group's own logo of a theme, which then inherits the organization's (a missing dark one is the light one). Idempotent; answers the view. */
  @Delete(':groupId/widget-appearance/logos/:theme')
  @ApiOk(productGroupWidgetAppearanceSchema, { description: 'The widget appearance of the group as it is now' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<ProductGroupWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, groupId: path.groupId, theme: path.theme, bytes: null })));
  }

  /** The logo the group's widget shows in a theme (its own or the organization's), for the preview; 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use. */
  @Get(':groupId/widget-appearance/logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: logoPath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, groupId: path.groupId, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
