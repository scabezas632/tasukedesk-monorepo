import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  createReportDashboardRequestSchema,
  previewReportCardRequestSchema,
  reportCardResultQuerySchema,
  reportCardResultSchema,
  reportCardTicketsQuerySchema,
  reportCardTicketsSchema,
  reportDashboardCreatedSchema,
  reportDashboardListSchema,
  reportDashboardSchema,
  reportDashboardUpdatedSchema,
  updateReportDashboardRequestSchema,
} from '@tasuke/contracts';
import type {
  CreateReportDashboardRequest,
  PreviewReportCardRequest,
  ReportCardResult,
  ReportCardResultQuery,
  ReportCardTickets,
  ReportCardTicketsQuery,
  ReportDashboard,
  ReportDashboardCreated,
  ReportDashboardList,
  ReportDashboardUpdated,
  UpdateReportDashboardRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { productPath } from '../../../products/infrastructure/http/products.controller.js';
import type { ProductPath } from '../../../products/infrastructure/http/products.controller.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListTicketsByIds } from '../../../ticketing/application/list-tickets-by-ids.js';
import { ticketListItemToWire } from '../../../ticketing/infrastructure/http/tickets.controller.js';
import { GetReportCardResult, ListReportCardTickets, PreviewReportCard } from '../../application/report-card-results.js';
import type { ReportCardResultView } from '../../application/report-card-results.js';
import { CreateReportDashboard, DeleteReportDashboard, UpdateReportDashboard } from '../../application/report-dashboard-administration.js';
import { GetReportDashboard, ListReportDashboards } from '../../application/report-dashboard-reading.js';
import type { ReportDashboardContent } from '../../domain/report-dashboard.js';

/** The ids in a path: any text up to a bound. What is not the id of a dashboard of the product, or of one of its cards, is a 404, never repeated. */
const pathId = z.string().min(1).max(100);
const dashboardPath = productPath.extend({ reportDashboardId: pathId });
type DashboardPath = z.infer<typeof dashboardPath>;
const cardPath = dashboardPath.extend({ cardId: pathId });
type CardPath = z.infer<typeof cardPath>;

const contentOf = ({ name, periodDays, minimumRole, cards }: CreateReportDashboardRequest): ReportDashboardContent => ({ name, periodDays, minimumRole, cards });
/** Plain JSON copies, dates as ISO text. The response schemas are strict, so the shapes cannot drift apart unnoticed. */
const toWire = <T>(view: unknown): T => JSON.parse(JSON.stringify(view)) as T;
const resultToWire = (view: ReportCardResultView): ReportCardResult => toWire(view);

/**
 * The report dashboards of a product over HTTP (ADR-0192 §9): an adapter that turns a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem. Agents only (a Tasuke access token). Who may is the use cases' (golden rule 9): any member of the product reads the dashboards its role reaches,
 * and a SUPERVISOR or a PRODUCT_ADMIN creates, edits, deletes and tries a card. Without a role in the product, 403 whether it exists or not.
 */
@Controller({ path: 'products/:productId/report-dashboards', version: '1' })
@UseGuards(AgentAuthGuard)
export class ReportDashboardsController {
  constructor(
    private readonly listReportDashboards: ListReportDashboards,
    private readonly getReportDashboard: GetReportDashboard,
    private readonly createReportDashboard: CreateReportDashboard,
    private readonly updateReportDashboard: UpdateReportDashboard,
    private readonly deleteReportDashboard: DeleteReportDashboard,
    private readonly getReportCardResult: GetReportCardResult,
    private readonly previewReportCard: PreviewReportCard,
    private readonly listReportCardTickets: ListReportCardTickets,
    private readonly listTicketsByIds: ListTicketsByIds,
  ) {}

  /** The dashboards the caller sees, in the order they were created, each with how many of its cards they read. */
  @Get()
  @ApiOk(reportDashboardListSchema)
  @ApiProblems(401, 403, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ReportDashboardList> {
    return toWire({ items: orProblem(await this.listReportDashboards.execute({ actor, productId: path.productId })) });
  }

  /**
   * A new dashboard, for a role the caller reaches (ADR-0192 §1, §4). 422 `INVALID_REPORT_DASHBOARD` and `INVALID_REPORT_CARD` name the part (`field`) and why
   * (`reason`); 409 `REPORT_DASHBOARD_LIMIT_REACHED` when the product already keeps the most it may.
   */
  @Post()
  @ApiOk(reportDashboardCreatedSchema, { status: 201, description: 'The dashboard was created' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async create(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: createReportDashboardRequestSchema }) body: CreateReportDashboardRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportDashboardCreated> {
    const { reportDashboardId, version } = orProblem(await this.createReportDashboard.execute({ actor, productId: path.productId, content: contentOf(body) }));
    return { id: reportDashboardId, version };
  }

  /** The result of a card that is not saved, only for who creates dashboards: it is a query of the caller's own. A read: nothing is written. */
  @Post('preview')
  @HttpCode(200)
  @ApiOk(reportCardResultSchema, { description: 'The result of the card (a read: nothing is written)' })
  @ApiProblems(401, 403, 404, 422, 500)
  async preview(
    @Param({ schema: productPath }) path: ProductPath,
    @Body({ schema: previewReportCardRequestSchema }) body: PreviewReportCardRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportCardResult> {
    return resultToWire(orProblem(await this.previewReportCard.execute({ actor, productId: path.productId, from: body.from, to: body.to, card: body.card })));
  }

  /** One dashboard with the cards the caller reads. One above their role is a 404, as one that does not exist. */
  @Get(':reportDashboardId')
  @ApiOk(reportDashboardSchema)
  @ApiProblems(401, 403, 404, 500)
  async get(@Param({ schema: dashboardPath }) path: DashboardPath, @CurrentActor() actor: AgentActorRef): Promise<ReportDashboard> {
    return toWire(orProblem(await this.getReportDashboard.execute({ actor, ...path })));
  }

  /** Replaces the whole content, at the version the caller edited: 409 `CONCURRENT_MODIFICATION` when somebody saved another one meanwhile. */
  @Put(':reportDashboardId')
  @ApiOk(reportDashboardUpdatedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(
    @Param({ schema: dashboardPath }) path: DashboardPath,
    @Body({ schema: updateReportDashboardRequestSchema }) body: UpdateReportDashboardRequest,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportDashboardUpdated> {
    return orProblem(await this.updateReportDashboard.execute({ actor, ...path, expectedVersion: body.expectedVersion, content: contentOf(body) }));
  }

  /** Definitive. A dashboard holds definitions alone, so no figure is lost with it. */
  @Delete(':reportDashboardId')
  @ApiNoContent({ description: 'The dashboard was deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: dashboardPath }) path: DashboardPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteReportDashboard.execute({ actor, ...path }));
  }

  /**
   * The figures of a saved card between two days of the product, both included and never past now (ADR-0192 §5), computed when they are asked for. 422
   * `REPORT_PERIOD_TOO_LARGE` when the period holds more than one card reads: a figure is never partial.
   */
  @Get(':reportDashboardId/cards/:cardId/result')
  @ApiOk(reportCardResultSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async result(
    @Param({ schema: cardPath }) path: CardPath,
    @Query({ schema: reportCardResultQuerySchema }) query: ReportCardResultQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportCardResult> {
    return resultToWire(orProblem(await this.getReportCardResult.execute({ actor, ...path, ...query })));
  }

  /**
   * The tickets behind a figure of a saved card, from the same calculation that gave it (ADR-0192 §6). The rows are the ones of the ticket list, with its rules of who
   * reads a ticket: one the caller may not list is in `total` and in no page.
   */
  @Get(':reportDashboardId/cards/:cardId/tickets')
  @ApiOk(reportCardTicketsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async tickets(
    @Param({ schema: cardPath }) path: CardPath,
    @Query({ schema: reportCardTicketsQuerySchema }) query: ReportCardTicketsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<ReportCardTickets> {
    const { ticketIds, nextCursor, total } = orProblem(await this.listReportCardTickets.execute({ actor, ...path, ...query }));
    const rows = orProblem(await this.listTicketsByIds.execute({ actor, ticketIds }));
    return { items: rows.map(ticketListItemToWire), nextCursor, total };
  }
}
