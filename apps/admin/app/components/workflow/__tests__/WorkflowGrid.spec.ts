// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { compareVersions, edgeOf } from '../../../utils/workflow-editor';
import WorkflowGrid from '../WorkflowGrid.vue';
import { lookup, statuses } from './fixtures';

const left = [edgeOf({ fromStatusId: 'prog', toStatusId: 'wait' }), edgeOf({ fromStatusId: 'new', toStatusId: 'prog' }), edgeOf({ fromStatusId: 'done', toStatusId: 'closed' }), edgeOf({ fromStatusId: 'prog', toStatusId: 'done', validators: ['NO_OPEN_ESCALATIONS'] })];
const right = [
  edgeOf({ fromStatusId: 'new', toStatusId: 'prog' }),
  edgeOf({ fromStatusId: 'prog', toStatusId: 'wait', minimumRole: 'SUPERVISOR', teamIds: ['t1'] }),
  edgeOf({ fromStatusId: 'prog', toStatusId: 'done', validators: ['NO_OPEN_ESCALATIONS'] }),
  edgeOf({ fromStatusId: 'wait', toStatusId: 'prog' }),
];

const mountGrid = (props: { rightLabel?: string } = { rightLabel: 'Tu borrador' }, rows = compareVersions(left, right, statuses)) =>
  mount(WorkflowGrid, { props: { rows, lookup, leftLabel: 'Versión 1', ...props }, attachTo: document.body });
const rowOf = (wrapper: ReturnType<typeof mountGrid>, edge: string) => wrapper.get(`tr[data-edge="${edge}"]`);

describe('two versions on one grid', () => {
  it('has a row for every step either side has, by name and in the order of the statuses', () => {
    const wrapper = mountGrid();
    expect(wrapper.findAll('tbody tr').map((row) => `${row.get('[data-part="from"]').text()}>${row.get('[data-part="to"]').text()}`)).toEqual([
      'Nuevo>En progreso',
      'En progreso>Esperando cliente',
      'En progreso>Resuelto',
      'Esperando cliente>En progreso',
      'Resuelto>Cerrado',
    ]);
    wrapper.unmount();
  });

  it('names both versions in the header and says in words what happened to each row', () => {
    const wrapper = mountGrid();
    expect(wrapper.get('[data-part="left-label"]').text()).toBe('Versión 1');
    expect(wrapper.get('[data-part="right-label"]').text()).toBe('Tu borrador');
    expect(rowOf(wrapper, 'new>prog').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.same);
    expect(rowOf(wrapper, 'wait>prog').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.added);
    expect(rowOf(wrapper, 'done>closed').get('[data-part="change"]').text()).toBe(es.config.workflow.compare.removed);
    expect(rowOf(wrapper, 'prog>wait').get('[data-part="change"]').text()).toBe('Cambia: rol mínimo, equipos');
    wrapper.unmount();
  });

  it('leaves the change cell of an unchanged row to a hidden word, so only the differences wear a tag', () => {
    const wrapper = mountGrid();
    const same = rowOf(wrapper, 'new>prog').get('[data-part="change"]');
    expect(same.classes()).not.toContain('cfg-tag');
    expect(same.classes()).toContain('sr-only');
    for (const edge of ['wait>prog', 'done>closed', 'prog>wait']) expect(rowOf(wrapper, edge).get('[data-part="change"]').classes()).toContain('cfg-tag');
    wrapper.unmount();
  });

  it('marks every row that changed as a whole, with a patterned leading edge, not only with the tag', () => {
    const wrapper = mountGrid();
    expect(wrapper.findAll('tbody tr').map((row) => row.classes().includes('grid__row--marked'))).toEqual([false, true, false, true, true]);
    wrapper.unmount();
  });

  it('says in words, on a gray ground, on the side where a step does not exist, and shows its conditions where it does', () => {
    const wrapper = mountGrid();
    const added = rowOf(wrapper, 'wait>prog');
    expect(added.get('[data-part="left"]').text()).toBe(es.config.workflow.compare.absent);
    expect(added.get('[data-part="right"]').text()).toBe(es.config.workflow.facts.open);
    const changed = rowOf(wrapper, 'prog>wait');
    expect(changed.get('[data-part="left"]').text()).toBe(es.config.workflow.facts.open);
    expect(changed.get('[data-part="right"]').text()).toContain('Desde el rol Supervisor');
    expect(changed.get('[data-part="right"]').text()).toContain('Equipos: Mesa de ayuda');
    expect(rowOf(wrapper, 'prog>done').get('[data-part="right"]').text()).toBe(es.config.workflow.facts.NO_OPEN_ESCALATIONS);
    wrapper.unmount();
  });

  it('keeps every row in its place when the sides are swapped, so only the change moves', () => {
    const forward = mountGrid();
    const backward = mountGrid({ rightLabel: 'Versión 1' }, compareVersions(right, left, statuses));
    const edges = (wrapper: ReturnType<typeof mountGrid>) => wrapper.findAll('tbody tr').map((row) => row.attributes('data-edge'));
    expect(edges(backward)).toEqual(edges(forward));
    forward.unmount();
    backward.unmount();
  });

  it('counts the steps that differ and can show only those', async () => {
    const wrapper = mountGrid();
    expect(wrapper.get('[data-part="summary"]').text()).toBe('3 de 5 pasos distintos');
    expect(wrapper.findAll('tbody tr')).toHaveLength(5);
    await wrapper.get('[data-part="only-changes"] input').setValue(true);
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('data-kind'))).toEqual(['changed', 'added', 'removed']);
    wrapper.unmount();
  });

  it('says the versions are identical, and offers no filter, when nothing differs', () => {
    const wrapper = mountGrid({ rightLabel: 'Versión 2' }, compareVersions(left, left, statuses));
    expect(wrapper.get('[data-part="summary"]').text()).toBe(es.config.workflow.compare.identical);
    expect(wrapper.find('[data-part="only-changes"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reads one version alone when there is nothing to compare it with: no second side and no change column', () => {
    const wrapper = mountGrid({}, compareVersions(left, [], statuses).map((row) => ({ ...row, kind: 'same' as const })));
    expect(wrapper.find('[data-part="right-label"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="change"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="summary"]').text()).toBe('4 pasos');
    expect(wrapper.findAll('tbody tr')).toHaveLength(4);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout, and marks an archived status', () => {
    const rows = compareVersions([edgeOf({ fromStatusId: 'old', toStatusId: 'prog' })], [], statuses);
    const wrapper = mountGrid({ rightLabel: 'Versión 2' }, rows);
    expect(wrapper.findAll('tbody td').map((cell) => cell.attributes('data-label'))).toEqual(['Desde', 'Hacia', 'Versión 1', 'Versión 2', 'Cambio']);
    expect(wrapper.get('tbody tr').text()).toContain(es.config.archived);
    wrapper.unmount();
  });

  it('shows a dash for a status the directory does not know, never its id', () => {
    const wrapper = mountGrid({ rightLabel: 'Versión 2' }, compareVersions([edgeOf({ fromStatusId: 'ghost-id', toStatusId: 'prog' })], [], statuses));
    expect(wrapper.get('[data-part="from"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost-id');
    wrapper.unmount();
  });
});
