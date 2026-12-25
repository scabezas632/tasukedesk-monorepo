// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { TicketArticleReading } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { formatRecentDateTime } from '../../../utils/format';
import TicketArticleReadings from '../TicketArticleReadings.vue';

/** ADR-0170 §4: what the customer read before they opened the ticket, for the agent who is about to answer them. */
const NOW = Date.parse('2026-12-24T12:30:00.000Z');
const READ_AT = '2026-12-24T12:00:00.000Z';
const copy = es.tickets.detail.articleReadings;
const reading = (articleId: string, title: string, overrides: Partial<TicketArticleReading> = {}): TicketArticleReading => ({ articleId, title, place: 'REQUEST', readAt: READ_AT, resolved: null, published: true, ...overrides });

afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountSection = (items: readonly TicketArticleReading[]) => mount(TicketArticleReadings, { props: { items, now: NOW }, attachTo: document.body, global: { stubs: { NuxtLink } } });
type Section = ReturnType<typeof mountSection>;
const rows = (wrapper: Section) => wrapper.findAll('[data-part="article-reading"]');
const toggle = (wrapper: Section) => wrapper.get('h3 button');
const list = (wrapper: Section) => wrapper.get('ul');
const line = (wrapper: Section) => toggle(wrapper).text().replace(/\s+/g, ' ');
const count = (text: string, n: number): string => (text.split('|')[n === 1 ? 0 : 1] ?? '').trim().replace('{count}', String(n));

describe('TicketArticleReadings', () => {
  it('shows nothing while the customer read nothing', () => {
    const wrapper = mountSection([]);
    expect(wrapper.find('[data-part="ticket-article-readings"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is one closed line that says how many they read, and opens and closes from it', async () => {
    const wrapper = mountSection([reading('a1', 'Cambiar la clave')]);
    expect(line(wrapper)).toBe(count(copy.summary, 1));
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
    expect(toggle(wrapper).attributes('aria-controls')).toBe(list(wrapper).attributes('id'));
    expect(list(wrapper).isVisible()).toBe(false);
    await toggle(wrapper).trigger('click');
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true');
    expect(list(wrapper).isVisible()).toBe(true);
    await toggle(wrapper).trigger('click');
    expect(list(wrapper).isVisible()).toBe(false);
    wrapper.unmount();
  });

  it.each([1, 2])('warns in the closed line when %i did not solve their request, wherever it was read', (unsolved) => {
    const items = [reading('a1', 'Uno', { resolved: false }), reading('a2', 'Dos', { resolved: unsolved === 2 ? false : true, place: 'ACADEMY' }), reading('a3', 'Tres')];
    const wrapper = mountSection(items);
    expect(line(wrapper)).toBe(`${count(copy.summary, 3)} ${count(copy.unsolved, unsolved)}`);
    wrapper.unmount();
  });

  it('starts closed again for the readings of another ticket', async () => {
    const wrapper = mountSection([reading('a1', 'Uno')]);
    await toggle(wrapper).trigger('click');
    await wrapper.setProps({ items: [reading('a2', 'Dos')] });
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false');
    wrapper.unmount();
  });

  it.each([
    ['REQUEST', copy.answer],
    ['ACADEMY', copy.academy],
  ] as const)('marks each answer in words for one read in %s, with when at the end of its row', (place, words) => {
    const wrapper = mountSection([false, true, null].map((resolved, index) => reading(`a${index}`, 'Cambiar la clave', { place, resolved })));
    expect(rows(wrapper).map((row) => row.get('[data-part="article-reading-answer"]').text())).toEqual([words.no, words.yes, words.none]);
    expect(rows(wrapper).map((row) => row.get('[data-part="article-reading-when"]').text())).toEqual(Array(3).fill(formatRecentDateTime(READ_AT, NOW, 'es')));
    wrapper.unmount();
  });

  it('opens an article in another tab, so the reply being written stays, and says so', () => {
    const wrapper = mountSection([reading('a1', 'Cambiar la clave')]);
    const link = wrapper.get('[data-part="article-reading"] a');
    expect(link.attributes()).toMatchObject({ href: '/dojo/articles/a1', target: '_blank', rel: 'noopener noreferrer' });
    expect(link.text()).toBe(`Cambiar la clave ${copy.opensInNewTab}`);
    wrapper.unmount();
  });

  it('has no link to an article that is not published any more, and says so with its answer', () => {
    const wrapper = mountSection([reading('a1', 'Cambiar la clave', { published: false })]);
    const [row] = rows(wrapper);
    expect(row?.find('a').exists()).toBe(false);
    expect(row?.text()).toContain('Cambiar la clave');
    expect(row?.get('[data-part="article-reading-answer"]').text()).toBe(copy.unpublished.replace('{answer}', copy.answer.none));
    wrapper.unmount();
  });
});
