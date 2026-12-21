// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import SelectionBar from '../SelectionBar.vue';

const bar = (props: Record<string, unknown> = {}) =>
  mount(SelectionBar, { props: { count: 3, loaded: 10, severalProducts: false, capped: false, actions: ['SET_PRIORITY', 'RELATE'], ...props } });
const action = (wrapper: ReturnType<typeof bar>, type: string) => wrapper.find(`[data-part="bulk-action-${type}"]`);
const button = (wrapper: ReturnType<typeof bar>, text: string) => wrapper.findAll('button').find((candidate) => candidate.text() === text);

// ADR-0084 §2, §7: once a ticket is marked a bar says how many, offers the actions, «Seleccionar todo» and «Quitar selección».
describe('the selection bar of the inbox', () => {
  it('is a named region that says how many tickets are selected, with the actions', () => {
    const wrapper = bar();
    expect(wrapper.get('[data-part="selection-bar"]').attributes('aria-label')).toBe(es.inbox.selection.label);
    expect(wrapper.get('[data-part="selection-count"]').text()).toBe('3 seleccionados');
    expect(action(wrapper, 'SET_PRIORITY').text()).toBe(es.inbox.bulk.action.SET_PRIORITY);
    expect(bar({ count: 1 }).get('[data-part="selection-count"]').text()).toBe('1 seleccionado');
  });

  it('asks for the action pressed, takes none while one applies, and relates two tickets at least', async () => {
    const wrapper = bar();
    await action(wrapper, 'SET_PRIORITY').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['SET_PRIORITY']]);
    await wrapper.setProps({ applying: true });
    expect((action(wrapper, 'SET_PRIORITY').element as HTMLButtonElement).disabled).toBe(true);
    await wrapper.setProps({ applying: false, count: 1 });
    expect((action(wrapper, 'SET_PRIORITY').element as HTMLButtonElement).disabled).toBe(false);
    expect((action(wrapper, 'RELATE').element as HTMLButtonElement).disabled).toBe(true);
    expect(action(wrapper, 'RELATE').attributes('title')).toBe(es.inbox.bulk.relateNeedsTwo);
  });

  // ADR-0159 §2: over the table it takes the place of the tabs, on the sheet of the list; over the board it is a raised strip of its own.
  it('sits on the sheet of the list where it takes the place of the tabs', () => {
    expect(bar({ inSheet: true }).get('[data-part="selection-bar"]').classes()).toContain('selection-bar--sheet');
    expect(bar().get('[data-part="selection-bar"]').classes()).not.toContain('selection-bar--sheet');
  });

  it('asks to select every loaded ticket, and to clear the selection', async () => {
    const wrapper = bar();
    await button(wrapper, es.inbox.selection.selectAll)!.trigger('click');
    await button(wrapper, es.inbox.selection.clear)!.trigger('click');
    expect(wrapper.emitted('select-all')).toHaveLength(1);
    expect(wrapper.emitted('clear')).toHaveLength(1);
  });

  it('disables «Seleccionar todo» and «Quitar selección» while the selection is locked', () => {
    const wrapper = bar({ locked: true });
    expect((button(wrapper, es.inbox.selection.selectAll)!.element as HTMLButtonElement).disabled).toBe(true);
    expect((button(wrapper, es.inbox.selection.clear)!.element as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers no «Seleccionar todo» when every loaded ticket is selected', () => {
    expect(button(bar({ count: 10, loaded: 10 }), es.inbox.selection.selectAll)).toBeUndefined();
  });

  it('says in words that the tickets are of several products, and offers no action', () => {
    const wrapper = bar({ severalProducts: true });
    expect(wrapper.get('[data-part="selection-products"]').text()).toBe(es.inbox.selection.severalProducts);
    expect(action(wrapper, 'SET_PRIORITY').exists()).toBe(false);
    expect(button(wrapper, es.inbox.selection.clear)).toBeDefined();
  });

  it('says that no more than 100 tickets can be selected', () => {
    expect(bar().find('[data-part="selection-capped"]').exists()).toBe(false);
    expect(bar({ capped: true }).get('[data-part="selection-capped"]').text()).toBe('Puedes seleccionar hasta 100 tickets por acción.');
  });
});
