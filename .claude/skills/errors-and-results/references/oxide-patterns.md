# Result and Option patterns by layer

Rules are in `../SKILL.md`. Snippets below were type-checked against the kernel `result.ts` in
`kernel-result.md` (TypeScript 6.0, `--strict --module nodenext --verbatimModuleSyntax`). They use
only the kernel contract: import `Ok`, `Err`, `Some`, `None`, `Result`, `Option` from
`shared/kernel/result.js`, never from `oxide.ts`.

`DomainError` and `ConcurrencyError` live in the same kernel folder (`tasuke-architecture`,
`references/domain-building-blocks.md`). `Ok(undefined)` is the `void` success value.

Behavior worth knowing: `unwrap()` on an `Err` throws an `Error`; `andThen(f)` requires `f` to
return `Result<U, E>` with the receiver's `E`; `Some(0)` and `Some('')` are `Some` (the kernel never
converts by truthiness, which is why `Option.from` is not exposed).

## Value object, aggregate, policy

```ts
export class TicketNumber {
  private constructor(readonly prefix: string, readonly sequence: number) {}

  /** Wire text is external input: an expected failure, so a Result. */
  static parse(text: string): Result<TicketNumber, InvalidTicketNumberError> {
    const match = /^([A-Z]{2,5})-(\d+)$/.exec(text);
    if (!match) return Err(new InvalidTicketNumberError('format'));
    return Ok(new TicketNumber(match[1]!, Number(match[2])));
  }
}

export class Message extends AggregateRoot<MessageId> {
  static scheduleReply(input: ScheduleReplyInput, ctx: DomainContext):
    Result<Message, ReplyNotAllowedError | EmptyReplyError> {
    if (ctx.actor.type !== 'AGENT') return Err(new ReplyNotAllowedError());
    if (input.text.trim().length === 0) return Err(new EmptyReplyError());
    const message = new Message({ /* snapshot */ });
    message.record(eventOf('ticketing.reply-scheduled', message.ref(), { messageId: message.id }, ctx));
    return Ok(message); // events are recorded only after every check passed
  }

  cancel(ctx: DomainContext): Result<void, OnlyAuthorCanCancelError | InvalidDeliveryTransitionError> {
    if (ctx.actor.type !== 'AGENT' || ctx.actor.agentId !== this.state.authorId) {
      return Err(new OnlyAuthorCanCancelError());
    }
    const status = this.requireStatus(DeliveryStatus.SCHEDULED, 'cancel');
    if (status.isErr()) return status; // Err<InvalidDeliveryTransitionError> fits the declared union
    this.state = { ...this.state, deliveryStatus: DeliveryStatus.CANCELLED };
    this.record(eventOf('ticketing.reply-cancelled', this.ref(), { messageId: this.id }, ctx));
    return Ok(undefined);
  }

  private requireStatus(expected: DeliveryStatus, action: string): Result<void, InvalidDeliveryTransitionError> {
    return this.state.deliveryStatus === expected
      ? Ok(undefined)
      : Err(new InvalidDeliveryTransitionError(this.state.deliveryStatus, action));
  }
}

export class CanReplyToCustomerPolicy {
  check(actor: ActorRef, ticket: { ownerTeamId: TeamId }): Result<void, ReplyNotAllowedError> {
    const belongs = actor.type === 'AGENT' && actor.teamIds.includes(ticket.ownerTeamId);
    return belongs ? Ok(undefined) : Err(new ReplyNotAllowedError());
  }
}
```

A broken internal invariant (a state that can only exist through a bug) still `throw`s a plain
`Error` (or `assertNever`); it is not an outcome the caller should branch on.

## Use case

```ts
export type ReplyToCustomerError =
  | TicketNotFoundError | ReplyNotAllowedError | EmptyReplyError | ConcurrencyError;

export class ReplyToCustomer {
  async execute(command: ReplyToCustomerCommand):
    Promise<Result<ReplyToCustomerResult, ReplyToCustomerError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });

    const found = await this.tickets.findById(command.ticketId); // Option<Ticket>
    if (found.isNone()) return Err(new TicketNotFoundError(command.ticketId));
    const ticket = found.unwrap(); // narrowed by the check above

    const allowed = this.policy.check(command.actor, ticket);
    if (allowed.isErr()) return allowed;

    const sendAt = new Date(ctx.now.getTime() + (await this.settings.replyWindowSeconds(ticket.productId)) * 1000);
    const created = Message.scheduleReply({ ticketId: ticket.id, productId: ticket.productId, text: command.text, sendAt }, ctx);
    if (created.isErr()) return created;
    const message = created.unwrap();

    const persisted = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const saved = await this.messages.save(message);
      if (saved.isErr()) return saved; // propagate: the unit of work rolls back
      await this.scheduler.schedule({ type: 'deliver-reply', payload: { messageId: message.id }, runAt: sendAt });
      return Ok(undefined);
    });
    if (persisted.isErr()) return persisted;

    return Ok({ messageId: message.id, sendAt });
  }
}
```

Retrying a `ConcurrencyError` (when the operation is safe to repeat) happens in the use case by
checking `persisted.isErr()` and `persisted.unwrapErr() instanceof ConcurrencyError`; otherwise it
travels to the adapter (HTTP 409).

## Ports and adapters

