// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import DependencyOriginNotice from '../DependencyOriginNotice.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const origin = { number: 'IBU-1042', productId: 'p', productName: 'Portal de obras', interlocutor: { agentId: 'a1', displayName: 'Ada Agent' }, ticket: null };
const notice = (value: typeof origin | (Omit<typeof origin, 'ticket'> & { ticket: { ticketId: string; subject: string; statusId: string; statusCategory: 'OPEN'; discarded: boolean } })) =>
  mount(DependencyOriginNotice, { props: { origin: value }, global: { stubs: { NuxtLink } } });

/** ADR-0110 §2, §4: the dependent ticket says where it came from and who answers for it. */
describe('where an internal request came from', () => {
  it('names the origin ticket, its product and its interlocutor', () => {
    const wrapper = notice(origin);
    expect(wrapper.get('[data-part="dependency-origin"]').text()).toContain('Solicitud interna desde IBU-1042 · Portal de obras · Responde: Ada Agent');
    expect(wrapper.find('[data-part="dependency-origin-link"]').exists()).toBe(false);
  });

  it('links the number to the origin ticket for who also reads it', () => {
    const wrapper = notice({ ...origin, ticket: { ticketId: 'tk1', subject: 'No entra', statusId: 's', statusCategory: 'OPEN', discarded: false } });
    expect(wrapper.get('[data-part="dependency-origin-link"]').attributes('href')).toBe('/inbox/tk1');
    expect(wrapper.get('[data-part="dependency-origin-link"]').text()).toBe('IBU-1042');
  });
});
