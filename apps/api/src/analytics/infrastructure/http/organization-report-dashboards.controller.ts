import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  createOrganizationReportDashboardRequestSchema,
  organizationReportDashboardListSchema,
  organizationReportDashboardSchema,
  previewOrganizationReportCardRequestSchema,
  reportCardResultQuerySchema,
  reportCardResultSchema,
  reportCardTicketsQuerySchema,
  reportCardTicketsSchema,
  reportDashboardCreatedSchema,
  reportDashboardUpdatedSchema,
  updateOrganizationReportDashboardRequestSchema,
} from '@tasuke/contracts';
import type {
  CreateOrganizationReportDashboardRequest,
  OrganizationReportDashboard,
  OrganizationReportDashboardList,
  PreviewOrganizationReportCardRequest,
  ReportCardResult,
  ReportCardResultQuery,
  ReportCardTickets,
  ReportCardTicketsQuery,
  ReportDashboardCreated,
  ReportDashboardUpdated,
  UpdateOrganizationReportDashboardRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListTicketsByIds } from '../../../ticketing/application/list-tickets-by-ids.js';
import { ticketListItemToWire } from '../../../ticketing/infrastructure/http/tickets.controller.js';
import { GetOrganizationReportCardResult, ListOrganizationReportCardTickets, PreviewOrganizationReportCard } from '../../application/organization-report-card-results.js';
import { CreateOrganizationReportDashboard, DeleteOrganizationReportDashboard, UpdateOrganizationReportDashboard } from '../../application/organization-report-dashboard-administration.js';
import { GetOrganizationReportDashboard, ListOrganizationReportDashboards } from '../../application/organization-report-dashboard-reading.js';
import type { OrganizationReportDashboardContent } from '../../domain/organization-report-dashboard.js';
import { pathId, toWire } from './report-dashboards-wire.js';

const dashboardPath = z.object({ reportDashboardId: pathId });
type DashboardPath = z.infer<typeof dashboardPath>;
const cardPath = dashboardPath.extend({ cardId: pathId });
type CardPath = z.infer<typeof cardPath>;

const contentOf = ({ productIds, name, periodDays, minimumRole, cards }: CreateOrganizationReportDashboardRequest): OrganizationReportDashboardContent => ({
  productIds,
  name,
  periodDays,
  minimumRole,
  cards,
});

/**
 * The report dashboards of several products over HTTP (ADR-0192 §8), the same routes as the ones of a product (`ReportDashboardsController`) without one in the
 * path. Agents only. Who may is the use cases' (golden rule 9): who reaches the least role of a dashboard in EVERY one of its products reads it, and who is a
 * SUPERVISOR or a PRODUCT_ADMIN in every one writes it. To anybody else a dashboard is a 404, as one that does not exist.
 */
@Controller({ path: 'report-dashboards', version: '1' })
@UseGuards(AgentAuthGuard)
export class OrganizationReportDashboardsController {
  constructor(
    private readonly listDashboards: ListOrganizationReportDashboards,
    private readonly getDashboard: GetOrganizationReportDashboard,
    private readonly createDashboard: CreateOrganizationReportDashboard,
    private readonly updateDashboard: UpdateOrganizationReportDashboard,
    private readonly deleteDashboard: DeleteOrganizationReportDashboard,
    private readonly getCardResult: GetOrganizationReportCardResult,
    private readonly previewCard: PreviewOrganizationReportCard,
    private readonly listCardTickets: ListOrganizationReportCardTickets,
    private readonly listTicketsByIds: ListTicketsByIds,
  ) {}

