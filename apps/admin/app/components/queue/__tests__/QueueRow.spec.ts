// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';
import QueueRow from '../QueueRow.vue';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const row = (props: Record<string, unknown> = {}, cells?: () => ReturnType<typeof h>[]) =>
  mount(QueueRow, {
    props: { number: 'IBU-1042', to: '/inbox/tk1', now: NOW, selected: false, priority: 'URGENT', waitingSince: '2026-10-08T11:48:00.000Z', subject: 'No puedo entrar', excerpt: 'Hola, desde ayer', ...props },
    slots: cells === undefined ? {} : { default: cells },
    global: { stubs: { NuxtLink } },
    attachTo: document.createElement('tbody'),
  });

describe('the shell of a row of a queue', () => {
  it('leads with the priority tape, then the number that opens the row, the subject and the start of the message', () => {
    const wrapper = row();
    const cells = wrapper.findAll('td');
    expect(cells.map((cell) => cell.classes()[0])).toEqual(['row__tape', 'row__summary']);
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk1');
    expect(wrapper.get('[data-part="subject"]').text()).toBe('No puedo entrar');
    expect(wrapper.get('[data-part="excerpt"]').text()).toBe('Hola, desde ayer');
    expect(wrapper.get('[data-part="excerpt"]').classes()).not.toContain('row__excerpt--lead');
  });

  it('lets the start of the message lead when there is no subject', () => {
    const wrapper = row({ subject: null });
    expect(wrapper.find('[data-part="subject"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="excerpt"]').classes()).toContain('row__excerpt--lead');
  });

  it('puts the cells of whoever shows it after the summary', () => {
    const wrapper = row({}, () => [h('td', { class: 'row__extra' }, 'x')]);
    expect(wrapper.findAll('td').map((cell) => cell.classes()[0])).toEqual(['row__tape', 'row__summary', 'row__extra']);
  });

  it('is marked selected for assistive technology and for the wash', () => {
    const wrapper = row({ selected: true });
    expect(wrapper.get('tr').attributes('aria-selected')).toBe('true');
    expect(wrapper.get('tr').classes()).toContain('row--selected');
    expect(row().get('tr').attributes('aria-selected')).toBe('false');
  });

  // ADR-0159 §3: a ticket of the inbox writes its own two lines, and keeps the shell: the tape, the wash and the link that covers the row.
  it('lets whoever shows it write the summary in its place', () => {
    const wrapper = mount(QueueRow, {
      props: { number: 'IBU-1042', to: '/inbox/tk1', now: NOW, selected: false, priority: 'URGENT', waitingSince: '2026-10-08T11:48:00.000Z', subject: 'No puedo entrar' },
      slots: { summary: () => h('span', { 'data-part': 'own' }, 'IBU-1042') },
      global: { stubs: { NuxtLink } },
      attachTo: document.createElement('tbody'),
    });
    expect(wrapper.get('td.row__summary').element.children).toHaveLength(1);
    expect(wrapper.get('td.row__summary [data-part="own"]').text()).toBe('IBU-1042');
    expect(wrapper.find('[data-part="subject"]').exists()).toBe(false);
  });

  it('keeps the text of the summary together and puts what a row adds under it after the text, in the same cell (ADR-0155)', () => {
    const wrapper = mount(QueueRow, {
      props: { number: 'IBU-1042', to: '/inbox/tk1', now: NOW, selected: false, priority: 'URGENT', waitingSince: '2026-10-08T11:48:00.000Z', subject: 'No puedo entrar', excerpt: 'Hola, desde ayer' },
      slots: { 'summary-end': () => h('div', { 'data-part': 'added' }, 'Facturación') },
      global: { stubs: { NuxtLink } },
      attachTo: document.createElement('tbody'),
    });
    const summary = wrapper.get('td.row__summary');
    expect([...summary.element.children].map((child) => child.className || child.getAttribute('data-part'))).toEqual(['row__text', 'added']);
    expect([...summary.get('.row__text').element.children].map((child) => child.getAttribute('data-part'))).toEqual(['number', 'subject', 'excerpt']);
    expect(row().get('td.row__summary').element.children).toHaveLength(1);
  });

  it('leaves the tape cell empty when the priority is not known', () => {
    const wrapper = row({ priority: undefined });
    expect(wrapper.get('td.row__tape').text()).toBe('');
  });
});