```ts
export interface MessageRepository {
  findById(id: MessageId): Promise<Option<Message>>;
  save(message: Message): Promise<Result<void, ConcurrencyError>>; // aggregate + outbox rows, one transaction
}

export interface UnitOfWork {
  /** Commits when `work` returns Ok; rolls back when it returns Err or throws. */
  run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>>;
}
```

```ts
// Mongo repository (infrastructure/persistence): null becomes Option here, nowhere else
async findById(id: MessageId): Promise<Option<Message>> {
  const doc = await this.model.findById(id).lean<MessageDoc & { _id: string }>().exec();
  return doc === null ? None : Some(MessageMapper.toDomain(doc));
}

async save(message: Message): Promise<Result<void, ConcurrencyError>> {
  const snapshot = message.toSnapshot();
  const events = message.pullEvents();
  return this.tx.run(async (): Promise<Result<void, ConcurrencyError>> => {
    if (snapshot.version === 0) {
      await this.model.create([{ ...MessageMapper.toDocument(snapshot), version: 1 }]);
    } else {
      const result = await this.model.updateOne(
        { _id: snapshot.id, version: snapshot.version }, // optimistic concurrency
        { $set: { ...MessageMapper.toDocument(snapshot), version: snapshot.version + 1 } },
      );
      if (result.matchedCount === 0) return Err(new ConcurrencyError('Message', snapshot.id));
    }
    if (events.length > 0) await this.outbox.insertMany(/* ... */);
    return Ok(undefined);
  });
}
```

Driver faults (network, `MongoServerError`) are **not** caught here: they propagate as exceptions
and become a 500 or a consumer nack.

```ts
// shared/infrastructure/persistence/transaction-runner.ts
class RollbackSignal<E> extends Error {
  constructor(readonly failure: E) { super('rollback'); }
}

async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
  if (this.active.getStore()) return work(); // joined: the outermost caller decides; it must propagate Err
  try {
    return await this.connection.transaction(async () => {
      const result = await this.active.run(true, work);
      if (result.isErr()) throw new RollbackSignal(result); // aborts the transaction
      return result;
    }, TX_OPTIONS);
  } catch (error) {
    if (error instanceof RollbackSignal) return error.failure as Result<T, E>;
    throw error;
  }
}
```

In-memory repositories implement the same contract (`findById` → `Some`/`None`, stale `save` →
`Err(new ConcurrencyError(...))`) and run the same contract suite. `InMemoryUnitOfWork.run` just
calls `work()`.

## Translating at the edges

```ts
// HTTP controller (infrastructure/http): the Err becomes a thrown exception handled by the one filter
@Post()
async create(@Body({ schema }) body: Body, @CurrentActor() actor: ActorRef) {
  return orProblem(await this.replyToCustomer.execute({ actor, ticketId, ...body }));
}
```

`orProblem` is in `problem-details.md`. It is the single sanctioned `throw` for business outcomes,
and it lives in infrastructure. Do not add a result-mapping interceptor: its position relative to
`StandardSchemaSerializerInterceptor` would decide whether the response allowlist sees the value.

```ts
// Slack handler: map by class, i18n key from the code
const result = await this.replyToCustomer.execute(command);
return result.match({
  Ok: (value) => this.confirmation(value),
  Err: (error) => this.ephemeral(`errors.${error.code}`), // never error.message to the user
});

// RabbitMQ consumer handler (runs inside the inbox transaction)
const result = await this.closeStaleTicket.execute(command);
if (result.isErr()) {
  const error = result.unwrapErr();
  if (error instanceof ConcurrencyError) throw error; // transient: nack with requeue (outbox-inbox classify)
  this.log.warn({ code: error.code }, 'consumer_business_rejection'); // ack: a retry cannot succeed
}
```

The consumer rule is safe because a use case that returns `Err` has written nothing: it returns
before persisting, or the `UnitOfWork` rolled back.

## Test helpers and examples

```ts
// test/support/result.ts
export function expectOk<T>(result: Result<T, unknown>): T {
  expect(result.isOk()).toBe(true);
  return result.unwrap();
}
export function expectErr<E extends DomainError>(
  result: Result<unknown, DomainError>,
  type: abstract new (...args: never[]) => E,
): E {
  expect(result.isErr()).toBe(true);
  const error = result.unwrapErr();
  expect(error).toBeInstanceOf(type);
  return error as E;
}
```

```ts
it('rejects an empty reply without recording events', () => {
  const result = Message.scheduleReply({ ...input, text: '   ' }, agentCtx);
  expect(expectErr(result, EmptyReplyError).code).toBe('EMPTY_REPLY');
});

it.each([
  ['technology agent', technologyAgent],
  ['onboarding agent', onboardingAgent],
  ['contact', aContact],
])('rejects a reply from a %s and schedules nothing', async (_, actor) => {
  const world = aWorld().withTicket(aTicket().owned(helpDesk).build()).build();
  const result = await world.replyToCustomer.execute({ actor, ticketId: world.ticket.id, text: 'Hi' });
  expectErr(result, ReplyNotAllowedError);
  expect(world.scheduler.tasks).toHaveLength(0);
  expect(world.messages.outbox).toHaveLength(0);
});

it('answers not found for an unknown ticket', async () => {
  const result = await aWorld().build().replyToCustomer.execute({ actor: helpDeskAgent, ticketId: unknownId, text: 'Hi' });
  expectErr(result, TicketNotFoundError);
});
```
