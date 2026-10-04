# Domain building blocks

Pure TypeScript. Nothing here imports NestJS, Mongoose, RabbitMQ, Zod, Pino or any SDK.
Examples come from the delayed-reply flow (see `tasuke-domain` for the real rules).
Expected failures are returned as `Result` and absent values as `Option` (ADR-0014; rules and the
kernel `result.ts` in the `errors-and-results` skill). Import them from `shared/kernel/result`.

## Shared kernel (`apps/api/src/shared/kernel/`)

```ts
// clock.ts
export interface Clock {
  now(): Date;
}

// id-generator.ts: UUIDv7 (RFC 9562) as canonical lowercase text, implemented in infrastructure
// (monotonic within a millisecond), faked in tests with a counter. Stored as BSON UUID, see
// persistence-and-wiring.md.
export interface IdGenerator {
  next(): string;
}

// domain-context.ts: everything an aggregate needs to stay deterministic and to stamp events.
export interface DomainContext {
  readonly actor: ActorRef; // no anonymous writes (see auth-and-identity)
  readonly now: Date; // from Clock, read once per use case execution
  readonly correlationId: string; // shared by the whole causal chain
  readonly causationId: string; // command id or the event that caused this change
  nextId(): string; // from IdGenerator
}

// domain-event.ts
export interface DomainEvent<TPayload = Record<string, unknown>> {
  readonly id: string;
  readonly type: string; // '<context>.<event-in-kebab>', also the routing key
  readonly occurredAt: Date;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly productId: string | null;
  readonly schemaVersion: number;
  readonly actor: ActorRef;
  readonly correlationId: string;
  readonly causationId: string;
  readonly payload: TPayload; // ids and facts only (golden rule 7)
}

// result.ts: Result<T, E>, Option<T>, Ok, Err, Some, None. Own interfaces backed by oxide.ts;
// the only file that imports it. Canonical source: errors-and-results/references/kernel-result.md

// actor-ref.ts: ActorRef, ProductRole and the pure helpers roleIn(actor, productId): Option<ProductRole>
// and hasAtLeast(role, required) (ADR-0017; code in auth-and-identity). Every context's policies use it.

// domain-error.ts
export abstract class DomainError extends Error {
  abstract readonly code: string; // stable, SCREAMING_SNAKE_CASE: the contract with TasukeApiError.code
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}
export class ConcurrencyError extends DomainError {
  readonly code = 'CONCURRENT_MODIFICATION';
  constructor(aggregate: string, id: string) {
    super(`${aggregate} ${id} was modified concurrently`);
  }
}

// aggregate-root.ts
export abstract class AggregateRoot<TId extends string> {
  private recorded: DomainEvent[] = [];

  protected constructor(
    readonly id: TId,
    /** Version read from storage; 0 means "never persisted". Repositories bump it on save. */
    readonly version: number,
  ) {}

  protected record(event: DomainEvent): void {
    this.recorded.push(event);
  }

  pullEvents(): DomainEvent[] {
    const events = this.recorded;
    this.recorded = [];
    return events;
  }
}
```

Error messages are written so they can be shown to API clients and logged: no customer email,
phone or message text (see `observability-logging`). `ConcurrencyError` is returned by
`Repository.save` (as `Err`), not thrown.

A small helper keeps event construction uniform:

```ts
// shared/kernel/event-factory.ts
export function eventOf(
  type: string,
  aggregate: { type: string; id: string; productId: string | null },
  payload: Record<string, unknown>,
  ctx: DomainContext,
  schemaVersion = 1,
): DomainEvent {
  return {
    id: ctx.nextId(),
    type,
    occurredAt: ctx.now,
    aggregateType: aggregate.type,
    aggregateId: aggregate.id,
    productId: aggregate.productId,
    schemaVersion,
    actor: ctx.actor,
    correlationId: ctx.correlationId,
    causationId: ctx.causationId,
    payload,
  };
}
```

## Value objects

Immutable, validated on creation (invalid input is an expected failure, so a `Result`), compared by
value, no identity.

