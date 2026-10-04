# Application layer

Plain TypeScript classes: use cases, commands, ports, query handlers. No Nest decorators; the
module wires them (see `nestjs`). Depends on `domain/` and on ports only. Use cases return
`Result` (ADR-0014; patterns and the kernel in `errors-and-results`).

## Command and result

```ts
// ticketing/application/reply-to-customer.command.ts
export interface ReplyToCustomerCommand {
  readonly actor: ActorRef; // always present
  readonly ticketId: TicketId;
  readonly text: string;
  readonly correlationId?: string; // supplied by inbound adapters when they already have one
}

export interface ReplyToCustomerResult {
  readonly messageId: MessageId;
  readonly sendAt: Date;
}

/** Every expected failure the use case can return, as specific classes (never a bare DomainError). */
export type ReplyToCustomerError =
  | TicketNotFoundError | ReplyNotAllowedError | EmptyReplyError | ConcurrencyError;
```

Commands are inputs from adapters (HTTP, Slack, consumers) after wire validation; they use
domain vocabulary and branded ids, never HTTP or Slack shapes.

## Ports

```ts
// domain/message.repository.ts (domain port: persistence of aggregates)
export interface MessageRepository {
  findById(id: MessageId): Promise<Option<Message>>; // None when it does not exist; the use case decides if that is an error
  save(message: Message): Promise<Result<void, ConcurrencyError>>; // aggregate + outbox rows, one transaction; Err on stale version
}

// application/ports/*.ts (application ports: everything else the use case needs)
export interface ProductSettingsReader {
  replyWindowSeconds(productId: ProductId): Promise<number>; // 0 disables the undo window
}
export interface Scheduler {
  schedule(task: { type: string; payload: Record<string, unknown>; runAt: Date }): Promise<void>; // scheduled_tasks
}
export interface UnitOfWork {
  /** One transaction; repositories and the scheduler join it. Commits on Ok, rolls back on Err or throw. */
  run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>>;
}
export interface DomainContextFactory {
  create(input: { actor: ActorRef; correlationId?: string; causationId?: string }): DomainContext;
}
```

`Scheduler` belongs to the `scheduling` context and is exposed as an explicit application-level
port; `ticketing` never imports the scheduling repository or schema.

`DomainContextFactory` is implemented once in the shared kernel from `Clock` and `IdGenerator`
(`now` is read once; `correlationId` defaults to a new id; `causationId` defaults to the
command id).

## Use case

One class, one public `execute`, named as a verb.

```ts
// ticketing/application/reply-to-customer.use-case.ts
export class ReplyToCustomer {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly settings: ProductSettingsReader,
    private readonly policy: CanReplyToCustomerPolicy,
    private readonly scheduler: Scheduler,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ReplyToCustomerCommand): Promise<Result<ReplyToCustomerResult, ReplyToCustomerError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });

    const found = await this.tickets.findById(command.ticketId);
    if (found.isNone()) return Err(new TicketNotFoundError(command.ticketId));
    const ticket = found.unwrap(); // safe: checked above

    const allowed = this.policy.check(command.actor, ticket); // authorization is here, not in the controller or guard
    if (allowed.isErr()) return allowed;

    const windowSeconds = await this.settings.replyWindowSeconds(ticket.productId);
    const sendAt = new Date(ctx.now.getTime() + windowSeconds * 1000);

    const created = Message.scheduleReply({ ticketId: ticket.id, productId: ticket.productId, text: command.text, sendAt }, ctx);
    if (created.isErr()) return created;
    const message = created.unwrap();

    // The reply and its delivery task commit together or not at all.
    const persisted = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const saved = await this.messages.save(message); // also writes the ReplyScheduled outbox row
      if (saved.isErr()) return saved; // propagate so the unit of work rolls back
      await this.scheduler.schedule({ type: 'deliver-reply', payload: { messageId: message.id }, runAt: sendAt });
      return Ok(undefined);
    });
    if (persisted.isErr()) return persisted;

    return Ok({ messageId: message.id, sendAt });
  }
}
```

Guidelines:

- Order: build context, load, authorize, run behavior, persist. Fail early by returning the `Err`
  (`if (r.isErr()) return r;`); never `unwrap()` without that check.
- Business effects of delivery (status change, SLA first response, notifications) are **not**
  here: they react to `ReplyDelivered` (golden rule 4).
- Cross-aggregate rules ("no SOLVED while escalations are open") load a read model or use a
  domain service here; they are not hidden in a repository.
