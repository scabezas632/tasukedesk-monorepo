import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import {
  connectZendeskRequestSchema,
  currentZendeskImportRunSchema,
  listZendeskImportRunsQuerySchema,
  saveZendeskImportSetupRequestSchema,
  startedZendeskImportRunSchema,
  startZendeskImportRunRequestSchema,
  zendeskCatalogSchema,
  zendeskConnectionSchema,
  zendeskConnectionStatusSchema,
  zendeskImportItemListQuerySchema,
  zendeskImportItemListSchema,
  zendeskImportReportQuerySchema,
  zendeskImportRunListSchema,
  zendeskImportRunSchema,
  zendeskImportSetupSchema,
  zendeskImportSetupStatusSchema,
  zendeskImportTargetsSchema,
  zendeskMappingSchema,
} from '@tasuke/contracts';
import type {
  ConnectZendeskRequest,
  CurrentZendeskImportRun,
  ListZendeskImportRunsQuery,
  SaveZendeskImportSetupRequest,
  StartedZendeskImportRun,
  StartZendeskImportRunRequest,
  ZendeskCatalog,
  ZendeskConnectionStatus,
  ZendeskConnectionView,
  ZendeskImportItemList,
  ZendeskImportItemListQuery,
  ZendeskImportReportQuery,
  ZendeskImportRunList,
  ZendeskImportRunView as ZendeskImportRunWire,
  ZendeskImportSetupStatus,
  ZendeskImportSetupView as ZendeskImportSetupWire,
  ZendeskImportTargets,
  ZendeskMapping,
} from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConnectZendesk, DisconnectZendesk, GetZendeskCatalog, GetZendeskConnection, TestZendeskConnection } from '../../application/zendesk-import-connection.js';
import type { ZendeskImportConnectionView } from '../../application/zendesk-import-connection.js';
import { ExportZendeskImportSetup, GetZendeskImportSetup, GetZendeskImportTargets, SaveZendeskImportSetup } from '../../application/zendesk-import-setup.js';
import type { ZendeskImportSetupView } from '../../application/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../../domain/zendesk-import-setup.js';
import {
  FinishZendeskImport,
  GetCurrentZendeskImportRun,
  GetZendeskImportRun,
  ListZendeskImportItems,
  ListZendeskImportRuns,
  OpenZendeskImportReport,
  RequestZendeskImportRunCancel,
  StartZendeskImportRun,
} from '../../application/zendesk-import-runs.js';
import type { ZendeskImportRunView } from '../../application/zendesk-import-runs.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { zendeskImportReportFile } from './zendesk-import-report.file.js';

interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

const runPath = z.strictObject({ id: z.string().min(1).max(64) });
type RunPath = z.infer<typeof runPath>;

const runWire = (view: ZendeskImportRunView): ZendeskImportRunWire => ({
  id: view.id,
  state: view.state,
  phase: view.phase,
  dryRun: view.dryRun,
  includeClosed: view.includeClosed,
  start: view.start.kind === 'CURSOR' ? { kind: 'CURSOR' } : { kind: 'START_TIME', startTime: view.start.startTime.toISOString() },
  createdSince: view.createdSince === null ? null : view.createdSince.toISOString(),
  startedBy: view.startedBy.kind === 'AGENT' ? { kind: 'AGENT', agentId: view.startedBy.agentId } : { kind: 'SYSTEM' },
  cancelRequested: view.cancelRequested,
  queuedAt: view.queuedAt.toISOString(),
  startedAt: view.startedAt === null ? null : view.startedAt.toISOString(),
  finishedAt: view.finishedAt === null ? null : view.finishedAt.toISOString(),
  lastProgressAt: view.lastProgressAt.toISOString(),
  failureReason: view.failureReason,
  counters: { ...view.counters, skipped: { ...view.counters.skipped }, rejected: { ...view.counters.rejected }, leftOut: { ...view.counters.leftOut } },
});

