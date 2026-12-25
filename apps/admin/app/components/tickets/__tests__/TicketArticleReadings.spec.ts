// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketArticleReading, TicketArticleReadingList } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { formatRecentDateTime } from '../../../utils/format';
import TicketArticleReadings from '../TicketArticleReadings.vue';

/** ADR-0170 §4: what the customer read before they opened the ticket, for the agent who is about to answer them. */
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const OTHER = '00000000-0000-7000-8000-0000000000c2';
const NOW = Date.parse('2026-12-24T12:30:00.000Z');
const READ_AT = '2026-12-24T12:00:00.000Z';
const copy = es.tickets.detail.articleReadings;
const reading = (articleId: string, title: string, overrides: Partial<TicketArticleReading> = {}): TicketArticleReading => ({ articleId, title, place: 'REQUEST', readAt: READ_AT, resolved: null, published: true, ...overrides });

let api: ReturnType<typeof vi.fn>;
let answers: Record<string, () => Promise<TicketArticleReadingList>>;
beforeEach(() => {
  answers = {};
  api = vi.fn((url: string) => answers[url]?.() ?? Promise.reject(new Error(`unexpected ${url}`)));
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const address = (ticketId: string): string => `/api/knowledge/tickets/${ticketId}/readings`;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountSection = (ticketId = TICKET) => mount(TicketArticleReadings, { props: { ticketId, now: NOW }, attachTo: document.body, global: { stubs: { NuxtLink } } });
const rows = (wrapper: ReturnType<typeof mountSection>) => wrapper.findAll('[data-part="article-reading"]');

describe('TicketArticleReadings', () => {
  it('lists what the customer read, with when and whether it solved their request', async () => {
    answers[address(TICKET)] = () => Promise.resolve({ items: [reading('a1', 'Cambiar la clave', { resolved: false }), reading('a2', 'Invitar a alguien'), reading('a3', 'Actualizar', { resolved: true })] });
    const wrapper = mountSection();
    await flushPromises();
    const section = wrapper.get('[data-part="ticket-article-readings"]');
    expect(document.getElementById(section.attributes('aria-labelledby') ?? '')?.textContent?.trim()).toBe(copy.title);
    const when = formatRecentDateTime(READ_AT, NOW, 'es');
    expect(rows(wrapper).map((row) => row.get('[data-part="article-reading-answer"]').text())).toEqual([`${when} · ${copy.answer.no}`, `${when} · ${copy.answer.none}`, `${when} · ${copy.answer.yes}`]);
    wrapper.unmount();
  });

  it('says which ones they read in the academy, where the question was another one', async () => {
    const answers_ = [true, false, null];
    answers[address(TICKET)] = () => Promise.resolve({ items: answers_.map((resolved, index) => reading(`a${index}`, 'Cambiar la clave', { place: 'ACADEMY', resolved })) });
    const wrapper = mountSection();
    await flushPromises();
    const when = formatRecentDateTime(READ_AT, NOW, 'es');
    expect(rows(wrapper).map((row) => row.get('[data-part="article-reading-answer"]').text())).toEqual([copy.academy.yes, copy.academy.no, copy.academy.none].map((answer) => `${when} · ${answer}`));
    wrapper.unmount();
  });

  it('opens an article in another tab, so the reply being written stays, and says so', async () => {
    answers[address(TICKET)] = () => Promise.resolve({ items: [reading('a1', 'Cambiar la clave')] });
    const wrapper = mountSection();
    await flushPromises();
    const link = wrapper.get('[data-part="article-reading"] a');
    expect(link.attributes()).toMatchObject({ href: '/dojo/articles/a1', target: '_blank', rel: 'noopener noreferrer' });
    expect(link.text()).toBe(`Cambiar la clave ${copy.opensInNewTab}`);
    wrapper.unmount();
  });

  it('has no link to an article that is not published any more: it would lead nowhere', async () => {
    answers[address(TICKET)] = () => Promise.resolve({ items: [reading('a1', 'Cambiar la clave', { published: false })] });
    const wrapper = mountSection();
    await flushPromises();
    const [row] = rows(wrapper);
    expect(row?.find('a').exists()).toBe(false);
    expect(row?.text()).toContain('Cambiar la clave');
    expect(row?.text()).toContain(copy.unpublished);
    wrapper.unmount();
  });

  it.each<[string, () => Promise<TicketArticleReadingList>]>([
    ['the customer read nothing', () => Promise.resolve({ items: [] })],
    ['they cannot be read', () => Promise.reject(new Error('offline'))],
  ])('shows nothing while %s', async (_, answer) => {
    answers[address(TICKET)] = answer;
    const wrapper = mountSection();
    await flushPromises();
    expect(wrapper.find('[data-part="ticket-article-readings"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('never shows those of the ticket the agent left, even when they answer last', async () => {
    let release: (list: TicketArticleReadingList) => void = () => undefined;
    answers[address(TICKET)] = () => new Promise((resolve) => (release = resolve));
    answers[address(OTHER)] = () => Promise.resolve({ items: [reading('a2', 'Invitar a alguien')] });
    const wrapper = mountSection();
    await wrapper.setProps({ ticketId: OTHER });
    await flushPromises();
    release({ items: [reading('a1', 'Cambiar la clave')] });
    await flushPromises();
    expect(rows(wrapper).map((row) => row.get('a').attributes('href'))).toEqual(['/dojo/articles/a2']);
    wrapper.unmount();
  });
});
