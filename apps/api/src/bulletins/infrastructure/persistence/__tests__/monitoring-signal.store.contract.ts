import { expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { MonitoringConnectionReader } from '../../../application/ports/monitoring-connection.reader.js';
import type { MonitoringSignals } from '../../../application/ports/monitoring-signals.js';
import { MonitoringConnection } from '../../../domain/monitoring-connection.js';
import type { MonitoringConnectionRepository } from '../../../domain/monitoring-connection.repository.js';
import { receivedSignal } from '../../../domain/monitoring-signal.js';
import type { SignalContent } from '../../../domain/monitoring-signal.js';

export interface MonitoringSignalStoreHarness {
  readonly signals: MonitoringSignals;
  readonly connections: MonitoringConnectionRepository & MonitoringConnectionReader;
  reset(): Promise<void>;
}

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const [ONE, OTHER, THIRD] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2', '019a0000-0000-7000-8000-0000000000c3'];
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const clock = new FakeClock(TTL_SAFE_EPOCH);
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });

const fired: SignalContent = { alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, word: 'ACTIVATED', services: ['invoices-api', 'payments-api'] };
const unknown: SignalContent = { ...fired, word: 'CREATED' };

export function monitoringSignalStoreContract(make: () => Promise<MonitoringSignalStoreHarness>): void {
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h;
  };
  /** Records a signal a minute after the one before. */
  const arrives = async ({ signals }: MonitoringSignalStoreHarness, connectionId: string, content: SignalContent | undefined) => {
    clock.advance({ minutes: 1 });
    const signal = receivedSignal(connectionId, content, ctx());
    await signals.record(signal);
    return signal;
  };

  it('keeps a signal as it was read, also one that nobody could read, the newest first', async () => {
    const h = await fresh();
    const arrived = [await arrives(h, ONE, fired), await arrives(h, ONE, undefined), await arrives(h, ONE, unknown)];
    await arrives(h, OTHER, fired);
    expect(await h.signals.page({ connectionId: ONE, ignoredOnly: false, limit: 10 })).toEqual(arrived.reverse());
  });

  it('finds one by its id, as it was read', async () => {
    const h = await fresh();
    const [signal, unread] = [await arrives(h, ONE, fired), await arrives(h, ONE, undefined)];
    for (const kept of [signal, unread]) expect((await h.signals.find(kept.id)).unwrap()).toEqual(kept);
    expect((await h.signals.find(OTHER)).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await h.signals.find(signal.id)).isNone()).toBe(true));
  });

  it('keeps what a signal did, and of which incident', async () => {
    const h = await fresh();
    const [drafted, nothing] = [await arrives(h, ONE, fired), await arrives(h, ONE, fired)];
    const outcomes = [{ did: 'RECOVERED', bulletinId: THIRD, left: 0 }, { did: 'NOTHING', bulletinId: null, left: null }] as const;
    await h.signals.conclude(drafted.id, outcomes[0]);
    await h.signals.conclude(nothing.id, outcomes[1]);
    expect((await h.signals.find(drafted.id)).unwrap()).toEqual({ ...drafted, outcome: outcomes[0] });
    expect((await h.signals.page({ connectionId: ONE, ignoredOnly: false, limit: 10 })).map(({ outcome }) => outcome)).toEqual([outcomes[1], outcomes[0]]);
  });

  it('answers a page of all of them or of the ignored ones, after the one that is named', async () => {
    const h = await fresh();
    const [first, second, third, fourth] = [await arrives(h, ONE, undefined), await arrives(h, ONE, fired), await arrives(h, ONE, unknown), await arrives(h, ONE, fired)];
    const page = async (ignoredOnly: boolean, limit: number, after?: string) => (await h.signals.page({ connectionId: ONE, ignoredOnly, limit, ...(after === undefined ? {} : { after }) })).map((signal) => signal.id);
    expect(await page(false, 3)).toEqual([fourth.id, third.id, second.id]);
    expect(await page(false, 3, second.id)).toEqual([first.id]);
    expect([await page(true, 1), await page(true, 1, third.id)]).toEqual([[third.id], [first.id]]);
  });

  it('counts the ignored ones of each connection since a moment, that one included', async () => {
    const h = await fresh();
    await arrives(h, ONE, unknown);
    const { receivedAt } = await arrives(h, ONE, unknown);
    await arrives(h, ONE, fired);
    await arrives(h, ONE, undefined);
    await arrives(h, OTHER, fired);
    await arrives(h, THIRD, unknown);
    expect(await h.signals.ignoredSince(receivedAt, [ONE, OTHER])).toEqual(new Map([[ONE, 2]]));
    expect(await h.signals.ignoredSince(receivedAt, [THIRD, ONE])).toEqual(new Map([[ONE, 2], [THIRD, 1]]));
    clock.advance({ minutes: 1 });
    expect(await h.signals.ignoredSince(clock.now(), [ONE])).toEqual(new Map());
  });

  it('says when a connection last heard from its tool: never an earlier moment, and saving the connection leaves it', async () => {
    const h = await fresh();
    const connection = MonitoringConnection.create({ tool: 'NEW_RELIC', name: 'New Relic', key: { prefix: 'a'.repeat(16), secretHash: 'a1'.repeat(32) }, createdBy: ADA }, ctx()).unwrap();
    await h.connections.save(connection);
    const lastSignalAt = async () => (await h.connections.find(connection.id)).unwrap().lastSignalAt;
    expect(await lastSignalAt()).toBeNull();
    const late = receivedSignal(connection.id, fired, ctx()); // two requests at once: the one that arrived before is written after
    const { receivedAt } = await arrives(h, connection.id, undefined);
    await h.signals.record(late);
    expect(await lastSignalAt()).toEqual(receivedAt);

    const stored = (await h.connections.findById(connection.id)).unwrap();
    stored.change({ name: 'Renamed' }, ctx()).unwrap();
    expect((await h.connections.save(stored)).isOk()).toBe(true);
    expect((await h.connections.list()).map((row) => [row.name, row.lastSignalAt])).toEqual([['Renamed', receivedAt]]);
  });

  it('shows nothing of them to another organization', async () => {
    const h = await fresh();
    await arrives(h, ONE, unknown);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect([await h.signals.page({ connectionId: ONE, ignoredOnly: false, limit: 10 }), await h.signals.ignoredSince(new Date(0), [ONE])]).toEqual([[], new Map()]);
    });
  });
}
