import { Body, Controller, Delete, Get, Header, Param, Put, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { organizationPublicPagesSchema, publicPageOptionsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { OrganizationPublicPages, PublicPageOptions } from '@tasuke/contracts';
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
import { ChangeOrganizationPublicPagesLogo, ConfigureOrganizationPublicPages, GetOrganizationPublicPages, GetOrganizationPublicPagesLogo } from '../../application/organization-public-pages.js';
import type { OrganizationPublicPagesView } from '../../application/organization-public-pages.js';

type LogoPath = z.infer<typeof widgetLogoThemePath>;

/** Plain JSON values (colours and logo references as text), deep-copied. The response schema is an allowlist. */
const toWire = (view: OrganizationPublicPagesView): OrganizationPublicPages => JSON.parse(JSON.stringify(view)) as OrganizationPublicPages;

/**
 * ADR-0163 §4, §5: the organization's options of the public pages (the survey and the missing fields), which every product inherits one by one, for its administrator
 * (TENANT_ADMIN, decided by the use cases: golden rule 9). In both install modes, as the brand. Never cached by a client.
 */
@Controller({ path: 'installation/public-pages', version: '1' })
@UseGuards(AgentAuthGuard)
export class OrganizationPublicPagesController {
  constructor(
    private readonly getPages: GetOrganizationPublicPages,
    private readonly configurePages: ConfigureOrganizationPublicPages,
    private readonly changeLogo: ChangeOrganizationPublicPagesLogo,
    private readonly getLogo: GetOrganizationPublicPagesLogo,
  ) {}

  /** The organization's options (empty while never saved), its brand, what they resolve to over the Tasuke defaults, and the contrast warnings (ADR-0119). */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationPublicPagesSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<OrganizationPublicPages> {
    return toWire(orProblem(await this.getPages.execute({ actor })));
  }

  /**
   * Replaces the organization's options (one left out inherits its brand or the Tasuke default). The pairs below their contrast come back in `contrastWarnings`: it is
   * saved anyway. Audited with the names of the options that changed, never a text. A `logo` in the body is ignored: the logos change through `.../logos/{theme}`.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationPublicPagesSchema, { description: 'The public pages of the organization as they are now' })
  @ApiProblems(401, 403, 500)
  @ApiResponse({
    status: 422,
    description: 'Unprocessable Content',
    standardSchema: validationProblemDetailsSchema,
  })
  async configure(@Body({ schema: publicPageOptionsSchema }) body: PublicPageOptions, @CurrentActor() actor: AgentActorRef): Promise<OrganizationPublicPages> {
    return toWire(orProblem(await this.configurePages.execute({ actor, options: body })));
  }

  /**
   * Uploads the logo these pages replace the brand's with for a theme, as the multipart field `file`, with the limits and refusals of a widget logo (ADR-0107 §21).
   * Audited. Answers the same view as the GET.
   */
  @Put('logos/:theme')
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(WidgetLogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody(WIDGET_LOGO_UPLOAD_BODY)
  @ApiOk(organizationPublicPagesSchema, { description: 'The public pages of the organization as they are now' })
  @ApiProblems(400, 401, 403, 413, 415, 422, 500)
  async uploadLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @UploadedFile() file: UploadedWidgetLogoPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<OrganizationPublicPages> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, theme: path.theme, bytes: uploadedLogoBytes(file) })));
  }

  /** Removes the pages' own logo for a theme, which is the brand's again. Idempotent; answers the view. */
  @Delete('logos/:theme')
  @Header('Cache-Control', 'no-store')
  @ApiOk(organizationPublicPagesSchema, { description: 'The public pages of the organization as they are now' })
  @ApiProblems(401, 403, 422, 500)
  async removeLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @CurrentActor() actor: AgentActorRef): Promise<OrganizationPublicPages> {
    return toWire(orProblem(await this.changeLogo.execute({ actor, theme: path.theme, bytes: null })));
  }

  /** The logo these pages show in a theme (their own or the brand's; a missing dark one is the light one), for the previews of the panel. 404 `WIDGET_LOGO_NOT_FOUND` without one. Revalidated on every use. */
  @Get('logos/:theme')
  @ApiWidgetLogo('The logo, as WebP')
  @ApiProblems(401, 403, 404, 422, 500)
  async readLogo(@Param({ schema: widgetLogoThemePath }) path: LogoPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: LogoHeaderSink): Promise<StreamableFile> {
    return sendWidgetLogo(response, orProblem(await this.getLogo.execute({ actor, theme: path.theme })), PRIVATE_REVALIDATE);
  }
}
