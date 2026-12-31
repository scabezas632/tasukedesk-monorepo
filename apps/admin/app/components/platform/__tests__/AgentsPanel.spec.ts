// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Agent } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { agentHueOf } from '../../../utils/agent-hue';
import type { IssuedInvitation } from '../../../utils/agent-invitations';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import AgentsPanel from '../AgentsPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];
const providers = [{ name: 'dev-idp', label: 'Development' }];
const agent = (overrides: Partial<Agent>): Agent => ({ id: 'a1', displayName: 'Ada', active: true, platformAdmin: false, identities: [], memberships: [], invitation: null, ...overrides });
const agents: Agent[] = [
  agent({ id: 'me', displayName: 'Ada Admin', platformAdmin: true, identities: [{ provider: 'dev-idp' }] }),
  agent({ id: 'a2', displayName: 'Barbara', memberships: [{ productId: 'p1', role: 'SUPERVISOR' }], identities: [{ provider: 'dev-idp' }] }),
  agent({ id: 'a3', displayName: 'Carlos', active: false }),
];
const ok: ConfigOutcome = { ok: true };

function make(options: { list?: Agent[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; props?: Record<string, unknown> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(AgentsPanel, {
    props: { agents: options.list ?? agents, products, providers, meId: 'me', submit, search: '', application: '', productId: '', hasMore: false, loadingMore: false, issueInvitation: vi.fn(), ...options.props },
    attachTo: document.body,
  });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
type Row = ReturnType<typeof row>;
/** Presses an action of a row: the one in sight directly, any other through the row's "more actions" menu (opened first when it is closed). The dialog it opens is there once the menu gives the focus back. */
const press = async (target: Row, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="menu-trigger"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};
/** The words under a name: only the facts that apply. */
const facts = (wrapper: W, name: string) => row(wrapper, name).find('[data-part="facts"]');
/** The choices of an option-card group of a dialog, by their words. */
const choices = (dialog: ReturnType<typeof dialogOf>, part: string) => dialog.findAll(`[data-part="${part}"] [data-part="option-card"]`).map((card) => card.get('.option__label').text());
const chosen = (dialog: ReturnType<typeof dialogOf>, part: string) => (dialog.get(`[data-part="${part}"] input:checked`).element as HTMLInputElement).value;
const choose = async (dialog: ReturnType<typeof dialogOf>, part: string, value: string) => void (await dialog.get(`[data-part="${part}"] input[value="${value}"]`).setValue(true));
const submitForm = async (dialog: ReturnType<typeof dialogOf>) => {
  await dialog.get('form').trigger('submit');
  await flushPromises();
};

describe('the people of the organization', () => {
  it('lists them by name, each role by its product in the line of its application, never an e-mail nor the accounts they sign in with', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Ada Admin', 'Barbara', 'Carlos']);
    expect(row(wrapper, 'Barbara').findAll('[data-part="access"]').map((line) => [line.get('[data-part="application"]').text(), line.findAll('[data-part="role"] .chip__text').map((chip) => chip.text())])).toEqual([['Desk', ['iBuilder · Supervisor']]]);
    expect(row(wrapper, 'Carlos').get('[data-part="no-roles"]').text()).toBe('Sin rol en un producto');
    expect(wrapper.text()).not.toContain('dev-idp');
    expect(wrapper.text()).not.toContain('@');
    wrapper.unmount();
  });

  it('names its columns, the one of the actions too', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual(['Persona', 'Accesos', 'Acciones']);
    wrapper.unmount();
  });

  it('says in words, under the name, only what applies: you, administers the organization, deactivated, cannot sign in yet, invited', () => {
    const list = [
      ...agents,
      agent({ id: 'a4', displayName: 'Dora' }),
      agent({ id: 'a5', displayName: 'Elsa', invitation: { expiresAt: '2026-10-22T12:00:00.000Z' } }),
    ];
    const { wrapper } = make({ list });
    expect(facts(wrapper, 'Ada Admin').text()).toBe('Tú, administra la organización');
    expect(facts(wrapper, 'Carlos').text()).toBe('Desactivado');
    expect(facts(wrapper, 'Dora').text()).toBe('Todavía no puede entrar');
    expect(facts(wrapper, 'Elsa').text()).toContain('Invitación enviada, vence el');
    expect(facts(wrapper, 'Elsa').text()).toContain('2026');
    expect(facts(wrapper, 'Barbara').exists()).toBe(false);
    wrapper.unmount();
  });

  it('marks each agent with their initials in the tone of their id (ADR-0102 §2.6)', () => {
    const { wrapper } = make();
    expect(['Ada Admin', 'Barbara', 'Carlos'].map((name) => row(wrapper, name).get('[data-part="agent-mark"]').attributes('data-hue'))).toEqual([agentHueOf('me'), agentHueOf('a2'), agentHueOf('a3')]);
    wrapper.unmount();
  });

  it('offers no change on your own account but linking an identity or inviting to link one, in its menu, which says why', async () => {
    const { wrapper } = make();
    const mine = row(wrapper, 'Ada Admin');
    expect(mine.findAll('[data-part="actions"] > button')).toHaveLength(0);
    expect(mine.find('[data-part="revoke-role"]').exists()).toBe(false);
    await openMore(wrapper, 'Ada Admin');
    const menu = row(wrapper, 'Ada Admin').get('[data-part="menu-panel"]');
    expect(menu.findAll('button').map((b) => b.attributes('data-part'))).toEqual(['link-identity', 'invite']);
    expect(menu.get('[data-part="self-note"]').text()).toBe(es.platform.agents.selfNote);
    wrapper.unmount();
  });

  it('offers nothing to change on a deactivated agent but to reactivate them', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Carlos').findAll('button').map((b) => b.attributes('data-part'))).toEqual(['reactivate']);
    expect(row(wrapper, 'Carlos').get('[data-part="reactivate"]').attributes('aria-label')).toBe('Reactivar a Carlos');
    expect(row(wrapper, 'Barbara').find('[data-part="reactivate"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('teaches how to start when there are no people, and says so when the search or a filter finds none', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.platform.agents.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
    for (const props of [{ search: 'zz' }, { application: 'dojo' }, { productId: 'p1' }]) {
      const narrowed = make({ list: [], props });
      expect(narrowed.wrapper.text()).toContain(es.platform.agents.emptyFiltered.title);
      narrowed.wrapper.unmount();
    }
  });

  it('keeps the filters in sight while it reads or could not read, and offers to read again', async () => {
    const reading = make({ list: [], props: { loading: true } });
    expect(reading.wrapper.find('[data-part="search"]').exists()).toBe(true);
    expect(reading.wrapper.find('table').exists()).toBe(false);
    expect(reading.wrapper.text()).not.toContain(es.platform.agents.empty.title);
    reading.wrapper.unmount();
    const failed = make({ list: [], props: { error: 'API_UNREACHABLE', search: 'ana' } });
    expect(failed.wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    await failed.wrapper.get('[data-part="retry"]').trigger('click');
    expect(failed.wrapper.emitted('retry')).toHaveLength(1);
    failed.wrapper.unmount();
  });

  it('finds by name and narrows by any application and any product, through its parent', async () => {
    const { wrapper } = make();
    const search = wrapper.get('[data-part="search"] input');
    expect(search.attributes('maxlength')).toBe('100');
    expect(wrapper.get('[data-part="search"] label').text()).toBe('Buscar por nombre');
    await search.setValue('ana');
    expect(wrapper.findAll('[data-part="application-filter"] option').map((o) => o.text())).toEqual(['Todas las aplicaciones', 'Desk', 'Dojo', 'Shirase']);
    expect(wrapper.findAll('[data-part="product-filter"] option').map((o) => o.text())).toEqual(['Todos los productos', 'Alfa', 'iBuilder', 'Zeta']);
    await wrapper.get('[data-part="application-filter"] select').setValue('dojo');
    await wrapper.get('[data-part="product-filter"] select').setValue('p2');
    expect(wrapper.emitted('update:search')).toEqual([['ana']]);
    expect(wrapper.emitted('update:application')).toEqual([['dojo']]);
    expect(wrapper.emitted('update:productId')).toEqual([['p2']]);
    wrapper.unmount();
  });

  // ADR-0173 §9: the role Publicador has no product, and the API refuses the pair.
  it('drops the product when Shirase is chosen, and offers none with it', async () => {
    const { wrapper } = make({ props: { productId: 'p1' } });
    await wrapper.get('[data-part="application-filter"] select').setValue('shirase');
    expect(wrapper.emitted('update:productId')).toEqual([['']]);
    await wrapper.setProps({ application: 'shirase', productId: '' });
    expect(wrapper.find('[data-part="product-filter"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="filters-toggle"]').text()).toBe('Filtrar (1)');
    wrapper.unmount();
  });

  it('opens the two selects from «Filtrar» on a phone, says how many are on, and closes with Escape', async () => {
    const { wrapper } = make({ props: { application: 'dojo', productId: 'p1' } });
    const toggle = wrapper.get('[data-part="filters-toggle"]');
    expect(toggle.text()).toBe('Filtrar (2)');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    const panel = wrapper.get(`#${toggle.attributes('aria-controls')}`);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(panel.classes()).toContain('filters__selects--open');
    await panel.get('select').trigger('keydown', { key: 'Escape' });
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle.element);
    wrapper.unmount();
    const none = make();
    expect(none.wrapper.get('[data-part="filters-toggle"]').text()).toBe('Filtrar');
    none.wrapper.unmount();
  });

  it('loads more on request', async () => {
    const { wrapper } = make({ props: { hasMore: true } });
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says the next page failed, and offers to try it again', async () => {
    const { wrapper } = make({ props: { hasMore: true, loadMoreError: 'INTERNAL' } });
    expect(wrapper.get('[data-part="load-more-error"]').text()).toContain(es.platform.more.failed);
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    wrapper.unmount();
  });
});

// V6: four stacked links made each row ~215 px tall. One action stays in the row, the one an agent in that state needs next; the rest are one press away in a menu, the destructive one apart.
describe('the actions of a row', () => {
  const trigger = (wrapper: W, name: string) => row(wrapper, name).get('[data-part="menu-trigger"]');
  const panel = (wrapper: W, name: string) => row(wrapper, name).find('[data-part="menu-panel"]');
  const inline = (wrapper: W, name: string) => row(wrapper, name).findAll('[data-part="actions"] > button').map((b) => b.attributes('data-part'));

  it('keeps giving a role in the row of an agent who can already sign in, and the rest in a "more actions" menu named after the agent, deactivating last', async () => {
    const { wrapper } = make();
    expect(inline(wrapper, 'Barbara')).toEqual(['grant-role']);
    expect(trigger(wrapper, 'Barbara').attributes('aria-label')).toBe('Más acciones de Barbara');
    expect(panel(wrapper, 'Barbara').exists()).toBe(false); // closed until it is opened
    await trigger(wrapper, 'Barbara').trigger('click');
    expect(panel(wrapper, 'Barbara').findAll('button').map((b) => b.attributes('data-part'))).toEqual(['link-identity', 'invite', 'toggle-platform-admin', 'toggle-privacy-officer', 'deactivate']);
    wrapper.unmount();
  });

  it('keeps inviting in the row of an agent with no way to sign in yet, and giving a role in the menu', async () => {
    const { wrapper } = make({ list: [agent({ id: 'me', displayName: 'Ada Admin' }), agent({ id: 'a4', displayName: 'Dora' })] });
    expect(inline(wrapper, 'Dora')).toEqual(['invite']);
    await trigger(wrapper, 'Dora').trigger('click');
    expect(panel(wrapper, 'Dora').findAll('button').map((b) => b.attributes('data-part'))).toEqual(['link-identity', 'grant-role', 'toggle-platform-admin', 'toggle-privacy-officer', 'deactivate']);
    wrapper.unmount();
  });

  it('names the button that stays in the row «Invitar», or «Dar un rol»', () => {
    const { wrapper } = make({ list: [agent({ id: 'a4', displayName: 'Dora' }), agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }] })] });
    expect(row(wrapper, 'Dora').get('[data-part="invite"]').text()).toBe('Invitar');
    expect(row(wrapper, 'Barbara').get('[data-part="grant-role"]').text()).toBe('Dar un rol');
    wrapper.unmount();
  });

  it('sets deactivation apart from the platform mark, in its own group', async () => {
    const { wrapper } = make();
    await trigger(wrapper, 'Barbara').trigger('click');
    const menu = panel(wrapper, 'Barbara');
    expect(menu.find('[data-part="danger-zone"] [data-part="deactivate"]').exists()).toBe(true);
    expect(menu.find('[data-part="danger-zone"] [data-part="toggle-platform-admin"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lays the menu items out as the shared menu list, which starts every item at the beginning of the line', async () => {
    const { wrapper } = make();
    await trigger(wrapper, 'Barbara').trigger('click');
    expect(panel(wrapper, 'Barbara').find('.menu__items [data-part="link-identity"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('has no menu on a deactivated agent', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Carlos').find('[data-part="more-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('closes the menu when an action in it is chosen, and opens one menu at a time', async () => {
    const list = [agent({ id: 'a2', displayName: 'Barbara' }), agent({ id: 'a3', displayName: 'Carlos' })];
    const { wrapper } = make({ list });
    await trigger(wrapper, 'Barbara').trigger('click');
    expect(panel(wrapper, 'Barbara').exists()).toBe(true);
    await trigger(wrapper, 'Carlos').trigger('click');
    expect(panel(wrapper, 'Carlos').exists()).toBe(true);
    expect(panel(wrapper, 'Barbara').exists()).toBe(false);
    await press(row(wrapper, 'Carlos'), 'deactivate');
    expect(panel(wrapper, 'Carlos').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the menu of more actions and Escape', () => {
  it('closes with Escape, and only that menu', async () => {
    const list = [agent({ id: 'a2', displayName: 'Barbara' }), agent({ id: 'a3', displayName: 'Carlos' })];
    const { wrapper } = make({ list });
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').find('[data-part="menu-panel"]').exists()).toBe(true);
    await row(wrapper, 'Barbara').get('[data-part="menu-panel"]').trigger('keydown', { key: 'Escape' });
    expect(row(wrapper, 'Barbara').find('[data-part="menu-panel"]').exists()).toBe(false);
    expect(row(wrapper, 'Barbara').get('[data-part="menu-trigger"]').attributes('aria-expanded')).toBe('false');
    expect(row(wrapper, 'Carlos').find('[data-part="menu-trigger"]').attributes('aria-expanded')).toBe('false'); // Carlos' menu was never open: Escape does not open or move anything
    wrapper.unmount();
  });
});

describe('one row per agent', () => {
  // V8: the same display name in two rows is two agents; an agent with several roles is one row with all of them.
  it('shows an agent with several roles once, with every role, and two agents of the same name twice', () => {
    const list = [
      agent({ id: 'g1', displayName: 'Grace Hopper', memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }, { productId: 'p2', role: 'AGENT' }] }),
      agent({ id: 'g2', displayName: 'Grace Hopper', memberships: [{ productId: 'p1', role: 'AGENT' }] }),
    ];
    const { wrapper } = make({ list });
    const rows = wrapper.findAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.findAll('[data-part="role"]')).toHaveLength(2);
    expect(rows[0]!.findAll('[data-part="application"]').map((line) => line.text())).toEqual(['Desk', 'Todas']);
    expect(rows[1]!.findAll('[data-part="role"]')).toHaveLength(1);
    wrapper.unmount();
  });
});

describe('registering an agent', () => {
  const open = async (wrapper: W) => {
    await wrapper.get('[data-part="register"]').trigger('click');
    return dialogOf(wrapper, es.platform.agents.registerTitle);
  };

  it('asks for a name and an optional e-mail, with a toggletip that says what the e-mail is for (never "Slack" in the label)', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper);
    expect(dialog.findAll('input')).toHaveLength(2);
    expect(dialog.get('[data-part="email"] label').text()).toBe(es.platform.agents.emailLabel);
    expect(es.platform.agents.emailLabel).not.toMatch(/slack/i);
    const help = dialog.get('[data-part="email"] button[aria-label]');
    expect(help.attributes('aria-label')).toBe(es.platform.agents.emailHelpLabel);
    await help.trigger('click');
    expect(dialog.get('[data-part="email"] [data-part="content"]').text()).toBe(es.platform.agents.emailHelp);
    wrapper.unmount();
  });

  it('sends the name trimmed and closes, leaving the e-mail out when it was not filled', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('  Grace Hopper ');
    await dialog.get('[data-part="email"] input').setValue('   ');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.register', displayName: 'Grace Hopper' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('sends the e-mail trimmed when it was filled, and never shows it again', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Grace Hopper');
    await dialog.get('[data-part="email"] input').setValue('  grace@example.test ');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.register', displayName: 'Grace Hopper', email: 'grace@example.test' });
    expect(wrapper.html()).not.toContain('grace@example.test');
    wrapper.unmount();
  });

  // F87: a refusal keeps the dialog open with what was typed, the e-mail included; it is cleared only when it was sent.
  it('keeps the name and the e-mail when the API refuses, and clears them only when it accepts', async () => {
    const submit = vi.fn<(a: ConfigAction) => Promise<ConfigOutcome>>().mockResolvedValueOnce({ ok: false, code: 'INVALID_AGENT_DATA' }).mockResolvedValueOnce(ok);
    const { wrapper } = make({ submit });
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Grace Hopper');
    await dialog.get('[data-part="email"] input').setValue('grace@example.test');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.INVALID_AGENT_DATA);
    expect((dialog.get('input').element as HTMLInputElement).value).toBe('Grace Hopper');
    expect((dialog.get('[data-part="email"] input').element as HTMLInputElement).value).toBe('grace@example.test');
    await submitForm(dialog); // the same form, sent again
    expect(submit).toHaveBeenLastCalledWith({ kind: 'agent.register', displayName: 'Grace Hopper', email: 'grace@example.test' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('refuses an e-mail over 255 characters before asking, and keeps nothing of it when the dialog is opened again', async () => {
    const { wrapper, submit } = make();
    let dialog = await open(wrapper);
    await dialog.get('input').setValue('Grace');
    await dialog.get('[data-part="email"] input').setValue(`${'x'.repeat(250)}@example.test`);
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.emailTooLong);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper);
    expect((dialog.get('[data-part="email"] input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('refuses a blank name and a name over 255 characters before asking', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('  ');
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.nameEmpty);
    await dialog.get('input').setValue('x'.repeat(256));
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.nameTooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays open and says why when the API refuses', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'INSUFFICIENT_ROLE' })) });
    const dialog = await open(wrapper);
    await dialog.get('input').setValue('Grace');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.INSUFFICIENT_ROLE);
    wrapper.unmount();
  });
});

describe('changing a role', () => {
  const open = async (wrapper: W, name = 'Barbara') => {
    await row(wrapper, name).get('[data-part="change-role"]').trigger('click');
    return dialogOf(wrapper, `Cambiar el rol de ${name}`);
  };

  it('is offered on each role of an agent who can be administered, with a name that says whose role, in which product and what it is now; Quitar stays apart', () => {
    const { wrapper } = make();
    const chip = row(wrapper, 'Barbara').get('[data-part="role"]');
    expect(chip.get('[data-part="change-role"]').attributes('aria-label')).toBe('Cambiar el rol de Barbara en iBuilder (ahora Supervisor)');
    expect(chip.find('[data-part="revoke-role"]').exists()).toBe(true);
    expect(row(wrapper, 'Ada Admin').find('[data-part="change-role"]').exists()).toBe(false);
    expect(row(wrapper, 'Carlos').find('[data-part="change-role"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('starts on the current role, offers the four with a line each, and sends the new one for that product', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    expect(chosen(dialog, 'role-choice')).toBe('SUPERVISOR');
    expect(choices(dialog, 'role-choice')).toEqual(['Lector', 'Agente', 'Supervisor', 'Administrador del producto']);
    expect(dialog.findAll('.option__hint').map((hint) => hint.text())).toEqual([
      'Ve los tickets del producto, sin cambiarlos.',
      'Atiende los tickets de sus equipos.',
      'Además ve todos los equipos y reasigna.',
      'Además lo configura. Vale para todas las aplicaciones.',
    ]);
    await choose(dialog, 'role-choice', 'PRODUCT_ADMIN');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.changeRole', agentId: 'a2', productId: 'p1', role: 'PRODUCT_ADMIN' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('closes without asking when the role is the one it already is', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('says why the API refused and keeps the choice', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'MEMBERSHIP_NOT_FOUND' })) });
    const dialog = await open(wrapper);
    await choose(dialog, 'role-choice', 'AGENT');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.MEMBERSHIP_NOT_FOUND);
    expect(chosen(dialog, 'role-choice')).toBe('AGENT');
    wrapper.unmount();
  });

  it('starts again from the current role each time it is opened', async () => {
    const { wrapper } = make();
    let dialog = await open(wrapper);
    await choose(dialog, 'role-choice', 'AGENT');
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper);
    expect(chosen(dialog, 'role-choice')).toBe('SUPERVISOR');
    wrapper.unmount();
  });
});

describe('the providers of a link', () => {
  const openLink = async (wrapper: W) => {
    await press(row(wrapper, 'Barbara'), 'link-identity');
    return dialogOf(wrapper, 'Vincular una identidad a Barbara');
  };

  it('says it is loading the providers, and sends nothing, while they are being read', async () => {
    const { wrapper, submit } = make({ props: { providers: [], providersStatus: 'loading' } });
    const dialog = await openLink(wrapper);
    expect(dialog.get('[data-part="providers-loading"]').text()).toBe(es.platform.agents.providersLoading);
    expect(dialog.find('[data-part="no-providers"]').exists()).toBe(false);
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says why they could not be read, never "no providers configured", and offers to read them again', async () => {
    const { wrapper } = make({ props: { providers: [], providersStatus: 'error', providersError: 'API_UNREACHABLE' } });
    const dialog = await openLink(wrapper);
    expect(dialog.get('[data-part="providers-error"]').text()).toContain(es.errors.API_UNREACHABLE);
    expect(dialog.find('[data-part="no-providers"]').exists()).toBe(false);
    await dialog.get('[data-part="retry-providers"]').trigger('click');
    expect(wrapper.emitted('retry-providers')).toHaveLength(1);
    wrapper.unmount();
  });
});

describe('a list that could not be read again', () => {
  it('says the rows may be old and offers to read them again, only when it happened', async () => {
    const { wrapper } = make();
    expect(wrapper.find('[data-part="stale"]').exists()).toBe(false);
    wrapper.unmount();
    const stale = make({ props: { stale: true } });
    expect(stale.wrapper.get('[data-part="stale"]').text()).toContain(es.platform.more.stale);
    await stale.wrapper.get('[data-part="reload"]').trigger('click');
    expect(stale.wrapper.emitted('reload')).toHaveLength(1);
    stale.wrapper.unmount();
  });
});

const twoProducts = [...products.filter((product) => product.active), { id: 'p4', name: 'Beta', prefix: 'BET', active: true }];

describe('giving a role', () => {
  const open = async (wrapper: W, name: string) => {
    await press(row(wrapper, name), 'grant-role');
    return dialogOf(wrapper, `Dar un rol a ${name}`);
  };
  const productOptions = (dialog: ReturnType<typeof dialogOf>) => dialog.findAll('[data-part="product"] option').map((o) => o.text());
  const productValue = (dialog: ReturnType<typeof dialogOf>) => (dialog.get('[data-part="product"] select').element as HTMLSelectElement).value;
  const makeTwo = (props: Record<string, unknown> = {}, submit?: (action: ConfigAction) => Promise<ConfigOutcome>) => make({ props: { products: twoProducts, ...props }, ...(submit === undefined ? {} : { submit }) });

  it('asks the application, the product and the role, explaining each, starting on Desk and Agent', async () => {
    const { wrapper } = makeTwo();
    const dialog = await open(wrapper, 'Barbara');
    expect(choices(dialog, 'application-choice')).toEqual(['Desk', 'Dojo', 'Shirase']);
    expect(dialog.get('[data-part="application-choice"]').text()).toContain('Tickets y respuestas a los clientes');
    expect(dialog.get('[data-part="application-choice"]').text()).toContain('Artículos, cursos y certificados');
    expect(chosen(dialog, 'application-choice')).toBe('desk');
    expect(productOptions(dialog)).toEqual([es.platform.agents.productChoose, 'Alfa', 'Beta']);
    expect(choices(dialog, 'role-choice')).toEqual(['Lector', 'Agente', 'Supervisor', 'Administrador del producto']);
    expect(chosen(dialog, 'role-choice')).toBe('AGENT');
    wrapper.unmount();
  });

  it('changes the products and the roles with the application, Author unless another is chosen', async () => {
    const { wrapper, submit } = makeTwo();
    const dialog = await open(wrapper, 'Barbara');
    await choose(dialog, 'application-choice', 'dojo');
    expect(productOptions(dialog)).toEqual([es.platform.agents.productChoose, 'Alfa', 'Beta', 'iBuilder']);
    expect(choices(dialog, 'role-choice')).toEqual(['Autor', 'Editor']);
    expect(chosen(dialog, 'role-choice')).toBe('AUTHOR');
    await dialog.get('[data-part="product"] select').setValue('p1');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.grantKnowledgeRole', agentId: 'a2', productId: 'p1', role: 'AUTHOR' });
    wrapper.unmount();
  });

  it('starts on the application of the filter', async () => {
    const { wrapper } = makeTwo({ application: 'dojo' });
    const dialog = await open(wrapper, 'Barbara');
    expect(chosen(dialog, 'application-choice')).toBe('dojo');
    expect(chosen(dialog, 'role-choice')).toBe('AUTHOR');
    wrapper.unmount();
  });

  it('chooses the product when there is only one', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper, 'Barbara');
    expect(productValue(dialog)).toBe('p2');
    wrapper.unmount();
  });

  it('sends the product and the role chosen, and closes', async () => {
    const { wrapper, submit } = makeTwo();
    const dialog = await open(wrapper, 'Barbara');
    await dialog.get('[data-part="product"] select').setValue('p2');
    await choose(dialog, 'role-choice', 'PRODUCT_ADMIN');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.grantRole', agentId: 'a2', productId: 'p2', role: 'PRODUCT_ADMIN' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('asks for a product before sending', async () => {
    const { wrapper, submit } = makeTwo();
    const dialog = await open(wrapper, 'Barbara');
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.productRequired);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says there is nowhere left to give a role in that application, and sends nothing', async () => {
    const { wrapper, submit } = make({ list: [agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }], memberships: [{ productId: 'p1', role: 'AGENT' }, { productId: 'p2', role: 'AGENT' }] })] });
    const dialog = await open(wrapper, 'Barbara');
    expect(dialog.get('[data-part="no-products"]').text()).toBe('Barbara ya tiene un rol en todos los productos activos de Desk.');
    expect(dialog.find('[data-part="role-choice"]').exists()).toBe(false);
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    await choose(dialog, 'application-choice', 'dojo');
    expect(dialog.find('[data-part="no-products"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers no product to who administers it already, in either application', async () => {
    const { wrapper } = make({ list: [agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }], memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }] })] });
    const dialog = await open(wrapper, 'Barbara');
    expect(productOptions(dialog)).toEqual([es.platform.agents.productChoose, 'Alfa']);
    await choose(dialog, 'application-choice', 'dojo');
    expect(productOptions(dialog)).toEqual([es.platform.agents.productChoose, 'Alfa']);
    wrapper.unmount();
  });

  // ADR-0173 §9 (design 24A): no product, one role, and what it does not give.
  it('gives the role Publicador of Shirase without a product, saying it gives no access to tickets', async () => {
    const { wrapper, submit } = makeTwo();
    const dialog = await open(wrapper, 'Barbara');
    await choose(dialog, 'application-choice', 'shirase');
    expect(dialog.find('[data-part="product"]').exists()).toBe(false);
    expect(choices(dialog, 'role-choice')).toEqual(['Publicador']);
    expect(chosen(dialog, 'role-choice')).toBe('PUBLISHER');
    expect(dialog.get('[data-part="publisher-note"]').text()).toContain('No da acceso a los tickets: solo ve cuántos hay vinculados a cada comunicado.');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.grantPublisher', agentId: 'a2' });
    wrapper.unmount();
  });

  it('says the person is Publicador already, and sends nothing', async () => {
    const { wrapper, submit } = make({ list: [agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }], bulletinPublisher: true })] });
    const dialog = await open(wrapper, 'Barbara');
    await choose(dialog, 'application-choice', 'shirase');
    expect(dialog.get('[data-part="already-publisher"]').text()).toBe('Barbara ya tiene el rol Publicador.');
    expect(dialog.find('[data-part="role-choice"]').exists()).toBe(false);
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says that who administers the organization publishes already, in their line and in the dialog', async () => {
    const { wrapper, submit } = make({ list: [agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }], platformAdmin: true })] });
    const access = row(wrapper, 'Barbara').get('[data-part="access"]');
    expect(access.get('[data-part="application"]').text()).toBe('Shirase');
    expect(access.get('[data-part="administers"]').text()).toBe('Administra la organización: ya puede publicar');
    expect(access.find('[data-part="role"]').exists()).toBe(false);
    const dialog = await open(wrapper, 'Barbara');
    await choose(dialog, 'application-choice', 'shirase');
    expect(dialog.get('[data-part="already-publisher"]').text()).toBe('Barbara administra la organización: ya puede publicar.');
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says why the API refused and keeps the choice', async () => {
    const { wrapper } = makeTwo({}, vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'MEMBERSHIP_ALREADY_EXISTS' })));
    const dialog = await open(wrapper, 'Barbara');
    await dialog.get('[data-part="product"] select').setValue('p2');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.MEMBERSHIP_ALREADY_EXISTS);
    expect(productValue(dialog)).toBe('p2');
    wrapper.unmount();
  });

  it('starts empty each time it is opened', async () => {
    const { wrapper } = makeTwo();
    let dialog = await open(wrapper, 'Barbara');
    await dialog.get('[data-part="product"] select').setValue('p2');
    await choose(dialog, 'role-choice', 'VIEWER');
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper, 'Barbara');
    expect([productValue(dialog), chosen(dialog, 'role-choice')]).toEqual(['', 'AGENT']);
    wrapper.unmount();
  });
});

