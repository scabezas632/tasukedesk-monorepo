// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import type { PropType } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TicketWideDock from '../TicketWideDock.vue';

enableAutoUnmount(afterEach); // it listens to the scroll of the whole window

/** How far the side column is scrolled: happy-dom lays nothing out, so the places are said here, as a widened ticket has them. */
let scrolled = 0;
let still = false;
const rect = (top: number, height: number): DOMRect => ({ left: 1000, top, width: 400, height, right: 1400, bottom: top + height, x: 1000, y: top, toJSON: () => ({}) });
const rectOf = (element: Element): DOMRect => {
  if (element.matches('#side')) return rect(66, 800);
  if (element.matches('header [data-part="seal"]')) return rect(78 - scrolled, 72);
  if (element.matches('header h2')) return rect(166 - scrolled, 50);
  return rect(0, 0);
};

const Ticket = defineComponent({
  props: { category: { type: String as PropType<StatusCategory>, default: 'OPEN' }, name: { type: String, default: 'En progreso' }, header: { type: Boolean, default: true } },
  setup: (props) => () =>
    h('section', [
      h('div', { 'data-part': 'bar' }, [h(TicketWideDock, { column: 'side', number: 'IBU-1042', subject: 'No puedo entrar al panel', category: props.category, statusName: props.name })]),
      h('div', { id: 'side' }, props.header ? [h('header', [h('span', { 'data-part': 'seal' }), h('span', { 'data-part': 'number' }, 'IBU-1042'), h('h2', 'No puedo entrar al panel')])] : []),
    ]),
});
const ticket = (props = {}) => mount(Ticket, { props, attachTo: document.body });
const scrollTo = async (top: number): Promise<void> => {
  scrolled = top;
  document.querySelector('#side')?.dispatchEvent(new Event('scroll')); // the scroll of the column, which does not bubble
  await nextTick();
  await nextTick();
};

beforeEach(() => {
  scrolled = 0;
  still = false;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return rectOf(this);
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return still && query.includes('reduce');
    },
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the seal, the number and the subject at the start of the bar of a widened ticket', () => {
  it('leaves the bar empty while the header is in sight, and again once it is back', async () => {
    const wrapper = ticket();
    await nextTick();
    expect(wrapper.get('.wide-dock').text()).toBe('');
    await scrollTo(200);
    expect(wrapper.get('.wide-dock').text()).toContain('IBU-1042');
    await scrollTo(0);
    expect(wrapper.get('.wide-dock').text()).toBe('');
  });

  it('brings the seal and the number in as their own leave the column, and then the subject', async () => {
    const wrapper = ticket();
    await nextTick();
    await scrollTo(12 + 36);
    expect(wrapper.get('[data-part="docked-number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('[data-part="docked-seal"] [data-kanji]').attributes('data-kanji')).toBe('進');
    expect(wrapper.get('.wide-dock__pair').attributes('style')).toContain('--in: 0.5');
    expect(wrapper.find('[data-part="docked-subject"]').exists()).toBe(false);
    await scrollTo(200);
    expect(wrapper.get('.wide-dock__pair').attributes('style')).toContain('--in: 1');
    expect(wrapper.get('[data-part="docked-subject"]').text()).toBe('No puedo entrar al panel');
  });

  it('is a picture of the header: hidden from assistive technology, with no second number, status or control', async () => {
    const wrapper = ticket();
    await nextTick();
    await scrollTo(200);
    expect(wrapper.get('.wide-dock').attributes('aria-hidden')).toBe('true');
    expect(wrapper.findAll('[data-part="number"]')).toHaveLength(1);
    expect(wrapper.find('.wide-dock [data-part="status"]').exists()).toBe(false);
    expect(wrapper.find('.wide-dock :is(a, button, input, [tabindex])').exists()).toBe(false);
  });

  it('stamps the seal once it is whole in the bar, once, and not when the column is already scrolled', async () => {
    const wrapper = ticket();
    await nextTick();
    const press = () => wrapper.find('.wide-dock__press').exists();
    await scrollTo(60);
    expect(press()).toBe(false);
    await scrollTo(90);
    expect(press()).toBe(true);
    await wrapper.get('.wide-dock__press').trigger('animationend');
    expect(press()).toBe(false);
    await scrollTo(300);
    expect(press()).toBe(false);
    wrapper.unmount();

    const opened = ticket();
    await nextTick();
    await nextTick();
    expect(opened.find('[data-part="docked-seal"]').exists()).toBe(true);
    expect(opened.find('.wide-dock__press').exists()).toBe(false);
  });

  it('follows a change of status while it is in the bar, and stamps it', async () => {
    const wrapper = ticket();
    await nextTick();
    await scrollTo(200);
    await wrapper.setProps({ category: 'SOLVED', name: 'Resuelto' });
    await nextTick();
    await nextTick();
    expect(wrapper.get('[data-part="docked-seal"] [data-kanji]').attributes('data-kanji')).toBe('済');
    expect(wrapper.find('[data-part="docked-seal"] .seal__stamp--press').exists()).toBe(true);
  });

  it('shows each one whole or not at all under reduced motion, and stamps nothing', async () => {
    still = true;
    const wrapper = ticket();
    await nextTick();
    await scrollTo(60);
    expect(wrapper.find('[data-part="docked-seal"]').exists()).toBe(false);
    await scrollTo(90);
    expect(wrapper.get('.wide-dock__pair').attributes('style')).toContain('--in: 1');
    expect(wrapper.find('.wide-dock__press').exists()).toBe(false);
  });

  it('stays quiet without a header', async () => {
    const wrapper = ticket({ header: false });
    await nextTick();
    await scrollTo(200);
    expect(wrapper.get('.wide-dock').text()).toBe('');
  });
});
