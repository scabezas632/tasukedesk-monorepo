import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { ZENDESK_IMPORT_CONNECTED, ZENDESK_IMPORT_DISCONNECTED, ZendeskImportConnection } from '../../../domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionInput } from '../../../domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../../../domain/zendesk-import-connection.repository.js';

export interface ZendeskImportConnectionRepositoryWorld {
  readonly repository: ZendeskImportConnectionRepository;
  reset(): Promise<void>;
  /** The events written with the connections, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const TOKEN = 'v1.sealed-token' as SealedSecret;

/** The suite both the in-memory and the Mongo connection repository must pass (ADR-0079 §2). */
export function zendeskImportConnectionRepositoryContract(make: () => Promise<ZendeskImportConnectionRepositoryWorld>): void {
  let world: ZendeskImportConnectionRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } }));
  const input = (overrides: Partial<ZendeskImportConnectionInput> = {}): ZendeskImportConnectionInput => ({
    subdomain: 'acme',
    email: 'admin@acme.example.com',
    token: TOKEN,
    requestsPerMinute: 400,
    testedAt: new Date('2026-10-23T11:59:00.000Z'),
    ...overrides,
  });
  const connected = (overrides: Partial<ZendeskImportConnectionInput> = {}): ZendeskImportConnection => expectOk(ZendeskImportConnection.connect(input(overrides), ctx()));
  const reload = async (): Promise<ZendeskImportConnection> => (await world.repository.find()).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None while the organization never connected', async () => {
    expect((await world.repository.find()).isNone()).toBe(true);
  });

  it('stores a connection with its sealed token and event, and reads it back whole', async () => {
    const connection = connected();
    const expected = { ...connection.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(connection));

    expect((await reload()).toSnapshot()).toEqual(expected);
    expect(await world.events()).toEqual([{ type: ZENDESK_IMPORT_CONNECTED, payload: { connectionId: connection.id, subdomain: 'acme' } }]);
  });

  it('keeps a later test and a disconnection, which forgets every credential', async () => {
    expectOk(await world.repository.save(connected()));
    const tested = await reload();
    const at = new Date('2026-10-24T00:00:00.000Z');
    tested.recordTest('NOT_ADMIN', at);
    expectOk(await world.repository.save(tested));
    expect((await reload()).toSnapshot().lastTest).toEqual({ at, outcome: 'NOT_ADMIN' });

    const disconnected = await reload();
    disconnected.disconnect(ctx());
    expectOk(await world.repository.save(disconnected));

    const stored = (await reload()).toSnapshot();
    expect(stored).toMatchObject({ subdomain: null, email: null, token: null, connectedAt: null, connectedBy: null, lastTest: null, version: 3 });
    expect((await world.events()).map((event) => event.type)).toEqual([ZENDESK_IMPORT_CONNECTED, ZENDESK_IMPORT_DISCONNECTED]);
  });

  it('refuses a stale write with ConcurrencyError and writes nothing', async () => {
    expectOk(await world.repository.save(connected()));
    const first = await reload();
    const second = await reload();
    first.recordTest('UNAVAILABLE', clock.now());
    expectOk(await world.repository.save(first));

    second.disconnect(ctx());
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await reload()).isConnected).toBe(true);
    expect(await world.events()).toHaveLength(1);
  });

  it('refuses a second connection of the same organization and writes nothing', async () => {
    expectOk(await world.repository.save(connected()));

    expectErr(await world.repository.save(connected({ subdomain: 'globex' })), ConcurrencyError);
    expect((await reload()).toSnapshot().subdomain).toBe('acme');
    expect(await world.events()).toHaveLength(1);
  });

  it('keeps each organization to its own connection (ADR-0030)', async () => {
    expectOk(await world.repository.save(connected()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.find()).isNone()).toBe(true);
      expectOk(await world.repository.save(connected({ subdomain: 'globex' })));
      expect((await reload()).toSnapshot().subdomain).toBe('globex');
    });
    expect((await reload()).toSnapshot().subdomain).toBe('acme');
  });
}
