import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { firedAgain, firstFired, isSilenced, MAX_ALERT_SERVICES } from '../monitoring-alert.js';
import type { Firing } from '../monitoring-alert.js';

const [CONNECTION, BULLETIN] = ['019a0000-0000-7000-8000-0000000000a1', '019a0000-0000-7000-8000-0000000000b1'];
const clock = new FakeClock();
const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: CONNECTION } });
const START = clock.now();
const after = (hours: number) => new Date(START.getTime() + hours * 3_600_000);
const firing = (over: Partial<Firing> = {}): Firing => ({ connectionId: CONNECTION, alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, services: ['auth-api'], at: START, ...over });
const first = (over?: Partial<Firing>) => firstFired(firing(over), BULLETIN, ctx());

describe('an alert of the monitoring (ADR-0173 §6)', () => {
  it('is of one incident from the first time it fires, and active', () => {
    const { alert, services } = firing();
    expect(first()).toEqual({ id: expect.any(String), connectionId: CONNECTION, alert, bulletinId: BULLETIN, services, firstFiredAt: START, lastFiredAt: START, times: 1, recoveredAt: null });
  });

  it('counts each time it is repeated, also after it recovered, and adds the services it names', () => {
    const recovered = { ...first(), recoveredAt: after(1) };
    const again = firedAgain(recovered, firing({ services: ['Auth-API', 'sessions', 'Sessions'], at: after(2) }));
    expect(again).toEqual({ ...recovered, services: ['auth-api', 'sessions'], lastFiredAt: after(2), times: 2, recoveredAt: null });
  });

  it('keeps the first services of one that names them without end', () => {
    const many = Array.from({ length: MAX_ALERT_SERVICES + 50 }, (_, i) => `service-${i}`);
    expect(first({ services: many }).services).toEqual(many.slice(0, MAX_ALERT_SERVICES));
    expect(firedAgain(first(), firing({ services: many })).services).toEqual(['auth-api', ...many.slice(0, MAX_ALERT_SERVICES - 1)]);
  });

  // «No crean otro hasta que se recuperen y vuelvan a fallar, o hasta pasar 24 horas sin repetirse.»
  it('stays silent until it recovers, or until a day goes by without repeating itself', () => {
    const alert = first();
    expect([after(0), after(23.9), after(24)].map((at) => isSilenced(alert, at))).toEqual([true, true, false]);
    expect([after(24), after(46.9), after(47)].map((at) => isSilenced(firedAgain(alert, firing({ at: after(23) })), at))).toEqual([true, true, false]);
    expect(isSilenced({ ...alert, recoveredAt: after(1) }, after(2))).toBe(false);
  });
});
