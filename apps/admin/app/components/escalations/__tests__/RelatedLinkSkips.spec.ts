// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EscalationRelatedLinkSkip } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import RelatedLinkSkips from '../RelatedLinkSkips.vue';

let calls: string[];
beforeEach(() => {
  calls = [];
  const api = vi.fn((url: string) => {
    calls.push(url);
    return Promise.resolve({ items: [{ id: 'tk2', number: 'IBU-2' }, { id: 'tk3', number: 'IBU-3' }] });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = (skips: { ticketId: string; reason: string }[]) =>
  mount(RelatedLinkSkips, {
    props: { originTicketId: 'tk1', skips: skips as EscalationRelatedLinkSkip[] }, // a reason the panel does not know yet arrives as well (the API only grows)
    attachTo: document.body,
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
  });

// ADR-0076 §2: the related tickets that were not linked when the ticket was escalated are shown to the help desk, each with its reason.
describe('the related tickets an escalation could not link', () => {
  it('says how many were left out, and names each one with a link and its reason', async () => {
    const wrapper = make([{ ticketId: 'tk2', reason: 'SOLVED' }, { ticketId: 'tk3', reason: 'ESCALATION_LIMIT_REACHED' }]);
    await flushPromises();
    expect(calls).toEqual(['/api/tickets/tk1/related-tickets']);
    expect(wrapper.get('[data-part="related-skips-title"]').text()).toBe(es.escalations.relatedSkips.title.split(' | ')[1]!.replace('{count}', '2'));
    const rows = wrapper.findAll('[data-skipped-ticket]');
    expect(rows.map((row) => row.get('a').attributes('href'))).toEqual(['/inbox/tk2', '/inbox/tk3']);
    expect(rows[0]?.text()).toContain('IBU-2');
    expect(rows[0]?.text()).toContain(es.escalations.relatedSkips.reason.SOLVED);
    expect(rows[1]?.text()).toContain(es.escalations.relatedSkips.reason.ESCALATION_LIMIT_REACHED);
    wrapper.unmount();
  });

  it('names a ticket it cannot find among the related ones without its id, and a reason it does not know in general words', async () => {
    const wrapper = make([{ ticketId: 'gone', reason: 'SOMETHING_NEW' }]);
    await flushPromises();
    const row = wrapper.get('[data-skipped-ticket="gone"]');
    expect(row.text()).toContain(es.escalations.relatedSkips.unknownTicket);
    expect(row.text()).not.toContain('gone');
    expect(row.text()).toContain(es.escalations.relatedSkips.reason.unknown);
    expect(wrapper.get('[data-part="related-skips-title"]').text()).toBe(es.escalations.relatedSkips.title.split(' | ')[0]!.replace('{count}', '1'));
    wrapper.unmount();
  });
});
