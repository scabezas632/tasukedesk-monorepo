import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { WORKFLOW_MIGRATION_REASON, workflowMigrationCorrelationOf } from '../../shared/kernel/workflow-migration.js';
import type { TicketMigration, TicketMigrationRefusalReason } from '../domain/ticket-migration.js';
import type { RefusedTicket } from '../domain/ticket-migration.js';
import type { TicketMigrationRepository } from '../domain/ticket-migration.repository.js';
import type { TicketRepository, WorkflowVersionPosition } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { WorkflowMigrationDirectory, WorkflowMigrationSource } from './ports/workflow-migration.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';
import { destinationRefusal, needsDestination, statusOf } from './workflow-migration-plan.js';

export interface RunTicketMigrationDeps {
  readonly migrations: TicketMigrationRepository;
  readonly tickets: TicketRepository;
  readonly directory: WorkflowMigrationDirectory;
  readonly escalations: OpenEscalationsReader;
  readonly sla: TicketSlaKeeper;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** How many tickets are read at a time; 100 by default (ADR-0142 §5). */
  readonly pageSize?: number;
  /** How many pages one run reads before it hands over to the next run of the task; 20 by default. */
  readonly maxPages?: number;
}

export interface RunTicketMigrationCommand {
  readonly tenantId: TenantId;
  readonly migrationId: string;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
/** Attempts per ticket when another write of it wins in between: each attempt loads it again (ADR-0142 §5). */
const MAX_ATTEMPTS = 3;

type TicketOutcome = { readonly kind: 'PASSED'; readonly statusChanged: boolean } | { readonly kind: 'SKIPPED' } | { readonly kind: 'REFUSED'; readonly reason: TicketMigrationRefusalReason };

/**
 * ADR-0142 §5, §6: moves the tickets of a product to the version of its workflow a pass asked for, page after page up to the page budget, each ticket in its own
 * unit of work as the system (reason `workflow-migration`) and in the causal chain of the pass. A ticket whose status needs a destination takes the one the
 * request chose; one that cannot (an open escalation under a SOLVED destination, a destination that stopped being valid) stays on its version and is listed.
 * The counts, the tickets refused and the position of the walk are saved after each page, so a run that dies resumes where it was. A version published
 * while it runs ends the pass after the page in progress (`SUPERSEDED`). Idempotent: a ticket that has the version, or a higher one, is passed by.
 */
export class RunTicketMigration {
  constructor(private readonly deps: RunTicketMigrationDeps) {}

