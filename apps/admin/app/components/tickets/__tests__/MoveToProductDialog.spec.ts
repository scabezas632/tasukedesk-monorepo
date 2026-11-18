// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import MoveToProductDialog from '../MoveToProductDialog.vue';
import type { MoveDestination, MoveNoteChoice } from '../../../utils/ticket-move';

const destinations: MoveDestination[] = [
  { id: 'p2', name: 'Agenda', topics: [] },
  { id: 'p3', name: 'Obras', topics: [{ id: 't1', name: 'Cuenta', parentTopicId: null, depth: 1 }, { id: 't2', name: 'Pagos', parentTopicId: 't1', depth: 2 }] },
];
const notes: MoveNoteChoice[] = [
  { id: 'n1', author: 'Ada Agent', createdAt: '2026-11-10T10:00:00.000Z', excerpt: 'Pedí los logs' },
  { id: 'n2', author: undefined, createdAt: '2026-11-11T10:00:00.000Z', excerpt: 'Escalar a Obras' },
];
const make = (props: Record<string, unknown> = {}) =>
  mount(MoveToProductDialog, { props: { open: true, number: 'IBU-7', destinations, status: 'ready', notes, busy: false, ...props }, attachTo: document.body });
type W = ReturnType<typeof make>;
const select = (wrapper: W, id: string) => wrapper.get(`select#${id}`);
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form').trigger('submit');
};

afterEach(() => {
  document.body.innerHTML = '';
});

