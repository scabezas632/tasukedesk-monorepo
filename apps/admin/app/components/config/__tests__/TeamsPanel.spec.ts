// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ProductAgent, Team } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import TeamsPanel from '../TeamsPanel.vue';
import UiState from '../../ui/UiState.vue';

const agents: ProductAgent[] = [
  { id: 'a1', displayName: 'Ada Agent', active: true },
  { id: 'a2', displayName: 'Bruno Baja', active: false },
  { id: 'a3', displayName: 'Carla Costa', active: true },
];
const teams: Team[] = [
  { id: 't2', name: 'Facturación', level: 2, helpDesk: false, memberIds: ['a3'], productId: 'p' },
  { id: 't1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['a1', 'a2', 'ghost'], productId: 'p' },
];
const ok: ConfigOutcome = { ok: true };

function make(props: { teams?: Team[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = props.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(TeamsPanel, { props: { productId: 'p', teams: props.teams ?? teams, agents, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
const rows = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.findAll('tbody tr');
const dialogOf = (wrapper: ReturnType<typeof make>['wrapper'], title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title));
type Row = ReturnType<typeof rows>[number];
/** Opens the "more actions" menu of a row and chooses one of its items; the dialog it opens is there once the menu has given the focus back. */
const choose = async (row: Row, part: string) => {
  await row.get('[data-part="row-menu"]').trigger('click');
  await row.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the teams of a product', () => {
  it('lists the help desk first, with its level, and the members by name', () => {
    const { wrapper } = make();
    expect(rows(wrapper).map((row) => row.get('[data-part="name"]').text())).toEqual(['Mesa de ayuda', 'Facturación']);
    expect(rows(wrapper)[0]?.get('[data-part="help-desk"]').text()).toBe('Mesa de ayuda');
    expect(rows(wrapper)[0]?.get('[data-part="level"]').text()).toBe('Nivel 1');
    expect(rows(wrapper)[0]?.get('[data-part="members"]').text()).toContain('Ada Agent');
    wrapper.unmount();
  });

  it('marks a member who is no longer active and shows a dash for one the directory cannot name, never the id', () => {
    const { wrapper } = make();
    const members = rows(wrapper)[0]?.get('[data-part="members"]').text() ?? '';
    expect(members).toContain('Bruno Baja (inactivo)');
    expect(members).toContain('—');
    expect(members).not.toContain('ghost');
    wrapper.unmount();
  });

  it('teaches how to start when there are no teams', () => {
    const { wrapper } = make({ teams: [] });
    expect(wrapper.text()).toContain(es.config.teams.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.getComponent(UiState).props('moment'), 'a first use, where Tasu has a line (ADR-0190)').toBe('firstUse');
    wrapper.unmount();
  });

  it('keeps adding a member in sight and puts the level and the name in a menu named for the team', async () => {
    const { wrapper } = make();
    const row = rows(wrapper)[1]!;
    expect(row.findAll('[data-part="change-level"], [data-part="rename"]')).toHaveLength(0);
    expect(row.get('[data-part="add-member"]').text()).toBe(es.config.teams.addMember);
    const menu = row.get('[data-part="row-menu"]');
    expect(menu.attributes('aria-label')).toBe('Más acciones de Facturación');
    await menu.trigger('click');
    expect(row.findAll('[data-part="menu-panel"] button').map((item) => item.attributes('data-part'))).toEqual(['change-level', 'rename']);
    wrapper.unmount();
  });

  it('lays the menu items out as the shared menu list, which starts every item at the beginning of the line', async () => {
    const { wrapper } = make();
    const row = rows(wrapper)[1]!;
    await row.get('[data-part="row-menu"]').trigger('click');
    expect(row.findAll('[data-part="menu-panel"] .menu__items button').map((item) => item.attributes('data-part'))).toEqual(['change-level', 'rename']);
    wrapper.unmount();
  });

  it('labels every cell of a row for the phone layout, where the table reflows into blocks', () => {
    const { wrapper } = make();
    expect(rows(wrapper)[0]?.findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Equipo', 'Nivel', 'Miembros', 'Acciones']);
    wrapper.unmount();
  });
});

describe('creating a team', () => {
  const open = async (wrapper: ReturnType<typeof make>['wrapper']) => {
    await wrapper.get('[data-part="new-team"]').trigger('click');
    return dialogOf(wrapper, 'Nuevo equipo');
  };

  it('asks for a name and a level and sends them trimmed, then closes', async () => {
    const { wrapper, submit } = make();
    const dialog = (await open(wrapper))!;
    await dialog.get('[data-part="team-name"] input').setValue('  Soporte técnico ');
    await dialog.get('[data-part="team-level"] input').setValue('2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'team.create', productId: 'p', name: 'Soporte técnico', level: 2 });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('does not send an empty name or a level that is not a whole number, and says what is wrong', async () => {
    const { wrapper, submit } = make();
    const dialog = (await open(wrapper))!;
    await dialog.get('[data-part="team-name"] input').setValue('   ');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.empty);
    await dialog.get('[data-part="team-name"] input').setValue('Soporte');
    await dialog.get('[data-part="team-level"] input').setValue('0');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.teams.levelInvalid);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  // F73: one message for both fields showed the message of the name under the level once the name was fixed.
  it('says what is wrong with each field under that field, both at once, and drops a message as soon as its field is fixed', async () => {
    const { wrapper, submit } = make();
    const dialog = (await open(wrapper))!;
    const errorOf = (part: string) => dialog.find(`[data-part="${part}"] [role="alert"], [data-part="${part}"] .field__error`);
    await dialog.get('[data-part="team-name"] input').setValue('   ');
    await dialog.get('[data-part="team-level"] input').setValue('0');
    await dialog.get('form').trigger('submit');
    expect(errorOf('team-name').text()).toBe(es.config.name.empty);
    expect(errorOf('team-level').text()).toBe(es.config.teams.levelInvalid);
    await dialog.get('[data-part="team-name"] input').setValue('Soporte');
    expect(errorOf('team-name').exists()).toBe(false);
    expect(errorOf('team-level').text()).toBe(es.config.teams.levelInvalid); // still wrong, still said under its own field
    expect(dialog.text()).not.toContain(es.config.name.empty); // and the name's message is nowhere
    await dialog.get('[data-part="team-level"] input').setValue('2');
    expect(errorOf('team-level').exists()).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays open with what was typed and says why when the API refuses', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'HELP_DESK_ALREADY_EXISTS' }));
    const { wrapper } = make({ submit });
    const dialog = (await open(wrapper))!;
    await dialog.get('[data-part="team-name"] input').setValue('Otra mesa');
    await dialog.get('[data-part="team-level"] input').setValue('1');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.HELP_DESK_ALREADY_EXISTS);
    expect((dialog.get('[data-part="team-name"] input').element as HTMLInputElement).value).toBe('Otra mesa');
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });

  it('forgets the last refusal and the last draft when it is opened again', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'HELP_DESK_ALREADY_EXISTS' }));
    const { wrapper } = make({ submit });
    let dialog = (await open(wrapper))!;
    await dialog.get('[data-part="team-name"] input').setValue('Otra mesa');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = (await open(wrapper))!;
    expect(dialog.find('[data-part="error"]').exists()).toBe(false);
    expect((dialog.get('[data-part="team-name"] input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });
});

describe('the members of a team', () => {
  it('adds a person chosen by name among the active agents of the product that are not members yet', async () => {
    const { wrapper, submit } = make();
    await rows(wrapper)[1]?.get('[data-part="add-member"]').trigger('click'); // Facturación: Carla is in; Ada is free
    const dialog = dialogOf(wrapper, 'Añadir un miembro a Facturación')!;
    expect(dialog.findAll('option').map((o) => o.text())).toEqual([es.config.teams.memberDialog.choose, 'Ada Agent']); // Bruno is inactive, Carla is a member
    await dialog.get('select').setValue('a1');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'team.addMember', teamId: 't2', agentId: 'a1' });
    wrapper.unmount();
  });

  it('does not submit without a choice', async () => {
    const { wrapper, submit } = make();
    await rows(wrapper)[1]?.get('[data-part="add-member"]').trigger('click');
    await dialogOf(wrapper, 'Añadir un miembro a Facturación')!.get('form').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says there is nobody to add when every active agent is already a member, and offers no choice', async () => {
    const everyone: Team[] = [{ id: 't1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['a1', 'a3'], productId: 'p' }];
    const { wrapper } = make({ teams: everyone });
    await rows(wrapper)[0]?.get('[data-part="add-member"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Añadir un miembro a Mesa de ayuda')!;
    expect(dialog.text()).toContain(es.config.teams.memberDialog.none);
    expect(dialog.find('select').exists()).toBe(false);
    wrapper.unmount();
  });

  it('removes a member with a button named after the person and the team', async () => {
    const { wrapper, submit } = make();
    const remove = rows(wrapper)[0]?.get('button[aria-label="Quitar a Ada Agent de Mesa de ayuda"]');
    await remove?.trigger('click');
    expect(submit).toHaveBeenCalledWith({ kind: 'team.removeMember', teamId: 't1', agentId: 'a1' });
    wrapper.unmount();
  });

  it('shows the refusal of a removal as a notice next to the table, not lost', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TEAM_MEMBER_NOT_FOUND' }));
    const { wrapper } = make({ submit });
    await rows(wrapper)[0]?.get('button[aria-label="Quitar a Ada Agent de Mesa de ayuda"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.TEAM_MEMBER_NOT_FOUND);
    wrapper.unmount();
  });
});

describe('the level of a team', () => {
  it('is changed in a dialog that starts with the current level', async () => {
    const { wrapper, submit } = make();
    await choose(rows(wrapper)[1]!, 'change-level');
    const dialog = dialogOf(wrapper, 'Cambiar el nivel de Facturación')!;
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('2');
    await dialog.get('input').setValue('3');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'team.level', teamId: 't2', level: 3 });
    wrapper.unmount();
  });

  it('does not send a level that is not a whole number from 1', async () => {
    const { wrapper, submit } = make();
    await choose(rows(wrapper)[1]!, 'change-level');
    const dialog = dialogOf(wrapper, 'Cambiar el nivel de Facturación')!;
    await dialog.get('input').setValue('uno');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.teams.levelInvalid);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

describe('renaming a team', () => {
  it('starts from the current name, names the team in the button, and sends the new one trimmed', async () => {
    const { wrapper, submit } = make();
    await rows(wrapper)[1]!.get('[data-part="row-menu"]').trigger('click');
    expect(rows(wrapper)[1]!.get('[data-part="rename"]').attributes('aria-label')).toBe('Renombrar el equipo Facturación');
    await rows(wrapper)[1]!.get('[data-part="rename"]').trigger('click');
    await flushPromises();
    const dialog = dialogOf(wrapper, 'Renombrar Facturación')!;
    const input = dialog.get('input');
    expect((input.element as HTMLInputElement).value).toBe('Facturación');
    await input.setValue(' Soporte N2 ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'team.rename', teamId: 't2', name: 'Soporte N2' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('asks for nothing when the name did not change, and says a blank name is not one', async () => {
    const { wrapper, submit } = make();
    await choose(rows(wrapper)[0]!, 'rename');
    const dialog = dialogOf(wrapper, 'Renombrar Mesa de ayuda')!;
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    await choose(rows(wrapper)[0]!, 'rename');
    await dialog.get('input').setValue('   ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.text()).toContain(es.config.name.empty);
    wrapper.unmount();
  });

  it('says a name over 100 characters is too long, and asks for nothing', async () => {
    const { wrapper, submit } = make();
    await choose(rows(wrapper)[1]!, 'rename');
    const dialog = dialogOf(wrapper, 'Renombrar Facturación')!;
    await dialog.get('input').setValue('x'.repeat(101));
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.text()).toContain(es.config.name.tooLong);
    wrapper.unmount();
  });

  it('says a refusal of the API in words, in the dialog', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'INVALID_TEAM_DATA' })) });
    await choose(rows(wrapper)[1]!, 'rename');
    const dialog = dialogOf(wrapper, 'Renombrar Facturación')!;
    await dialog.get('input').setValue('Soporte');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.INVALID_TEAM_DATA);
    wrapper.unmount();
  });
});
