// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { TicketListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { toasts } from '../../../utils/toasts';
import TicketContextMenu from '../TicketContextMenu.vue';

const item = (overrides: Partial<TicketListItem> = {}): TicketListItem => ({
  id: 't1',
  number: 'UNO-1',
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: 'Sin acceso',
  excerpt: '',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  ...overrides,
});
const TO = { path: '/inbox/t1', query: { layout: 'kanban' } };

const mounted: Array<ReturnType<typeof mount>> = [];
// The copy tests replace the browser's clipboard; it is put back after each one, so no other test sees the stub.
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
beforeEach(() => {
  writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  toasts.value = [];
});
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
  if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
  else Object.defineProperty(navigator, 'clipboard', clipboard);
});

function menu(props: Record<string, unknown> = {}) {
  const wrapper = mount(TicketContextMenu, {
    props: { item: item(), to: TO, ...props },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}
const trigger = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="ticket-menu"]');
const items = (wrapper: ReturnType<typeof menu>) => wrapper.findAll('[role="menuitem"]');
const item$ = (wrapper: ReturnType<typeof menu>, part: string) => wrapper.get(`[data-part="${part}"]`);

/** The context menu of a ticket of the inbox: the same menu behind its «⋯» button, a right click, Shift+F10 and a long press (the row and the card open it at a point). */
describe('the menu of a ticket in the inbox', () => {
  it('is a «⋯» button named for the ticket that opens a menu, closed at first', () => {
    const wrapper = menu();
    expect(trigger(wrapper).attributes('aria-label')).toBe('Más acciones de UNO-1');
    expect(trigger(wrapper).attributes('aria-haspopup')).toBe('menu');
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false');
    expect(items(wrapper)).toHaveLength(0);
  });

  it('opens a menu of its actions, in order, with the focus on the first one', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="menu-panel"]').attributes('role')).toBe('menu');
    expect(items(wrapper).map((entry) => entry.text())).toEqual([es.inbox.menu.open, es.inbox.menu.openInNewTab, es.inbox.menu.copyUrl, es.inbox.menu.copyNumber]);
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
  });

  it('opens the ticket where its row does, and in another tab of the browser', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    expect(item$(wrapper, 'menu-open').attributes('href')).toBe(JSON.stringify(TO));
    const tab = item$(wrapper, 'menu-open-tab');
    expect(tab.attributes('href')).toBe(JSON.stringify(TO));
    expect(tab.attributes('target')).toBe('_blank');
    expect(tab.attributes('rel')).toBe('noopener');
  });

  it('copies the whole address of the ticket, says so, and gives the focus back to its button', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-url').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/inbox/t1`);
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'success', message: 'URL de UNO-1 copiada.' })]);
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('copies the number of the ticket and says so', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-number').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith('UNO-1');
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'success', message: 'UNO-1 copiado.' })]);
  });

  it('says so when the browser refuses the clipboard', async () => {
    writeText.mockRejectedValue(new Error('NotAllowedError'));
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    await item$(wrapper, 'menu-copy-number').trigger('click');
    await flushPromises();
    expect(toasts.value).toEqual([expect.objectContaining({ kind: 'error', message: es.inbox.menu.copyFailed })]);
  });

  it('opens at a point for whoever hangs it from a row or a card, and gives the focus back to what they say', async () => {
    const wrapper = menu();
    const link = document.createElement('a');
    link.href = '#row';
    document.body.append(link);
    await (wrapper.vm as unknown as { openAt: (point?: { x: number; y: number }, back?: HTMLElement | null) => Promise<void> }).openAt({ x: 30, y: 40 }, link);
    await nextTick();
    expect(items(wrapper)).toHaveLength(4);
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
    await items(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(link);
  });
});
