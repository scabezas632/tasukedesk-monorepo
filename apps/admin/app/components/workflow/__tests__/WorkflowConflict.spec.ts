// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { edgeOf } from '../../../utils/workflow-editor';
import WorkflowConflict from '../WorkflowConflict.vue';
import { lookup, makeStore, refusal, statuses, transition, v1, version } from './fixtures';

/** I edit version 1 (adding wait>closed and giving new>prog a role); the other administrator publishes version 2 (adding closed>prog, and giving prog>wait to the assignee). */
async function conflicted(theirChanges: Array<ReturnType<typeof transition>> = []) {
  const made = makeStore([structuredClone(v1)]);
  await made.store.load();
  made.store.setEdge(edgeOf({ fromStatusId: 'wait', toStatusId: 'closed' }));
  made.store.setEdge(edgeOf({ fromStatusId: 'new', toStatusId: 'prog', minimumRole: 'SUPERVISOR' }));
  const theirs = version(2, [...v1.transitions.filter((t) => !theirChanges.some((c) => c.fromStatusId === t.fromStatusId && c.toStatusId === t.toStatusId)), transition('closed', 'prog'), ...theirChanges]);
  made.published.unshift(theirs);
  made.behavior.publishing = () => Promise.reject(refusal(409, 'CONCURRENT_MODIFICATION'));
  await made.store.publish();
  const wrapper = mount(WorkflowConflict, { props: { store: made.store, statuses, lookup }, attachTo: document.body });
  return { ...made, wrapper };
}
const rowOf = (wrapper: Awaited<ReturnType<typeof conflicted>>['wrapper'], edge: string) => wrapper.get(`tr[data-edge="${edge}"]`);

describe('when someone else published first', () => {
  it('says so, naming both versions, and shows theirs and the draft on the same grid', async () => {
    const { wrapper } = await conflicted();
    expect(wrapper.get('h2').text()).toBe(es.config.workflow.conflict.title);
    expect(wrapper.text()).toContain('Se publicó la versión 2 mientras editabas a partir de la 1');
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 2, publicada por otra persona');
    expect(wrapper.get('[data-part="right-label"]').text()).toBe('Tu borrador');
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-edge'))).toEqual([
      'new>prog',
      'prog>wait',
      'prog>done',
      'wait>prog',
      'wait>closed',
      'done>prog',
      'done>closed',
      'closed>prog',
    ]);
    wrapper.unmount();
  });

  it('shows what is only theirs, what is only mine and what both versions share, in words', async () => {
    const { wrapper } = await conflicted();
    expect(rowOf(wrapper, 'closed>prog').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.removed); // theirs, absent from my draft
    expect(rowOf(wrapper, 'closed>prog').get('[data-part="right"]').text()).toBe(es.config.workflow.compare.absent);
    expect(rowOf(wrapper, 'wait>closed').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.added); // mine, absent from theirs
    expect(rowOf(wrapper, 'wait>closed').get('[data-part="left"]').text()).toBe(es.config.workflow.compare.absent);
    expect(rowOf(wrapper, 'new>prog').get('[data-part="change"]').text()).toBe('Cambia: rol mínimo');
    expect(rowOf(wrapper, 'prog>wait').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.same);
    wrapper.unmount();
  });

  it('previews what the rebase will do before doing it', async () => {
    const { wrapper } = await conflicted();
    expect(wrapper.get('[data-part="preview"]').text()).toContain('Si aplicas tus cambios sobre la versión 2: se mueven 2 cambios tuyos.');
    expect(wrapper.find('[data-part="preview-conflicts"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lists, before and after, the steps both of us changed differently: they stay as the other person published them', async () => {
    const { wrapper, store } = await conflicted([transition('new', 'prog', { conditions: { minimumRole: 'PRODUCT_ADMIN', assigneeOnly: false, teamIds: [] } })]);
    expect(wrapper.get('[data-part="preview-conflicts"]').text()).toBe('1 pasos que ambos cambiasteis de forma distinta se quedarán como los publicó la otra persona.');
    expect(wrapper.get('[data-part="preview"] li').text()).toBe('Nuevo → En progreso');
    await wrapper.get('[data-part="rebase"]').trigger('click');
    await flushPromises();
    expect(store.state.draft.find((e) => e.fromStatusId === 'new')?.minimumRole).toBe('PRODUCT_ADMIN');
    expect(store.state.rebased?.conflicts).toHaveLength(1);
    wrapper.unmount();
  });

  it('rebases the draft onto their version when asked', async () => {
    const { wrapper, store } = await conflicted();
    await wrapper.get('[data-part="rebase"]').trigger('click');
    expect(store.state.conflict).toBeUndefined();
    expect(store.state.basedOn).toBe(2);
    expect(store.state.draft.some((e) => e.fromStatusId === 'closed')).toBe(true);
    expect(store.state.draft.some((e) => e.toStatusId === 'closed' && e.fromStatusId === 'wait')).toBe(true);
    wrapper.unmount();
  });

  it('starts over from their version, dropping the draft, when asked', async () => {
    const { wrapper, store } = await conflicted();
    await wrapper.get('[data-part="start-over"]').trigger('click');
    expect(store.state.conflict).toBeUndefined();
    expect(store.state.draft.some((e) => e.toStatusId === 'closed' && e.fromStatusId === 'wait')).toBe(false);
    expect(store.changes.value).toEqual([]);
    wrapper.unmount();
  });

  it('shows nothing when there is no conflict', async () => {
    const made = makeStore();
    await made.store.load();
    const wrapper = mount(WorkflowConflict, { props: { store: made.store, statuses, lookup } });
    expect(wrapper.find('[data-part="conflict"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
