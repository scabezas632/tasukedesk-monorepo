// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, shallowRef } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

// ADR-0142 §3, §9: the pass of the tickets to the current version, offered after publishing and from the versions list, with its progress.
describe('passing the tickets to the current version', () => {
  const pending = (extra: Record<string, unknown> = {}) => ({
    toVersion: 2,
    ticketCount: 7,
    statusesToMap: [{ statusId: 'old', category: 'OPEN', archived: true, ticketCount: 3 }],
    runningMigrationId: null,
    latestMigrationId: null,
    ...extra,
  });
  const running = (extra: Record<string, unknown> = {}) => ({ id: 'm1', productId: 'p', toVersion: 2, state: 'RUNNING', ticketCount: 7, passedCount: 2, statusChangedCount: 0, refusedCount: 0, refused: [], requestedAt: '2026-12-11T10:00:00.000Z', finishedAt: null, ...extra });
  /** The native dialog keeps its content once closed: it is open when the element says so. */
  const opened = (wrapper: Awaited<ReturnType<typeof open>>['wrapper']): boolean => wrapper.find('dialog').exists() && (wrapper.get('dialog').element as HTMLDialogElement).open;

  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  async function withTickets(extra: Record<string, unknown> = {}) {
    const made = makeStore([structuredClone(v2), structuredClone(v1)]);
    made.migrations.preview = () => pending(extra);
    await made.store.load();
    const wrapper = mount(WorkflowScreen, { props: { store: made.store, statuses, teams, lookup, layout: makeLayout().layout, ...catalogueProps().props }, attachTo: document.body });
    await flushPromises();
    return { ...made, wrapper };
  }

  it('reads what is left once the workflow is loaded, says how many tickets remain and offers the pass on the current version', async () => {
    const { wrapper, calls } = await withTickets();
    expect(calls.filter((c) => c.url.endsWith('/ticket-migrations/preview'))).toHaveLength(1);
    expect(wrapper.get('[data-part="pending-tickets"]').text()).toBe('7 tickets siguen en versiones anteriores del flujo.');
    expect(wrapper.find('[data-part="migrate"]').exists()).toBe(true);
    expect(opened(wrapper)).toBe(false);
    wrapper.unmount();
  });

  it('offers nothing when no ticket stays on an older version', async () => {
    const { wrapper } = await open();
    expect(wrapper.find('[data-part="migrate"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="pending-tickets"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the dialog from the versions list, asks nothing of the API when it is dismissed, and keeps offering the pass', async () => {
    const { wrapper, calls } = await withTickets();
    await wrapper.get('[data-part="migrate"]').trigger('click');
    await flushPromises();
    expect(opened(wrapper)).toBe(true);
    const asked = calls.length;
    await wrapper.get('[data-part="dismiss"]').trigger('click');
    await flushPromises();
    expect(opened(wrapper)).toBe(false);
    expect(calls).toHaveLength(asked);
    expect(wrapper.find('[data-part="migrate"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('starts the pass with the destinations chosen, closes the dialog and shows the progress, then stops asking when the pass ends', async () => {
    const { wrapper, calls, migrations } = await withTickets();
    await wrapper.get('[data-part="migrate"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-status="old"] select').setValue('prog');
    migrations.preview = () => pending({ runningMigrationId: 'm1', latestMigrationId: 'm1' });
    migrations.pass = () => running();
    await wrapper.get('[data-part="confirm"]').trigger('click');
    await flushPromises();
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/ticket-migrations'))?.body).toEqual({ toVersion: 2, statusMapping: [{ fromStatusId: 'old', toStatusId: 'prog' }] });
    expect(opened(wrapper)).toBe(false);
    expect(wrapper.get('[data-part="migration"]').text()).toContain('Pasando tickets: 2 de 7');
    expect(wrapper.find('[data-part="migrate"]').exists()).toBe(false); // no second pass while one runs
    migrations.pass = () => running({ state: 'COMPLETED', passedCount: 7, finishedAt: '2026-12-11T10:01:00.000Z' });
    migrations.preview = () => pending({ ticketCount: 0, statusesToMap: [], latestMigrationId: 'm1' });
    await vi.advanceTimersByTimeAsync(3000);
    await flushPromises();
    expect(wrapper.get('[data-part="migration"]').text()).toContain('7 tickets pasaron a la versión 2.');
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls).toHaveLength(asked);
    wrapper.unmount();
  });

  it('says in words why the API refused to start, and keeps the dialog', async () => {
    const { wrapper, migrations } = await withTickets();
    await wrapper.get('[data-part="migrate"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-status="old"] select').setValue('prog');
    migrations.start = () => {
      throw refusal(422, 'INVALID_STATUS_MAPPING');
    };
    await wrapper.get('[data-part="confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toContain(es.errors.INVALID_STATUS_MAPPING);
    wrapper.unmount();
  });

  it('reads the versions and what is left again when the version is no longer the current one', async () => {
    const { wrapper, migrations, published, calls } = await withTickets();
    await wrapper.get('[data-part="migrate"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-status="old"] select').setValue('prog');
    published.unshift(version(3, v2.transitions));
    migrations.preview = () => pending({ toVersion: 3 });
    migrations.start = () => {
      throw refusal(409, 'CONCURRENT_MODIFICATION');
    };
    await wrapper.get('[data-part="confirm"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toContain(es.errors.CONCURRENT_MODIFICATION);
    expect(calls.filter((c) => c.url.endsWith('/workflow-versions?limit=50')).length).toBeGreaterThanOrEqual(2);
    expect(wrapper.text()).toContain('Pasar los tickets a la versión 3');
    wrapper.unmount();
  });

  it('stops reading a running pass when the screen goes away', async () => {
    const { wrapper, calls, migrations } = await withTickets({ runningMigrationId: 'm1', latestMigrationId: 'm1' });
    migrations.pass = () => running();
    await vi.advanceTimersByTimeAsync(3000);
    wrapper.unmount();
    const asked = calls.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls).toHaveLength(asked);
  });
});