  /** `complete` is false when it stopped at its page budget with tickets still to read: the task runs again. */
  async execute(command: RunTicketMigrationCommand): Promise<{ readonly complete: boolean }> {
    const { deps } = this;
    const found = await deps.migrations.findById(command.migrationId);
    if (found.isNone() || !found.unwrap().isActive) return { complete: true }; // gone, or it ended: a task that runs again after it
    const migration = found.unwrap();
    const pageSize = deps.pageSize ?? PAGE_SIZE;
    const system = (): DomainContext =>
      deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: WORKFLOW_MIGRATION_REASON }, correlationId: workflowMigrationCorrelationOf(migration.id) });

    for (let page = 0; page < (deps.maxPages ?? MAX_PAGES); page += 1) {
      const source = await deps.directory.sourceOf(migration.productId);
      if (source.isNone() || source.unwrap().currentVersion > migration.toVersion) return this.end(migration, 'SUPERSEDED', system());
      const resume = migration.cursor;
      const positions = await deps.tickets.findPositionsBelowWorkflowVersion(migration.productId, migration.toVersion, pageSize, resume === null ? undefined : { id: resume.ticketId, workflowVersion: resume.workflowVersion });
      const progress = { passed: 0, statusChanged: 0, refused: [] as RefusedTicket[] };
      for (const position of positions) {
        const outcome = await this.pass(migration, source.unwrap(), position, system);
        if (outcome.kind === 'PASSED') {
          progress.passed += 1;
          if (outcome.statusChanged) progress.statusChanged += 1;
        } else if (outcome.kind === 'REFUSED') progress.refused.push({ ticketId: position.id, reason: outcome.reason });
      }
      const last = positions.at(-1);
      migration.recordProgress({ ...progress, cursor: last === undefined ? null : { workflowVersion: last.workflowVersion, ticketId: last.id } }, system());
      if (positions.length < pageSize) return this.end(migration, 'COMPLETED', system());
      await this.save(migration);
    }
    deps.logger.info('ticket_migration_continues', { migrationId: migration.id, passed: migration.toSnapshot().passed });
    return { complete: false };
  }

  private async end(migration: TicketMigration, how: 'COMPLETED' | 'SUPERSEDED', ctx: DomainContext): Promise<{ readonly complete: boolean }> {
    if (how === 'COMPLETED') migration.complete(ctx);
    else migration.supersede(ctx);
    await this.save(migration);
    return { complete: true };
  }

  private async save(migration: TicketMigration): Promise<void> {
    const saved = await this.deps.unitOfWork.run(() => this.deps.migrations.save(migration));
    if (saved.isErr()) throw saved.unwrapErr(); // another write of the pass (nobody else writes it): the scheduler runs the task again from what is stored
  }

  private async pass(migration: TicketMigration, source: WorkflowMigrationSource, position: WorkflowVersionPosition, system: () => DomainContext): Promise<TicketOutcome> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const outcome = await this.deps.unitOfWork.run(() => this.passOne(migration, source, position.id, system()));
      if (outcome.isOk()) return outcome.unwrap();
    }
    return { kind: 'REFUSED', reason: 'CONCURRENT_MODIFICATION' };
  }

  /** One ticket, decided from its CURRENT state. Err(ConcurrencyError) when another write won in between: the unit of work rolls back and it runs again. */
  private async passOne(migration: TicketMigration, source: WorkflowMigrationSource, ticketId: string, ctx: DomainContext): Promise<Result<TicketOutcome, ConcurrencyError>> {
    const { tickets, escalations, sla } = this.deps;
    const loaded = await tickets.findById(ticketId);
    if (loaded.isNone()) return Ok({ kind: 'SKIPPED' });
    const ticket = loaded.unwrap();
    const state = ticket.ticketState;
    if (state.type !== TicketStateType.PRODUCT || ticket.productId !== migration.productId || state.statusCategory === StatusCategory.CLOSED || state.workflowVersion >= migration.toVersion) return Ok({ kind: 'SKIPPED' });

    const origin = statusOf(source, state.statusId);
    let move: { statusId: string; statusCategory: StatusCategory } | undefined;
    if (origin === undefined || needsDestination(origin)) {
      const chosen = migration.statusMapping.find((pair) => pair.fromStatusId === state.statusId);
      if (origin === undefined || chosen === undefined) return Ok({ kind: 'REFUSED', reason: 'STATUS_MAPPING_MISSING' });
      const destination = statusOf(source, chosen.toStatusId);
      if (destination === undefined || destinationRefusal(origin, destination) !== undefined) return Ok({ kind: 'REFUSED', reason: 'DESTINATION_UNAVAILABLE' });
      // Golden rule 6: the destination is checked per ticket, as for any move to SOLVED.
      if (destination.category === StatusCategory.SOLVED && (await escalations.hasOpenEscalations(ticket.id))) return Ok({ kind: 'REFUSED', reason: 'OPEN_ESCALATIONS' });
      move = { statusId: destination.statusId, statusCategory: destination.category };
    }

    const adopted = ticket.adoptWorkflowVersion({ toVersion: migration.toVersion, migrationId: migration.id, ...(move === undefined ? {} : { move }) }, ctx);
    if (adopted.isErr()) return Ok({ kind: 'SKIPPED' }); // discarded, in triage or CLOSED since the read: not in a workflow any more
    if (!adopted.unwrap().versionChanged) return Ok({ kind: 'SKIPPED' });
    if (adopted.unwrap().statusChanged) await sla.keep(ticket, ctx); // the clocks follow the category the ticket entered (ADR-0058)
    const saved = await tickets.save(ticket);
    if (saved.isOk()) return Ok({ kind: 'PASSED', statusChanged: adopted.unwrap().statusChanged });
    const error = saved.unwrapErr();
    if (error instanceof ConcurrencyError) return Err(error);
    throw error; // saving an existing ticket cannot hit a key of intake: a bug of ours
  }
}