```ts
// ticketing/domain/ticket-number.vo.ts
export class TicketNumber {
  private constructor(
    readonly prefix: string,
    readonly sequence: number,
  ) {}

  static of(prefix: string, sequence: number): Result<TicketNumber, InvalidTicketNumberError> {
    if (!/^[A-Z]{2,5}$/.test(prefix)) return Err(new InvalidTicketNumberError('prefix'));
    if (!Number.isSafeInteger(sequence) || sequence < 1) return Err(new InvalidTicketNumberError('sequence'));
    return Ok(new TicketNumber(prefix, sequence));
  }

  static parse(text: string): Result<TicketNumber, InvalidTicketNumberError> {
    const match = /^([A-Z]{2,5})-(\d+)$/.exec(text);
    if (!match) return Err(new InvalidTicketNumberError('format'));
    return TicketNumber.of(match[1]!, Number(match[2]));
  }

  toString(): string {
    return `${this.prefix}-${this.sequence}`;
  }

  equals(other: TicketNumber): boolean {
    return this.prefix === other.prefix && this.sequence === other.sequence;
  }
}
```

`TicketNumber` is the human number (ADR-0018), never an aggregate reference. It is immutable once
assigned and `TRI` is reserved: the product-creation use case must reject that prefix.

Identifiers are branded strings (see `typescript`), not value-object classes:
`type MessageId = Brand<string, 'MessageId'>`.

## Aggregate with behavior, state machine and events

The delivery status machine from `tasuke-domain`:
`SCHEDULED -> SENDING -> SENT | FAILED` and `SCHEDULED -> CANCELLED`.

```ts
// ticketing/domain/message.entity.ts
export const DeliveryStatus = {
  SCHEDULED: 'SCHEDULED',
  SENDING: 'SENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export interface MessageSnapshot {
  id: MessageId;
  version: number;
  ticketId: TicketId;
  productId: ProductId;
  authorId: AgentId;
  visibility: 'PUBLIC' | 'INTERNAL';
  text: string;
  deliveryStatus: DeliveryStatus;
  sendAt: Date;
  createdAt: Date;
}

export class Message extends AggregateRoot<MessageId> {
  private constructor(private state: MessageSnapshot) {
    super(state.id, state.version);
  }

  /** Factory for a new public reply. Emits `ticketing.reply-scheduled` on success. */
  static scheduleReply(
    input: { ticketId: TicketId; productId: ProductId; text: string; sendAt: Date },
    ctx: DomainContext,
  ): Result<Message, ReplyNotAllowedError | EmptyReplyError> {
    if (ctx.actor.type !== 'AGENT') return Err(new ReplyNotAllowedError());
    if (input.text.trim().length === 0) return Err(new EmptyReplyError());

    const message = new Message({
      id: ctx.nextId() as MessageId,
      version: 0,
      ticketId: input.ticketId,
      productId: input.productId,
      authorId: ctx.actor.agentId as AgentId,
      visibility: 'PUBLIC',
      text: input.text,
      deliveryStatus: DeliveryStatus.SCHEDULED,
      sendAt: input.sendAt,
      createdAt: ctx.now,
    });
    message.record(
      eventOf('ticketing.reply-scheduled', { type: 'Message', id: message.id, productId: input.productId },
        { messageId: message.id, ticketId: input.ticketId, sendAt: input.sendAt.toISOString() }, ctx),
    );
    return Ok(message);
  }

  /** Rebuild from storage. Emits nothing. */
  static fromSnapshot(snapshot: MessageSnapshot): Message {
    return new Message(snapshot);
  }

  cancel(ctx: DomainContext): Result<void, OnlyAuthorCanCancelError | InvalidDeliveryTransitionError> {
    if (ctx.actor.type !== 'AGENT' || ctx.actor.agentId !== this.state.authorId) {
      return Err(new OnlyAuthorCanCancelError());
    }
    const status = this.requireStatus(DeliveryStatus.SCHEDULED, 'cancel');
    if (status.isErr()) return status; // propagate the checked Err; nothing was changed or recorded
    this.state = { ...this.state, deliveryStatus: DeliveryStatus.CANCELLED };
    this.record(eventOf('ticketing.reply-cancelled', this.ref(), { messageId: this.id }, ctx));
    return Ok(undefined);
  }

  /** Called by the executor of the scheduled task, never by an HTTP request. */
  startSending(ctx: DomainContext): Result<void, InvalidDeliveryTransitionError> {
    const status = this.requireStatus(DeliveryStatus.SCHEDULED, 'send');
    if (status.isErr()) return status;
    this.state = { ...this.state, deliveryStatus: DeliveryStatus.SENDING };
    return Ok(undefined);
  }

  markDelivered(ctx: DomainContext): Result<void, InvalidDeliveryTransitionError> {
    const status = this.requireStatus(DeliveryStatus.SENDING, 'mark as delivered');
    if (status.isErr()) return status;
    this.state = { ...this.state, deliveryStatus: DeliveryStatus.SENT };
    // All side effects (status change, SLA first response, notifications) react to this event.
    this.record(eventOf('ticketing.reply-delivered', this.ref(), { messageId: this.id, ticketId: this.state.ticketId }, ctx));
    return Ok(undefined);
  }

  get isVisibleToCustomer(): boolean {
    return this.state.visibility === 'PUBLIC' && this.state.deliveryStatus === DeliveryStatus.SENT;
  }

  toSnapshot(): MessageSnapshot {
    return { ...this.state, version: this.version };
  }

  private requireStatus(expected: DeliveryStatus, action: string): Result<void, InvalidDeliveryTransitionError> {
    return this.state.deliveryStatus === expected
      ? Ok(undefined)
      : Err(new InvalidDeliveryTransitionError(this.state.deliveryStatus, action));
  }

  private ref() {
    return { type: 'Message', id: this.id, productId: this.state.productId };
  }
}
```

