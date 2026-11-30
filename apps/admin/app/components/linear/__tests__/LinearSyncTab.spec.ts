// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { linkDraftOf } from '../../../utils/linear';
import type { LinearLinkDraft } from '../../../utils/linear';
import LinearSyncTab from '../LinearSyncTab.vue';

/** «Sincronización» (ADR-0124 §1, §3, §4): the fields of the tab, edited as a draft, with the words of the approved mockup. */
const TEAMS = [{ id: 't1', name: 'Infraestructura', key: 'INF' }, { id: 't2', name: 'Plataforma', key: 'PLT' }];
const mountTab = (draft: LinearLinkDraft = linkDraftOf(null), savedTeamId?: string) =>
  mount(LinearSyncTab, { props: { draft, teams: TEAMS, projects: [{ id: 'p1', name: 'Soporte interno' }], productName: 'TI', savedTeamId, busy: false } });
const updates = (wrapper: ReturnType<typeof mountTab>) => (wrapper.emitted('update') ?? []).map(([draft]) => draft as LinearLinkDraft);

describe('LinearSyncTab', () => {
  it('offers the teams by name and key, «Sin proyecto», and keeps the save off until a team is chosen', () => {
    const wrapper = mountTab();
    expect(wrapper.findAll('[data-part="linear-team"] option').map((option) => option.text())).toEqual(['Elige un equipo', 'Infraestructura (INF)', 'Plataforma (PLT)']);
    expect(wrapper.findAll('[data-part="linear-project"] option').map((option) => option.text())).toEqual(['Sin proyecto', 'Soporte interno']);
    expect(wrapper.get('[data-part="linear-save-sync"]').attributes('disabled')).toBeDefined();
  });

  it('clears the project when the team changes, and warns that a new team empties the status tables', async () => {
    const wrapper = mountTab({ ...linkDraftOf(null), teamId: 't1', projectId: 'p1' }, 't1');
    await wrapper.get('[data-part="linear-team"] select').setValue('t2');
    expect(updates(wrapper).at(-1)).toMatchObject({ teamId: 't2', projectId: '' });

    await wrapper.setProps({ draft: { ...linkDraftOf(null), teamId: 't2' } });
    expect(wrapper.get('[data-part="linear-team-change"]').text()).toContain('las tablas de estados quedan vacías');
  });

  it.each([
    ['a first link (no saved team)', undefined],
    ['the saved team', 't1'],
  ])('does not warn about emptied tables for %s', (_, savedTeamId) => {
    const wrapper = mountTab({ ...linkDraftOf(null), teamId: 't1' }, savedTeamId);
    expect(wrapper.find('[data-part="linear-team-change"]').exists()).toBe(false);
  });

  it('asks what a Linear comment becomes in a fieldset with its legend, one radio each, and turns each content switch on its own', async () => {
    const wrapper = mountTab({ ...linkDraftOf(null), teamId: 't1' });
    const radios = wrapper.findAll('[data-part="linear-comment-mode"] input[type="radio"]');
    expect(new Set(radios.map((radio) => radio.attributes('name'))).size).toBe(1);
    expect(wrapper.get('[data-part="linear-comment-mode"]').text()).toContain('Nota interna');
    expect(wrapper.get('[data-part="linear-comment-mode"]').text()).toContain('Respuesta pública al solicitante');

    await radios[1]?.trigger('change');
    expect(updates(wrapper).at(-1)?.commentMode).toBe('PUBLIC_REPLY');
    await wrapper.findAll('[role="switch"]')[0]?.trigger('click');
    expect(updates(wrapper).at(-1)).toMatchObject({ publicMessages: true, internalNotes: false });
  });

  it('asks the page to save on submit', async () => {
    const wrapper = mountTab({ ...linkDraftOf(null), teamId: 't1' });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('save')).toHaveLength(1);
  });
});
