import { Body, Controller, Delete, Get, Header, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import {
  organizationWidgetAppearanceSchema,
  validationProblemDetailsSchema,
  widgetAppearanceBreaksProductsProblemSchema,
  widgetAppearanceContrastProblemSchema,
  widgetAppearanceOptionsSchema,
} from '@tasuke/contracts';
import type { OrganizationWidgetAppearance, WidgetAppearanceOptions } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { uploadedLogoBytes, WidgetLogoUploadInterceptor } from '../../../products/infrastructure/http/widget-logo-upload.interceptor.js';
import type { UploadedWidgetLogoPart } from '../../../products/infrastructure/http/widget-logo-upload.interceptor.js';
import { ApiWidgetLogo, PRIVATE_REVALIDATE, sendWidgetLogo, WIDGET_LOGO_UPLOAD_BODY, widgetLogoThemePath } from '../../../products/infrastructure/http/widget-logo.response.js';
import type { LogoHeaderSink } from '../../../products/infrastructure/http/widget-logo.response.js';
import { ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo } from '../../application/organization-widget-appearance-logo.js';
import { ConfigureOrganizationWidgetAppearance, GetOrganizationWidgetAppearance } from '../../application/organization-widget-appearance.js';
import type { OrganizationWidgetAppearanceView } from '../../application/organization-widget-appearance.js';

type LogoPath = z.infer<typeof widgetLogoThemePath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: OrganizationWidgetAppearanceView): OrganizationWidgetAppearance => JSON.parse(JSON.stringify(view)) as OrganizationWidgetAppearance;

/**
 * ADR-0107 §22: the organization's widget appearance, which every product inherits option by option, for its administrator (TENANT_ADMIN, decided by the use
 * cases: golden rule 9). A setting of the organization in BOTH install modes, so it is not behind `SingleModeGuard`: in the hosted mode each organization
 * styles its own widget. Never cached by a client.
 */
@Controller({ path: 'installation/widget-appearance', version: '1' })
@UseGuards(AgentAuthGuard)
export class OrganizationWidgetAppearanceController {
  constructor(
    private readonly getAppearance: GetOrganizationWidgetAppearance,
    private readonly configureAppearance: ConfigureOrganizationWidgetAppearance,
    private readonly changeLogo: ChangeOrganizationWidgetLogo,
    private readonly getLogo: GetOrganizationWidgetLogo,
  ) {}

  /** The organization's options (empty while never saved) and the appearance they resolve to over the Tasuke defaults. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationWidgetAppearanceSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<OrganizationWidgetAppearance> {
    return toWire(orProblem(await this.getAppearance.execute({ actor })));
  }

  /**
   * Replaces the organization's options. The organization alone must reach every contrast (422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT`, `violations`), and so
   * must every product with its own options over the new ones (422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS`, `products`); otherwise nothing is saved. Audited. The
   * logos are not set here (ADR-0107 §21): a `logo` in the body is ignored and the stored ones are kept; they change through `.../logos/{theme}`.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationWidgetAppearanceSchema, { description: 'The widget appearance of the organization as it is now' })
  @ApiProblems(401, 403, 500)
  @ApiResponse({
    status: 422,
    description: 'Unprocessable Content',
    standardSchema: z.union([validationProblemDetailsSchema, widgetAppearanceContrastProblemSchema, widgetAppearanceBreaksProductsProblemSchema]),
  })
  async configure(@Body({ schema: widgetAppearanceOptionsSchema }) body: WidgetAppearanceOptions, @CurrentActor() actor: AgentActorRef): Promise<OrganizationWidgetAppearance> {
    return toWire(orProblem(await this.configureAppearance.execute({ actor, options: body })));
  }

  /**
   * ADR-0107 §21, §22: uploads the organization's logo for a theme, which every product without its own inherits, as the multipart field `file`, with the same
   * limits and refusals as a product's logo (413 `WIDGET_LOGO_TOO_LARGE`, 415 `UNSUPPORTED_WIDGET_LOGO_TYPE`, 422 `WIDGET_LOGO_DIMENSIONS_TOO_LARGE`,
   * `WIDGET_LOGO_ANIMATED`, `INVALID_WIDGET_LOGO_IMAGE`). Re-encoded as WebP without metadata; the replaced logo is deleted. Audited. Answers the same view as the GET.
   */
  @Put('logos/:theme')
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(organizationWidgetAppearanceSchema, { description: 'The widget appearance of the organization as it is now' })
  @ApiProblems(400, 401, 403, 413, 415, 422, 500)
  async uploadLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<OrganizationWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the organization's logo of a theme. Idempotent; answers the view. */
  @Delete('logos/:theme')
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationWidgetAppearanceSchema, { description: 'The widget appearance of the organization as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async removeLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<OrganizationWidgetAppearance> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, theme: path.theme, bytes: null })));
  }

  /**
   * The organization's logo in a theme (a missing dark one is the light one) for the preview of its page, which has no product to build a public URL from: streamed to
   * the TENANT_ADMIN with the agent's session (the panel's BFF proxies it). 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use.
   */
  @Get('logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async readLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
