// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import UiMultiSelect from '../UiMultiSelect.vue';

/** Every wrapper is attached to the body and unmounted after its test: an open one keeps its listeners on the document. */
const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = '';
});

const OPTIONS = [
  { value: 'URGENT', label: 'Urgente' },
  { value: 'HIGH', label: 'Alta' },
  { value: 'NORMAL', label: 'Normal' },
  { value: 'LOW', label: 'Baja' },
];
const make = (props: Record<string, unknown> = {}) => {
  const wrapper = mount(UiMultiSelect, { props: { label: 'Prioridad', placeholder: 'Prioridad', options: OPTIONS, modelValue: [], ...props } as never, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
};
const trigger = (wrapper: ReturnType<typeof make>) => wrapper.get('[data-part="multi-select-trigger"]');
const boxes = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="menu-panel"] input[type="checkbox"]');
const lastUpdate = (wrapper: ReturnType<typeof make>): string[] => (wrapper.emitted('update:modelValue') ?? []).at(-1)?.[0] as string[];
const open = async (wrapper: ReturnType<typeof make>) => {
  await trigger(wrapper).trigger('click');
  await nextTick();
};

describe('the multi-select', () => {
  it('is a button that says what it filters and what is chosen, closed at first', () => {
    const button = trigger(make());
    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(button.attributes('aria-controls')).toBeDefined();
    expect(button.attributes()).not.toHaveProperty('aria-haspopup'); // a group of checkboxes, not a menu or a listbox
    expect(button.text()).toBe('Prioridad');
    expect(trigger(make({ modelValue: ['HIGH'] })).text()).toBe('Prioridad: Alta');
    expect(trigger(make({ modelValue: ['HIGH', 'URGENT'] })).text()).toBe('Prioridad (2)');
  });

  it('opens a group of checkboxes named by the label, one per option, the chosen ones checked, and enters it', async () => {
    const wrapper = make({ modelValue: ['HIGH'] });
    await open(wrapper);
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('true');
    const group = wrapper.get('[data-part="menu-panel"] [role="group"]');
    expect(group.attributes('aria-label')).toBe('Prioridad');
    expect(group.findAll('label').map((label) => label.text())).toEqual(['Urgente', 'Alta', 'Normal', 'Baja']);
    expect(boxes(wrapper).map((box) => (box.element as HTMLInputElement).checked)).toEqual([false, true, false, false]);
    expect(document.activeElement).toBe(boxes(wrapper)[0]!.element);
  });

  it('adds and takes off values, answering them in the order of the options', async () => {
    const wrapper = make({ modelValue: ['LOW'] });
    await open(wrapper);
    await boxes(wrapper)[1]!.setValue(true);
    expect(lastUpdate(wrapper)).toEqual(['HIGH', 'LOW']);
    await wrapper.setProps({ modelValue: ['HIGH', 'LOW'] });
    await boxes(wrapper)[3]!.setValue(false);
    expect(lastUpdate(wrapper)).toEqual(['HIGH']);
  });

  it('keeps a chosen value it has no option for (an address of before), instead of dropping it unseen', async () => {
    const wrapper = make({ modelValue: ['GONE'] });
    await open(wrapper);
    await boxes(wrapper)[0]!.setValue(true);
    expect(lastUpdate(wrapper)).toEqual(['URGENT', 'GONE']);
  });

  it('moves between the options with the arrows, and Escape closes it and gives the focus back to the button', async () => {
    const wrapper = make();
    await open(wrapper);
    await boxes(wrapper)[0]!.trigger('keydown', { key: 'ArrowDown' });
    expect(document.activeElement).toBe(boxes(wrapper)[1]!.element);
    await boxes(wrapper)[1]!.trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(boxes(wrapper)[3]!.element);
    await boxes(wrapper)[3]!.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger(wrapper).element);
  });

  it('opens and enters with ArrowDown on the button', async () => {
    const wrapper = make();
    await trigger(wrapper).trigger('keydown', { key: 'ArrowDown' });
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(boxes(wrapper)[0]!.element);
  });

  it('closes with a press outside', async () => {
    const wrapper = make();
    await open(wrapper);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
  });

  it('offers to clear the choice only when something is chosen', async () => {
    const empty = make();
    await open(empty);
    expect(empty.find('[data-part="multi-select-clear"]').exists()).toBe(false);
    const wrapper = make({ modelValue: ['HIGH', 'LOW'] });
    await open(wrapper);
    const clear = wrapper.get('[data-part="multi-select-clear"]');
    expect(clear.text()).toBe('Quitar selección');
    await clear.trigger('click');
    expect(lastUpdate(wrapper)).toEqual([]);
  });

  it('does not let more than the maximum be chosen: the rest of the options wait, disabled', async () => {
    const wrapper = make({ modelValue: ['URGENT', 'HIGH'], max: 2 });
    await open(wrapper);
    expect(boxes(wrapper).map((box) => (box.element as HTMLInputElement).disabled)).toEqual([false, false, true, true]);
  });
});