- Return identifiers or small results inside the `Ok`. The use case never returns an aggregate, a
  Mongoose document or a framework type.
- Infrastructure faults (Mongo or RabbitMQ down) are not caught: they propagate as exceptions.
- Retry a `ConcurrencyError` only when the operation is safe to repeat; otherwise return it (the
  HTTP adapter answers 409).

## Query handlers and read ports

Reads that serve screens do not load aggregates.

```ts
// application/ports/ticket-thread.reader.ts
export interface TicketThreadReader {
  customerVisibleMessages(ticketId: TicketId): Promise<ThreadMessage[]>;
}

// application/get-ticket-thread.query.ts
export interface GetTicketThreadQuery {
  readonly actor: ActorRef; // CONTACT or AGENT
  readonly ticketId: TicketId;
}

export class GetTicketThread {
  constructor(
    private readonly tickets: TicketAccessReader,
    private readonly reader: TicketThreadReader,
  ) {}

  async execute(query: GetTicketThreadQuery): Promise<Result<ThreadMessage[], TicketNotFoundError | AccessDeniedError>> {
    const access = await this.tickets.checkCanView(query.actor, query.ticketId); // Result<void, ...>
    if (access.isErr()) return access;
    return Ok(query.actor.type === 'CONTACT'
      ? await this.reader.customerVisibleMessages(query.ticketId) // PUBLIC + SENT only, enforced in the query itself
      : await this.reader.allMessages(query.ticketId));
  }
}
```

The Mongo implementation of `customerVisibleMessages` filters
`{ visibility: 'PUBLIC', deliveryStatus: 'SENT' }` in the query and has a contract test that an
INTERNAL and a SCHEDULED message are never returned (invariants in `tasuke-domain`).

Analytics screens read projections maintained by event consumers (see `outbox-inbox`).

## In-memory adapters (for use case tests)

```ts
// test/in-memory/in-memory-message.repository.ts
export class InMemoryMessageRepository implements MessageRepository {
  private readonly rows = new Map<string, MessageSnapshot>();
  readonly outbox: DomainEvent[] = [];

  async findById(id: MessageId): Promise<Option<Message>> {
    const row = this.rows.get(id);
    return row ? Some(Message.fromSnapshot({ ...row })) : None;
  }

  async save(message: Message): Promise<Result<void, ConcurrencyError>> {
    const snapshot = message.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    if ((stored?.version ?? 0) !== snapshot.version) return Err(new ConcurrencyError('Message', snapshot.id));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...message.pullEvents());
    return Ok(undefined);
  }
}
```

It implements the same optimistic-concurrency contract as the Mongo repository and passes the
same contract suite (see `tdd-workflow`). `InMemoryUnitOfWork.run` just calls `work()` (the in-memory fakes have no transaction to roll back,
so failing tests assert on what the fakes recorded).
`FakeScheduler` records tasks; `FakeClock` is advanced explicitly; an `IdGenerator` fake counts.

## Use case test

```ts
describe('ReplyToCustomer', () => {
  it('schedules the reply after the product undo window and records the task', async () => {
    const world = aWorld().withProduct({ replyWindowSeconds: 30 }).withTicket(aTicket().owned(helpDesk).build()).build();

    const result = await world.replyToCustomer.execute({ actor: helpDeskAgent, ticketId: world.ticket.id, text: 'Hello' });

    const reply = expectOk(result); // asserts isOk() first, then unwraps
    expect(reply.sendAt).toEqual(new Date(world.clock.now().getTime() + 30_000));
    expect(world.scheduler.tasks).toEqual([expect.objectContaining({ type: 'deliver-reply', runAt: reply.sendAt })]);
    expect(world.messages.outbox.map((e) => e.type)).toEqual(['ticketing.reply-scheduled']);
  });

  it.each([
    ['technology agent', technologyAgent],
    ['onboarding agent', onboardingAgent],
    ['contact', aContact],
  ])('rejects a reply from a %s', async (_, actor) => {
    const world = aWorld().withTicket(aTicket().owned(helpDesk).build()).build();
    const result = await world.replyToCustomer.execute({ actor, ticketId: world.ticket.id, text: 'Hi' });
    expectErr(result, ReplyNotAllowedError); // asserts isErr() and the class
    expect(world.scheduler.tasks).toHaveLength(0);
    expect(world.messages.outbox).toHaveLength(0);
  });
});
```

`expectOk` / `expectErr` live in `test/support/result.ts` (see `errors-and-results`,
`references/oxide-patterns.md`). `aWorld()` is a builder in `test/builders/` that wires the use
case with in-memory adapters.
