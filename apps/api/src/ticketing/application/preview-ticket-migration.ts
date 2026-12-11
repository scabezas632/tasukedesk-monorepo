import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ProductNotFoundError } from '../../shared/kernel/product-access.errors.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { TicketMigrationRepository } from '../domain/ticket-migration.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { WorkflowMigrationDirectory } from './ports/workflow-migration.directory.js';
import { needsDestination, statusOf } from './workflow-migration-plan.js';

export interface PreviewTicketMigrationCommand {
  readonly actor: ActorRef;
  readonly productId: string;
}

/** ADR-0142 §4, §8: what a pass would do now, and the state the panel needs to offer it. */
export interface TicketMigrationPreview {
  /** The current version of the product's workflow: the one the tickets would take. */
  readonly toVersion: number;
  /** The tickets a pass would take to it (§2). */
  readonly ticketCount: number;
  /** The statuses that hold some of them and have no way out in the current version, archived ones included, each with its tickets (§4). */
  readonly statusesToMap: readonly { readonly statusId: string; readonly category: StatusCategory; readonly archived: boolean; readonly ticketCount: number }[];
  /** The pass that is running in the product, if any: the panel offers no other while it does. */
  readonly runningMigrationId: string | null;
  /** The newest pass of the product, of any state, if any: where the panel reads the result. */
  readonly latestMigrationId: string | null;
}

/** ADR-0142 §4, §7, §8: counts the tickets a pass of the product would take to the current version and lists the statuses that need a destination. Writes nothing. */
export class PreviewTicketMigration {
  constructor(
    private readonly policy: ProductConfigurationPolicy,
    private readonly directory: WorkflowMigrationDirectory,
    private readonly tickets: TicketRepository,
    private readonly migrations: TicketMigrationRepository,
  ) {}

  async execute(command: PreviewTicketMigrationCommand): Promise<Result<TicketMigrationPreview, ProductAdministrationNotAllowedError | ProductNotFoundError>> {
    const allowed = this.policy.check(command.actor, command.productId);
    if (allowed.isErr()) return Err(allowed.unwrapErr());
    const source = await this.directory.sourceOf(command.productId);
    if (source.isNone()) return Err(new ProductNotFoundError(command.productId));
    const { currentVersion } = source.unwrap();
    const counts = await this.tickets.countBelowWorkflowVersionByStatus(command.productId, currentVersion);
    const statusesToMap = counts.flatMap(({ statusId, count }) => {
      const status = statusOf(source.unwrap(), statusId);
      return status !== undefined && needsDestination(status) ? [{ statusId, category: status.category, archived: status.archived, ticketCount: count }] : [];
    });
    const [running, latest] = [await this.migrations.findRunning(command.productId), await this.migrations.findLatest(command.productId)];
    return Ok({
      toVersion: currentVersion,
      ticketCount: counts.reduce((total, row) => total + row.count, 0),
      statusesToMap,
      runningMigrationId: running.isSome() ? running.unwrap().id : null,
      latestMigrationId: latest.isSome() ? latest.unwrap().id : null,
    });
  }
}
