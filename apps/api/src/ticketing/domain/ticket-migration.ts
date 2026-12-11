import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTicketMigrationError } from './ticket-migration.errors.js';

/** ADR-0142 §6: an administrator asked to pass the tickets of a product to the current version of its workflow. */
export const TICKET_MIGRATION_REQUESTED = 'ticketing.ticket-migration-requested';
/** ADR-0142 §5: the pass ended, completed or superseded by a newer version. */
export const TICKET_MIGRATION_FINISHED = 'ticketing.ticket-migration-finished';

const AGGREGATE_TYPE = 'TicketMigration';

/** ADR-0142 §5. RUNNING is the one active state: one running pass per product. */
export const TicketMigrationState = { RUNNING: 'RUNNING', COMPLETED: 'COMPLETED', SUPERSEDED: 'SUPERSEDED' } as const;
export type TicketMigrationState = (typeof TicketMigrationState)[keyof typeof TicketMigrationState];

/** Why a ticket stayed on its version (ADR-0142 §4, §5): a closed set the panel names, never a text. */
export const TICKET_MIGRATION_REFUSAL_REASONS = [
  /** The destination is SOLVED and the ticket has an open escalation (golden rule 6, `NO_OPEN_ESCALATIONS`). */
  'OPEN_ESCALATIONS',
  /** The ticket is in a status that needs a destination and the request chose none (it reached that status after the request). */
  'STATUS_MAPPING_MISSING',
  /** The destination of its status no longer takes tickets (archived or left without a way out since the request). */
  'DESTINATION_UNAVAILABLE',
  /** Other changes kept winning over the pass on the ticket: it was tried three times. */
  'CONCURRENT_MODIFICATION',
] as const;
export type TicketMigrationRefusalReason = (typeof TICKET_MIGRATION_REFUSAL_REASONS)[number];

/** How many tickets that could not pass a record lists (ADR-0142 §5); it counts all of them. */
export const MAX_REFUSED_TICKETS = 100;
/** How many pairs of statuses a request may carry: a catalog never has as many statuses. */
const MAX_MAPPING = 200;

export interface TicketMigrationMapping {
  readonly fromStatusId: string;
  readonly toStatusId: string;
}

export interface RefusedTicket {
  readonly ticketId: string;
  readonly reason: TicketMigrationRefusalReason;
}

/** Where the walk over the tickets goes on: after this ticket, in the order (workflow version, id) the store reads them in. `null`: from the start. */
export interface TicketMigrationCursor {
  readonly workflowVersion: number;
  readonly ticketId: string;
}

export interface TicketMigrationSnapshot {
  id: string;
  version: number;
  productId: string;
  /** The version the pass takes the tickets to: the current one when it was requested. */
  toVersion: number;
  /** The destinations the administrator chose, as the request carried them. */
  statusMapping: TicketMigrationMapping[];
  requestedBy: string;
  state: TicketMigrationState;
  /** How many tickets were to pass when it began (the progress is read against it). */
  ticketTotal: number;
  passed: number;
  statusChanged: number;
  refusedTotal: number;
  /** The first `MAX_REFUSED_TICKETS` tickets that could not pass. */
  refused: RefusedTicket[];
  cursor: TicketMigrationCursor | null;
  requestedAt: Date;
  finishedAt: Date | null;
}

export interface TicketMigrationRequest {
  readonly productId: string;
  readonly toVersion: number;
  readonly statusMapping: readonly TicketMigrationMapping[];
  readonly ticketTotal: number;
}

/** What one page of the walk did: counts, the tickets it could not pass and where it stopped. */
export interface TicketMigrationProgress {
  readonly passed: number;
  readonly statusChanged: number;
  readonly refused: readonly RefusedTicket[];
  readonly cursor: TicketMigrationCursor | null;
}

const copyOf = (s: TicketMigrationSnapshot): TicketMigrationSnapshot => ({
  ...s,
  statusMapping: s.statusMapping.map((pair) => ({ ...pair })),
  refused: s.refused.map((ticket) => ({ ...ticket })),
  cursor: s.cursor === null ? null : { ...s.cursor },
  requestedAt: new Date(s.requestedAt),
  finishedAt: s.finishedAt === null ? null : new Date(s.finishedAt),
});

/**
 * ADR-0142 §5: the record of one pass of the tickets of a product to the current version of its workflow, advanced by the scheduler task
 * `ticketing.migrate-tickets`. It holds the target version, the destinations chosen, who asked, the state, the counts, where the walk stands and the tickets that
 * could not pass with their reason. Never a ticket's text. Whether the actor may ask is the use case's (`ProductConfigurationPolicy`); the one-running-pass-per-product
 * rule is the repository's unique index. Events carry ids and numbers only (golden rule 7).
 */
export class TicketMigration extends AggregateRoot<string> {
  private constructor(private state: TicketMigrationSnapshot) {
    super(state.id, state.version);
  }

