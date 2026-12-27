import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMonitoringKeySecrets } from '../../../../test/fakes/fake-monitoring-key-secrets.js';
import { InMemoryBulletinStore } from '../../../../test/in-memory/in-memory-bulletin.store.js';
import { InMemoryMonitoringStore } from '../../../../test/in-memory/in-memory-monitoring.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import {
  InvalidMonitoringConnectionDataError,
  MonitoringConnectionLimitReachedError,
  MonitoringConnectionNotFoundError,
  MonitoringConnectionRevokedError,
  MonitoringNotAllowedError,
} from '../../domain/monitoring.errors.js';
import { AuthenticateMonitoringKey } from '../authenticate-monitoring-key.js';
import { ChangeMonitoringConnection, CreateMonitoringConnection, EndPreviousMonitoringKey, RevokeMonitoringConnection, RotateMonitoringKey } from '../monitoring-administration.js';
import type { MonitoringAdministrationDeps } from '../monitoring-administration.js';
import { GetMonitoringConnection, ListMonitoringConnections } from '../monitoring-reading.js';
import { MonitoringPolicy } from '../monitoring.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const admin = agent({ tenantAdmin: true });
const publisher = agent({ bulletinPublisher: true });
const others: ReadonlyArray<readonly [string, ActorRef]> = [
  ['a product administrator', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] })],
  ['a Lector', agent({ memberships: [{ productId: PRODUCT, role: 'VIEWER' }] })],
  ['an agent with only Dojo roles', agent({ knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] })],
  ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: PRODUCT, productId: PRODUCT, companyScope: false }],
  ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: PRODUCT, scopes: ['tickets:read'] }],
  ['a monitoring tool', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: PRODUCT }],
];

