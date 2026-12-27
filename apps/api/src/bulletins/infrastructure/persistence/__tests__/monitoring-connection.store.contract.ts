import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { MonitoringConnectionReader } from '../../../application/ports/monitoring-connection.reader.js';
import { LISTED_REVOKED_CONNECTIONS } from '../../../application/ports/monitoring-connection.reader.js';
import { MonitoringConnection } from '../../../domain/monitoring-connection.js';
import type { MonitoringConnectionRepository } from '../../../domain/monitoring-connection.repository.js';

export interface MonitoringConnectionStoreHarness {
  readonly store: MonitoringConnectionRepository & MonitoringConnectionReader;
  reset(): Promise<void>;
  /** The types of the events written, in order. */
  events(): Promise<string[]>;
}

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const clock = new FakeClock();
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });

let keys = 0;
/** A key like no other, as the secrets mint them. */
const aKey = () => ({ prefix: (keys += 1).toString(16).padStart(16, '0'), secretHash: keys.toString(16).padStart(64, 'a') });
const aConnection = (name = 'Grafana') => MonitoringConnection.create({ tool: 'GRAFANA', name, key: aKey(), createdBy: ADA }, ctx()).unwrap();

export function monitoringConnectionStoreContract(make: () => Promise<MonitoringConnectionStoreHarness>): void {
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h;
  };
  /** Saves it and answers it as it is stored. */
  const saved = async ({ store }: MonitoringConnectionStoreHarness, connection: MonitoringConnection) => {
    expect((await store.save(connection)).isOk()).toBe(true);
    return (await store.findById(connection.id)).unwrap();
  };

  it('keeps a connection with its event, and reads it back one version on', async () => {
    const h = await fresh();
    const connection = aConnection();
    const read = await saved(h, connection);
    expect(read.toSnapshot()).toEqual({ ...connection.toSnapshot(), version: 1 });
    expect(await h.events()).toEqual(['bulletins.monitoring-connection-created']);
    expect((await h.store.findById(UNKNOWN)).isNone()).toBe(true);
  });

  it('keeps every change: the name, the label, the two keys and the end', async () => {
    const h = await fresh();
    const connection = await saved(h, aConnection());
    connection.change({ name: 'Grafana Cloud', serviceLabel: 'app' }, ctx()).unwrap();
    connection.rotateKey(aKey(), ctx()).unwrap();
    const rotated = await saved(h, connection);
    expect(rotated.toSnapshot()).toEqual({ ...connection.toSnapshot(), version: 2 });
    rotated.revoke(ctx());
    expect((await saved(h, rotated)).toSnapshot()).toMatchObject({ version: 3, previousKey: null, revokedAt: clock.now() });
  });

  it('finds it by the prefix of either key, and by none it no longer has', async () => {
    const h = await fresh();
    const [other, connection] = [aConnection('Another'), aConnection()];
    await saved(h, other);
    const first = connection.toSnapshot().key.prefix;
    const stored = await saved(h, connection);
    const foundBy = async (prefix: string) => (await h.store.findByKeyPrefix(prefix)).map((found) => found.id).unwrapOr('none');
    expect([await foundBy(first), await foundBy('f'.repeat(16))]).toEqual([connection.id, 'none']);

    stored.rotateKey(aKey(), ctx()).unwrap();
    const second = stored.toSnapshot().key.prefix;
    const rotated = await saved(h, stored);
    expect([await foundBy(first), await foundBy(second)]).toEqual([connection.id, connection.id]);

    rotated.endPreviousKey(ctx()).unwrap();
    await saved(h, rotated);
    expect([await foundBy(first), await foundBy(second)]).toEqual(['none', connection.id]);
  });

  it('refuses a stale write and writes nothing of it', async () => {
    const h = await fresh();
    const connection = aConnection();
    const [one, other] = [await saved(h, connection), (await h.store.findById(connection.id)).unwrap()];
    one.change({ name: 'One' }, ctx()).unwrap();
    other.change({ name: 'Other' }, ctx()).unwrap();
    await saved(h, one);
    expect((await h.store.save(other)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await h.store.findById(connection.id)).unwrap().toSnapshot().name).toBe('One');
    expect(await h.events()).toHaveLength(2);
  });

  it('lists the ones in use before the revoked ones, each part the newest first, and counts only those in use', async () => {
    const h = await fresh();
    const [a, b, c, d] = [aConnection('A'), aConnection('B'), aConnection('C'), aConnection('D')];
    for (const one of [a, b, c, d]) await h.store.save(one);
    for (const id of [a.id, d.id]) {
      const one = (await h.store.findById(id)).unwrap();
      one.revoke(ctx());
      await h.store.save(one);
    }
    expect((await h.store.list()).map((row) => row.name)).toEqual(['C', 'B', 'D', 'A']);
    expect(await h.store.countInUse()).toBe(2);
  });

  it('lists only the last revoked ones, and every one in use', async () => {
    const h = await fresh();
    const kept = aConnection('In use');
    await h.store.save(kept);
    for (let i = 0; i <= LISTED_REVOKED_CONNECTIONS; i += 1) {
      const one = aConnection(`Revoked ${i}`);
      one.revoke(ctx());
      await h.store.save(one);
    }
    const names = (await h.store.list()).map((row) => row.name);
    expect(names).toHaveLength(LISTED_REVOKED_CONNECTIONS + 1);
    expect([names[0], names[1], names.at(-1)]).toEqual(['In use', `Revoked ${LISTED_REVOKED_CONNECTIONS}`, 'Revoked 1']);
  });

  it('reads one to show it, without the hash of any key', async () => {
    const h = await fresh();
    const connection = aConnection();
    connection.rotateKey(aKey(), ctx()).unwrap();
    await h.store.save(connection);
    const { key, previousKey, version, ...shown } = connection.toSnapshot();
    const row = (await h.store.find(connection.id)).unwrap();
    expect(row).toEqual({ ...shown, keyPrefix: key.prefix, keyCreatedAt: key.createdAt, previousKeyValidUntil: previousKey?.validUntil, lastSignalAt: null });
    expect((await h.store.list())[0]).toEqual(row);
    expect(version).toBe(0);
    expect((await h.store.find(UNKNOWN)).isNone()).toBe(true);
  });

  it('says how connections are called, however long ago one was revoked', async () => {
    const h = await fresh();
    const [one, revoked] = [aConnection(), aConnection('Grafana de antes')];
    revoked.revoke(ctx());
    for (const connection of [one, revoked]) await h.store.save(connection);
    expect(await h.store.namesOf([one.id, revoked.id, UNKNOWN])).toEqual(new Map([[one.id, 'Grafana'], [revoked.id, 'Grafana de antes']]));
    expect(await h.store.namesOf([])).toEqual(new Map());
  });

  it('shows nothing of it to another organization', async () => {
    const h = await fresh();
    const connection = aConnection();
    await h.store.save(connection);
    await inTenant(OTHER_TENANT_ID, async () => {
      const { store } = h;
      expect([(await store.findById(connection.id)).isNone(), (await store.find(connection.id)).isNone(), (await store.findByKeyPrefix(connection.toSnapshot().key.prefix)).isNone()]).toEqual([true, true, true]);
      expect([await store.list(), await store.countInUse(), await store.namesOf([connection.id])]).toEqual([[], 0, new Map()]);
    });
  });
}