describe('removing a role', () => {
  it('asks first, naming the person, the role and the product, and then removes it', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Barbara').get('[data-part="revoke-role"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Quitar el rol de Barbara');
    expect(dialog.text()).toContain('Barbara dejará de ser Supervisor en iBuilder');
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.revokeRole', agentId: 'a2', productId: 'p1' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('labels the button with the person, the role and the product, for a screen reader', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Barbara').get('[data-part="revoke-role"]').attributes('aria-label')).toBe('Quitar el rol Supervisor de Barbara en iBuilder');
    wrapper.unmount();
  });

  it('says why the API refused', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'MEMBERSHIP_NOT_FOUND' })) });
    await row(wrapper, 'Barbara').get('[data-part="revoke-role"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Quitar el rol de Barbara');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.MEMBERSHIP_NOT_FOUND);
    wrapper.unmount();
  });
});

describe('linking an identity', () => {
  const open = async (wrapper: W, name: string) => {
    await press(row(wrapper, name), 'link-identity');
    return dialogOf(wrapper, `Vincular una identidad a ${name}`);
  };

  it('chooses among the providers of the panel and asks for the identifier, not an e-mail', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper, 'Barbara');
    expect(dialog.findAll('[data-part="provider"] option').map((o) => o.text())).toEqual([es.platform.agents.providerChoose, 'Development']);
    expect(dialog.text()).toContain(es.platform.agents.subjectHint);
    wrapper.unmount();
  });

  it('says which accounts are linked already, since the table no longer does', async () => {
    const { wrapper } = make();
    expect((await open(wrapper, 'Barbara')).get('[data-part="linked-accounts"]').text()).toBe('Ya tiene vinculadas: Development.');
    wrapper.unmount();
    const none = make({ list: [agent({ id: 'a2', displayName: 'Barbara' })] });
    expect((await open(none.wrapper, 'Barbara')).get('[data-part="linked-accounts"]').text()).toBe(es.platform.agents.noLinkedAccounts);
    none.wrapper.unmount();
  });

  it('sends the provider and the identifier trimmed, and closes', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Barbara');
    await dialog.get('[data-part="provider"] select').setValue('dev-idp');
    await dialog.get('[data-part="subject"] input').setValue('  barbara-sub ');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.linkIdentity', agentId: 'a2', provider: 'dev-idp', subject: 'barbara-sub' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('asks for both before sending', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Barbara');
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.providerRequired);
    await dialog.get('[data-part="provider"] select').setValue('dev-idp');
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.subjectEmpty);
    await dialog.get('[data-part="subject"] input').setValue('x'.repeat(256));
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.agents.subjectTooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says there is no provider to choose when the panel has none', async () => {
    const { wrapper } = make({ props: { providers: [] } });
    const dialog = await open(wrapper, 'Barbara');
    expect(dialog.get('[data-part="no-providers"]').text()).toBe(es.platform.agents.noProviders);
    wrapper.unmount();
  });

  it('can be done on your own account', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper, 'Ada Admin');
    await dialog.get('[data-part="provider"] select').setValue('dev-idp');
    await dialog.get('[data-part="subject"] input').setValue('ada-second');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.linkIdentity', agentId: 'me', provider: 'dev-idp', subject: 'ada-second' });
    wrapper.unmount();
  });

  it('says the identity is taken when the API says so, keeping what was typed', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'IDENTITY_ALREADY_LINKED' })) });
    const dialog = await open(wrapper, 'Barbara');
    await dialog.get('[data-part="provider"] select').setValue('dev-idp');
    await dialog.get('[data-part="subject"] input').setValue('taken');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.IDENTITY_ALREADY_LINKED);
    expect((dialog.get('[data-part="subject"] input').element as HTMLInputElement).value).toBe('taken');
    wrapper.unmount();
  });
});

