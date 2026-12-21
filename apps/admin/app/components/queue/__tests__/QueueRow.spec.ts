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
  it('leads with the priority tape, then the subject and, under it, the number that opens the row', () => {
    const wrapper = row();
    expect(wrapper.findAll('td').map((cell) => cell.classes()[0])).toEqual(['row__tape', 'row__summary']);
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
    expect(wrapper.findAll('.row__summary [data-part]').map((part) => part.attributes('data-part'))).toEqual(['subject', 'number']);
    expect(wrapper.get('[data-part="subject"]').text()).toBe('No puedo entrar');
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('[data-part="number"]').attributes('href')).toBe('/inbox/tk1');
  });

  it('shows the start of the message only in the place of a subject that is not there', () => {
    expect(row().find('[data-part="excerpt"]').exists()).toBe(false);
    const wrapper = row({ subject: null });
    expect(wrapper.find('[data-part="subject"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="excerpt"]').text()).toBe('Hola, desde ayer');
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

  it('puts what a row adds after the number, and whose it is at the end of the same line', () => {
    const wrapper = mount(QueueRow, {
      props: { number: 'IBU-1042', to: '/inbox/tk1', now: NOW, selected: false, priority: 'URGENT', waitingSince: '2026-10-08T11:48:00.000Z', subject: 'No puedo entrar' },
      slots: { 'after-number': () => h('span', { 'data-part': 'more' }, '+2'), about: () => h('span', { 'data-part': 'topic' }, 'Facturación') },
      global: { stubs: { NuxtLink } },
      attachTo: document.createElement('tbody'),
    });
    expect(wrapper.findAll('.ticket__line [data-part]').map((part) => part.attributes('data-part'))).toEqual(['number', 'more', 'topic']);
    expect(row().find('.ticket__about').exists()).toBe(false);
  });

  it('leaves the tape cell empty when the priority is not known', () => {
    const wrapper = row({ priority: undefined });
    expect(wrapper.get('td.row__tape').text()).toBe('');
  });
});
