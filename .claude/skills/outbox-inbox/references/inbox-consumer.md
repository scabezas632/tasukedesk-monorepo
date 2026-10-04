# Idempotent consumers: reference code

Infrastructure code under `<context>/infrastructure/messaging/`. A consumer translates a
message into a **use case command with an identified actor** (golden rule 3); the actor for
event-driven work is `{ type: 'SYSTEM', reason: '<consumer name>' }`.

## Topology

```ts
// messaging/topology.ts
export async function assertConsumerTopology(ch: Channel, c: ConsumerSpec): Promise<void> {
  const dlx = `${c.exchange}.dlx`;
  await ch.assertExchange(c.exchange, 'topic', { durable: true });
  await ch.assertExchange(dlx, 'topic', { durable: true });

  // Quorum queues are always durable; x-queue-type cannot be set by policy, so declare it here.
  await ch.assertQueue(c.queue, { arguments: { 'x-queue-type': 'quorum' } });
  await ch.assertQueue(`${c.queue}.dlq`, { arguments: { 'x-queue-type': 'quorum' } });

  await ch.bindQueue(c.queue, c.exchange, c.routingKey);        // e.g. 'ticketing.reply-delivered'
  await ch.bindQueue(`${c.queue}.dlq`, dlx, c.queue);           // dead-letter routing key = queue name
}
```

Set `delivery-limit` (default 20 on quorum queues), `dead-letter-exchange` and
`dead-letter-strategy: at-least-once` (needs `overflow: reject-publish`) through a RabbitMQ
**policy** matched on `^tasuke\..*`, so operations can tune them without a deploy. Do not
use a TTL on queues or messages to implement retry delays.

Queue naming: `tasuke.<consumer>.<context>.<event>`, one queue per consumer so each consumer
has its own redelivery count, DLQ and inbox key.

## Consumer runner

```ts
// messaging/event-consumer.ts
export abstract class EventConsumer<TPayload> implements OnApplicationBootstrap, BeforeApplicationShutdown {
  protected abstract readonly spec: ConsumerSpec;          // queue, exchange, routingKey, prefetch
  protected abstract readonly schema: z.ZodType<TPayload>; // payload contract
  protected abstract handle(event: EventEnvelope<TPayload>): Promise<void>; // runs INSIDE the inbox transaction

  async onApplicationBootstrap(): Promise<void> {
    const ch = (this.channel = await this.broker.createChannel());
    await assertConsumerTopology(ch, this.spec);
    await ch.prefetch(this.spec.prefetch ?? 10); // per consumer; global QoS is unsupported on quorum queues
    this.tag = (await ch.consume(this.spec.queue, (msg) => msg && void this.onMessage(ch, msg), { noAck: false })).consumerTag;
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.channel?.cancel(this.tag); // stop receiving; in-flight handlers finish and ack
  }

  private async onMessage(ch: Channel, msg: ConsumeMessage): Promise<void> {
    const parsed = parseEnvelope(msg, this.schema); // never throws; returns { ok: false } for permanent problems
    const log = this.rootLogger.child({
      consumer: this.spec.queue,
      eventId: msg.properties.messageId,
      eventType: msg.fields.routingKey,
      correlationId: msg.properties.headers?.['correlation-id'],
      deliveryCount: msg.properties.headers?.['x-delivery-count'], // set by quorum queues on redelivery
    });

    if (!parsed.ok) {
      log.error({ reason: parsed.reason }, 'consumer_permanent_failure'); // reason is a code, never payload content
      ch.nack(msg, false, false); // to the DLQ
      return;
    }

    try {
      await runInTraceContext(extractCarrier(msg), () =>
        inSpan('consumer.handle', { 'messaging.consumer': this.spec.queue, 'event.type': parsed.event.type }, async () => {
          const outcome = await this.inbox.runOnce(this.spec.queue, parsed.event, () => this.handle(parsed.event));
          if (outcome === 'duplicate') log.info({}, 'consumer_duplicate_ignored');
        }),
      );
      ch.ack(msg);
    } catch (err) {
      this.classify(err, ch, msg, log);
    }
  }

  private classify(err: unknown, ch: Channel, msg: ConsumeMessage, log: Logger): void {
    if (err instanceof PermanentConsumerError) {
      log.error({ err }, 'consumer_permanent_failure');
      ch.nack(msg, false, false); // DLQ
    } else if (err instanceof DeferredRetryRequested) {
      // The handler already created a scheduled_tasks document (runAt = Retry-After): nothing left to do here.
      ch.ack(msg);
    } else {
      log.warn({ err }, 'consumer_transient_failure');
      ch.nack(msg, false, true); // requeue; the quorum delivery-limit eventually dead-letters it
    }
  }
}
```