/** Opens the "more actions" menu of an agent's row: the platform mark and the deactivation are in it, out of the page until it is open. */
const openMore = async (wrapper: W, name: string): Promise<void> => void (await row(wrapper, name).get('[data-part="menu-trigger"]').trigger('click'));

// ADR-0191 §2: a permission of the organization, which opens «Privacidad» and no ticket.
describe('who attends the personal data requests', () => {
  it('is named after asking, which says what the permission gives and what it does not', async () => {
    const { wrapper, submit } = make();
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').get('[data-part="toggle-privacy-officer"]').text()).toBe('Hacer responsable de privacidad');
    await press(row(wrapper, 'Barbara'), 'toggle-privacy-officer');
    const dialog = dialogOf(wrapper, '¿Hacer a Barbara responsable de privacidad?');
    expect(dialog.text()).toContain('No le da acceso a la bandeja ni a los tickets.');
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.privacyOfficer', agentId: 'a2', privacyOfficer: true });
    wrapper.unmount();
  });

  it('is said under their name, and stops being it the same way', async () => {
    const { wrapper, submit } = make({ list: [agent({ id: 'me', displayName: 'Ada Admin' }), agent({ id: 'a2', displayName: 'Barbara', privacyOfficer: true })] });
    expect(facts(wrapper, 'Barbara').text()).toContain('Responsable de privacidad');
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').get('[data-part="toggle-privacy-officer"]').attributes('aria-label')).toBe('Quitar a Barbara la responsabilidad de privacidad');
    await press(row(wrapper, 'Barbara'), 'toggle-privacy-officer');
    await submitForm(dialogOf(wrapper, '¿Quitar a Barbara la responsabilidad de privacidad?'));
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.privacyOfficer', agentId: 'a2', privacyOfficer: false });
    wrapper.unmount();
  });
});