Rules this example follows:

- Private constructor, named factories (`scheduleReply`, `fromSnapshot`); no public setters.
- State changes go through behavior methods that check the invariant first (returning `Err`
  before touching state), then change state, then record an event and return `Ok`.
- A state that can only exist through a bug (a broken internal invariant) is not a `Result`: it
  `throw`s a plain `Error` or uses `assertNever`.
- Time and ids only through `DomainContext`.
- `version` is read-only for the domain; the repository bumps it on a successful save.
- `toSnapshot()` returns plain data for mappers; the aggregate is never serialized directly.
- Events carry ids and facts. The reply `text` is not in the event; consumers load the message.

## Policy (authorization lives in the domain, called by the use case)

```ts
// ticketing/domain/can-reply-to-customer.policy.ts
export class CanReplyToCustomerPolicy {
  check(actor: ActorRef, ticket: { ownerTeamId: TeamId; productId: ProductId }): Result<void, ReplyNotAllowedError> {
    const belongsToOwningHelpDesk = actor.type === 'AGENT' && actor.teamIds.includes(ticket.ownerTeamId);
    return belongsToOwningHelpDesk ? Ok(undefined) : Err(new ReplyNotAllowedError());
  }
}
```

Replying needs membership of the ticket's `ownerTeamId` (ADR-0025); the product role (`roleIn`) neither
grants nor replaces it. Policies that depend on the role, such as `CanConfigureProductPolicy`,
use `roleIn` and `hasAtLeast` (see `auth-and-identity`). A policy depends only on the `ActorRef`
the guard produced and on data loaded from Tasuke Desk; it never reads token claims. Table-driven tests cover every actor type and team membership
(see `tdd-workflow`).

## Domain errors

```ts
export class ReplyNotAllowedError extends DomainError {
  readonly code = 'REPLY_NOT_ALLOWED';
  constructor() {
    super('The actor cannot reply to the customer on this ticket');
  }
}
export class InvalidDeliveryTransitionError extends DomainError {
  readonly code = 'INVALID_DELIVERY_TRANSITION';
  constructor(from: DeliveryStatus, action: string) {
    super(`Cannot ${action} a reply that is ${from}`);
  }
}
```

One class per rule, a stable `code`, no free text from users. They are returned in `Err`;
infrastructure maps them to HTTP Problem Details, Slack messages or consumer ack/nack (see
`errors-and-results`).
