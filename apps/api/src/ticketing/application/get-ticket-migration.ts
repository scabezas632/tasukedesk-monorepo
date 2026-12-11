import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import type { ProductConfigurationPolicy } from '../../shared/kernel/product-configuration.policy.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TicketMigrationNotFoundError } from '../domain/ticket-migration.errors.js';
import type { TicketMigrationRefusalReason, TicketMigrationState } from '../domain/ticket-migration.js';
import type { TicketMigrationRepository } from '../domain/ticket-migration.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

export interface GetTicketMigrationCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly migrationId: string;
}

/** ADR-0142 §5, §8: a pass as the panel shows it. Counts and ids only; the tickets that could not pass carry their number so the panel can link them. */
export interface TicketMigrationView {
  readonly id: string;
  readonly productId: string;
  readonly toVersion: number;
  readonly state: TicketMigrationState;
  readonly ticketCount: number;
  readonly passedCount: number;
  readonly statusChangedCount: number;
  /** All the tickets that could not pass; `refused` lists the first 100 of them. */
  readonly refusedCount: number;
  readonly refused: readonly { readonly ticketId: string; readonly number: string; readonly code: TicketMigrationRefusalReason }[];
  readonly requestedAt: Date;
  readonly finishedAt: Date | null;
}

/** ADR-0142 §7, §8: reads a pass of a product. A pass of another product, an unknown one and an id that is not one are the same 404. */
export class GetTicketMigration {
  constructor(
    private readonly policy: ProductConfigurationPolicy,
    private readonly migrations: TicketMigrationRepository,
    private readonly tickets: TicketRepository,
  ) {}

  async execute(command: GetTicketMigrationCommand): Promise<Result<TicketMigrationView, ProductAdministrationNotAllowedError | TicketMigrationNotFoundError>> {
    const allowed = this.policy.check(command.actor, command.productId);
    if (allowed.isErr()) return Err(allowed.unwrapErr());
    const found = await this.migrations.findById(command.migrationId);
    const product = canonicalUuid(command.productId);
    if (found.isNone() || product === undefined || found.unwrap().productId !== product) return Err(new TicketMigrationNotFoundError());
    const snapshot = found.unwrap().toSnapshot();
    const refused = [];
    for (const ticket of snapshot.refused) {
      const loaded = await this.tickets.findById(ticket.ticketId);
      if (loaded.isSome()) refused.push({ ticketId: ticket.ticketId, number: loaded.unwrap().number, code: ticket.reason });
    }
    return Ok({
      id: snapshot.id,
      productId: snapshot.productId,
      toVersion: snapshot.toVersion,
      state: snapshot.state,
      ticketCount: snapshot.ticketTotal,
      passedCount: snapshot.passed,
      statusChangedCount: snapshot.statusChanged,
      refusedCount: snapshot.refusedTotal,
      refused,
      requestedAt: snapshot.requestedAt,
      finishedAt: snapshot.finishedAt,
    });
  }
}
