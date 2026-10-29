// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { createWorkflowStore } from '../../../utils/workflow-store';
import { edgeOf } from '../../../utils/workflow-editor';
import WorkflowScreen from '../WorkflowScreen.vue';
import { lookup, makeStore, refusal, statuses, teams, transition, v1, version, makeLayout, catalogueProps } from './fixtures';

const v2 = version(2, [...v1.transitions, transition('closed', 'prog')]);

async function open(loaded = true) {
  const made = makeStore([structuredClone(v2), structuredClone(v1)]);
  if (loaded) await made.store.load();
  const wrapper = mount(WorkflowScreen, { props: { store: made.store, statuses, teams, lookup, layout: makeLayout().layout, ...catalogueProps().props }, attachTo: document.body });
  await flushPromises();
  return { ...made, wrapper };
}
const tab = (wrapper: Awaited<ReturnType<typeof open>>['wrapper'], name: string) => wrapper.findAll('[role="tab"]').find((t) => t.text() === name)!;

describe('when the product changes under the screen', () => {
  /** The screen as the page renders it: the store it shows can be swapped for the one of another product. */
  async function host() {
    const first = makeStore([structuredClone(v2), structuredClone(v1)]);
    await first.store.load();
    const current = shallowRef(first.store);
    const Host = defineComponent({ setup: () => () => h(WorkflowScreen, { store: current.value, statuses, teams, lookup, layout: makeLayout().layout, ...catalogueProps().props }) });
    const wrapper = mount(Host, { attachTo: document.body });
    await flushPromises();
    const switchTo = async (versions: ReturnType<typeof version>[]) => {
      const next = makeStore(versions);
      await next.store.load();
      current.value = next.store;
      await flushPromises();
      return next.store;
    };
    return { wrapper, switchTo };
  }
  const tabOf = (wrapper: Awaited<ReturnType<typeof host>>['wrapper'], name: string) => wrapper.findAll('[role="tab"]').find((t) => t.text() === name)!;
  const edges = (wrapper: Awaited<ReturnType<typeof host>>['wrapper']) => wrapper.findAll('li[data-edge]').map((e) => e.attributes('data-edge'));

  it('starts from the versions tab with no comparison carried over', async () => {
    const { wrapper, switchTo } = await host();
    await tabOf(wrapper, 'Comparar').trigger('click');
    await wrapper.get('[data-part="left"] select').setValue('1');
    await switchTo([version(1, [transition('wait', 'closed')])]);
    expect(tabOf(wrapper, 'Versiones').attributes('aria-selected')).toBe('true');
    await tabOf(wrapper, 'Comparar').trigger('click');
    await flushPromises();
    expect((wrapper.get('[data-part="left"] select').element as HTMLSelectElement).value).toBe('1'); // the defaults of the new store (its only version)
    expect(wrapper.find('tr[data-edge="wait>closed"]').exists()).toBe(true);
    expect(wrapper.find('tr[data-edge="new>prog"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('closes a step form that was open for the old product: its target and teams belong to that product', async () => {
    const { wrapper, switchTo } = await host();
    await tabOf(wrapper, 'Editar').trigger('click');
    await wrapper.get('li[data-edge="new>prog"] [data-part="edit-step"]').trigger('click');
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(true);
    await switchTo([version(1, [transition('wait', 'closed')])]);
    expect(wrapper.findAll('dialog').filter((d) => (d.element as HTMLDialogElement).open)).toHaveLength(0);
    await tabOf(wrapper, 'Editar').trigger('click');
    expect(wrapper.findAll('dialog').filter((d) => (d.element as HTMLDialogElement).open)).toHaveLength(0);
    wrapper.unmount();
  });

  it('shows the new store\'s draft in the editor, and acts on that same store, when the switch happens while editing', async () => {
    const { wrapper, switchTo } = await host();
    await tabOf(wrapper, 'Editar').trigger('click');
    expect(wrapper.find('li[data-edge="new>prog"]').exists()).toBe(true);
    const next = await switchTo([version(1, [transition('wait', 'closed')])]);
    await tabOf(wrapper, 'Editar').trigger('click');
    expect(edges(wrapper)).toEqual(['wait>closed']);
    await wrapper.get('li[data-edge="wait>closed"] [data-part="remove-step"]').trigger('click');
    expect(next.state.draft).toEqual([]);
    wrapper.unmount();
  });
});

describe('the workflow screen', () => {
  it('opens on the versions, with the editor and the comparison one tab away', async () => {
    const { wrapper } = await open();
    expect(wrapper.findAll('[role="tab"]').map((t) => t.text())).toEqual(['Versiones', 'Editar', 'Comparar']);
    expect(tab(wrapper, 'Versiones').attributes('aria-selected')).toBe('true');
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-version'))).toEqual(['2', '1']);
    await tab(wrapper, 'Editar').trigger('click');
    expect(wrapper.find('[data-part="publish"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads a version from the list on the comparison tab, alone', async () => {
    const { wrapper } = await open();
    await wrapper.get('tr[data-version="1"] [data-part="read"]').trigger('click');
    await flushPromises();
    expect(tab(wrapper, 'Comparar').attributes('aria-selected')).toBe('true');
    expect((wrapper.get('[data-part="left"] select').element as HTMLSelectElement).value).toBe('1');
    expect((wrapper.get('[data-part="right"] select').element as HTMLSelectElement).value).toBe('');
    expect(wrapper.find('[data-part="right-label"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('compares a replaced version with the current one from the list', async () => {
    const { wrapper } = await open();
    await wrapper.get('tr[data-version="1"] [data-part="compare"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 1');
    expect(wrapper.get('[data-part="right-label"]').text()).toBe('Versión 2');
    wrapper.unmount();
  });

  it('starts the comparison tab with the version before the current one against the current one', async () => {
    const { wrapper } = await open();
    await tab(wrapper, 'Comparar').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 1');
    expect(wrapper.get('[data-part="right-label"]').text()).toBe('Versión 2');
    wrapper.unmount();
  });

  it('opens the editor on the conflict when someone else published first', async () => {
    const { wrapper, store, behavior, published } = await open();
    store.setEdge(edgeOf({ fromStatusId: 'wait', toStatusId: 'closed' }));
    published.unshift(version(3, [...v2.transitions, transition('prog', 'closed')]));
    behavior.publishing = () => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
    await store.publish();
    await flushPromises();
    expect(tab(wrapper, 'Editar').attributes('aria-selected')).toBe('true');
    expect(wrapper.find('[data-part="conflict"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows the loading state, and then the error of the API with a retry', async () => {
    const failing = vi.fn(() => Promise.reject(refusal(403, 'PRODUCT_ADMINISTRATION_NOT_ALLOWED')));
    const store = createWorkflowStore({ api: failing, productId: 'p' });
    const wrapper = mount(WorkflowScreen, { props: { store, statuses, teams, lookup, layout: makeLayout().layout, ...catalogueProps().props }, attachTo: document.body });
    expect(wrapper.text()).toContain(es.config.loading);
    await store.load();
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.PRODUCT_ADMINISTRATION_NOT_ALLOWED);
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(failing).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
