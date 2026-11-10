import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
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
import { ConfigureOrganizationWidgetAppearance, GetOrganizationWidgetAppearance } from '../../application/organization-widget-appearance.js';
import type { OrganizationWidgetAppearanceView } from '../../application/organization-widget-appearance.js';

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
   * must every product with its own options over the new ones (422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS`, `products`); otherwise nothing is saved. Audited.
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
}
