// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Status } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import StatusesPanel from '../StatusesPanel.vue';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
const statuses: Status[] = [
  status('s-new', 'Nuevo', 'NEW'),
  status('s-new2', 'Nuevo urgente', 'NEW'),
  status('s-open', 'En progreso', 'OPEN'),
  status('s-reopen', 'Reabierto', 'OPEN', { syncRole: 'REOPEN' }),
  status('s-old', 'Antiguo', 'OPEN', { archived: true }),
  status('s-hold', 'Esperando proveedor', 'ON_HOLD'),
];
const ok: ConfigOutcome = { ok: true };

function make(submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok))) {
  const wrapper = mount(StatusesPanel, { props: { productId: 'p', statuses, defaultNewStatusId: 's-new', submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const section = (wrapper: W, category: string) => wrapper.get(`tbody[data-category="${category}"]`);
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.find('[data-part="name"]').exists() && r.get('[data-part="name"]').text() === name)!;
/** The secondary actions of a status live in its «⋯» menu: opens it and gives the row. */
const openMenu = async (wrapper: W, name: string) => {
  await row(wrapper, name).get('[data-part="status-menu"]').trigger('click');
  return row(wrapper, name);
};
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the statuses of a product', () => {
  it('shows the six fixed categories in order in one table, a seal row heading each, so the catalog is read by category and not by name', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('table')).toHaveLength(1);
    expect(wrapper.findAll('tbody[data-category]').map((s) => s.attributes('data-category'))).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    const head = section(wrapper, 'OPEN').get('tr:first-child th');
    expect(head.attributes('scope')).toBe('rowgroup');
    expect(head.attributes('colspan')).toBe('3');
    expect(head.find('.seal').exists()).toBe(true);
    expect(section(wrapper, 'NEW').findAll('[data-part="name"]').map((n) => n.text())).toEqual(['Nuevo', 'Nuevo urgente']);
    expect(section(wrapper, 'CLOSED').get('.state').text()).toContain(es.config.statuses.categoryEmpty); // the shared empty state, not a loose line
    wrapper.unmount();
  });

  it('marks the default status, a sync role and an archived status in words', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Nuevo').get('[data-part="default"]').text()).toBe('Por defecto');
    expect(row(wrapper, 'Nuevo urgente').find('[data-part="default"]').exists()).toBe(false);
    expect(row(wrapper, 'Reabierto').get('[data-part="sync-role"]').text()).toBe('Reapertura');
    expect(row(wrapper, 'Antiguo').get('[data-part="archived"]').text()).toBe('Archivado');
    wrapper.unmount();
  });

  it('offers on each status, in its «⋯» menu, only what the API would not refuse for certain', async () => {
    const { wrapper } = make();
    const actions = async (name: string) => {
      if (!row(wrapper, name).find('[data-part="status-menu"]').exists()) return [];
      const opened = await openMenu(wrapper, name);
      return ['make-default', 'rename', 'archive'].filter((part) => opened.find(`[data-part="${part}"]`).exists());
    };
    expect(await actions('En progreso')).toEqual(['rename', 'archive']);
    expect(await actions('Nuevo')).toEqual(['rename']); // the default status is not archived, and is the default already
    expect(await actions('Nuevo urgente')).toEqual(['make-default', 'rename', 'archive']);
    expect(await actions('Reabierto')).toEqual(['rename']); // a sync role keeps it alive
    expect(await actions('Antiguo')).toEqual([]); // no menu at all
    wrapper.unmount();
  });

  it('keeps the actions column narrow: a named «⋯» per row, no wide column of buttons', () => {
    const { wrapper } = make();
    expect(wrapper.find('th.cfg-table__actions').exists()).toBe(false);
    expect(row(wrapper, 'En progreso').get('[data-part="status-menu"]').attributes('aria-label')).toBe(es.config.statuses.more.replace('{status}', 'En progreso'));
    expect(row(wrapper, 'En progreso').find('[data-part="rename"]').exists()).toBe(false); // closed until asked
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'En progreso').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Estado', 'Detalle', 'Acciones']);
    wrapper.unmount();
  });
});

