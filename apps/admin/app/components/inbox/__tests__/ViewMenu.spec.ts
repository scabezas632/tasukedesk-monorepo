// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import ViewMenu from '../ViewMenu.vue';

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});
const opened = async (props: Record<string, unknown> = {}) => {
  const wrapper = mount(ViewMenu, { props: { density: 'comfortable', columns: [], chosen: [], ...props } as never, attachTo: document.body });
  mounted.push(wrapper);
  await wrapper.get('[data-part="view-menu"]').trigger('click');
  await flushPromises();
  return wrapper;
};

// ADR-0159 §1: how the table looks is not a filter: its density (the preference of the profile, ADR-0102 §5) and its columns of custom fields (ADR-0118 §10).
describe('the «Vista» menu', () => {
  it('says the density on screen and asks for the other one', async () => {
    const wrapper = await opened();
    expect(wrapper.get('[data-part="view-menu"]').text()).toBe('Vista');
    const radios = wrapper.findAll('[role="radiogroup"] [data-part="choice"]');
    expect(radios.map((choice) => [choice.text(), (choice.get('input').element as HTMLInputElement).checked])).toEqual([['Cómoda, dos líneas', true], ['Compacta, una línea', false]]);
    await radios[1]!.get('input').setValue(true);
    expect(wrapper.emitted('update:density')).toEqual([['compact']]);
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(true); // it stays open: the table behind it shows the change
  });

  it('chooses the columns among the fields of the product, in their order', async () => {
    const wrapper = await opened({ columns: [{ value: 'f1', label: 'Plataforma' }, { value: 'f2', label: 'Notas' }], chosen: ['f2'] });
    const boxes = wrapper.findAll('[role="group"] [data-part="choice"]');
    expect(boxes.map((choice) => choice.text())).toEqual(['Plataforma', 'Notas']);
    await boxes[0]!.get('input').setValue(true);
    expect(wrapper.emitted('update:columns')).toEqual([[['f1', 'f2']]]);
  });

  it('has no columns to offer for a product without custom fields', async () => {
    expect((await opened()).find('[role="group"]').exists()).toBe(false);
  });
});
