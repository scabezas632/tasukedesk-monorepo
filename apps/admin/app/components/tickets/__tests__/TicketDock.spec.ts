// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import type { PropType } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TicketDock from '../TicketDock.vue';

enableAutoUnmount(afterEach); // it listens to the scroll of the whole window

/** How far the ticket is scrolled: happy-dom lays nothing out, so the places are said here, as a 460 px pane has them. */
let scrolled = 0;
let still = false;
let listeners: Array<(event: { matches: boolean }) => void> = [];
const rect = (left: number, top: number, width: number, height: number): DOMRect => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
const rectOf = (element: Element): DOMRect => {
  if (element.matches('section')) return rect(0, -scrolled, 460, 2000);
  if (element.matches('[data-part="bar"]')) return rect(0, 0, 460, 53); // pinned
  if (element.matches('[data-part="dock-slot"]')) return rect(8, 26, 204, 0);
  if (element.matches('header [data-part="seal"]')) return rect(24, 65 - scrolled, 72, 72);
  if (element.matches('header [data-part="number"]')) return rect(120, 66 - scrolled, 104, 26);
  if (element.matches('header h2')) return rect(120, 98 - scrolled, 320, 28);
  return rect(0, 0, 0, 0);
};

const riding: string[] = [];
const Pane = defineComponent({
  props: { category: { type: String as PropType<StatusCategory>, default: 'OPEN' }, name: { type: String, default: 'En progreso' }, header: { type: Boolean, default: true } },
  setup: (props) => () =>
    h('section', [
      h('div', { 'data-part': 'bar' }, [h('span', { 'data-part': 'dock-slot' })]),
      h(TicketDock, { number: 'IBU-1042', subject: 'No puedo entrar al panel', category: props.category, statusName: props.name, onRiding: (value: string) => riding.push(value) }),
      props.header ? h('header', [h('span', { 'data-part': 'seal' }), h('span', { 'data-part': 'number' }, 'IBU-1042'), h('h2', 'No puedo entrar al panel')]) : undefined,
    ]),
});
const pane = (props = {}) => mount(Pane, { props, attachTo: document.body });
const scrollTo = async (top: number): Promise<void> => {
  scrolled = top;
  document.body.firstElementChild?.dispatchEvent(new Event('scroll')); // the scroll of the pane, which does not bubble
  await nextTick();
  await nextTick();
};

beforeEach(() => {
  scrolled = 0;
  still = false;
  listeners = [];
  riding.length = 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return rectOf(this);
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return still && query.includes('reduce');
    },
    media: query,
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.push(listener),
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the seal and the number in the bar', () => {
  it('puts nothing in the bar at the top of the scroll', async () => {
    const wrapper = pane();
    await nextTick();
    expect(wrapper.find('[data-part="docked-seal"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="docked-number"]').exists()).toBe(false);
    expect(riding).toEqual([]);
  });

  it('takes over from the header while it scrolls and gives it back at the top', async () => {
    const wrapper = pane();
    await nextTick();
    await scrollTo(20);
    expect(wrapper.get('[data-part="docked-number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('[data-part="docked-seal"] [data-kanji]').attributes('data-kanji')).toBe('進');
    expect(riding).toEqual(['both']);
    await scrollTo(0);
    expect(wrapper.find('[data-part="docked-number"]').exists()).toBe(false);
    expect(riding).toEqual(['both', 'none']);
  });

  it('says while it is on its way, so that an open menu of the bar is drawn over it', async () => {
    const wrapper = pane();
    await nextTick();
    await scrollTo(20);
    expect(wrapper.get('.dock').classes()).toContain('dock--travelling');
    await scrollTo(200);
    expect(wrapper.get('.dock').classes()).not.toContain('dock--travelling');
  });

  it('is a picture of the header: hidden from assistive technology, with no second number, status or control', async () => {
    const wrapper = pane();
    await nextTick();
    await scrollTo(200);
    expect(wrapper.get('.dock').attributes('aria-hidden')).toBe('true');
    expect(wrapper.findAll('[data-part="number"]')).toHaveLength(1);
    expect(wrapper.find('.dock [data-part="status"]').exists()).toBe(false);
    expect(wrapper.find('.dock :is(a, button, input, [tabindex])').exists()).toBe(false);
  });

  it('stamps the seal when it lands in the bar, once, and not when the ticket is already scrolled', async () => {
    const wrapper = pane();
    await nextTick();
    const press = () => wrapper.find('.dock__press').exists();
    await scrollTo(40);
    expect(press()).toBe(false);
    await scrollTo(90);
    expect(press()).toBe(true);
    await wrapper.get('.dock__press').trigger('animationend');
    expect(press()).toBe(false);
    await scrollTo(300);
    expect(press()).toBe(false);
    wrapper.unmount();

    const opened = pane();
    await nextTick();
    await nextTick();
    expect(opened.find('[data-part="docked-seal"]').exists()).toBe(true);
    expect(opened.find('.dock__press').exists()).toBe(false);
  });

  it('follows a change of status while it is in the bar', async () => {
    const wrapper = pane();
    await nextTick();
    await scrollTo(200);
    await wrapper.setProps({ category: 'SOLVED', name: 'Resuelto' });
    await nextTick();
    await nextTick();
    expect(wrapper.get('[data-part="docked-seal"] [data-kanji]').attributes('data-kanji')).toBe('済');
    expect(wrapper.find('[data-part="docked-seal"] .seal__stamp--press').exists()).toBe(true);
  });

  it('neither travels nor stamps itself under reduced motion: the header keeps its own', async () => {
    still = true;
    const wrapper = pane();
    await nextTick();
    await scrollTo(40);
    expect(wrapper.find('[data-part="docked-seal"]').exists()).toBe(false);
    await scrollTo(200);
    expect(wrapper.find('[data-part="docked-seal"]').exists()).toBe(true);
    expect(wrapper.find('.dock__press').exists()).toBe(false);
    expect(riding).toEqual([]);
  });

  it('gives the header its seal back when it goes, and stays quiet without a header', async () => {
    const wrapper = pane();
    await nextTick();
    await scrollTo(90);
    wrapper.unmount();
    expect(riding).toEqual(['both', 'none']);
    const empty = pane({ header: false });
    await nextTick();
    await scrollTo(90);
    expect(empty.find('[data-part="docked-seal"]').exists()).toBe(false);
  });
});