describe('adding a status', () => {
  const open = async (wrapper: W) => {
    await wrapper.get('[data-part="new-status"]').trigger('click');
    return dialogOf(wrapper, 'Nuevo estado');
  };

  it('asks for a name and one of the six categories and sends them', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    expect(dialog.findAll('option').map((o) => o.text())).toEqual(['Nuevo', 'Abierto', 'Esperando al cliente', 'En pausa', 'Resuelto', 'Cerrado']);
    await dialog.get('[data-part="status-name"] input').setValue('  Esperando legal ');
    await dialog.get('select').setValue('ON_HOLD');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'status.add', productId: 'p', name: 'Esperando legal', category: 'ON_HOLD' });
    wrapper.unmount();
  });

  // F74: closing on success was never asserted.
  it('closes when the API accepts, and starts empty the next time it is opened', async () => {
    const { wrapper } = make();
    let dialog = await open(wrapper);
    await dialog.get('[data-part="status-name"] input').setValue('Esperando legal');
    await dialog.get('select').setValue('ON_HOLD');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    dialog = await open(wrapper);
    expect((dialog.get('[data-part="status-name"] input').element as HTMLInputElement).value).toBe('');
    expect((dialog.get('select').element as HTMLSelectElement).value).toBe('OPEN'); // the category it opens on
    wrapper.unmount();
  });

  it('refuses a name over 100 characters before asking', async () => {
    const { wrapper, submit } = make();
    const dialog = await open(wrapper);
    await dialog.get('[data-part="status-name"] input').setValue('x'.repeat(101));
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.tooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not send a blank name, and stays open with the words of the API when the name is taken', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'STATUS_NAME_TAKEN' }));
    const { wrapper } = make(submit);
    const dialog = await open(wrapper);
    await dialog.get('[data-part="status-name"] input').setValue('  ');
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain(es.config.name.empty);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('[data-part="status-name"] input').setValue('Nuevo');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.STATUS_NAME_TAKEN);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});

describe('renaming a status', () => {
  it('starts from the current name and sends the new one trimmed', async () => {
    const { wrapper, submit } = make();
    await (await openMenu(wrapper, 'En progreso')).get('[data-part="rename"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Renombrar En progreso');
    const input = dialog.get('input');
    expect((input.element as HTMLInputElement).value).toBe('En progreso');
    await input.setValue(' Trabajando ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'status.rename', productId: 'p', statusId: 's-open', name: 'Trabajando' });
    wrapper.unmount();
  });

  it('asks for nothing when the name did not change', async () => {
    const { wrapper, submit } = make();
    await (await openMenu(wrapper, 'En progreso')).get('[data-part="rename"]').trigger('click');
    await dialogOf(wrapper, 'Renombrar En progreso').get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

describe('archiving a status', () => {
  it('asks first, saying what archiving means, and archives only on confirmation', async () => {
    const { wrapper, submit } = make();
    await (await openMenu(wrapper, 'En progreso')).get('[data-part="archive"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Archivar En progreso');
    expect(dialog.text()).toContain(es.config.statuses.archiveText);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'status.archive', productId: 'p', statusId: 's-open' });
    wrapper.unmount();
  });

  it('says why the API refused, for example that the current workflow uses the status', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'STATUS_REFERENCED_BY_WORKFLOW' }));
    const { wrapper } = make(submit);
    await (await openMenu(wrapper, 'En progreso')).get('[data-part="archive"]').trigger('click');
    const dialog = dialogOf(wrapper, 'Archivar En progreso');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.STATUS_REFERENCED_BY_WORKFLOW);
    wrapper.unmount();
  });
});

describe('the default new status', () => {
  it('is changed with one press on another NEW status, and a refusal is said next to the table', async () => {
    const { wrapper, submit } = make();
    await (await openMenu(wrapper, 'Nuevo urgente')).get('[data-part="make-default"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'status.default', productId: 'p', statusId: 's-new2' });
    wrapper.unmount();

    const refusing = make(vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'STATUS_ARCHIVED' })));
    await (await openMenu(refusing.wrapper, 'Nuevo urgente')).get('[data-part="make-default"]').trigger('click');
    await flushPromises();
    expect(refusing.wrapper.get('[data-part="notice"]').text()).toBe(es.errors.STATUS_ARCHIVED);
    refusing.wrapper.unmount();
  });
});