const wire = (view: ZendeskImportConnectionView): ZendeskConnectionView => ({
  subdomain: view.subdomain,
  email: view.email,
  requestsPerMinute: view.requestsPerMinute,
  connectedAt: view.connectedAt.toISOString(),
  lastTest: view.lastTest === null ? null : { at: view.lastTest.at.toISOString(), outcome: view.lastTest.outcome },
});

const mappingOf = (wire: ZendeskMapping): ZendeskImportMapping => ({ brands: wire.brands, groups: wire.groups ?? {}, customStatuses: wire.customStatuses ?? {}, priorities: wire.priorities ?? {} });

const setupWire = (view: ZendeskImportSetupView): ZendeskImportSetupWire => ({
  mapping: { brands: { ...view.mapping.brands }, groups: { ...view.mapping.groups }, customStatuses: { ...view.mapping.customStatuses }, priorities: { ...view.mapping.priorities } },
  updatedAt: view.updatedAt.toISOString(),
  finishedAt: view.finishedAt === null ? null : view.finishedAt.toISOString(),
  complete: view.complete,
});

/**
 * The Zendesk connection of the organization over HTTP (ADR-0079 §1-3): organization administration, so every route is an agent's and the use case decides
 * who may (only a TENANT_ADMIN, golden rule 9): the guard only authenticates. Available in single and hosted modes alike. The API token is write-only: no
 * answer carries it.
 */
@Controller({ path: 'imports/zendesk', version: '1' })
@UseGuards(AgentAuthGuard)
export class ZendeskImportController {
  private readonly logger = new NestAppLogger(ZendeskImportController.name);

  constructor(
    private readonly getConnection: GetZendeskConnection,
    private readonly connectZendesk: ConnectZendesk,
    private readonly retestConnection: TestZendeskConnection,
    private readonly disconnectZendesk: DisconnectZendesk,
    private readonly getCatalog: GetZendeskCatalog,
    private readonly getSetup: GetZendeskImportSetup,
    private readonly saveSetup: SaveZendeskImportSetup,
    private readonly exportSetup: ExportZendeskImportSetup,
    private readonly startRun: StartZendeskImportRun,
    private readonly currentRun: GetCurrentZendeskImportRun,
    private readonly getRun: GetZendeskImportRun,
    private readonly listRuns: ListZendeskImportRuns,
    private readonly cancelRun: RequestZendeskImportRunCancel,
    private readonly listItems: ListZendeskImportItems,
    private readonly openReport: OpenZendeskImportReport,
    private readonly finishImport: FinishZendeskImport,
    private readonly getTargets: GetZendeskImportTargets,
  ) {}