describe('the platform mark', () => {
  it('asks before making someone a platform administrator, and then does', async () => {
    const { wrapper, submit } = make();
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').get('[data-part="toggle-platform-admin"]').text()).toBe(es.platform.agents.makePlatformAdmin);
    await press(row(wrapper, 'Barbara'), 'toggle-platform-admin');
    const dialog = dialogOf(wrapper, '¿Hacer a Barbara administrador de la organización?');
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.platformAdmin', agentId: 'a2', platformAdmin: true });
    wrapper.unmount();
  });

  it('asks before taking the mark away, and says the last administrator stays when the API refuses', async () => {
    const list = [agent({ id: 'me', displayName: 'Ada Admin' }), agent({ id: 'a2', displayName: 'Barbara', platformAdmin: true })];
    const { wrapper, submit } = make({ list, submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'LAST_PLATFORM_ADMIN' })) });
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').get('[data-part="toggle-platform-admin"]').text()).toBe(es.platform.agents.removePlatformAdmin);
    await press(row(wrapper, 'Barbara'), 'toggle-platform-admin');
    const dialog = dialogOf(wrapper, '¿Quitar la administración de la organización a Barbara?');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.platformAdmin', agentId: 'a2', platformAdmin: false });
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.LAST_PLATFORM_ADMIN);
    wrapper.unmount();
  });
});