  static request(input: TicketMigrationRequest, ctx: DomainContext): Result<TicketMigration, InvalidTicketMigrationError> {
    if (!isCanonicalUuid(input.productId)) return Err(new InvalidTicketMigrationError('productId'));
    if (!Number.isSafeInteger(input.toVersion) || input.toVersion < 1) return Err(new InvalidTicketMigrationError('toVersion'));
    if (!Number.isSafeInteger(input.ticketTotal) || input.ticketTotal < 0) return Err(new InvalidTicketMigrationError('ticketTotal'));
    const origins = new Set<string>();
    for (const pair of input.statusMapping) {
      if (!isCanonicalUuid(pair.fromStatusId) || !isCanonicalUuid(pair.toStatusId) || origins.has(pair.fromStatusId)) return Err(new InvalidTicketMigrationError('statusMapping'));
      origins.add(pair.fromStatusId);
    }
    if (input.statusMapping.length > MAX_MAPPING) return Err(new InvalidTicketMigrationError('statusMapping'));
    if (ctx.actor.type !== 'AGENT') return Err(new InvalidTicketMigrationError('requestedBy'));
    const migration = new TicketMigration({
      id: ctx.nextId(),
      version: 0,
      productId: input.productId,
      toVersion: input.toVersion,
      statusMapping: input.statusMapping.map(({ fromStatusId, toStatusId }) => ({ fromStatusId, toStatusId })),
      requestedBy: ctx.actor.agentId,
      state: TicketMigrationState.RUNNING,
      ticketTotal: input.ticketTotal,
      passed: 0,
      statusChanged: 0,
      refusedTotal: 0,
      refused: [],
      cursor: null,
      requestedAt: ctx.now,
      finishedAt: null,
    });
    const { state } = migration;
    migration.record(
      eventOf(
        TICKET_MIGRATION_REQUESTED,
        migration.ref(),
        { migrationId: migration.id, productId: state.productId, to: state.toVersion, fromStatusIds: state.statusMapping.map((pair) => pair.fromStatusId), toStatusIds: state.statusMapping.map((pair) => pair.toStatusId) },
        ctx,
      ),
    );
    return Ok(migration);
  }

  static fromSnapshot(snapshot: TicketMigrationSnapshot): TicketMigration {
    return new TicketMigration(copyOf(snapshot));
  }

  get productId(): string {
    return this.state.productId;
  }

  get toVersion(): number {
    return this.state.toVersion;
  }

  get migrationState(): TicketMigrationState {
    return this.state.state;
  }

  get isActive(): boolean {
    return this.state.state === TicketMigrationState.RUNNING;
  }

  get statusMapping(): readonly TicketMigrationMapping[] {
    return this.state.statusMapping.map((pair) => ({ ...pair }));
  }

  get cursor(): TicketMigrationCursor | null {
    return this.state.cursor === null ? null : { ...this.state.cursor };
  }

  /**
   * One page of the walk is done: its counts are added, its refusals are listed (each ticket once, up to `MAX_REFUSED_TICKETS`, all counted) and the position
   * to resume from is kept. State, not a fact: it records no event. `false` (and nothing changes) when the pass already ended, such as a task that runs again after it.
   */
  recordProgress(progress: TicketMigrationProgress, _ctx: DomainContext): boolean {
    if (!this.isActive) return false;
    const listed = new Set(this.state.refused.map((ticket) => ticket.ticketId));
    const refused = [...this.state.refused];
    let refusedTotal = this.state.refusedTotal;
    for (const ticket of progress.refused) {
      if (listed.has(ticket.ticketId)) continue;
      refusedTotal += 1;
      if (refused.length < MAX_REFUSED_TICKETS) {
        refused.push({ ticketId: ticket.ticketId, reason: ticket.reason });
        listed.add(ticket.ticketId);
      }
    }
    this.state = {
      ...this.state,
      passed: this.state.passed + progress.passed,
      statusChanged: this.state.statusChanged + progress.statusChanged,
      refusedTotal,
      refused,
      cursor: progress.cursor === null ? this.state.cursor : { ...progress.cursor },
    };
    return true;
  }

  /** Every ticket of the walk was read. `false` when the pass already ended. */
  complete(ctx: DomainContext): boolean {
    return this.finish(TicketMigrationState.COMPLETED, ctx);
  }

  /** A newer version was published while it ran: it ends after the page it was on, keeping what it did (ADR-0142 §5). `false` when it already ended. */
  supersede(ctx: DomainContext): boolean {
    return this.finish(TicketMigrationState.SUPERSEDED, ctx);
  }

  toSnapshot(): TicketMigrationSnapshot {
    return copyOf(this.state);
  }

  private finish(state: 'COMPLETED' | 'SUPERSEDED', ctx: DomainContext): boolean {
    if (!this.isActive) return false;
    this.state = { ...this.state, state, finishedAt: ctx.now };
    this.record(eventOf(TICKET_MIGRATION_FINISHED, this.ref(), { migrationId: this.id, productId: this.state.productId, to: this.state.toVersion, status: state, count: this.state.passed }, ctx));
    return true;
  }

  private ref() {
    return { type: AGGREGATE_TYPE, id: this.id, productId: this.state.productId };
  }
}