describe('the connections with the monitoring (ADR-0173 §6)', () => {
  let clock: FakeClock;
  let store: InMemoryMonitoringStore;
  let deps: MonitoringAdministrationDeps;
  const secrets = new FakeMonitoringKeySecrets();

  beforeEach(() => {
    clock = new FakeClock();
    store = new InMemoryMonitoringStore();
    deps = { connections: store, secrets, policy: new MonitoringPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
  });

  const create = (over: Partial<Parameters<CreateMonitoringConnection['execute']>[0]> = {}) => new CreateMonitoringConnection(deps).execute({ actor: admin, tool: 'NEW_RELIC', name: 'New Relic', ...over });
  const created = async (over: Partial<Parameters<CreateMonitoringConnection['execute']>[0]> = {}) => (await create(over)).unwrap();
  const reading = () => ({ reader: store, signals: store.signals, bulletins: new InMemoryBulletinStore(), agents: { displayNamesOf: () => Promise.resolve(new Map([[ADA, 'Ada Lovelace']])) }, policy: deps.policy, clock });
  const list = (actor: ActorRef, ignoredSince = clock.now()) => new ListMonitoringConnections(reading()).execute({ actor, ignoredSince });
  const read = (actor: ActorRef, connectionId: string) => new GetMonitoringConnection(reading()).execute({ actor, connectionId });
  /** Whether the door takes the key now. */
  const authenticate = (key: string) => new AuthenticateMonitoringKey(store, secrets, clock).execute(key, TEST_TENANT_ID);
  const reasonOf = async (key: string) => {
    const answer = await authenticate(key);
    return answer.isOk() ? 'OK' : answer.unwrapErr().reason;
  };
  const prefixOf = (key: string): string => key.slice(4, 20);
  /** Changes `key`, the one that whoever asks sees. */
  const rotate = (connectionId: string, key: string) => new RotateMonitoringKey(deps).execute({ actor: admin, connectionId, keyPrefix: prefixOf(key) });
  /** Ends the key before `key`, the one that whoever asks sees. */
  const endPrevious = (connectionId: string, key: string) => new EndPreviousMonitoringKey(deps).execute({ actor: admin, connectionId, keyPrefix: prefixOf(key) });
  /** Every write, on a connection that does not exist: the policy answers before any lookup. */
  const writes = (actor: ActorRef) => [
    create({ actor }),
    new ChangeMonitoringConnection(deps).execute({ actor, connectionId: UNKNOWN, name: 'x' }),
    new RotateMonitoringKey(deps).execute({ actor, connectionId: UNKNOWN, keyPrefix: 'x' }),
    new EndPreviousMonitoringKey(deps).execute({ actor, connectionId: UNKNOWN, keyPrefix: 'x' }),
    new RevokeMonitoringConnection(deps).execute({ actor, connectionId: UNKNOWN }),
  ];

  it.each([['a Publicador', publisher] as const, ...others])('lets %s change nothing', async (_, actor) => {
    for (const result of await Promise.all(writes(actor))) expect(result.unwrapErr()).toBeInstanceOf(MonitoringNotAllowedError);
    expect(store.outbox).toEqual([]);
  });

  it.each(others)('does not let %s read them', async (_, actor) => {
    const { connectionId } = await created();
    for (const result of [await list(actor), await read(actor, connectionId), await read(actor, UNKNOWN)]) expect(result.unwrapErr()).toBeInstanceOf(MonitoringNotAllowedError);
  });

  it('gives the key once, and keeps only what finds it and its hash', async () => {
    const { connectionId, key } = await created();
    expect(key).toMatch(/^tsm_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    const secret = key.slice(21);
    expect(JSON.stringify([store.connections(), store.outbox])).not.toContain(secret);
    expect((await authenticate(key)).unwrap()).toEqual({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId });
  });

  it('shows who publishes the connections: those in use first, the newest first, with who created them and never a hash', async () => {
    const first = await created({ tool: 'GRAFANA', name: 'Grafana' });
    clock.advance({ minutes: 1 });
    const second = await created();
    const revoked = await created({ name: 'Old' });
    await new RevokeMonitoringConnection(deps).execute({ actor: admin, connectionId: revoked.connectionId });
    const rows = (await list(publisher)).unwrap();
    expect(rows.map((row) => [row.id, row.name, row.tool, row.createdBy.displayName, row.lastSignalAt, row.ignored, row.revokedAt !== null])).toEqual([
      [second.connectionId, 'New Relic', 'NEW_RELIC', 'Ada Lovelace', null, 0, false],
      [first.connectionId, 'Grafana', 'GRAFANA', 'Ada Lovelace', null, 0, false],
      [revoked.connectionId, 'Old', 'NEW_RELIC', 'Ada Lovelace', null, 0, true],
    ]);
    expect(JSON.stringify([rows, (await read(publisher, first.connectionId)).unwrap()])).not.toContain('secretHash');
  });

  it('changes the name and the label, in any spelling of its id, and writes nothing when nothing changes', async () => {
    const { connectionId } = await created({ tool: 'GRAFANA', name: 'Grafana' });
    const change = (name: string, serviceLabel?: string) => new ChangeMonitoringConnection(deps).execute({ actor: admin, connectionId: connectionId.toUpperCase(), name, serviceLabel });
    expect((await change('Grafana Cloud', 'app')).isOk()).toBe(true);
    expect((await change('Grafana Cloud')).isOk()).toBe(true);
    expect((await read(publisher, connectionId)).unwrap()).toMatchObject({ name: 'Grafana Cloud', serviceLabel: 'app' });
    expect((await change(' ')).unwrapErr()).toBeInstanceOf(InvalidMonitoringConnectionDataError);
    expect(store.outbox.map((event) => event.type)).toEqual(['bulletins.monitoring-connection-created', 'bulletins.monitoring-connection-changed']);
  });

  it('changes the key: the previous one works for a day, or until somebody ends it', async () => {
    const { connectionId, key } = await created();
    const rotated = (await rotate(connectionId, key)).unwrap();
    expect(rotated.previousKeyValidUntil).toEqual(new Date(clock.now().getTime() + 24 * 3_600_000));
    expect([await reasonOf(key), await reasonOf(rotated.key)]).toEqual(['OK', 'OK']);
    expect((await read(publisher, connectionId)).unwrap()).toMatchObject({ keyPrefix: prefixOf(rotated.key), previousKeyValidUntil: rotated.previousKeyValidUntil });

    clock.advance({ minutes: 24 * 60 });
    expect([await reasonOf(key), await reasonOf(rotated.key)]).toEqual(['KEY_REVOKED', 'OK']);
    expect((await read(publisher, connectionId)).unwrap().previousKeyValidUntil).toBeNull();

    const again = (await rotate(connectionId, rotated.key)).unwrap();
    expect((await endPrevious(connectionId, again.key)).isOk()).toBe(true);
    expect([await reasonOf(rotated.key), await reasonOf(again.key)]).toEqual(['UNKNOWN_KEY', 'OK']);
    expect((await read(publisher, connectionId)).unwrap().previousKeyValidUntil).toBeNull();
  });

  // The answer with the new key was lost, or two people change it at once: trying again would end the key that the tool uses, and nobody would know.
  it('does not change a key that somebody changed already', async () => {
    const { connectionId, key } = await created();
    const [first, repeated] = [await rotate(connectionId, key), await rotate(connectionId, key)];
    expect(repeated.unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect([await reasonOf(key), await reasonOf(first.unwrap().key)]).toEqual(['OK', 'OK']);
    expect(store.outbox.filter((event) => event.type === 'bulletins.monitoring-connection-key-rotated')).toHaveLength(1);
  });

  // Two people change it one after the other: for the first one, the previous key is by now the one they have just copied into the tool.
  it('ends the key before the one that whoever asks sees, and no other', async () => {
    const { connectionId, key } = await created();
    const mine = (await rotate(connectionId, key)).unwrap().key;
    const theirs = (await rotate(connectionId, mine)).unwrap().key;
    expect((await endPrevious(connectionId, mine)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect([await reasonOf(mine), await reasonOf(theirs)]).toEqual(['OK', 'OK']);
    expect((await endPrevious(connectionId, theirs)).isOk()).toBe(true);
    expect([await reasonOf(mine), await reasonOf(theirs)]).toEqual(['UNKNOWN_KEY', 'OK']);
  });

  it('revokes for good: no key opens, nothing changes any more, and it is still shown', async () => {
    const { connectionId, key } = await created();
    const rotated = (await rotate(connectionId, key)).unwrap();
    const revoke = new RevokeMonitoringConnection(deps);
    expect([(await revoke.execute({ actor: admin, connectionId })).isOk(), (await revoke.execute({ actor: admin, connectionId })).isOk()]).toEqual([true, true]);
    expect([await reasonOf(key), await reasonOf(rotated.key)]).toEqual(['UNKNOWN_KEY', 'KEY_REVOKED']);
    for (const refused of [
      await new ChangeMonitoringConnection(deps).execute({ actor: admin, connectionId, name: 'x' }),
      await rotate(connectionId, rotated.key),
      await endPrevious(connectionId, rotated.key),
    ]) {
      expect(refused.unwrapErr()).toBeInstanceOf(MonitoringConnectionRevokedError);
    }
    expect((await read(publisher, connectionId)).unwrap().revokedAt).toEqual(clock.now());
    expect(store.outbox.filter((event) => event.type === 'bulletins.monitoring-connection-revoked')).toHaveLength(1);
  });

  it('answers that a connection does not exist for an unknown id, and for one of another organization', async () => {
    const { connectionId } = await created();
    const outsider = agent({ tenantAdmin: true, tenantId: OTHER_TENANT_ID });
    const revoke = new RevokeMonitoringConnection(deps);
    expect((await revoke.execute({ actor: admin, connectionId: 'not-an-id' })).unwrapErr()).toBeInstanceOf(MonitoringConnectionNotFoundError);
    expect((await read(publisher, UNKNOWN)).unwrapErr()).toBeInstanceOf(MonitoringConnectionNotFoundError);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await revoke.execute({ actor: outsider, connectionId })).unwrapErr()).toBeInstanceOf(MonitoringConnectionNotFoundError);
      expect((await list(outsider)).unwrap()).toEqual([]);
    });
  });

  it('keeps twenty in use at most; a revoked one leaves its place', async () => {
    const first = await created();
    for (let i = 1; i < 20; i += 1) await created();
    expect((await create()).unwrapErr()).toBeInstanceOf(MonitoringConnectionLimitReachedError);
    await new RevokeMonitoringConnection(deps).execute({ actor: admin, connectionId: first.connectionId });
    expect((await create()).isOk()).toBe(true);
  });

  describe('at the door', () => {
    it.each([
      ['nothing like a key', 'hello', 'MALFORMED_TOKEN'],
      ['a key nobody made', `tsm_${'f'.repeat(16)}_${'x'.repeat(43)}`, 'UNKNOWN_KEY'],
    ])('refuses %s', async (_, presented, reason) => {
      await created();
      expect(await reasonOf(presented)).toBe(reason);
    });

    it('refuses the right prefix with another secret', async () => {
      const { key } = await created();
      expect(await reasonOf(`${key.slice(0, 21)}${'A'.repeat(43)}`)).toBe('BAD_SIGNATURE');
    });
  });
});
