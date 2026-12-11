// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { MigrationPreview } from '../../../utils/ticket-migration-view';
import TicketMigrationDialog from '../TicketMigrationDialog.vue';
import { statuses, transition, version } from './fixtures';

// Version 3: «Nuevo», «En progreso» (sync role), «Esperando cliente» and «Resuelto» have a way out; «Cerrado» and the archived «Antiguo» have none.
const target = version(3, [transition('new', 'prog'), transition('prog', 'wait'), transition('wait', 'prog'), transition('done', 'prog')]);
const preview: MigrationPreview = {
  toVersion: 3,
  ticketCount: 40,
  statusesToMap: [
    { statusId: 'old', category: 'OPEN', ticketCount: 5 },
    { statusId: 'done', category: 'SOLVED', ticketCount: 1 },
  ],
};

type Props = InstanceType<typeof TicketMigrationDialog>['$props'];
const open = (props: Partial<Props> = {}) => mount(TicketMigrationDialog, { props: { open: true, preview, statuses: statuses as readonly Status[], version: target, ...props }, attachTo: document.body });
type Wrapper = ReturnType<typeof open>;
const choose = async (wrapper: Wrapper, statusId: string, destination: string) => wrapper.get(`[data-status="${statusId}"] select`).setValue(destination);
const confirm = (wrapper: Wrapper) => wrapper.get('[data-part="confirm"]');

describe('the dialog that passes the tickets to the current version', () => {
  it('counts the tickets and asks for a destination for each status that needs one, with how many tickets sit there', () => {
    const wrapper = open();
    expect(wrapper.text()).toContain('Pasar los tickets a la versión 3');
    expect(wrapper.get('[data-part="count"]').text()).toBe('40 tickets siguen en versiones anteriores del flujo.');
    expect(wrapper.text()).toContain('Estos estados no tienen salida en la versión 3. Elige a qué estado pasa cada uno.');
    expect(wrapper.findAll('[data-part="destination"]').map((s) => s.get('label').text())).toEqual(['Antiguo: 5 tickets', 'Resuelto: 1 ticket']);
    wrapper.unmount();
  });

  it('offers only the statuses with a way out, and a solved one only for a solved origin', () => {
    const wrapper = open();
    const options = (statusId: string) => wrapper.findAll(`[data-status="${statusId}"] option`).map((o) => o.text());
    expect(options('old')).toEqual(['Elige un estado', 'Nuevo (Nuevo)', 'En progreso (Abierto)', 'Esperando cliente (Esperando al cliente)']);
    expect(options('done')).toContain('Resuelto (Resuelto)');
    wrapper.unmount();
  });

  it('keeps «Pasar los tickets» disabled until every status has a destination, then emits the request', async () => {
    const wrapper = open();
    expect(confirm(wrapper).attributes('disabled')).toBeDefined();
    await choose(wrapper, 'old', 'prog');
    expect(confirm(wrapper).attributes('disabled')).toBeDefined();
    await choose(wrapper, 'done', 'done');
    expect(confirm(wrapper).attributes('disabled')).toBeUndefined();
    expect(confirm(wrapper).text()).toBe(es.config.workflow.migration.confirm);
    await confirm(wrapper).trigger('click');
    expect(wrapper.emitted('confirm')).toEqual([[{ toVersion: 3, statusMapping: [{ fromStatusId: 'old', toStatusId: 'prog' }, { fromStatusId: 'done', toStatusId: 'done' }] }]]);
    wrapper.unmount();
  });

  it('warns how many tickets change category, and says what that can change, only when some do', async () => {
    const wrapper = open();
    await choose(wrapper, 'old', 'prog');
    expect(wrapper.find('[data-part="category-change"]').exists()).toBe(false); // «En progreso» is OPEN, like «Antiguo»
    await choose(wrapper, 'old', 'wait');
    expect(wrapper.get('[data-part="category-change"]').text()).toBe('5 tickets cambian de categoría: eso puede cambiar su SLA y lo que ve el cliente.');
    await choose(wrapper, 'done', 'prog');
    expect(wrapper.get('[data-part="category-change"]').text()).toContain('6 tickets cambian de categoría');
    wrapper.unmount();
  });

  it('dismisses with «Ahora no» and changes nothing', async () => {
    const wrapper = open();
    expect(wrapper.get('[data-part="dismiss"]').text()).toBe('Ahora no');
    await wrapper.get('[data-part="dismiss"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
    expect(wrapper.emitted('confirm')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not submit twice while busy, and says why the API refused', async () => {
    const wrapper = open({ busy: true, error: 'TICKET_MIGRATION_IN_PROGRESS' });
    await choose(wrapper, 'old', 'prog');
    await choose(wrapper, 'done', 'done');
    await confirm(wrapper).trigger('click');
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.TICKET_MIGRATION_IN_PROGRESS);
    wrapper.unmount();
  });

  it('starts at once when no status needs a destination', async () => {
    const wrapper = open({ preview: { ...preview, statusesToMap: [] } });
    expect(wrapper.find('[data-part="destination"]').exists()).toBe(false);
    await confirm(wrapper).trigger('click');
    expect(wrapper.emitted('confirm')).toEqual([[{ toVersion: 3, statusMapping: [] }]]);
    wrapper.unmount();
  });

  it('forgets the choices when it is opened again', async () => {
    const wrapper = open();
    await choose(wrapper, 'old', 'prog');
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect((wrapper.get('[data-status="old"] select').element as HTMLSelectElement).value).toBe('');
    wrapper.unmount();
  });
});