  /** The dashboards the caller sees, in the order they were created. Nobody is refused: whoever sees none gets an empty list. */
  @Get()
  @ApiOk(organizationReportDashboardListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<OrganizationReportDashboardList> {
    return toWire({ items: await this.listDashboards.execute({ actor }) });
  }

  /**
   * A new dashboard over two products or more, which the caller supervises all. 422 `INVALID_REPORT_DASHBOARD` and `INVALID_REPORT_CARD` name the part (`field`) and
   * why (`reason`): a card of several products is not grouped by what only one of them has. 409 `REPORT_DASHBOARD_LIMIT_REACHED` at the most of the organization.
   */
  @Post()
  @ApiOk(reportDashboardCreatedSchema, { status: 201, description: 'The dashboard was created' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async create(@Body({ schema: createOrganizationReportDashboardRequestSchema }) body: CreateOrganizationReportDashboardRequest, @CurrentActor() actor: AgentActorRef): Promise<ReportDashboardCreated> {
    const { reportDashboardId, version } = orProblem(await this.createDashboard.execute({ actor, content: contentOf(body) }));
    return { id: reportDashboardId, version };
  }

  /** The result of a card that is not saved, only for who supervises every product it is tried over. A read: nothing is written. */
  @Post('preview')
  @HttpCode(200)
  @ApiOk(reportCardResultSchema, { description: 'The result of the card (a read: nothing is written)' })
  @ApiProblems(401, 403, 404, 422, 500)
  async preview(@Body({ schema: previewOrganizationReportCardRequestSchema }) body: PreviewOrganizationReportCardRequest, @CurrentActor() actor: AgentActorRef): Promise<ReportCardResult> {
    return toWire(orProblem(await this.previewCard.execute({ actor, ...body })));
  }

  /** One dashboard with the cards the caller reads. */
  @Get(':reportDashboardId')
  @ApiOk(organizationReportDashboardSchema)
  @ApiProblems(401, 403, 404, 500)
  async get(@Param({ schema: dashboardPath }) path: DashboardPath, @CurrentActor() actor: AgentActorRef): Promise<OrganizationReportDashboard> {
    return toWire(orProblem(await this.getDashboard.execute({ actor, ...path })));
  }

  /** Replaces the whole content, the products too, which the caller supervises all, before and after. 409 `CONCURRENT_MODIFICATION` when somebody saved another one meanwhile. */
  @Put(':reportDashboardId')
  @ApiOk(reportDashboardUpdatedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(
    @Param({ schema: dashboardPath }) path: DashboardPath,
    @Body({ schema: updateOrganizationReportDashboardRequestSchema }) body: UpdateOrganizationReportDashboardRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportDashboardUpdated> {
    return orProblem(await this.updateDashboard.execute({ actor, ...path, expectedVersion: body.expectedVersion, content: contentOf(body) }));
  }

  /** Definitive. A dashboard holds definitions alone, so no figure is lost with it. */
  @Delete(':reportDashboardId')
  @ApiNoContent({ description: 'The dashboard was deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: dashboardPath }) path: DashboardPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteDashboard.execute({ actor, ...path }));
  }

  /** The figures of a saved card over its products as one, between two days in the time zone of the first of them, both included and never past now. */
  @Get(':reportDashboardId/cards/:cardId/result')
  @ApiOk(reportCardResultSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async result(@Param({ schema: cardPath }) path: CardPath, @Query({ schema: reportCardResultQuerySchema }) query: ReportCardResultQuery, @CurrentActor() actor: AgentActorRef): Promise<ReportCardResult> {
    return toWire(orProblem(await this.getCardResult.execute({ actor, ...path, ...query })));
  }

  /** The tickets behind a figure of a saved card (ADR-0192 §6): one the caller may not list is in `total` and in no page. */
  @Get(':reportDashboardId/cards/:cardId/tickets')
  @ApiOk(reportCardTicketsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async tickets(
    @Param({ schema: cardPath }) path: CardPath,
    @Query({ schema: reportCardTicketsQuerySchema }) query: ReportCardTicketsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportCardTickets> {
    const { ticketIds, nextCursor, total } = orProblem(await this.listCardTickets.execute({ actor, ...path, ...query }));
    const rows = orProblem(await this.listTicketsByIds.execute({ actor, ticketIds }));
    return { items: rows.map(ticketListItemToWire), nextCursor, total };
  }
}
