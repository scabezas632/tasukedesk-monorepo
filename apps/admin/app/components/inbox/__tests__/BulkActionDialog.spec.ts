// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { Lookup } from '../../../utils/directory';
import { bulkChoices } from '../../../utils/ticket-bulk-actions';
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
  it('draws the marks its choices carry, and no mark for a choice with none', () => {
    const wrapper = make({ choices: [{ value: 'HIGH', label: 'Alta', mark: { kind: 'tape', priority: 'HIGH' } }, { value: 'x', label: 'Otra' }] });
    expect(wrapper.find('option[value="HIGH"] .tape--high').exists()).toBe(true);
    expect(wrapper.find('option[value="x"] [data-part="mark"]').exists()).toBe(false);
  });

  it('shows the viewer\'s initials on «Asignarme», and the ring only on nobody, even beside an agent called «Sin asignar»', () => {
    const lookup = { assignableAgents: () => [{ id: 'me', displayName: 'Grace Hopper', active: true }, { id: 'same', displayName: es.inbox.row.unassigned, active: true }] } as unknown as Lookup;
    const t = (key: string): string => (key === 'inbox.assign.me' ? es.inbox.assign.me : es.inbox.row.unassigned);
    const choices = bulkChoices('ASSIGN', { me: { id: 'me' } as AgentMe, lookup, tickets: [], t, separator: ' › ' });
    const wrapper = make({ type: 'ASSIGN', choices });
    const me = wrapper.get('option[value="me"]');
    expect(me.text()).toBe(es.inbox.assign.me);
    expect(me.get('[data-part="agent-mark"]').attributes('data-initials')).toBe('GH');
    expect(wrapper.get('option[value="same"] [data-part="agent-mark"]').attributes('data-initials')).toBe('SA');
    expect(wrapper.find('option[value="same"] .agent-mark--nobody').exists()).toBe(false);
    expect(wrapper.find('option[value="none"] .agent-mark--nobody').exists()).toBe(true);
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