// ADR-0102 §2.10: an administrator removes (never replaces) another agent's image, with a reason the agent is told.
describe('removing the image of another agent', () => {
  const ME = '00000000-0000-7000-8000-0000000000e1';
  const BARBARA = '00000000-0000-7000-8000-0000000000e2';
  const DORA = '00000000-0000-7000-8000-0000000000e3';
  const avatarOf = (id: string) => ({ version: 3, url64: `/v1/agents/${id}/avatar?size=64&v=3`, url256: `/v1/agents/${id}/avatar?size=256&v=3` });
  const withImages: Agent[] = [
    agent({ id: ME, displayName: 'Ada Admin', platformAdmin: true, identities: [{ provider: 'dev-idp' }], avatar: avatarOf(ME) }),
    agent({ id: BARBARA, displayName: 'Barbara', memberships: [{ productId: 'p1', role: 'SUPERVISOR' }], identities: [{ provider: 'dev-idp' }], avatar: avatarOf(BARBARA) }),
    agent({ id: DORA, displayName: 'Dora', identities: [{ provider: 'dev-idp' }] }),
  ];
  const makeWithImages = (submit?: (action: ConfigAction) => Promise<ConfigOutcome>) => make({ list: withImages, props: { meId: ME }, ...(submit === undefined ? {} : { submit }) });
  const title = '¿Quitar la imagen de Barbara?';

  it('is never offered on your own row, though it is active and has an image: your own image is removed from your profile', async () => {
    const { wrapper } = makeWithImages();
    const mine = row(wrapper, 'Ada Admin');
    expect(mine.get('[data-part="facts"]').text()).not.toContain('Desactivado');
    expect(mine.get('[data-part="agent-mark"] img').attributes('src')).toBe(`/api/agents/${ME}/avatar?size=64&v=3`);
    // Every action of the row, the ones of its menu included: a menu keeps its actions out of the page until it is open.
    await openMore(wrapper, 'Ada Admin');
    const actions = row(wrapper, 'Ada Admin').get('[data-part="menu-panel"]').findAll('button').map((b) => b.attributes('data-part'));
    expect(actions).not.toContain('remove-avatar');
    expect(actions).toEqual(['link-identity', 'invite']);
    wrapper.unmount();
  });

  it('is offered in the menu of another agent who has an image, with the removals, never on an agent without one', async () => {
    const { wrapper } = makeWithImages();
    await openMore(wrapper, 'Barbara');
    const remove = row(wrapper, 'Barbara').get('[data-part="danger-zone"] [data-part="remove-avatar"]');
    expect(remove.attributes('aria-label')).toBe('Quitar la imagen de Barbara');
    expect(row(wrapper, 'Barbara').findAll('[data-part="danger-zone"] button').map((b) => b.attributes('data-part'))).toEqual(['remove-avatar', 'deactivate']);
    await openMore(wrapper, 'Dora');
    expect(row(wrapper, 'Dora').find('[data-part="remove-avatar"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says what it means, asks for a reason of the closed set, and only then removes it with that reason', async () => {
    const { wrapper, submit } = makeWithImages();
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'remove-avatar');
    const dialog = dialogOf(wrapper, title);
    expect(dialog.text()).toContain('Barbara recibe un aviso con el motivo');
    expect(dialog.findAll('[data-part="avatar-removal-reason"] option').map((o) => o.text())).toEqual([es.platform.agents.removeAvatarReasonChoose, 'Contenido inapropiado', 'Suplantación de identidad', 'Otro motivo']);
    await submitForm(dialog);
    expect(submit).not.toHaveBeenCalled();
    expect(dialog.get('[data-part="avatar-removal-reason"] [data-part="error"]').text()).toBe(es.platform.agents.removeAvatarReasonRequired);
    await dialog.get('[data-part="avatar-removal-reason"] select').setValue('IMPERSONATION');
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.removeAvatar', agentId: BARBARA, reason: 'IMPERSONATION' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('keeps the dialog open with a refusal in words, and starts the next one clean', async () => {
    const { wrapper } = makeWithImages(vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'INSUFFICIENT_ROLE' })));
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'remove-avatar');
    await dialogOf(wrapper, title).get('[data-part="avatar-removal-reason"] select').setValue('OTHER');
    await submitForm(dialogOf(wrapper, title));
    expect((dialogOf(wrapper, title).element as HTMLDialogElement).open).toBe(true);
    expect(dialogOf(wrapper, title).find('[data-part="error"]').exists()).toBe(true);
    await dialogOf(wrapper, title).get('[data-part="cancel"]').trigger('click');
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'remove-avatar');
    expect(dialogOf(wrapper, title).find('[data-part="error"]').exists()).toBe(false);
    expect((dialogOf(wrapper, title).get('[data-part="avatar-removal-reason"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });
});

describe('deactivating an agent', () => {
  it('says what it means first, and only then does it', async () => {
    const { wrapper, submit } = make();
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'deactivate');
    const dialog = dialogOf(wrapper, '¿Desactivar a Barbara?');
    expect(dialog.text()).toContain(es.platform.agents.deactivateText);
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.deactivate', agentId: 'a2' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('does not carry a refusal into the next dialog', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'AGENT_NOT_FOUND' })) });
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'deactivate');
    await submitForm(dialogOf(wrapper, '¿Desactivar a Barbara?'));
    await dialogOf(wrapper, '¿Desactivar a Barbara?').get('[data-part="cancel"]').trigger('click');
    await openMore(wrapper, 'Barbara');
    await press(row(wrapper, 'Barbara'), 'toggle-platform-admin');
    expect(dialogOf(wrapper, '¿Hacer a Barbara administrador de la organización?').find('[data-part="error"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('reactivating an agent', () => {
  it('says what it means first (access comes back, sessions, teams, image and preferences do not), and only then does it', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Carlos').get('[data-part="reactivate"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Reactivar a Carlos?');
    expect(dialog.text()).toContain(es.platform.agents.reactivateText);
    // ADR-0102 §9.2: the reactivation erases the image and the preferences.
    expect(dialog.text()).toContain('se muestran sus iniciales y se usan las preferencias por defecto');
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.reactivate', agentId: 'a3' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('says a refusal of the API in words, in the dialog', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'AGENT_NOT_FOUND' })) });
    await row(wrapper, 'Carlos').get('[data-part="reactivate"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Reactivar a Carlos?');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.AGENT_NOT_FOUND);
    wrapper.unmount();
  });

  it('says in words that another agent holds one of their identities (409 IDENTITY_ALREADY_LINKED), and stays open', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'IDENTITY_ALREADY_LINKED' })) });
    await row(wrapper, 'Carlos').get('[data-part="reactivate"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Reactivar a Carlos?');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.IDENTITY_ALREADY_LINKED);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});

