import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidStatusMappingError, StatusMappingRequiredError, TicketMigrationInProgressError } from '../domain/ticket-migration.errors.js';
import type { InvalidTicketMigrationError } from '../domain/ticket-migration.errors.js';
import { TicketMigration } from '../domain/ticket-migration.js';
import type { TicketMigrationMapping } from '../domain/ticket-migration.js';
import type { TicketMigrationRepository } from '../domain/ticket-migration.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { WorkflowMigrationDirectory } from './ports/workflow-migration.directory.js';
import { ticketMigrationTaskOf } from './ticket-migration-task.js';
import { destinationRefusal, needsDestination, statusOf } from './workflow-migration-plan.js';

export interface StartTicketMigrationCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly productId: string;
  /** The version the administrator saw as current (like `basedOnVersion` when publishing): a pass never goes to a version that is not the current one any more. */
  readonly toVersion: number;
  readonly statusMapping: readonly TicketMigrationMapping[];
  readonly correlationId?: string;
}

export type StartTicketMigrationError =
  | ProductAdministrationNotAllowedError
  | ProductNotFoundError
  | ConcurrencyError
  | TicketMigrationInProgressError
  | InvalidStatusMappingError
  | StatusMappingRequiredError
  | InvalidTicketMigrationError;

/**
 * ADR-0142 §4, §5, §7, §8: asks for a pass of the tickets of a product to the current version of its workflow. PRODUCT_ADMIN of the product (golden rule 9), the
 * version still the current one, no other pass running, and a valid destination for every status that holds tickets and has no way out. The pass is saved and
 * its task scheduled in one unit of work; the tickets are moved by `RunTicketMigration`, in the background.
 */
export class StartTicketMigration {
  constructor(
    private readonly policy: ProductConfigurationPolicy,
    private readonly directory: WorkflowMigrationDirectory,
    private readonly tickets: TicketRepository,
    private readonly migrations: TicketMigrationRepository,
    private readonly scheduler: Scheduler,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: StartTicketMigrationCommand): Promise<Result<{ readonly migrationId: string }, StartTicketMigrationError>> {
    const allowed = this.policy.check(command.actor, command.productId);
    if (allowed.isErr()) return Err(allowed.unwrapErr());
    const found = await this.directory.sourceOf(command.productId);
    if (found.isNone()) return Err(new ProductNotFoundError(command.productId));
    const source = found.unwrap();
    if (command.toVersion !== source.currentVersion) return Err(new ConcurrencyError('Workflow', command.productId));
    const running = await this.migrations.findRunning(command.productId);
    if (running.isSome()) return Err(new TicketMigrationInProgressError(running.unwrap().id));

    const mapping: TicketMigrationMapping[] = [];
    for (const pair of command.statusMapping) {
      const [fromStatusId, toStatusId] = [canonicalUuid(pair.fromStatusId) ?? pair.fromStatusId, canonicalUuid(pair.toStatusId) ?? pair.toStatusId];
      if (mapping.some((other) => other.fromStatusId === fromStatusId)) return Err(new InvalidStatusMappingError(fromStatusId, 'ORIGIN_DUPLICATED'));
      const origin = statusOf(source, fromStatusId);
      if (origin === undefined) return Err(new InvalidStatusMappingError(fromStatusId, 'STATUS_UNKNOWN'));
      const refusal = destinationRefusal(origin, statusOf(source, toStatusId));
      if (refusal !== undefined) return Err(new InvalidStatusMappingError(toStatusId, refusal));
      mapping.push({ fromStatusId, toStatusId });
    }

    const counts = await this.tickets.countBelowWorkflowVersionByStatus(command.productId, source.currentVersion);
    const missing = counts.filter(({ statusId }) => {
      const status = statusOf(source, statusId);
      return status !== undefined && needsDestination(status) && !mapping.some((pair) => pair.fromStatusId === statusId);
    });
    if (missing.length > 0) return Err(new StatusMappingRequiredError(missing.map((row) => row.statusId)));

    const ctx = this.contexts.create({ actor: command.actor, ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }) });
    const requested = TicketMigration.request({ productId: command.productId, toVersion: source.currentVersion, statusMapping: mapping, ticketTotal: counts.reduce((total, row) => total + row.count, 0) }, ctx);
    if (requested.isErr()) return Err(requested.unwrapErr());
    const migration = requested.unwrap();
    const saved = await this.unitOfWork.run(async () => {
      const written = await this.migrations.save(migration);
      if (written.isErr()) return written;
      await this.scheduler.schedule(ticketMigrationTaskOf(migration.id, ctx.now));
      return written;
    });
    return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ migrationId: migration.id });
  }
}
