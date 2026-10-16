// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { EscalationSla, TicketSlaDetail } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import SlaPolicy from '../SlaPolicy.vue';

const clock = { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:00:00.000Z', breachedAt: null, metAt: null } as const;
const ticketSla = (policy: Partial<TicketSlaDetail>): TicketSlaDetail => ({ firstResponse: clock, resolution: clock, ...policy });
const levelSla = (policy: Partial<EscalationSla>): EscalationSla => ({ take: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:00:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T18:00:00.000Z' }, ...policy });
const policy = (sla: TicketSlaDetail | EscalationSla | null | undefined) => mount(SlaPolicy, { props: { sla } });

// ADR-0060 §8.6/§8.8: the detail names the policy whose targets the clocks kept, and says so when that policy was deleted since.
describe('the SLA policy of a detail', () => {
  it('names the policy the clocks of a ticket kept', () => {
    const wrapper = policy(ticketSla({ policyId: 'p1', policyName: 'Premium', policyDeleted: false }));
    expect(wrapper.get('[data-part="sla-applied-policy"]').text()).toBe(es.tickets.sla.policy.named.replace('{name}', 'Premium'));
    expect(wrapper.get('[data-part="sla-applied-policy"]').text()).toBe('Política: Premium');
  });

  it('names the policy the level clocks of an escalation kept', () => {
    expect(policy(levelSla({ policyId: 'p1', policyName: 'Premium', policyDeleted: false })).get('[data-part="sla-applied-policy"]').text()).toBe('Política: Premium');
  });

  it('says the policy was deleted, without a name it no longer has', () => {
    const wrapper = policy(ticketSla({ policyId: 'p1', policyName: null, policyDeleted: true }));
    expect(wrapper.get('[data-part="sla-applied-policy"]').text()).toBe(es.tickets.sla.policy.deleted);
    expect(wrapper.get('[data-part="sla-applied-policy"]').attributes('data-deleted')).toBe('true');
  });

  it('shows nothing without an SLA, or when the SLA names no policy (a list row)', () => {
    expect(policy(null).find('[data-part="sla-applied-policy"]').exists()).toBe(false);
    expect(policy(undefined).find('[data-part="sla-applied-policy"]').exists()).toBe(false);
    expect(policy(ticketSla({})).find('[data-part="sla-applied-policy"]').exists()).toBe(false);
  });
});