// ADR-0069 §10: the administrator hands the agent a one-time link to link the account they sign in with.
describe('inviting an agent to link their account', () => {
  // What the page hands over: the organization's usable providers of the code flow (`invitationProvidersOf`).
  const codeFlow = [
    { name: 'google', label: 'Google' },
    { name: 'entra', label: 'Entra ID' },
  ];
  const LINK = 'https://desk.example.com/invitation?provider=google#Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';
  const issued: IssuedInvitation = { ok: true, link: LINK, expiresAt: '2026-10-22T12:00:00.000Z' };
  const inviteDialog = (wrapper: W) => dialogOf(wrapper, 'Invitar a Barbara a vincular su cuenta');
  async function openInvite(issueInvitation = vi.fn<(agentId: string, provider: string) => Promise<IssuedInvitation>>(() => Promise.resolve(issued)), extra: Record<string, unknown> = {}) {
    const made = make({ props: { inviteProviders: codeFlow, issueInvitation, ...extra } });
    await press(row(made.wrapper, 'Barbara'), 'invite');
    return { ...made, issueInvitation };
  }
  // The copy tests replace the browser's clipboard; it is put back after each one, so no other test sees the stub.
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  afterEach(() => {
    if (clipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard');
    else Object.defineProperty(navigator, 'clipboard', clipboard);
  });

  it('offers it on every active agent, your own account included (ADR-0069 §1), named after them, and never on a deactivated one', async () => {
    const { wrapper } = make({ props: { inviteProviders: codeFlow } });
    await openMore(wrapper, 'Barbara');
    expect(row(wrapper, 'Barbara').get('[data-part="invite"]').text()).toBe(es.platform.agents.invite);
    expect(row(wrapper, 'Barbara').get('[data-part="invite"]').attributes('aria-label')).toBe('Invitar a Barbara a vincular su cuenta');
    await openMore(wrapper, 'Ada Admin');
    expect(row(wrapper, 'Ada Admin').find('[data-part="invite"]').exists()).toBe(true);
    expect(row(wrapper, 'Carlos').find('[data-part="invite"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers only the providers of the code flow, never a bridge', async () => {
    const { wrapper } = await openInvite();
    expect(inviteDialog(wrapper).findAll('[data-part="invite-provider"] option').map((o) => o.text())).toEqual([es.platform.agents.providerChoose, 'Google', 'Entra ID']);
    wrapper.unmount();
  });

  it('says the providers are loading, or why they could not be read and reads them again on retry, never "none"', async () => {
    const loading = await openInvite(undefined, { inviteProviders: [], inviteProvidersStatus: 'loading' });
    expect(inviteDialog(loading.wrapper).get('[data-part="invite-providers-loading"]').text()).toBe(es.platform.agents.providersLoading);
    expect(inviteDialog(loading.wrapper).find('[data-part="no-invite-providers"]').exists()).toBe(false);
    loading.wrapper.unmount();
    const failed = await openInvite(undefined, { inviteProviders: [], inviteProvidersStatus: 'error', inviteProvidersError: 'API_UNREACHABLE' });
    expect(inviteDialog(failed.wrapper).get('[data-part="invite-providers-error"]').text()).toContain(es.errors.API_UNREACHABLE);
    await inviteDialog(failed.wrapper).get('[data-part="retry-invite-providers"]').trigger('click');
    expect(failed.wrapper.emitted('retry-invite-providers')).toHaveLength(1);
    failed.wrapper.unmount();
  });

  it('says when the organization has no provider an invitation can use', async () => {
    const { wrapper } = await openInvite(undefined, { inviteProviders: [] });
    expect(inviteDialog(wrapper).get('[data-part="no-invite-providers"]').text()).toBe(es.platform.agents.noInviteProviders);
    wrapper.unmount();
  });

  it('asks for a provider before it issues one', async () => {
    const { wrapper, issueInvitation } = await openInvite();
    await submitForm(inviteDialog(wrapper));
    expect(issueInvitation).not.toHaveBeenCalled();
    expect(inviteDialog(wrapper).text()).toContain(es.platform.agents.providerRequired);
    wrapper.unmount();
  });

  it('issues it for the chosen provider and shows the link once, with its expiry and a button to copy it', async () => {
    const { wrapper, issueInvitation } = await openInvite();
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    expect(issueInvitation).toHaveBeenCalledWith('a2', 'google');
    const shown = wrapper.get('[data-part="invitation-link"]');
    expect((shown.get('input').element as HTMLInputElement).value).toBe(LINK);
    expect(shown.text()).toContain(es.platform.agents.invitationLink.warning);
    expect(shown.get('[data-part="invitation-expires"]').text()).toContain('2026');
    expect(wrapper.emitted('invited')).toHaveLength(1);
    wrapper.unmount();
  });

  it('copies the link to the clipboard, and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { wrapper } = await openInvite();
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    await wrapper.get('[data-part="invitation-link"] [data-part="copy"]').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(wrapper.get('[data-part="copied"]').text()).toBe(es.platform.agents.invitationLink.copied);
    wrapper.unmount();
  });

  it('says to select and copy it by hand when the clipboard refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) }, configurable: true });
    const { wrapper } = await openInvite();
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    await wrapper.get('[data-part="invitation-link"] [data-part="copy"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="copy-failed"]').text()).toBe(es.platform.agents.invitationLink.copyFailed);
    wrapper.unmount();
  });

  it('forgets the link when its dialog is closed', async () => {
    const { wrapper } = await openInvite();
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    await wrapper.get('[data-part="invitation-link"] [data-part="done"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="invitation-link"]').exists()).toBe(false);
    expect(wrapper.html()).not.toContain(LINK);
    wrapper.unmount();
  });

  it('ignores an answer that arrives after its dialog was closed, and never lets it hold or close a newer dialog', async () => {
    let answerFirst: (answer: IssuedInvitation) => void = () => undefined;
    const issueInvitation = vi
      .fn<(agentId: string, provider: string) => Promise<IssuedInvitation>>()
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockImplementation(() => Promise.resolve(issued));
    const { wrapper } = make({ list: [...agents, agent({ id: 'a4', displayName: 'Dora' })], props: { inviteProviders: codeFlow, issueInvitation } });
    await press(row(wrapper, 'Barbara'), 'invite');
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    await inviteDialog(wrapper).get('[data-part="cancel"]').trigger('click');
    await press(row(wrapper, 'Dora'), 'invite');
    const dora = dialogOf(wrapper, 'Invitar a Dora a vincular su cuenta');
    await dora.get('[data-part="invite-provider"] select').setValue('entra');
    await submitForm(dora);
    expect(issueInvitation).toHaveBeenLastCalledWith('a4', 'entra');
    expect((wrapper.get('[data-part="invitation-link"] input').element as HTMLInputElement).value).toBe(LINK);
    answerFirst({ ok: true, link: 'https://desk.example.com/invitation?provider=google#stale', expiresAt: '2026-10-22T12:00:00.000Z' });
    await flushPromises();
    expect((wrapper.get('[data-part="invitation-link"] input').element as HTMLInputElement).value).toBe(LINK);
    expect(wrapper.html()).not.toContain('#stale');
    wrapper.unmount();
  });

  it('shows no link when its dialog was closed before the answer, and leaves a dialog opened since then open', async () => {
    let answer: (answer: IssuedInvitation) => void = () => undefined;
    const issueInvitation = vi.fn<(agentId: string, provider: string) => Promise<IssuedInvitation>>(() => new Promise((resolve) => (answer = resolve)));
    const { wrapper } = make({ list: [...agents, agent({ id: 'a4', displayName: 'Dora' })], props: { inviteProviders: codeFlow, issueInvitation } });
    await press(row(wrapper, 'Barbara'), 'invite');
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    await inviteDialog(wrapper).get('[data-part="cancel"]').trigger('click');
    await press(row(wrapper, 'Dora'), 'invite');
    answer({ ok: false, code: 'AGENT_INACTIVE' });
    await flushPromises();
    const dora = dialogOf(wrapper, 'Invitar a Dora a vincular su cuenta');
    expect((dora.element as HTMLDialogElement).open).toBe(true);
    expect(dora.find('[data-part="error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="invitation-link"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each(['AGENT_INACTIVE', 'INVITATION_PROVIDER_NOT_ALLOWED'])('says in words why the API refused it (%s), and keeps the dialog open', async (code) => {
    const { wrapper } = await openInvite(vi.fn((): Promise<IssuedInvitation> => Promise.resolve({ ok: false, code })));
    await inviteDialog(wrapper).get('[data-part="invite-provider"] select').setValue('google');
    await submitForm(inviteDialog(wrapper));
    expect(inviteDialog(wrapper).get('[data-part="error"]').text()).toBe((es.errors as Record<string, string>)[code]);
    expect(wrapper.find('[data-part="invitation-link"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows a live invitation under the name with its expiry, and revokes it from the menu after asking', async () => {
    const list = [agent({ id: 'a2', displayName: 'Barbara', invitation: { expiresAt: '2026-10-22T12:00:00.000Z' } })];
    const { wrapper, submit } = make({ list, props: { inviteProviders: codeFlow } });
    expect(row(wrapper, 'Barbara').get('[data-part="invitation"]').text()).toContain('2026');
    expect(row(wrapper, 'Barbara').findAll('[data-part="actions"] > button').map((b) => b.attributes('data-part'))).toEqual(['grant-role']);
    await press(row(wrapper, 'Barbara'), 'revoke-invitation');
    const confirmation = dialogOf(wrapper, 'Revocar la invitación de Barbara');
    expect(confirmation.text()).toContain(es.platform.agents.revokeInvitationText);
    await submitForm(confirmation);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.revokeInvitation', agentId: 'a2' });
    wrapper.unmount();
  });

  it('shows no invitation on a row without one', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Barbara').find('[data-part="invitation"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0170 §9: a person has one role in Desk and another in Dojo, and the screen shows every one in the line of its application.
describe('the accesses of a person', () => {
  const people: Agent[] = [
    agent({ id: 'a2', displayName: 'Barbara', memberships: [{ productId: 'p1', role: 'SUPERVISOR' }], knowledgeMemberships: [{ productId: 'p1', role: 'EDITOR' }, { productId: 'p2', role: 'AUTHOR' }], identities: [{ provider: 'dev-idp' }] }),
    agent({ id: 'a4', displayName: 'Olga', memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }], identities: [{ provider: 'dev-idp' }] }),
  ];
  const lines = (wrapper: W, name: string) => row(wrapper, name).findAll('[data-part="access"]').map((line) => [line.get('[data-part="application"]').text(), line.findAll('.chip__text').map((chip) => chip.text())]);

  it('has one line per application the person uses, in the order of the panel, and «Todas» for who administers a product, with every role', () => {
    const { wrapper } = make({ list: people, props: { application: 'dojo' } });
    expect(lines(wrapper, 'Barbara')).toEqual([['Desk', ['iBuilder · Supervisor']], ['Dojo', ['Alfa · Autor', 'iBuilder · Editor']]]);
    expect(lines(wrapper, 'Olga')).toEqual([['Todas', ['iBuilder · Administrador del producto']]]);
    wrapper.unmount();
  });

  it('changes and removes a role of Dojo, and says the one in Desk stays', async () => {
    const { wrapper, submit } = make({ list: people });
    const editor = () => row(wrapper, 'Barbara').findAll('[data-part="role"]').find((chip) => chip.text().includes('Editor'))!;
    await editor().get('[data-part="change-role"]').trigger('click');
    const change = dialogOf(wrapper, 'Cambiar el rol de Barbara en iBuilder');
    expect(choices(change, 'role-choice')).toEqual(['Autor', 'Editor']);
    await choose(change, 'role-choice', 'AUTHOR');
    await submitForm(change);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.changeKnowledgeRole', agentId: 'a2', productId: 'p1', role: 'AUTHOR' });
    await editor().get('[data-part="revoke-role"]').trigger('click');
    const revoke = dialogOf(wrapper, 'Quitar el rol de Barbara');
    expect(revoke.text()).toContain('Barbara dejará de ser Editor en Dojo para iBuilder.');
    await submitForm(revoke);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'agent.revokeKnowledgeRole', agentId: 'a2', productId: 'p1' });
    wrapper.unmount();
  });

  // ADR-0173 §9 (design 23A): one line more, removed like the others and never changed.
  it('lists the Publicador in the line of Shirase and removes it, saying what stops', async () => {
    const { wrapper, submit } = make({ list: [agent({ id: 'a2', displayName: 'Barbara', identities: [{ provider: 'dev-idp' }], bulletinPublisher: true })] });
    expect(lines(wrapper, 'Barbara')).toEqual([['Shirase', ['Publicador']]]);
    const chip = row(wrapper, 'Barbara').get('[data-part="role"]');
    expect(chip.find('[data-part="change-role"]').exists()).toBe(false);
    expect(chip.get('[data-part="revoke-role"]').attributes('aria-label')).toBe('Quitar el rol Publicador de Barbara');
    await chip.get('[data-part="revoke-role"]').trigger('click');
    const revoke = dialogOf(wrapper, 'Quitar el rol de Barbara');
    expect(revoke.text()).toContain('Barbara dejará de publicar, actualizar y cerrar comunicados.');
    await submitForm(revoke);
    expect(submit).toHaveBeenLastCalledWith({ kind: 'agent.revokePublisher', agentId: 'a2' });
    wrapper.unmount();
  });

  it('offers no way to remove it from your own account', () => {
    const { wrapper } = make({ list: [agent({ id: 'me', displayName: 'Grace', bulletinPublisher: true })] });
    expect(row(wrapper, 'Grace').find('[data-part="revoke-role"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('changes a product administrator in the roles of Desk', async () => {
    const { wrapper, submit } = make({ list: people });
    await row(wrapper, 'Olga').get('[data-part="change-role"]').trigger('click');
    const change = dialogOf(wrapper, 'Cambiar el rol de Olga en iBuilder');
    await choose(change, 'role-choice', 'AGENT');
    await submitForm(change);
    expect(submit).toHaveBeenCalledWith({ kind: 'agent.changeRole', agentId: 'a4', productId: 'p1', role: 'AGENT' });
    wrapper.unmount();
  });
});
