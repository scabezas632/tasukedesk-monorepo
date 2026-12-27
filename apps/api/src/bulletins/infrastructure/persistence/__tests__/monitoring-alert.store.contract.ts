import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { MonitoringAlerts } from '../../../application/ports/monitoring-alerts.js';
import { firedAgain, firstFired } from '../../../domain/monitoring-alert.js';
import type { Firing } from '../../../domain/monitoring-alert.js';

export interface MonitoringAlertStoreHarness {
  readonly alerts: MonitoringAlerts;
  reset(): Promise<void>;
}

const [ONE, OTHER, INCIDENT, ANOTHER, THIRD] = ['a1', 'a2', 'b1', 'b2', 'b3'].map((end) => `019a0000-0000-7000-8000-0000000000${end}`) as [string, string, string, string, string];
const [HASH, SECOND_HASH] = ['a1'.repeat(32), 'b2'.repeat(32)];
const clock = new FakeClock();
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: ONE } });
const firing = (over: Partial<Firing> = {}): Firing => ({ connectionId: ONE, alert: { hash: HASH, shown: 'issue-1' }, services: ['auth-api'], at: clock.now(), ...over });

export function monitoringAlertStoreContract(make: () => Promise<MonitoringAlertStoreHarness>): void {
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h.alerts;
  };

  it('reads back an alert as it was last kept, by its connection and its identifier', async () => {
    const alerts = await fresh();
    const alert = firstFired(firing(), INCIDENT, ctx());
    await alerts.keep(alert);
    expect((await alerts.latest(ONE, HASH)).unwrap()).toEqual(alert);
    clock.advance({ minutes: 5 });
    const recovered = { ...firedAgain(alert, firing({ services: ['sessions'] })), recoveredAt: clock.now() };
    await alerts.keep(recovered);
    expect([(await alerts.latest(ONE, HASH)).unwrap(), await alerts.of(INCIDENT, 10)]).toEqual([recovered, [recovered]]);
    for (const [connectionId, hash] of [[OTHER, HASH], [ONE, SECOND_HASH]] as const) expect((await alerts.latest(connectionId, hash)).isNone()).toBe(true);
  });

  it('answers the last alert of an identifier that was of several incidents, one after the other', async () => {
    const alerts = await fresh();
    const [before, now] = [firstFired(firing(), INCIDENT, ctx()), firstFired(firing(), ANOTHER, ctx())];
    for (const alert of [now, before]) await alerts.keep(alert);
    expect((await alerts.latest(ONE, HASH)).unwrap()).toEqual(now);
  });

  it('answers those of one incident, the newest first', async () => {
    const alerts = await fresh();
    const [first, second, third] = ['c1', 'c2', 'c3'].map((byte) => firstFired(firing({ alert: { hash: byte.repeat(32), shown: byte } }), INCIDENT, ctx()));
    for (const alert of [second, third, first, firstFired(firing(), ANOTHER, ctx())]) await alerts.keep(alert as NonNullable<typeof alert>);
    expect([await alerts.of(INCIDENT, 10), await alerts.of(INCIDENT, 2)]).toEqual([[third, second, first], [third, second]]);
  });

  it('answers the services that the active ones of an incident name, each once and since the first of those, the oldest first', async () => {
    const alerts = await fresh();
    const at = clock.now();
    const alert = (hash: string, services: readonly string[], incident = INCIDENT) => firstFired(firing({ alert: { hash: hash.repeat(32), shown: hash }, services }), incident, ctx());
    await alerts.keep({ ...alert('c1', ['recovered-api', 'auth-api']), recoveredAt: clock.now() });
    const first = alert('c2', ['sessions', 'Auth-API']);
    clock.advance({ minutes: 5 });
    for (const other of [alert('c3', ['auth-api', 'billing-api']), first, alert('c4', ['another-api'], ANOTHER)]) await alerts.keep(other);
    expect(await alerts.activeServices(INCIDENT)).toEqual([{ name: 'Auth-API', since: at }, { name: 'sessions', since: at }, { name: 'billing-api', since: clock.now() }]);
    expect(await alerts.activeServices(ONE)).toEqual([]);
  });

  it('moves those of some incidents to another, each as it was', async () => {
    const alerts = await fresh();
    const alert = (hash: string, incident: string) => firstFired(firing({ alert: { hash: hash.repeat(32), shown: hash }, services: [`${hash}-api`] }), incident, ctx());
    const [mine, moved, recovered, apart] = [alert('c1', INCIDENT), alert('c2', ANOTHER), { ...alert('c3', THIRD), recoveredAt: clock.now() }, alert('c4', ONE)];
    for (const one of [mine, moved, recovered, apart]) await alerts.keep(one);
    await alerts.move([ANOTHER, THIRD], INCIDENT);
    expect(await alerts.of(INCIDENT, 10)).toEqual([{ ...recovered, bulletinId: INCIDENT }, { ...moved, bulletinId: INCIDENT }, mine]);
    expect([await alerts.of(ANOTHER, 10), await alerts.of(THIRD, 10), await alerts.of(ONE, 10)]).toEqual([[], [], [apart]]);
    expect((await alerts.latest(ONE, 'c2'.repeat(32))).unwrap().bulletinId).toBe(INCIDENT);
    expect((await alerts.activeServices(INCIDENT)).map(({ name }) => name)).toEqual(['c1-api', 'c2-api']);
  });

  it('shows nothing of them to another organization, which moves none', async () => {
    const alerts = await fresh();
    await alerts.keep(firstFired(firing(), INCIDENT, ctx()));
    await inTenant(OTHER_TENANT_ID, async () => {
      await alerts.move([INCIDENT], ANOTHER);
      expect([(await alerts.latest(ONE, HASH)).isNone(), await alerts.of(INCIDENT, 10), await alerts.activeServices(INCIDENT)]).toEqual([true, [], []]);
    });
    expect((await alerts.of(INCIDENT, 10)).length).toBe(1);
  });
}