// ADR-0095 section 9: the product, the optional topic, the reason and the notes to carry, none checked at first, with what happens said before.
describe('moving a ticket to another product', () => {
  it('says what happens: this ticket is discarded, another one opens with a new number, maybe one the agent cannot open', () => {
    expect(make().get('[data-part="move-warning"]').text()).toBe(es.tickets.move.warning);
  });

  it('says that a ticket of a portal only goes to the products of that portal, and says nothing of it otherwise (ADR-0116 §13)', () => {
    expect(make({ groupRestricted: true }).get('[data-part="move-group-note"]').text()).toBe(es.tickets.move.groupNote);
    expect(make().find('[data-part="move-group-note"]').exists()).toBe(false);
  });

  it('offers the destinations by name, none chosen, and the topics of the chosen one, with no topic first', async () => {
    const wrapper = make();
    expect(select(wrapper, 'move-product').findAll('option').map((option) => option.text())).toEqual([es.tickets.move.chooseProduct, 'Agenda', 'Obras']);
    expect(wrapper.find('select#move-topic').exists()).toBe(false);
    await select(wrapper, 'move-product').setValue('p3');
    expect(select(wrapper, 'move-topic').findAll('option').map((option) => option.text())).toEqual([es.tickets.move.noTopic, 'Cuenta', `Cuenta${es.common.pathSeparator}Pagos`]);
    await select(wrapper, 'move-product').setValue('p2');
    expect(wrapper.find('select#move-topic').exists()).toBe(false); // a product without topics asks for none
  });

  it('lists the internal notes with none checked, and asks for a product and a reason before it moves', async () => {
    const wrapper = make();
    const boxes = wrapper.findAll('[data-part="move-notes"] input[type="checkbox"]');
    expect(boxes.map((box) => (box.element as HTMLInputElement).checked)).toEqual([false, false]);
    expect(wrapper.get('[data-part="move-notes"]').text()).toContain('Ada Agent');
    expect(wrapper.get('[data-part="move-notes"]').text()).toContain(es.tickets.move.unknownAuthor);
    expect(wrapper.get('[data-part="move-notes"]').text()).toContain(es.tickets.move.notesHelp);
    await submit(wrapper);
    await select(wrapper, 'move-product').setValue('p2');
    await submit(wrapper);
    await wrapper.get('textarea').setValue('   ');
    await submit(wrapper);
    expect(wrapper.emitted('submit')).toBeUndefined();
  });

  it('sends the product, the trimmed reason, the topic and the notes the agent checked', async () => {
    const wrapper = make();
    await select(wrapper, 'move-product').setValue('p3');
    await select(wrapper, 'move-topic').setValue('t2');
    await wrapper.get('textarea').setValue('  Es de Obras  ');
    await wrapper.findAll('[data-part="move-notes"] input[type="checkbox"]')[1]!.setValue(true);
    await submit(wrapper);
    expect(wrapper.emitted('submit')?.[0]).toEqual([{ productId: 'p3', reason: 'Es de Obras', topicId: 't2', noteIds: ['n2'] }]);
  });

  it('sends neither topic nor notes when none were chosen', async () => {
    const wrapper = make();
    await select(wrapper, 'move-product').setValue('p2');
    await wrapper.get('textarea').setValue('Es de Agenda');
    await submit(wrapper);
    expect(wrapper.emitted('submit')?.[0]).toEqual([{ productId: 'p2', reason: 'Es de Agenda' }]);
  });

  it('forgets the topic of another product when the product changes', async () => {
    const wrapper = make({ destinations: [...destinations, { id: 'p4', name: 'Portal', topics: [{ id: 't9', name: 'Acceso', parentTopicId: null, depth: 1 }] }] });
    await select(wrapper, 'move-product').setValue('p3');
    await select(wrapper, 'move-topic').setValue('t1');
    await select(wrapper, 'move-product').setValue('p4');
    expect((select(wrapper, 'move-topic').element as HTMLSelectElement).value).toBe('');
  });

  it('says when the ticket has no notes, and when there is no other product to move it to', () => {
    expect(make({ notes: [] }).get('[data-part="move-no-notes"]').text()).toBe(es.tickets.move.noNotes);
    const none = make({ destinations: [] });
    expect(none.get('[data-part="move-no-destinations"]').text()).toBe(es.tickets.move.noDestinations);
    expect(none.find('select#move-product').exists()).toBe(false);
  });

  it('says why the API refused, keeping what was typed', async () => {
    const wrapper = make();
    await select(wrapper, 'move-product').setValue('p2');
    await wrapper.get('textarea').setValue('Es de Agenda');
    await wrapper.setProps({ refusal: { code: 'TICKET_NOT_MOVABLE', reason: 'OPEN_ESCALATIONS' } });
    expect(wrapper.get('[data-part="move-error"]').text()).toBe(es.tickets.move.notMovable.OPEN_ESCALATIONS);
    await wrapper.setProps({ refusal: { code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' } });
    expect(wrapper.get('[data-part="move-error"]').text()).toBe(es.tickets.move.notMovable.DESTINATION_HAS_NO_MAILBOX);
    for (const code of ['TICKET_MOVE_NOT_ALLOWED', 'PRODUCT_NOT_ACCEPTING_TICKETS', 'CONCURRENT_MODIFICATION'] as const) {
      await wrapper.setProps({ refusal: { code } });
      expect(wrapper.get('[data-part="move-error"]').text()).toBe(es.errors[code]);
    }
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Es de Agenda');
  });

  it('starts empty again each time it opens', async () => {
    const wrapper = make();
    await select(wrapper, 'move-product').setValue('p2');
    await wrapper.get('textarea').setValue('Es de Agenda');
    await wrapper.findAll('[data-part="move-notes"] input[type="checkbox"]')[0]!.setValue(true);
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect((select(wrapper, 'move-product').element as HTMLSelectElement).value).toBe('');
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    expect(wrapper.findAll('[data-part="move-notes"] input[type="checkbox"]').map((box) => (box.element as HTMLInputElement).checked)).toEqual([false, false]);
  });

  it('waits while the destinations are read, and offers to read them again when that failed', async () => {
    expect(make({ status: 'loading' }).text()).toContain(es.tickets.move.loading);
    const failed = make({ status: 'error' });
    expect(failed.text()).toContain(es.errors.UNKNOWN); // the read failed: a sentence, not an empty list
    expect(failed.find('[data-part="move-no-destinations"]').exists()).toBe(false);
    await failed.get('[data-part="move-retry"]').trigger('click');
    expect(failed.emitted('retry')).toHaveLength(1);
  });
});