  /** The connection of the organization (subdomain, address, request budget, when it was connected and how its last test went), or null. Never the token. */
  @Get('connection')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionStatusSchema)
  @ApiProblems(401, 403, 500)
  async status(@CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionStatus> {
    const view = orProblem(await this.getConnection.execute({ actor }));
    return { connection: view === null ? null : wire(view) };
  }

  /**
   * Connects the organization's Zendesk account, or connects it again with other credentials. They are tested first with a read-only call that must answer
   * for a Zendesk administrator: 422 `ZENDESK_CONNECTION_REFUSED` (`field`, `reason`) otherwise, 502 `ZENDESK_UNEXPECTED_RESPONSE` for an answer the import does
   * not expect, 503 `ZENDESK_UNAVAILABLE` when Zendesk cannot be reached. The
   * token is kept sealed; 409 `SECRET_SEALING_NOT_CONFIGURED` when the installation has no master key. Answers the connection, never the token.
   */
  @Put('connection')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionSchema)
  @ApiProblems(401, 403, 409, 422, 500, 502, 503)
  async connect(@Body({ schema: connectZendeskRequestSchema }) body: ConnectZendeskRequest, @CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionView> {
    const command = { actor, subdomain: body.subdomain, email: body.email, apiToken: body.apiToken, ...(body.requestsPerMinute === undefined ? {} : { requestsPerMinute: body.requestsPerMinute }) };
    return wire(orProblem(await this.connectZendesk.execute(command)));
  }

  /** Disconnects the organization's Zendesk account: the sealed token is deleted. Idempotent. */
  @Delete('connection')
  @ApiNoContent({ description: 'The organization has no Zendesk connection' })
  @ApiProblems(401, 403, 409, 500)
  async disconnect(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disconnectZendesk.execute({ actor }));
  }

  /** Tests the stored credentials again and answers the connection with how it went (`lastTest`), whatever Zendesk answered. 409 `ZENDESK_NOT_CONNECTED` without one. */
  @Post('connection/test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionSchema)
  @ApiProblems(401, 403, 409, 500)
  async testConnection(@CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionView> {
    return wire(orProblem(await this.retestConnection.execute({ actor })));
  }

  /**
   * The brands, groups and custom statuses of the connected account, for the mapping editor (ids as the mapping file writes them). 409 `ZENDESK_NOT_CONNECTED`
   * without a connection, 422 `ZENDESK_CONNECTION_REFUSED` when Zendesk refuses the stored credentials, 502 `ZENDESK_UNEXPECTED_RESPONSE` for an answer the
   * import does not expect, 503 `ZENDESK_UNAVAILABLE` when it cannot be reached.
   */
  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskCatalogSchema)
  @ApiProblems(401, 403, 409, 422, 500, 502, 503)
  async catalog(@CurrentActor() actor: AgentActorRef): Promise<ZendeskCatalog> {
    const catalog = orProblem(await this.getCatalog.execute({ actor }));
    return { brands: [...catalog.brands], groups: [...catalog.groups], customStatuses: [...catalog.customStatuses] };
  }

  /** The setup of the import (ADR-0079 §3): the mapping, when it was saved, when the migration finished and whether a run can start; null while none was saved. */
  @Get('setup')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportSetupStatusSchema)
  @ApiProblems(401, 403, 500)
  async setup(@CurrentActor() actor: AgentActorRef): Promise<ZendeskImportSetupStatus> {
    const view = orProblem(await this.getSetup.execute({ actor }));
    return { setup: view === null ? null : setupWire(view) };
  }

  /**
   * Saves the mapping of the editor whole. 422 `INVALID_ZENDESK_IMPORT_SETUP` for a shape the model refuses, 422 `ZENDESK_IMPORT_SETUP_REFUSED` (`field`: the section,
   * `reason`) for what Tasuke refuses of it, 409 `ZENDESK_IMPORT_FINISHED` once the migration finished (until the organization connects again).
   */
  @Put('setup')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportSetupSchema)
  @ApiProblems(401, 403, 409, 422, 500)
  async save(@Body({ schema: saveZendeskImportSetupRequestSchema }) body: SaveZendeskImportSetupRequest, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportSetupWire> {
    return setupWire(orProblem(await this.saveSetup.execute({ actor, mapping: mappingOf(body.mapping), source: 'EDITOR' })));
  }

  /** Imports a mapping file of the `import zendesk` command (its exact format, the body as it is), with the checks and answers of `PUT setup`. */
  @Post('setup/import')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportSetupSchema)
  @ApiProblems(401, 403, 409, 422, 500)
  async importSetup(@Body({ schema: zendeskMappingSchema }) body: ZendeskMapping, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportSetupWire> {
    return setupWire(orProblem(await this.saveSetup.execute({ actor, mapping: mappingOf(body), source: 'FILE' })));
  }

  /**
   * What the mapping editor maps to (ADR-0079 §3): the products that take tickets, sorted by name, with the addresses of their connected mailbox, their teams and their
   * active statuses (ids, names, categories). For the organization administrator, who may hold no role in any product. Configuration only: no member, no customer.
   */
  @Get('targets')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportTargetsSchema)
  @ApiProblems(401, 403, 500)
  async targets(@CurrentActor() actor: AgentActorRef): Promise<ZendeskImportTargets> {
    const targets = orProblem(await this.getTargets.execute({ actor }));
    return {
      products: targets.map((product) => ({
        id: product.productId,
        name: product.name,
        prefix: product.prefix,
        mailboxes: product.mailboxes.map((address) => ({ address })),
        teams: product.teams.map(({ id, name }) => ({ id, name })),
        statuses: product.statuses.map(({ id, name, category }) => ({ id, name, category })),
      })),
    };
  }

  /** The saved mapping as a file of the `import zendesk` command (`--mapping`), to try it with the command. 409 `ZENDESK_IMPORT_SETUP_INCOMPLETE` while none was saved. */
  @Get('setup/export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="zendesk-mapping.json"')
  @ApiOk(zendeskMappingSchema)
  @ApiProblems(401, 403, 409, 500)
  async exportMapping(@CurrentActor() actor: AgentActorRef): Promise<ZendeskMapping> {
    const file = orProblem(await this.exportSetup.execute({ actor }));
    return {
      brands: { ...file.brands },
      ...(file.groups === undefined ? {} : { groups: { ...file.groups } }),
      ...(file.customStatuses === undefined ? {} : { customStatuses: { ...file.customStatuses } }),
      ...(file.priorities === undefined ? {} : { priorities: { ...file.priorities } }),
    };
  }

  /**
   * Starts «Vista previa» (`dryRun: true`) or «Importar» (ADR-0079 §4): it progresses in the background through the scheduler. An import after a complete one
   * resumes from that run's saved cursor (the cutover pass, §6), named in `resumedFromRunId`, with that run's created-since cutoff. 409 `ZENDESK_NOT_CONNECTED`,
   * `ZENDESK_IMPORT_SETUP_INCOMPLETE`, `ZENDESK_IMPORT_FINISHED` or `ZENDESK_IMPORT_RUN_ALREADY_ACTIVE`; 422 `ZENDESK_IMPORT_SETUP_REFUSED` when Tasuke no longer
   * accepts the mapping; 422 `INVALID_ZENDESK_IMPORT_RUN` (`field: 'createdSince'`) for a cutoff in the future or other than the one of the run it resumes.
   */
  @Post('runs')
  @Header('Cache-Control', 'no-store')
  @ApiOk(startedZendeskImportRunSchema, { status: 201 })
  @ApiProblems(401, 403, 409, 422, 500)
  async start(@Body({ schema: startZendeskImportRunRequestSchema }) body: StartZendeskImportRunRequest, @CurrentActor() actor: AgentActorRef): Promise<StartedZendeskImportRun> {
    const started = orProblem(
      await this.startRun.execute({
        actor,
        dryRun: body.dryRun,
        ...(body.includeClosed === undefined ? {} : { includeClosed: body.includeClosed }),
        ...(body.createdSince === undefined ? {} : { createdSince: new Date(body.createdSince) }),
      }),
    );
    return { run: runWire(started.run), resumedFromRunId: started.resumedFromRunId };
  }

  /** The runs of the organization, newest first (25 a page by default, 1 to 100). 422 `INVALID_LIST_QUERY` for a page that cannot exist. */
  @Get('runs')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportRunListSchema)
  @ApiProblems(401, 403, 422, 500)
  async runs(@Query({ schema: listZendeskImportRunsQuerySchema }) query: ListZendeskImportRunsQuery, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportRunList> {
    const page = orProblem(await this.listRuns.execute({ actor, limit: query.limit, cursor: query.cursor }));
    return { items: page.items.map(runWire), nextCursor: page.nextCursor };
  }

  /** The run the panel opens on (ADR-0079 §5): the active one, else the newest, else null. The panel polls it while the run is active. */
  @Get('runs/current')
  @Header('Cache-Control', 'no-store')
  @ApiOk(currentZendeskImportRunSchema)
  @ApiProblems(401, 403, 500)
  async current(@CurrentActor() actor: AgentActorRef): Promise<CurrentZendeskImportRun> {
    const view = orProblem(await this.currentRun.execute({ actor }));
    return { run: view === null ? null : runWire(view) };
  }

  /** One run of the organization. 404 `ZENDESK_IMPORT_RUN_NOT_FOUND`. */
  @Get('runs/:id')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportRunSchema)
  @ApiProblems(401, 403, 404, 500)
  async run(@Param({ schema: runPath }) path: RunPath, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportRunWire> {
    return runWire(orProblem(await this.getRun.execute({ actor, runId: path.id })));
  }

  /** Asks an active run to cancel: the next batch closes it as CANCELLED, keeping what was imported. 409 `ZENDESK_IMPORT_RUN_STATE_CONFLICT` for a finished run. */
  @Post('runs/:id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportRunSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async cancel(@Param({ schema: runPath }) path: RunPath, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportRunWire> {
    return runWire(orProblem(await this.cancelRun.execute({ actor, runId: path.id })));
  }

  /** The items of a run in the order of the import, optionally one outcome and one reason code, a page at a time. File names only of a customer's data (golden rule 7). */
  @Get('runs/:id/items')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskImportItemListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async items(@Param({ schema: runPath }) path: RunPath, @Query({ schema: zendeskImportItemListQuerySchema }) query: ZendeskImportItemListQuery, @CurrentActor() actor: AgentActorRef): Promise<ZendeskImportItemList> {
    const page = orProblem(await this.listItems.execute({ actor, runId: path.id, ...query }));
    return { items: page.items.map((item) => ({ ...item, attachmentsSkipped: item.attachmentsSkipped.map((file) => ({ ...file })) })), nextCursor: page.nextCursor };
  }

  /**
   * The report of a run, streamed: JSON in the format of the command's `--report` (default), or CSV (`format=csv`): one row per ticket (`zendeskId, number,
   * outcome, reason, field, comments`) and, right after it, one row per file of that ticket that was not imported (`attachment_skipped`, its reason, `commentId`,
   * `fileName`). A download, never cached. Ids, codes, counts and file names only (golden rule 7). A fault after the first chunk aborts the response (never a
   * truncated 200 that looks complete).
   */
  @Get('runs/:id/report')
  @ApiResponse({
    status: 200,
    description: 'The report of the run',
    content: { 'application/json': { schema: { type: 'object' } }, 'text/csv': { schema: { type: 'string' } } },
  })
  @ApiProblems(401, 403, 404, 422, 500)
  async report(
    @Param({ schema: runPath }) path: RunPath,
    @Query({ schema: zendeskImportReportQuerySchema }) query: ZendeskImportReportQuery,
    @CurrentActor() actor: AgentActorRef,
    @Res({ passthrough: true }) response: HeaderSink,
  ): Promise<StreamableFile> {
    const source = orProblem(await this.openReport.execute({ actor, runId: path.id }));
    const csv = query.format === 'csv';
    response.setHeader('Content-Type', csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="zendesk-import-${source.run.id}.${csv ? 'csv' : 'json'}"`); // a UUID: nothing to escape
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return zendeskImportReportFile(source, csv ? 'csv' : 'json', this.logger);
  }

  /**
   * «Terminar migración» (ADR-0079 §7): the sealed token is deleted and the setup is marked finished; the mapping and the runs stay as read-only history. 409
   * `ZENDESK_IMPORT_RUN_ALREADY_ACTIVE` while a run is active. Finishing again changes nothing.
   */
  @Post('finish')
  @ApiNoContent({ description: 'The migration is finished' })
  @ApiProblems(401, 403, 409, 500)
  async finish(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.finishImport.execute({ actor }));
  }
}
