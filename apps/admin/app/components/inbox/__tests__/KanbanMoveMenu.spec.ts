// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import type { Move } from '../../../utils/transitions';
import KanbanMoveMenu from '../KanbanMoveMenu.vue';

const TARGETS: Move[] = [
  { statusId: 's-open', name: 'En progreso', category: 'OPEN' },
  { statusId: 's-done', name: 'Resuelto', category: 'SOLVED' },
];
const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
});
const menu = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(KanbanMoveMenu, { props: { number: 'UNO-1', targets: TARGETS, failed: false, ...props }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
};
const trigger = (wrapper: ReturnType<typeof menu>) => wrapper.get('[data-part="move-trigger"]');
const targets = (wrapper: ReturnType<typeof menu>) => wrapper.findAll('[data-part="move-target"]');

/** ADR-0064 §7: «Mover a…» on every card, for the keyboard and for a narrow screen where nothing is dragged; it lists the same destinations a drag highlights. */
describe('the «Mover a…» menu of a card', () => {
  it('is a button named for the ticket, closed at first', () => {
    const wrapper = menu();
    expect(trigger(wrapper).text()).toBe(es.inbox.kanban.move.trigger);
    expect(trigger(wrapper).attributes('aria-label')).toBe('Mover UNO-1 a otro estado');
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false');
    expect(targets(wrapper)).toHaveLength(0);
  });

  it('lists only the destinations it was given, in their order, and asks for the one pressed', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('click');
    expect(targets(wrapper).map((button) => button.text())).toEqual(['En progreso', 'Resuelto']);
    expect(targets(wrapper).map((button) => button.attributes('data-status-id'))).toEqual(['s-open', 's-done']);
    await targets(wrapper)[1]?.trigger('click');
    expect(wrapper.emitted('move')).toEqual([['s-done']]);
    expect(targets(wrapper)).toHaveLength(0); // it closes once the move is asked for
  });

  it('opens with the keyboard and puts the focus on the first destination', async () => {
    const wrapper = menu();
    await trigger(wrapper).trigger('keydown', { key: 'ArrowDown' });
    await nextTick();
    await nextTick();
    expect(document.activeElement?.getAttribute('data-status-id')).toBe('s-open');
  });

  it.each([
    ['while the destinations are read', { targets: undefined }, es.inbox.kanban.move.loading],
    ['when they could not be read', { targets: undefined, failed: true }, es.inbox.kanban.move.failed],
    ['when the workflow has no move from here', { targets: [] }, es.inbox.kanban.move.none],
  ])('says so %s, with no destination to press', async (_, props, text) => {
    const wrapper = menu(props);
    await trigger(wrapper).trigger('click');
    expect(targets(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="move-note"]').text()).toBe(text);
  });
});
