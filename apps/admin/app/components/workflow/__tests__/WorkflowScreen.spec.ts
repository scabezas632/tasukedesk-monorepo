// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { createWorkflowStore } from '../../../utils/workflow-store';
import { edgeOf } from '../../../utils/workflow-editor';
import WorkflowScreen from '../WorkflowScreen.vue';
import { lookup, makeStore, refusal, statuses, teams, transition, v1, version } from './fixtures';

const v2 = version(2, [...v1.transitions, transition('closed', 'prog')]);

async function open(loaded = true) {
  const made = makeStore([structuredClone(v2), structuredClone(v1)]);
  if (loaded) await made.store.load();
  const wrapper = mount(WorkflowScreen, { props: { store: made.store, statuses, teams, lookup }, attachTo: document.body });
  await flushPromises();
  return { ...made, wrapper };
}
const tab = (wrapper: Awaited<ReturnType<typeof open>>['wrapper'], name: string) => wrapper.findAll('[role="tab"]').find((t) => t.text() === name)!;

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
    const wrapper = mount(WorkflowScreen, { props: { store, statuses, teams, lookup }, attachTo: document.body });
    expect(wrapper.text()).toContain(es.config.loading);
    await store.load();
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.PRODUCT_ADMINISTRATION_NOT_ALLOWED);
    await wrapper.get('[role="alert"] button').trigger('click');
    expect(failing).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });
});
