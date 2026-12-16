// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { formatDate } from '../../../utils/format';
import DependencyOriginNotice from '../DependencyOriginNotice.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const origin = { number: 'IBU-1042', productId: 'p', productName: 'Portal de obras', interlocutor: { agentId: 'a1', displayName: 'Ada Agent' }, ended: null, ticket: null };
type Shown = Omit<typeof origin, 'ended' | 'ticket'> & {
  ended: { state: 'SOLVED' | 'CLOSED' | 'DISCARDED'; at: string } | null;
  ticket: { ticketId: string; subject: string; statusId: string; statusCategory: 'OPEN'; discarded: boolean } | null;
};
const notice = (value: Shown) =>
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

// ADR-0154 §2: the header says when the origin ticket ended, to everyone who reads the request, and says nothing while it has not.
describe('the origin ticket of an internal request ended', () => {
  const at = '2026-12-10T15:30:00.000Z';
  const ended = (state: 'SOLVED' | 'CLOSED' | 'DISCARDED') => ({ ...origin, ended: { state, at } });

  it.each([
    ['SOLVED', 'Ticket de origen resuelto el'],
    ['CLOSED', 'Ticket de origen cerrado el'],
    ['DISCARDED', 'Ticket de origen descartado el'],
  ] as const)('says «%s» with its date, beside where the request came from', (state, words) => {
    const wrapper = notice(ended(state));
    expect(wrapper.get('[data-part="dependency-origin-ended"]').text()).toBe(`${words} ${formatDate(at, 'es')}`);
    expect(wrapper.get('[data-part="dependency-origin"]').text()).toContain('Solicitud interna desde IBU-1042 · Portal de obras · Responde: Ada Agent');
  });

  it('says nothing while the origin ticket has not ended', () => {
    expect(notice(origin).find('[data-part="dependency-origin-ended"]').exists()).toBe(false);
  });
});
