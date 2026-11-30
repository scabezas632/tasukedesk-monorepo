// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { linkDraftOf } from '../../../utils/linear';
import type { LinearLinkDraft } from '../../../utils/linear';
import LinearStatesTab from '../LinearStatesTab.vue';

/** «Estados» (ADR-0124 §6): one row per Linear state and per active Tasuke status, each with «No sincronizar» first. */
const STATES = [
  { id: 's-done', name: 'Done', type: 'completed', position: 3 },
  { id: 's-started', name: 'In Progress', type: 'started', position: 2 },
];
const STATUSES: Status[] = [
  // Names unlike their category labels («Abierto», «Resuelto»), so the category column is told apart from the name (review t9f).
  { id: 'open', name: 'En curso', category: 'OPEN', archived: false, syncRole: null },
  { id: 'gone', name: 'Viejo', category: 'OPEN', archived: true, syncRole: null },
  { id: 'solved', name: 'Listo', category: 'SOLVED', archived: false, syncRole: null },
];
const mountTab = (draft: LinearLinkDraft = linkDraftOf(null)) => mount(LinearStatesTab, { props: { draft, states: STATES, statuses: STATUSES, busy: false } });
const updates = (wrapper: ReturnType<typeof mountTab>) => (wrapper.emitted('update') ?? []).map(([draft]) => draft as LinearLinkDraft);

describe('LinearStatesTab', () => {
  it("lists Linear's states in its order and the product's active statuses with their category", () => {
    const wrapper = mountTab();
    expect(wrapper.findAll('[data-part="linear-from-linear"] tbody th').map((cell) => cell.text())).toEqual(['In Progress', 'Done']);
    expect(wrapper.findAll('[data-part="linear-to-linear"] tbody tr').map((row) => row.findAll('th, td').slice(0, 2).map((cell) => cell.text()))).toEqual([
      ['En curso', 'Abierto'],
      ['Listo', 'Resuelto'],
    ]);
  });

  it('labels each select by its row and starts every row at «No sincronizar»', () => {
    const wrapper = mountTab();
    const labels = wrapper.findAll('label').map((label) => label.text());
    expect(labels).toContain('Estado de Tasuke para In Progress');
    expect(labels).toContain('Estado de Linear para Listo');
    expect(wrapper.findAll('select').map((select) => (select.element as HTMLSelectElement).value)).toEqual(['', '', '', '']);
  });

  it('edits each table on its own, and «No sincronizar» clears a row', async () => {
    const wrapper = mountTab({ ...linkDraftOf(null), fromLinear: { 's-done': 'solved' } });
    await wrapper.findAll('[data-part="linear-from-linear"] select')[1]?.setValue('');
    expect(updates(wrapper).at(-1)?.fromLinear).toEqual({ 's-done': '' });
    await wrapper.findAll('[data-part="linear-to-linear"] select')[0]?.setValue('s-started');
    expect(updates(wrapper).at(-1)?.toLinear).toEqual({ open: 's-started' });
  });
});
