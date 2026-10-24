// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import BulkActionResult from '../BulkActionResult.vue';

const NuxtLink = { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' };
const make = (props: Record<string, unknown>) => mount(BulkActionResult, { props: { applying: undefined, outcome: undefined, mainLink: undefined, ...props }, global: { stubs: { NuxtLink } } });
const applied = {
  id: 1,
  kind: 'applied',
  type: 'SET_PRIORITY',
  value: 'Alta',
  changed: 3,
  unchanged: 1,
  refused: [
    { ticketId: 't4', number: 'UNO-4', code: 'TICKET_NOT_MODIFIABLE' },
    { ticketId: 't5', number: 'UNO-5', code: 'NO_TRANSITION_TO_CATEGORY' },
  ],
};

// ADR-0084 §7: while it applies the bar says so; then a summary with what changed, stayed and was refused, each refusal with its reason in words.
describe('the result of a bulk action', () => {
  it('says that it is applying, politely', () => {
    const wrapper = make({ applying: { count: 37 } });
    expect(wrapper.get('[data-part="bulk-applying"]').text()).toBe('Aplicando a 37 tickets…');
    expect(wrapper.get('[data-part="bulk-applying"]').attributes('role')).toBe('status');
  });

  it('counts the changed, unchanged and refused tickets, and names each refused one with its reason', () => {
    const wrapper = make({ outcome: applied });
    expect(wrapper.get('[data-part="bulk-result-title"]').text()).toBe('Resultado: Prioridad → Alta');
    expect(wrapper.get('[data-part="bulk-changed"]').text()).toBe('Cambiados: 3');
    expect(wrapper.get('[data-part="bulk-unchanged"]').text()).toBe('Sin cambio: 1');
    expect(wrapper.get('[data-part="bulk-refused"]').text()).toBe('Rechazados: 2');
    expect(wrapper.findAll('[data-part="bulk-refusal"]').map((line) => line.text())).toEqual([`UNO-4: ${es.errors.TICKET_NOT_MODIFIABLE}`, `UNO-5: ${es.errors.NO_TRANSITION_TO_CATEGORY}`]);
    expect(wrapper.text()).toContain(es.inbox.bulk.result.keptSelected);
  });

  it('names a refused ticket the list did not hold in words, never by a blank or its id', () => {
    const wrapper = make({ outcome: { ...applied, refused: [{ ticketId: 't9', number: undefined, code: 'TICKET_NOT_FOUND' }] } });
    expect(wrapper.get('[data-part="bulk-refusal"]').text()).toBe(`${es.inbox.bulk.result.unknownTicket}: ${es.errors.TICKET_NOT_FOUND}`);
    expect(wrapper.text()).not.toContain('t9');
  });

  it('lists no refusals when there are none', () => {
    const wrapper = make({ outcome: { ...applied, refused: [] } });
    expect(wrapper.find('[data-part="bulk-refusal"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(es.inbox.bulk.result.keptSelected);
  });

  it('offers to open the main ticket after a relation, to reply from it', () => {
    const wrapper = make({ outcome: { ...applied, type: 'RELATE', value: 'UNO-1', refused: [], main: { id: 't1', number: 'UNO-1' } }, mainLink: { path: '/inbox/t1', query: {} } });
    const link = wrapper.get('[data-part="bulk-open-main"]');
    expect(link.text()).toBe('Abrir UNO-1 para responder');
    expect(link.attributes('href')).toContain('/inbox/t1');
  });

  it('says in an alert why the whole action was refused', () => {
    const wrapper = make({ outcome: { id: 2, kind: 'failed', type: 'SET_PRIORITY', code: 'TICKETS_OF_SEVERAL_PRODUCTS' } });
    const alert = wrapper.get('[data-part="bulk-failed"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toBe(`La acción en bloque no se aplicó: ${es.errors.TICKETS_OF_SEVERAL_PRODUCTS}`);
  });

  it('closes the summary when asked', async () => {
    const wrapper = make({ outcome: applied });
    await wrapper.get('[data-part="bulk-dismiss"]').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });
});
