import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { broughtBy, MonitoredService, serviceKey } from '../monitored-service.js';
import { InvalidMonitoredServiceDataError } from '../monitoring.errors.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const [SIGN_IN, BILLING, GONE] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2', '019a0000-0000-7000-8000-0000000000c3'];
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, bulletinPublisher: true, memberships: [], teamIds: [] };
/** The components of the organization now. */
const known = (componentId: string) => [SIGN_IN, BILLING].includes(componentId);

function world() {
  const clock = new FakeClock();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor });
  const add = (name: string, componentIds: readonly string[] = [SIGN_IN]) => MonitoredService.add({ name, componentIds }, known, ctx());
  /** The service as it reads after being stored: nothing recorded. */
  const stored = (componentIds: readonly string[] = [SIGN_IN]) => MonitoredService.fromSnapshot({ ...add('auth-api').unwrap().toSnapshot(), version: 1, componentIds });
  return { clock, ctx, add, stored };
}

const events = (service: MonitoredService) => service.pullEvents().map((event) => [event.type, event.payload]);

describe('a service of the monitoring (ADR-0173 §7)', () => {
  it('is added with its name as the tool writes it, in one line, and the components it affects', () => {
    const { add, clock } = world();
    const service = add('  auth-api \n', [SIGN_IN, BILLING, SIGN_IN]).unwrap();
    expect(service.toSnapshot()).toEqual({ id: expect.any(String), version: 0, name: 'auth-api', componentIds: [SIGN_IN, BILLING], createdAt: clock.now() });
  });

  it('is the same one whatever the case of its name', () => {
    expect([serviceKey('Auth-API'), serviceKey('auth-api')]).toEqual(['auth-api', 'auth-api']);
    expect(serviceKey('auth_api')).not.toBe(serviceKey('auth-api'));
  });

  it.each([
    ['names', ' \u0007 ', [SIGN_IN]],
    ['componentIds', 'auth-api', [SIGN_IN, GONE]],
    ['componentIds', 'auth-api', []], // whoever adds it knows which one it is: that is what adding it is for
  ] as const)('refuses the %s of «%s» with %j, and names the field only', (field, name, componentIds) => {
    const refused = world().add(name, componentIds).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidMonitoredServiceDataError);
    expect([refused.field, refused.message]).toEqual([field, `Invalid monitored service data: ${field}`]);
  });

  it('brings its components to whoever asks for some names, each with the ones that bring it, as they were asked', () => {
    const { add } = world();
    const table = [add('auth-api', [SIGN_IN, BILLING]), add('payments-api', [BILLING])].map((added) => added.unwrap().toSnapshot());
    expect([...broughtBy(['Payments-API', 'unknown', 'auth-api'], table)]).toEqual([[BILLING, ['Payments-API', 'auth-api']], [SIGN_IN, ['auth-api']]]);
    expect(broughtBy([], table).size).toBe(0);
  });

  it('starts without a component when an alert brings it, and leaves no trace of who did it', () => {
    const { ctx } = world();
    const service = MonitoredService.arrived('auth-api', ctx());
    expect([service.toSnapshot().componentIds, events(service)]).toEqual([[], []]);
  });

  it('is assigned to several components, or to none again', () => {
    const { ctx, stored } = world();
    const service = stored();
    service.assign([BILLING, SIGN_IN, BILLING], known, ctx()).unwrap();
    expect(service.toSnapshot().componentIds).toEqual([BILLING, SIGN_IN]);
    service.assign([], known, ctx()).unwrap();
    expect(service.toSnapshot().componentIds).toEqual([]);
    expect(events(service).map(([type]) => type)).toEqual(['bulletins.monitored-service-assigned', 'bulletins.monitored-service-assigned']);
  });

  it('refuses a component that is not there, one it had too, and changes nothing', () => {
    const { ctx, stored } = world();
    const service = stored([SIGN_IN, GONE]);
    expect(service.assign([BILLING, GONE], known, ctx()).unwrapErr()).toMatchObject({ code: 'INVALID_MONITORED_SERVICE_DATA', field: 'componentIds' });
    expect([service.toSnapshot().componentIds, service.hasChanges]).toEqual([[SIGN_IN, GONE], false]);
  });

  it('adds components to the ones it has, without those that are no longer there', () => {
    const { ctx, stored } = world();
    const service = stored([GONE, SIGN_IN]);
    service.assignMore([BILLING, SIGN_IN], known, ctx()).unwrap();
    expect(service.toSnapshot().componentIds).toEqual([SIGN_IN, BILLING]);
  });

  it('records nothing when it stays as it was', () => {
    const { ctx, stored } = world();
    const service = stored([SIGN_IN, BILLING]);
    service.assign([BILLING, SIGN_IN], known, ctx()).unwrap(); // the same ones in another order
    service.assignMore([SIGN_IN], known, ctx()).unwrap();
    expect([events(service), service.hasChanges]).toEqual([[], false]);
  });

  it('is removed', () => {
    const { ctx, stored } = world();
    const service = stored();
    expect(service.isRemoved).toBe(false);
    service.remove(ctx());
    expect([service.isRemoved, service.hasChanges]).toEqual([true, true]);
  });

  // Golden rule 7: an event says which service, never how it is called.
  it('tells ids only in its events, as their contracts say', () => {
    const { add, ctx, stored } = world();
    const [added, changed, removed] = [add('canary-service', [SIGN_IN]).unwrap(), stored(), stored()];
    changed.assign([BILLING], known, ctx()).unwrap();
    removed.remove(ctx());
    const recorded = [added, changed, removed].flatMap(events);
    expect(recorded).toEqual([
      ['bulletins.monitored-service-added', { monitoredServiceId: added.id, componentIds: [SIGN_IN] }],
      ['bulletins.monitored-service-assigned', { monitoredServiceId: changed.id, componentIds: [BILLING] }],
      ['bulletins.monitored-service-removed', { monitoredServiceId: removed.id }],
    ]);
    for (const [type, payload] of recorded) expect(bulletinsEventSchemas[type as keyof typeof bulletinsEventSchemas].safeParse(payload).success).toBe(true);
  });
});