A handler that hits a provider throttle (Slack 429, email provider) creates the retry as a
scheduled task inside the same transaction and throws `DeferredRetryRequested`; the scheduler
later invokes a use case that performs the work again (see `tasuke-architecture`,
`integration-adapters`).

## Inbox helper (transactional dedupe)

```ts
// messaging/inbox.ts
@Injectable()
export class Inbox {
  constructor(
    private readonly tx: TransactionRunner,
    @InjectModel(InboxDoc.name) private readonly inbox: Model<InboxDoc>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async runOnce(consumer: string, event: { id: string; type: string }, work: () => Promise<void>): Promise<'processed' | 'duplicate'> {
    const _id = `${consumer}:${event.id}`;

    // Fast path: no transaction for the common redelivery case.
    if (await this.inbox.exists({ _id })) return 'duplicate';

    try {
      await this.tx.run(async () => {
        // Insert FIRST. A concurrent duplicate fails here and aborts before any effect is written.
        await this.inbox.create([{ _id, consumer, eventId: event.id, eventType: event.type, processedAt: this.clock.now() }]);
        await work(); // aggregate writes through repositories join this transaction (ALS)
        return Ok(undefined); // faults throw (rollback); a business Err handled inside work() is a normal outcome
      });
      return 'processed';
    } catch (err) {
      if (isDuplicateKey(err)) return 'duplicate'; // E11000 on _id: someone else finished first
      throw err;
    }
  }
}

export const isDuplicateKey = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
```

Business `Err` inside `work()` (ADR-0014, `errors-and-results`): the handler awaits the use case
and, on `Err`, logs `warn` with the error `code` and returns normally, so the message is acked and
the inbox row commits (a retry cannot succeed, and a use case that returned `Err` wrote nothing).
`ConcurrencyError` and infrastructure faults are thrown instead so the consumer nacks with requeue.

Caveats:

- `work()` must only touch Mongo inside the transaction. For external calls use the pattern
  in `../SKILL.md` ("External side effects"): deterministic idempotency key, record the
  provider id, check it on redelivery.
- Use cases called from `work()` that save aggregates also write **their own** outbox rows in
  the same transaction, so a chain of events stays atomic with the inbox record.
- Keep transactions short; do not call the network inside them.

## Example consumer: `ReplyDelivered` side effects (golden rule 4)

```ts
@Injectable()
export class OnReplyDeliveredConsumer extends EventConsumer<ReplyDeliveredPayload> {
  protected readonly spec = { exchange: 'tasuke.ticketing.events', routingKey: 'ticketing.reply-delivered', queue: 'tasuke.reply-effects.ticketing.reply-delivered', prefetch: 10 };
  protected readonly schema = replyDeliveredPayloadSchema; // @tasuke/contracts

  constructor(private readonly applyReplyDelivered: ApplyReplyDeliveredEffects /* use case */) { super(); }

  protected async handle(event: EventEnvelope<ReplyDeliveredPayload>): Promise<void> {
    await this.applyReplyDelivered.execute({
      actor: { type: 'SYSTEM', reason: 'reply-effects-consumer' },
      ticketId: event.payload.ticketId,
      messageId: event.payload.messageId,
      deliveredAt: new Date(event.payload.deliveredAt),
      causedBy: event.id,
    });
  }
}
```

`ApplyReplyDeliveredEffects` performs the status change as a conditional transition, sets
`firstResponseAt` only if empty, and records follow-up events. The use case is also safe to
call twice by itself; the inbox just makes that guarantee cheap.

## DLQ handling

- Each `<queue>.dlq` has an alert on depth > 0 and a runbook entry.
- Never auto-replay: replay is a conscious operation through a small admin command that
  republishes the original body/headers to the original queue's exchange with the original
  `messageId` (the inbox still dedupes), after the cause is fixed.
- The `x-death`/delivery headers explain why a message was dead-lettered; log those fields
  (reason, count, queue), never the body.

## Test sketches

```ts
it('applies the effect once when the same event is delivered twice concurrently', async () => {
  await Promise.all([consumer.deliver(envelope), consumer.deliver(envelope)]);
  expect(await messageCount(ticketId)).toBe(1);
});

it('dead-letters a message that does not match the contract', async () => {
  const result = await consumer.deliver(envelopeWith({ payload: { ticketId: 42 } }));
  expect(result).toEqual({ action: 'nack', requeue: false });
});

it('creates a scheduled retry instead of sleeping when Slack asks to wait', async () => {
  slack.rateLimitedFor(30);
  await consumer.deliver(envelope);
  expect(await scheduledTasks()).toEqual([expect.objectContaining({ type: 'notify-slack', runAt: new Date(clock.now().getTime() + 30_000) })]);
});
```

Run the first two against real Mongo (replica set) per `tdd-workflow`; the consumer is driven
through a fake channel, and only topology tests need a real broker.
