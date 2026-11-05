// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import BulkActionDialog from '../BulkActionDialog.vue';

const PRIORITIES = [
  { value: 'URGENT', label: 'Urgente' },
  { value: 'HIGH', label: 'Alta' },
];
const make = (props: Record<string, unknown> = {}) => mount(BulkActionDialog, { props: { open: true, type: 'SET_PRIORITY', choices: PRIORITIES, count: 37, ...props }, attachTo: document.body });
type W = ReturnType<typeof make>;
const submit = (wrapper: W) => wrapper.get<HTMLButtonElement>('[data-part="submit"]');
const confirm = (wrapper: W) => wrapper.get('[data-part="bulk-confirm"] input');
afterEach(() => {
  document.body.innerHTML = '';
});

// ADR-0084 §6: before a bulk action the panel shows what it will do and asks for the word «confirmar»; there is no undo.
describe('the confirmation of a bulk action', () => {
  it('marks a priority with its tape and a status category with its seal', () => {
    expect(make().find('option[value="HIGH"] .tape--high').exists()).toBe(true);
    const status = make({ type: 'SET_STATUS_CATEGORY', choices: [{ value: 'SOLVED', label: 'Resuelto' }] });
    expect(status.find('option[value="SOLVED"] .seal--solved').exists()).toBe(true);
  });

  it('marks the people of an assignment with their initials and nobody with the empty ring', () => {
    const wrapper = make({ type: 'ASSIGN', choices: [{ value: 'b', label: 'Bruno Baja' }, { value: 'none', label: es.inbox.row.unassigned }] });
    expect(wrapper.get('option[value="b"] [data-part="agent-mark"]').attributes('data-initials')).toBe('BB');
    expect(wrapper.find('option[value="none"] .agent-mark--nobody').exists()).toBe(true);
  });

  it('never reads initials out of «Asignarme», which is not a name', () => {
    const wrapper = make({ type: 'ASSIGN', choices: [{ value: 'me', label: es.inbox.assign.me }] });
    expect(wrapper.find('option[value="me"] [data-part="mark"]').exists()).toBe(false);
  });

  it('leaves as words the choices that are no status, priority or person', () => {
    expect(make({ type: 'SET_TOPIC', choices: [{ value: 't', label: 'Acceso' }] }).find('[data-part="mark"]').exists()).toBe(false);
  });

  it('says what it will change, as the value is chosen', async () => {
    const wrapper = make();
    expect(wrapper.text()).toContain('Prioridad en bloque');
    expect(wrapper.get('[data-part="bulk-summary"]').text()).toBe('Vas a cambiar 37 tickets: Prioridad → elige una opción');
    await wrapper.get('select').setValue('HIGH');
    expect(wrapper.get('[data-part="bulk-summary"]').text()).toBe('Vas a cambiar 37 tickets: Prioridad → Alta');
    expect(wrapper.text()).toContain(es.inbox.bulk.noUndo);
  });

  it('applies only with a value and the word typed, whatever its case and spaces', async () => {
    const wrapper = make();
    expect(confirm(wrapper).element.closest('.field')?.textContent).toContain('Escribe «confirmar» para aplicar');
    expect(submit(wrapper).element.disabled).toBe(true);
    await confirm(wrapper).setValue(' Confirmar ');
    expect(submit(wrapper).element.disabled).toBe(true); // no value yet
    await wrapper.get('select').setValue('URGENT');
    expect(submit(wrapper).element.disabled).toBe(false);
    await confirm(wrapper).setValue('confirma');
    expect(submit(wrapper).element.disabled).toBe(true);
    await confirm(wrapper).setValue('CONFIRMAR');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('apply')).toEqual([['URGENT', 'Urgente']]);
  });

  it('restores with no value to choose', async () => {
    const wrapper = make({ type: 'RESTORE', choices: [], count: 1 });
    expect(wrapper.find('select').exists()).toBe(false);
    expect(wrapper.get('[data-part="bulk-summary"]').text()).toBe('Vas a restaurar 1 ticket.');
    await confirm(wrapper).setValue('confirmar');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('apply')).toEqual([['', '']]);
  });

  it('starts over every time it opens', async () => {
    const wrapper = make();
    await wrapper.get('select').setValue('HIGH');
    await confirm(wrapper).setValue('confirmar');
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('');
    expect((confirm(wrapper).element as HTMLInputElement).value).toBe('');
  });

  it('explains how a status by category and a relation work', () => {
    expect(make({ type: 'SET_STATUS_CATEGORY' }).text()).toContain(es.inbox.bulk.statusHint);
    expect(make({ type: 'RELATE' }).text()).toContain(es.inbox.bulk.relateHint);
  });
});
