import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { MonitoredServiceReader } from '../../../application/ports/monitored-service.reader.js';
import { MonitoredService } from '../../../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../../../domain/monitored-service.repository.js';

export interface MonitoredServiceStoreHarness {
  readonly store: MonitoredServiceRepository & MonitoredServiceReader;
  reset(): Promise<void>;
  /** The types of the events written, in order. */
  events(): Promise<string[]>;
}

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const [SIGN_IN, BILLING] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const [NEW_RELIC, GRAFANA] = ['019a0000-0000-7000-8000-0000000000b1', '019a0000-0000-7000-8000-0000000000b2'];
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const clock = new FakeClock();
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });
const any = () => true;
const aService = (name: string, componentIds: readonly string[] = [SIGN_IN]) => MonitoredService.add({ name, componentIds }, any, ctx()).unwrap();

export function monitoredServiceStoreContract(make: () => Promise<MonitoredServiceStoreHarness>): void {
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h;
  };
  /** Saves it and answers it as it is stored. */
  const saved = async ({ store }: MonitoredServiceStoreHarness, service: MonitoredService) => {
    expect((await store.save(service)).isOk()).toBe(true);
    return (await store.findById(service.id)).unwrap();
  };
  const namesOf = async ({ store }: MonitoredServiceStoreHarness) => (await store.list()).map((row) => row.name);

  it('keeps a service with its event, and every change of its components', async () => {
    const h = await fresh();
    const service = aService('auth-api');
    const read = await saved(h, service);
    expect(read.toSnapshot()).toEqual({ ...service.toSnapshot(), version: 1 });
    read.assign([BILLING, SIGN_IN], any, ctx()).unwrap();
    expect((await saved(h, read)).toSnapshot()).toEqual({ ...service.toSnapshot(), componentIds: [BILLING, SIGN_IN], version: 2 });
    expect(await h.events()).toEqual(['bulletins.monitored-service-added', 'bulletins.monitored-service-assigned']);
    expect((await h.store.findById(UNKNOWN)).isNone()).toBe(true);
  });

  it('finds them by name in any case, and counts them', async () => {
    const h = await fresh();
    for (const name of ['auth-api', 'Invoices-API', 'payments-api']) await saved(h, aService(name));
    const found = await h.store.findByNames(['AUTH-API', 'invoices-api', 'unknown']);
    expect(found.map((service) => service.toSnapshot().name).sort()).toEqual(['Invoices-API', 'auth-api']);
    expect([await h.store.findByNames([]), await h.store.count()]).toEqual([[], 3]);
  });

  it('refuses a stale write, and a second service with the same name', async () => {
    const h = await fresh();
    const service = aService('auth-api');
    const [one, other] = [await saved(h, service), (await h.store.findById(service.id)).unwrap()];
    one.assign([BILLING], any, ctx()).unwrap();
    other.assign([], any, ctx()).unwrap();
    await saved(h, one);
    expect((await h.store.save(other)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await h.store.save(aService('Auth-API'))).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect([await namesOf(h), (await h.events()).length]).toEqual([['auth-api'], 2]);
  });

  it('deletes one that was removed, with its event, and not a stale one', async () => {
    const h = await fresh();
    const service = aService('auth-api');
    const [one, stale] = [await saved(h, service), (await h.store.findById(service.id)).unwrap()];
    one.assign([], any, ctx()).unwrap();
    const current = await saved(h, one);
    stale.remove(ctx());
    expect((await h.store.save(stale)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect(await h.store.count()).toBe(1);
    current.remove(ctx());
    expect((await h.store.save(current)).isOk()).toBe(true);
    expect([await h.store.count(), (await h.events()).at(-1)]).toEqual([0, 'bulletins.monitored-service-removed']);
  });

  it('keeps one that an alert brought, without an event, unless its name is there already', async () => {
    const h = await fresh();
    const known = await saved(h, aService('auth-api', [BILLING]));
    const [again, arrived] = [MonitoredService.arrived('AUTH-API', ctx()), MonitoredService.arrived('ibuilder-api', ctx())];
    for (const service of [again, arrived, arrived]) await h.store.keepArrived(service);
    expect((await h.store.list()).map((row) => [row.id, row.name, row.componentIds])).toEqual([[known.id, 'auth-api', [BILLING]], [arrived.id, 'ibuilder-api', []]]);
    expect(await h.events()).toHaveLength(1);
    const stored = (await h.store.findById(arrived.id)).unwrap(); // and it can be assigned as any other
    stored.assign([SIGN_IN], any, ctx()).unwrap();
    expect((await saved(h, stored)).toSnapshot()).toMatchObject({ version: 2, componentIds: [SIGN_IN] });
  });

  it('says the last alert that named each one: never an earlier one, and changing the service leaves it', async () => {
    const h = await fresh();
    const [signIn] = [await saved(h, aService('auth-api')), await saved(h, aService('payments-api'))];
    const first = clock.now();
    clock.advance({ minutes: 1 });
    const last = clock.now();
    await h.store.recordAlert(['AUTH-API', 'unknown'], { at: last, connectionId: NEW_RELIC });
    await h.store.recordAlert(['auth-api'], { at: first, connectionId: GRAFANA }); // two at once, written out of their order
    signIn.assign([BILLING], any, ctx()).unwrap(); // the version it was read with is still good: an alert is nobody's change
    await saved(h, signIn);
    expect((await h.store.list()).map((row) => [row.name, row.lastAlert])).toEqual([['auth-api', { at: last, connectionId: NEW_RELIC }], ['payments-api', null]]);
  });

  it('lists them by name, whatever their case', async () => {
    const h = await fresh();
    for (const name of ['payments-api', 'Billing', 'auth-api']) await saved(h, aService(name));
    expect(await namesOf(h)).toEqual(['auth-api', 'Billing', 'payments-api']);
  });

  it('shows and changes nothing of them for another organization, which may have the same names', async () => {
    const h = await fresh();
    const service = await saved(h, aService('auth-api'));
    await inTenant(OTHER_TENANT_ID, async () => {
      const { store } = h;
      expect([await store.list(), await store.count(), await store.findByNames(['auth-api']), (await store.findById(service.id)).isNone()]).toEqual([[], 0, [], true]);
      await store.recordAlert(['auth-api'], { at: clock.now(), connectionId: NEW_RELIC });
      await store.keepArrived(MonitoredService.arrived('auth-api', ctx()));
      expect(await store.count()).toBe(1);
    });
    expect(await h.store.list()).toEqual([{ id: service.id, name: 'auth-api', componentIds: [SIGN_IN], lastAlert: null }]);
  });
}
