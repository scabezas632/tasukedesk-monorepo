import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { startedTicketMigrationSchema, startTicketMigrationRequestSchema, ticketMigrationPreviewSchema, ticketMigrationSchema } from '@tasuke/contracts';
import type { StartedTicketMigration, StartTicketMigrationRequest, TicketMigration, TicketMigrationPreview } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTicketMigration } from '../../application/get-ticket-migration.js';
import type { TicketMigrationView } from '../../application/get-ticket-migration.js';
import { PreviewTicketMigration } from '../../application/preview-ticket-migration.js';
import { StartTicketMigration } from '../../application/start-ticket-migration.js';

/** The ids in a path: any text up to a bound; what is not the id of a product or of a pass is refused by the use case (403 or 404), never repeated. */
const productPath = z.object({ productId: z.string().min(1).max(100) });
const migrationPath = z.object({ productId: z.string().min(1).max(100), migrationId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
type MigrationPath = z.infer<typeof migrationPath>;

/** The wire shape of a pass. The response schema (`@ApiOk`) is an allowlist, so the shapes cannot drift apart unnoticed. */
const migrationToWire = (view: TicketMigrationView): TicketMigration => ({
  ...view,
  refused: view.refused.map((ticket) => ({ ...ticket })),
  requestedAt: view.requestedAt.toISOString(),
  finishedAt: view.finishedAt === null ? null : view.finishedAt.toISOString(),
});

/**
 * The passes of the tickets of a product to the current version of its workflow over HTTP (ADR-0142 §8): an adapter that translates a request into a command with an
 * identified actor (golden rule 3) and an `Err` into a problem (`orProblem`). The guard only authenticates; the use cases decide who may (golden rule 9): the PRODUCT_ADMIN of the
 * product, as for publishing a version. Nothing here knows a rule of the domain.
 */
@Controller({ path: 'products', version: '1' })
@UseGuards(AgentAuthGuard)
export class TicketMigrationsController {
  constructor(
    private readonly previewMigration: PreviewTicketMigration,
    private readonly startMigration: StartTicketMigration,
    private readonly getMigration: GetTicketMigration,
  ) {}

  /** For the current version of the workflow: how many tickets a pass would take to it and the statuses that need a destination, with their tickets. 403 to anybody but the PRODUCT_ADMIN of the product; 404 for a product without a workflow. */
  @Get(':productId/ticket-migrations/preview')
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketMigrationPreviewSchema)
  @ApiProblems(401, 403, 404, 500)
  async preview(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<TicketMigrationPreview> {
    const preview = orProblem(await this.previewMigration.execute({ actor, productId: path.productId }));
    return { ...preview, statusesToMap: preview.statusesToMap.map((status) => ({ ...status })) };
  }

  /**
   * Starts a pass: 202 with its id, and the tickets move in the background. 409 `CONCURRENT_MODIFICATION` when `toVersion` is no longer the current version, 409
   * `TICKET_MIGRATION_IN_PROGRESS` (with `migrationId`) while another pass runs in the product; 422 `STATUS_MAPPING_REQUIRED` (with `statusIds`) for a status with tickets and
   * no way out that has no destination, 422 `INVALID_STATUS_MAPPING` (with `statusId` and `reason`) for a destination that is archived, has no way out, is CLOSED or is SOLVED from
   * another category.
   */
  @Post(':productId/ticket-migrations')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @ApiOk(startedTicketMigrationSchema, { status: 202, description: 'The pass was accepted and runs in the background' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async start(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: startTicketMigrationRequestSchema }) body: StartTicketMigrationRequest, @CurrentActor() actor: AgentActorRef): Promise<StartedTicketMigration> {
    const started = orProblem(await this.startMigration.execute({ actor, productId: path.productId, toVersion: body.toVersion, statusMapping: body.statusMapping }));
    return { id: started.migrationId };
  }

  /** A pass: its state, its totals and the tickets that could not pass, each with its number and why. 404 for a pass that is not this product's. */
  @Get(':productId/ticket-migrations/:migrationId')
  @Header('Cache-Control', 'no-store')
  @ApiOk(ticketMigrationSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: migrationPath }) path: MigrationPath, @CurrentActor() actor: AgentActorRef): Promise<TicketMigration> {
    return migrationToWire(orProblem(await this.getMigration.execute({ actor, productId: path.productId, migrationId: path.migrationId })));
  }
}
