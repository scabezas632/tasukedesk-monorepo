import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMonitoringKeySecrets } from '../../../../test/fakes/fake-monitoring-key-secrets.js';
import { BudgetRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { MonitoringConnection } from '../../domain/monitoring-connection.js';
import type { MonitoringTool } from '../../domain/monitoring-connection.js';
import type { SignalContent } from '../../domain/monitoring-signal.js';
import { MonitoringConnectionNotFoundError, MonitoringNotAllowedError, MonitoringSignalTooLargeError } from '../../domain/monitoring.errors.js';
import { GetMonitoringConnection, ListMonitoringConnections, ListMonitoringSignals } from '../monitoring-reading.js';
import { MonitoringPolicy } from '../monitoring.policy.js';
import { ReceiveMonitoringSignal } from '../receive-monitoring-signal.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const publisher = agent({ bulletinPublisher: true });
const fired: SignalContent = { alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, word: 'ACTIVATED', services: ['invoices-api'] };
const DAY_MINUTES = 24 * 60;

describe('the signals of the monitoring (ADR-0173 §6)', () => {
  let clock: FakeClock;
  let store: InMemoryMonitoringStore;
  let contexts: DefaultDomainContextFactory;
  let pace: BudgetRateLimiter;
  let scheduler: InMemoryScheduler;
  /** The labels the messages were read with. */
  let labels: string[];

  beforeEach(() => {
    clock = new FakeClock();
    store = new InMemoryMonitoringStore();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    pace = new BudgetRateLimiter(5, 42);
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    labels = [];
  });

  const connect = async (tool: MonitoringTool = 'NEW_RELIC', serviceLabel?: string): Promise<string> => {
    const { prefix, secretHash } = new FakeMonitoringKeySecrets().generate();
    const connection = MonitoringConnection.create({ tool, name: tool, serviceLabel, key: { prefix, secretHash }, createdBy: ADA }, contexts.create({ actor: agent() })).unwrap();
    await store.save(connection);
    return connection.id;
  };
  /** `said`: what the message says; `null`, that nobody can read it. */
  const receive = (connectionId: string, said: SignalContent | null = fired) => {
    const messages = { read: (_: Uint8Array, label: string) => (labels.push(label), said ?? undefined) };
    return new ReceiveMonitoringSignal({ connections: store, messages, signals: store.signals, scheduler, pace, unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({
      actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId },
      message: new Uint8Array(),
    });
  };
  const receiveTooLarge = (connectionId: string) =>
    new ReceiveMonitoringSignal({ connections: store, messages: { read: () => undefined }, signals: store.signals, scheduler, pace, unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({
      actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId },
      message: undefined,
    });
  const called = new Map([[UNKNOWN, { title: 'No se puede ingresar', components: 2 }]]);
  const reading = () => ({ reader: store, signals: store.signals, bulletins: { labelsOf: (ids: readonly string[]) => Promise.resolve(new Map([...called].filter(([id]) => ids.includes(id)))) }, agents: { displayNamesOf: () => Promise.resolve(new Map<string, string>()) }, policy: new MonitoringPolicy(), clock });
  const signals = (connectionId: string, query: { actor?: ActorRef; ignoredOnly?: boolean; limit?: number; cursor?: string } = {}) => new ListMonitoringSignals(reading()).execute({ actor: publisher, connectionId, ...query });
  const shown = async (connectionId: string, ignoredOnly = false) => (await signals(connectionId, { ignoredOnly })).unwrap().items;
  const read = async (connectionId: string) => (await new GetMonitoringConnection(reading()).execute({ actor: publisher, connectionId })).unwrap();

  it('keeps every signal, the newest first, and says of an ignored one why', async () => {
    const id = await connect();
    for (const said of [fired, { ...fired, word: 'CREATED' }, { ...fired, services: [] }, null, { ...fired, word: 'CLOSED' }]) {
      clock.advance({ minutes: 1 });
      expect((await receive(id, said)).isOk()).toBe(true);
    }
    expect((await shown(id)).map(({ kind, word, services, ignored }) => [kind, word, services, ignored])).toEqual([
      ['RECOVERED', 'CLOSED', ['invoices-api'], null],
      [null, null, [], 'UNREADABLE'],
      ['FIRED', 'ACTIVATED', [], 'NO_SERVICE'],
      [null, 'CREATED', ['invoices-api'], 'UNKNOWN_WORD'],
      ['FIRED', 'ACTIVATED', ['invoices-api'], null],
    ]);
    expect((await shown(id, true)).map(({ ignored }) => ignored)).toEqual(['UNREADABLE', 'NO_SERVICE', 'UNKNOWN_WORD']);
  });

  // «La conexión muestra las señales de los últimos 7 días: qué hizo cada una, o por qué no hizo nada.»
  it('says what each one did, and to which bulletin as it is called now', async () => {
    const id = await connect();
    for (const said of [fired, { ...fired, word: 'CLOSED' }, { ...fired, word: 'CLOSED' }, { ...fired, word: 'CREATED' }, fired]) await receive(id, said);
    const [, , last, second, first] = await shown(id);
    await store.signals.conclude(first!.id, { did: 'DRAFTED', bulletinId: UNKNOWN, left: null });
    await store.signals.conclude(second!.id, { did: 'RECOVERED', bulletinId: UNKNOWN, left: 1 });
    await store.signals.conclude(last!.id, { did: 'NOTHING', bulletinId: null, left: null });
    const bulletin = { id: UNKNOWN, title: 'No se puede ingresar', components: 2 };
    expect((await shown(id)).map(({ ignored, outcome }) => [ignored, outcome])).toEqual([
      [null, null], // its work is not done yet
      ['UNKNOWN_WORD', null],
      [null, { did: 'NOTHING', bulletin: null, left: null }],
      [null, { did: 'RECOVERED', bulletin, left: 1 }],
      [null, { did: 'DRAFTED', bulletin, left: null }],
    ]);
  });

  // «La señal se guarda y se procesa aparte.» Whatever keeps its work from being done, the tool already has its answer.
  it('leaves the work of an alert that fires or recovers for later, one after another in the order they came, and has none for the ignored ones', async () => {
    const [id, other] = [await connect(), await connect()];
    await receive(id);
    const first = clock.now();
    clock.advance({ seconds: 1 });
    await receive(other, { ...fired, word: 'CLOSED', services: [] });
    for (const said of [{ ...fired, word: 'CREATED' }, { ...fired, services: [] }, null]) await receive(id, said);
    await receiveTooLarge(id);
    const taken = async (connectionId: string) => (await shown(connectionId)).filter((signal) => signal.ignored === null).map((signal) => signal.id);
    const [[mine], [theirs]] = [await taken(id), await taken(other)] as [[string], [string]];
    const work = (signalId: string, runAt: Date) => ({ type: 'bulletins.process-monitoring-signal', payload: { signalId }, runAt, sequence: { key: 'bulletins.process-monitoring-signal', position: signalId } });
    expect(scheduler.pending()).toMatchObject([work(mine, first), work(theirs, clock.now())]);
    expect(mine < theirs).toBe(true);
  });

  it('says when a connection last heard from its tool, by an ignored signal too, and how many were ignored', async () => {
    const [id, other] = [await connect(), await connect()];
    await receive(id, null);
    const first = clock.now();
    expect(await read(id)).toMatchObject({ lastSignalAt: first, ignored: 1 });
    expect(await read(other)).toMatchObject({ lastSignalAt: null, ignored: 0 });

    clock.advance({ minutes: 2 * DAY_MINUTES });
    await receive(id, null);
    await receive(id);
    const listed = (await new ListMonitoringConnections(reading()).execute({ actor: publisher })).unwrap();
    expect(listed.map((row) => [row.id, row.lastSignalAt, row.ignored])).toEqual([[other, null, 0], [id, clock.now(), 1]]); // of the last day
    expect((await read(id)).ignored).toBe(2); // of the days they are kept
  });

  it('reads the message with the label of its connection, or the usual one', async () => {
    for (const id of [await connect('GRAFANA', 'app'), await connect('ALERTMANAGER'), await connect('OTHER')]) await receive(id);
    expect(labels).toEqual(['app', 'service', 'service']);
  });

  it('keeps the pace of each connection, and nothing of a signal over it', async () => {
    const [id, other] = [await connect(), await connect()];
    for (let i = 0; i < 5; i += 1) await receive(id);
    const refused = (await receive(id)).unwrapErr();
    expect(refused).toBeInstanceOf(RateLimitedError);
    expect(refused).toMatchObject({ retryAfterSeconds: 42 });
    expect([(await shown(id)).length, (await receive(other)).isOk()]).toEqual([5, true]);
  });

  // A tool sends its largest message when everything fails at once: refused without a trace, its connection would look silent.
  it('refuses a message that is too large, and says in its connection that it arrived', async () => {
    const id = await connect();
    expect((await receiveTooLarge(id)).unwrapErr()).toBeInstanceOf(MonitoringSignalTooLargeError);
    expect((await shown(id)).map(({ kind, word, services, ignored }) => [kind, word, services, ignored])).toEqual([[null, null, [], 'TOO_LARGE']]);
    expect(await read(id)).toMatchObject({ lastSignalAt: clock.now(), ignored: 1 });
    for (let i = 1; i < 5; i += 1) await receiveTooLarge(id);
    expect((await receiveTooLarge(id)).unwrapErr()).toBeInstanceOf(RateLimitedError);
    expect(await shown(id)).toHaveLength(5);
  });

  it('shows them a page at a time', async () => {
    const id = await connect();
    for (const word of ['one', 'two', 'three']) await receive(id, { ...fired, word });
    const first = (await signals(id, { limit: 2 })).unwrap();
    const second = (await signals(id, { limit: 2, cursor: first.nextCursor ?? '' })).unwrap();
    expect([first, second].map((page) => page.items.map((signal) => signal.word))).toEqual([['three', 'two'], ['one']]);
    expect(second.nextCursor).toBeNull();
    for (const wrong of [{ limit: 0 }, { cursor: 'not a cursor' }]) expect((await signals(id, wrong)).unwrapErr()).toBeInstanceOf(InvalidListQueryError);
  });

  it('shows them to who publishes only, and those of another organization to nobody', async () => {
    const id = await connect();
    await receive(id);
    for (const actor of [agent(), agent({ memberships: [{ productId: ADA, role: 'PRODUCT_ADMIN' }] })]) expect((await signals(id, { actor })).unwrapErr()).toBeInstanceOf(MonitoringNotAllowedError);
    for (const unknown of [UNKNOWN, 'not-an-id']) expect((await signals(unknown)).unwrapErr()).toBeInstanceOf(MonitoringConnectionNotFoundError);
    await inTenant(OTHER_TENANT_ID, async () => expect((await signals(id)).unwrapErr()).toBeInstanceOf(MonitoringConnectionNotFoundError));
    expect((await signals(id.toUpperCase())).unwrap().items).toHaveLength(1);
  });
});
