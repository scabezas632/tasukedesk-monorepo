// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import { agentHueOf } from '../../../utils/agent-hue';
import { capabilitiesOf } from '../../../utils/ticket-capabilities';
import TicketFields from '../TicketFields.vue';
import es from '../../../../i18n/locales/es.json';
import { lookup, ticket } from './fixtures';

const me = { kind: 'AGENT' as const, id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' as const }], teamIds: ['team1'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' } };
const moves = [
  { statusId: 's-prog', name: 'En progreso', category: 'OPEN' },
  { statusId: 's-wait', name: 'Esperando cliente', category: 'WAITING_CUSTOMER' },
];
const readOnly = { ...capabilitiesOf(me, ticket()), triage: false, transition: false };

function fields(ticketOverrides: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  const t = ticket(ticketOverrides);
  return mount(TicketFields, {
    props: { ticket: t, lookup, capabilities: capabilitiesOf(me, t), statusName: 'Nuevo', meId: 'a1', moves, blocked: {}, assignTargets: [{ id: 'a1', displayName: 'Ada Agent', active: true }, { id: 'a2', displayName: 'Bruno Baja', active: true }], busy: false, ...props },
    attachTo: document.body,
  });
}
const labels = (wrapper: ReturnType<typeof fields>) => wrapper.findAll('.fields__label, .field__label').map((label) => label.text());

// T7: the header holds each fact of the ticket once, as its control for who may change it and as text for who may not.
describe('the marks of its selects', () => {
  const markOf = (wrapper: ReturnType<typeof fields>, id: string, value: string) => wrapper.get(`#${id} option[value="${value}"] [data-part="mark"]`);

  it('wears the tape of each priority, the seal of each status and the initials of each person, with an empty ring for nobody', () => {
    const wrapper = fields();
    expect(markOf(wrapper, 'ticket-priority', 'URGENT').find('.tape--urgent').exists()).toBe(true);
    expect(wrapper.get('#ticket-status').findAll('option').every((option) => option.find('[data-part="mark"] .seal').exists())).toBe(true);
    expect(markOf(wrapper, 'ticket-assignee', 'a2').get('[data-part="agent-mark"]').attributes('data-initials')).toBe('BB');
    expect(markOf(wrapper, 'ticket-assignee', 'a2').get('[data-part="agent-mark"]').attributes('data-hue')).toBe(agentHueOf('a2')); // the tone of their id (ADR-0102 §2.6)
    expect(markOf(wrapper, 'ticket-assignee', '').find('.agent-mark--nobody').exists()).toBe(true);
  });

  it('reads the initials from the name, not from the words that mark the signed-in agent', () => {
    expect(markOf(fields(), 'ticket-assignee', 'a1').get('[data-part="agent-mark"]').attributes('data-initials')).toBe('AA');
  });
});

describe('the facts of the ticket', () => {
  // ADR-0116 §8: the alias the customer chose, as it was when the ticket opened; the group is recorded on the ticket and never shown.
  it('shows the alias a ticket entered with, after the topic, and never its group', () => {
    const wrapper = fields({ groupId: 'g-portal', aliasLabel: 'Algo no funciona' });
    expect(labels(wrapper)).toEqual(['Tema', es.tickets.detail.alias, 'Prioridad', 'Equipo', 'Asignado a', 'Estado', 'Etiquetas']);
    expect(wrapper.get('[data-part="alias"]').text()).toBe('Algo no funciona');
    expect(wrapper.html()).not.toContain('g-portal');
  });

  it('are Tema, Prioridad, Equipo, Asignado a, Estado and Etiquetas, each named once, in that order', () => {
    expect(labels(fields())).toEqual(['Tema', 'Prioridad', 'Equipo', 'Asignado a', 'Estado', 'Etiquetas']);
    expect(labels(fields({}, { capabilities: readOnly }))).toEqual(['Tema', 'Prioridad', 'Equipo', 'Asignado a', 'Estado', 'Etiquetas']);
  });

  it('are one cell each, its label above its value or control', () => {
    const wrapper = fields();
    const cells = wrapper.findAll('.fields__facts > .fields__row');
    expect(cells.map((cell) => cell.find('.fields__label, .field__label').text())).toEqual(['Tema', 'Prioridad', 'Equipo', 'Asignado a', 'Estado', 'Etiquetas']);
    for (const cell of cells) {
      const label = cell.get('.fields__label, .field__label').element;
      const value = cell.get('[data-part="change-topic"], [data-part="ticket-tags"], [data-part="team"], select').element;
      expect(label.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING, 'the label comes first').toBeTruthy();
    }
    wrapper.unmount();
  });

  it('give the topic the width the alias leaves, and the tags a line of their own', () => {
    const spans = (wrapper: ReturnType<typeof fields>) => ({ alias: wrapper.get('.fields__facts').classes('fields__facts--alias'), last: wrapper.findAll('.fields__facts > .fields__row').at(-1)!.classes() });
    const plain = fields();
    expect(plain.find('.fields__row--topic [data-part="change-topic"]').exists()).toBe(true);
    expect(spans(plain)).toEqual({ alias: false, last: expect.arrayContaining(['fields__row--tags']) as unknown });
    const aliased = fields({ groupId: 'g-portal', aliasLabel: 'Algo no funciona' });
    expect(spans(aliased).alias).toBe(true);
    plain.unmount();
    aliased.unmount();
  });

  it('keep the whole value of a text or of the topic at hand when it does not fit its cell', () => {
    const path = `Acceso${es.common.pathSeparator}Problema de Login`;
    const editable = fields({ topicId: 't2' });
    expect(editable.get('[data-part="change-topic"]').attributes('title')).toBe(path);
    expect(editable.get('[data-part="team"]').attributes('title')).toBe('Mesa de ayuda');
    editable.unmount();
    const read = fields({ topicId: 't2' }, { capabilities: readOnly });
    for (const [part, value] of [['topic', path], ['priority', 'Alta'], ['assignee', 'Ada Agent'], ['status-text', 'Nuevo']] as const) expect(read.get(`[data-part="${part}"]`).attributes('title')).toBe(value);
    read.unmount();
  });

  it('list a refused move under the facts, not inside a cell', () => {
    const wrapper = fields({}, { blocked: { 's-wait': { code: 'TRANSITION_NOT_ALLOWED', reason: undefined } } });
    expect(wrapper.find('.fields__row [data-part="refused-moves"]').exists()).toBe(false);
    expect(wrapper.find('.fields__facts > [data-part="refused-moves"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('are read as text by who may change none of them', () => {
    const wrapper = fields({}, { capabilities: readOnly });
    expect(wrapper.find('select').exists()).toBe(false);
    expect(wrapper.find('[data-part="change-topic"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="topic"]').text()).toBe('Acceso');
    expect(wrapper.get('[data-part="team"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="priority"]').text()).toBe('Alta');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
    expect(wrapper.get('[data-part="status-text"]').text()).toBe('Nuevo');
  });

  it('keep the team as text, for everybody', () => {
    const wrapper = fields();
    expect(wrapper.get('[data-part="team"]').text()).toBe('Mesa de ayuda');
  });

  it('say that nobody has the ticket, that it has no topic, and a dash for what the directory does not know', () => {
    const nobody = fields({ assigneeId: null, topicId: null }, { capabilities: readOnly });
    expect(nobody.get('[data-part="assignee"]').text()).toBe('Sin asignar');
    expect(nobody.get('[data-part="topic"]').text()).toBe('Sin tema');
    const ghost = fields({ topicId: 'ghost', ownerTeamId: 'ghost', assigneeId: 'ghost' }, { capabilities: readOnly });
    expect(ghost.get('[data-part="topic"]').text()).toBe('—');
    expect(ghost.get('[data-part="team"]').text()).toBe('—');
    expect(ghost.get('[data-part="assignee"]').text()).toBe('—');
    expect(ghost.text()).not.toContain('ghost');
  });
});

// ADR-0042: the whole path of the topic, changed in the dialog of the hierarchy, opened from the place where the topic is shown.
describe('the topic', () => {
  it('shows the whole path of a subtopic', () => {
    expect(fields({ topicId: 't2' }).get('[data-part="topic"]').text()).toBe(`Acceso${es.common.pathSeparator}Problema de Login`);
  });

  it('is a button that reads like a select, named «Tema» and the topic, and asks to open the choice', async () => {
    const wrapper = fields();
    const button = wrapper.get('button[data-part="change-topic"]');
    expect(button.text()).toBe('Acceso');
    expect(button.attributes('aria-haspopup')).toBe('dialog');
    const named = (button.attributes('aria-labelledby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent?.trim());
    expect(named).toEqual(['Tema', 'Acceso']);
    await button.trigger('click');
    expect(wrapper.emitted('change-topic')).toHaveLength(1);
  });

  it('cannot be opened while a change is on its way', () => {
    expect(fields({}, { busy: true }).get('[data-part="change-topic"]').attributes('disabled')).toBeDefined();
  });
});

describe('the priority', () => {
  it('is a select with the four priorities, the current one chosen, that asks to change when it does', async () => {
    const wrapper = fields();
    const select = wrapper.get('#ticket-priority');
    expect(wrapper.get('label[for="ticket-priority"]').text()).toBe(es.tickets.actions.priority);
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Urgente', 'Alta', 'Normal', 'Baja']);
    expect((select.element as HTMLSelectElement).value).toBe('HIGH');
    await select.setValue('URGENT');
    expect(wrapper.emitted('change-priority')).toEqual([['URGENT']]);
    wrapper.unmount();
  });

  it('keeps showing the priority of the ticket after a choice, until the ticket changes', async () => {
    const wrapper = fields();
    const select = wrapper.get('#ticket-priority');
    await select.setValue('LOW');
    await nextTick();
    expect((select.element as HTMLSelectElement).value, 'a refused change snaps back').toBe('HIGH');
    await wrapper.setProps({ ticket: ticket({ priority: 'LOW' }) });
    expect((select.element as HTMLSelectElement).value).toBe('LOW');
    wrapper.unmount();
  });

  it('cannot be used while a change is on its way', () => {
    const wrapper = fields({}, { busy: true });
    expect(wrapper.get('#ticket-priority').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('is only read, not changed, by someone who cannot triage the ticket', () => {
    const wrapper = fields({}, { capabilities: { ...capabilitiesOf(me, ticket()), triage: false } });
    expect(wrapper.find('#ticket-priority').exists()).toBe(false);
    expect(wrapper.get('[data-part="priority"]').text()).toBe('Alta');
    wrapper.unmount();
  });
});

describe('the status, moved along the workflow of the ticket', () => {
  const status = (wrapper: ReturnType<typeof fields>) => wrapper.get('#ticket-status');
  const options = (wrapper: ReturnType<typeof fields>) => status(wrapper).findAll('option');

  it('is one select labelled «Estado», with the current status chosen and the moves after it, that asks for the move chosen', async () => {
    const wrapper = fields();
    expect(wrapper.get('label[for="ticket-status"]').text()).toBe(es.tickets.actions.status);
    expect(options(wrapper).map((o) => o.text())).toEqual(['Nuevo', 'En progreso', 'Esperando cliente']);
    expect((status(wrapper).element as HTMLSelectElement).value).toBe('s-new');
    expect(wrapper.find('[data-part="status-text"]').exists()).toBe(false);
    await status(wrapper).setValue('s-wait');
    expect(wrapper.emitted('transition')).toEqual([['s-wait']]);
    wrapper.unmount();
  });

  it('keeps showing the current status after a choice, until the ticket has moved', async () => {
    const wrapper = fields();
    await status(wrapper).setValue('s-prog');
    await nextTick();
    expect((status(wrapper).element as HTMLSelectElement).value).toBe('s-new');
    await wrapper.setProps({ ticket: ticket({ statusId: 's-prog' }), statusName: 'En progreso', moves: [{ statusId: 's-new', name: 'Nuevo', category: 'NEW' }] });
    expect((status(wrapper).element as HTMLSelectElement).value).toBe('s-prog');
    expect(options(wrapper).map((o) => o.text())).toEqual(['En progreso', 'Nuevo']);
    wrapper.unmount();
  });

  it('cannot be used while a change is on its way', () => {
    const wrapper = fields({}, { busy: true });
    expect(status(wrapper).attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('shows a refused move disabled, says why under the select, ties the reason to it, and does not ask for it again', async () => {
    const wrapper = fields({}, { blocked: { 's-wait': { code: 'TRANSITION_NOT_ALLOWED', reason: undefined } } });
    const refused = options(wrapper)[2]!;
    expect(refused.attributes('disabled')).toBeDefined();
    expect(refused.text()).toBe(es.tickets.actions.moveRefused.replace('{status}', 'Esperando cliente'));
    expect(options(wrapper)[1]!.attributes('disabled')).toBeUndefined();
    const reasons = wrapper.get('[data-part="refused-moves"]');
    expect(reasons.text()).toContain('Esperando cliente');
    expect(reasons.text()).toContain('No puedes hacer este cambio');
    expect(status(wrapper).attributes('aria-describedby')).toBe(reasons.attributes('id'));
    await status(wrapper).setValue('s-new');
    expect(wrapper.emitted('transition')).toBeUndefined();
    wrapper.unmount();
  });

  it('describes nothing when no move was refused', () => {
    const wrapper = fields();
    expect(wrapper.find('[data-part="refused-moves"]').exists()).toBe(false);
    expect(status(wrapper).attributes('aria-describedby')).toBeUndefined();
    wrapper.unmount();
  });

  // ADR-0064 §4: the API names the validator that refused the move, so the words follow its `reason`, not the category of the target nor a count the client knows.
  it('says a move refused by the NO_OPEN_ESCALATIONS validator is because of the open escalations (golden rule 6)', () => {
    const toSolved = [...moves, { statusId: 's-done', name: 'Resuelto', category: 'SOLVED' }];
    const wrapper = fields({}, { moves: toSolved, blocked: { 's-done': { code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' } } });
    expect(wrapper.get('[data-part="refused-moves"]').text()).toContain('el ticket tiene derivaciones abiertas');
    wrapper.unmount();
  });

  it('keeps the reason of the workflow for a validator refusal that does not name the open escalations, even to SOLVED', () => {
    const toSolved = [...moves, { statusId: 's-done', name: 'Resuelto', category: 'SOLVED' }];
    const wrapper = fields({}, { moves: toSolved, blocked: { 's-done': { code: 'TRANSITION_VALIDATION_FAILED', reason: undefined } } });
    expect(wrapper.get('[data-part="refused-moves"]').text()).toContain('no se cumple una condición del flujo');
    expect(wrapper.get('[data-part="refused-moves"]').text()).not.toContain('No se puede resolver');
    wrapper.unmount();
  });

  it('is the name of the status, and says so, when the status has no way out', () => {
    const wrapper = fields({}, { moves: [] });
    expect(wrapper.find('#ticket-status').exists()).toBe(false);
    expect(wrapper.get('[data-part="status-text"]').text()).toBe('Nuevo');
    expect(wrapper.text()).toContain(es.tickets.actions.noMoves);
    wrapper.unmount();
  });

  it('is only read on a ticket that cannot be moved', () => {
    const wrapper = fields({}, { capabilities: { ...capabilitiesOf(me, ticket()), transition: false } });
    expect(wrapper.find('#ticket-status').exists()).toBe(false);
    expect(wrapper.get('[data-part="status-text"]').text()).toBe('Nuevo');
    expect(wrapper.text()).not.toContain(es.tickets.actions.noMoves);
    wrapper.unmount();
  });
});

describe('«Asignado a» (ADR-0063 §3)', () => {
  const assignee = (wrapper: ReturnType<typeof fields>) => wrapper.get('#ticket-assignee');

  it('is one select with «Sin asignar» first and every agent offered, the agent marked as themselves, with who has it chosen, and no text beside it', () => {
    const wrapper = fields({ assigneeId: 'a2' });
    expect(wrapper.get('label[for="ticket-assignee"]').text()).toBe(es.tickets.actions.assignee);
    expect(assignee(wrapper).findAll('option').map((o) => o.text())).toEqual([es.inbox.row.unassigned, es.tickets.actions.assigneeMe.replace('{name}', 'Ada Agent'), 'Bruno Baja']);
    expect((assignee(wrapper).element as HTMLSelectElement).value).toBe('a2');
    expect(wrapper.find('[data-part="assignee"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows «Sin asignar» chosen on a ticket nobody has, and gives it to the agent chosen', async () => {
    const wrapper = fields({ assigneeId: null });
    expect((assignee(wrapper).element as HTMLSelectElement).value).toBe('');
    await assignee(wrapper).setValue('a1');
    expect(wrapper.emitted('assign')).toEqual([['a1']]);
    wrapper.unmount();
  });

  it('takes the ticket away from who has it with «Sin asignar»', async () => {
    const wrapper = fields({ assigneeId: 'a2' });
    await assignee(wrapper).setValue('');
    expect(wrapper.emitted('assign')).toEqual([[null]]);
    wrapper.unmount();
  });

  it('asks nothing when the agent chooses who already has it, and keeps showing who has it until the ticket changes', async () => {
    const wrapper = fields({ assigneeId: 'a2' });
    await assignee(wrapper).setValue('a2');
    expect(wrapper.emitted('assign')).toBeUndefined();
    await assignee(wrapper).setValue('a1');
    await nextTick();
    expect((assignee(wrapper).element as HTMLSelectElement).value).toBe('a2');
    wrapper.unmount();
  });

  it('shows a deactivated assignee as who has it, but not as a choice', () => {
    const wrapper = fields({ assigneeId: 'gone' }, { assignTargets: [{ id: 'a1', displayName: 'Ada Agent', active: true }, { id: 'gone', displayName: 'Gone', active: false }] });
    const option = assignee(wrapper).findAll('option').find((o) => o.attributes('value') === 'gone')!;
    expect(option.attributes('disabled')).toBeDefined();
    expect((assignee(wrapper).element as HTMLSelectElement).value).toBe('gone');
    wrapper.unmount();
  });

  it('cannot be used while a change is on its way', () => {
    const wrapper = fields({}, { busy: true });
    expect(assignee(wrapper).attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('is read as text by who cannot triage the ticket', () => {
    const wrapper = fields({}, { capabilities: { ...capabilitiesOf(me, ticket()), triage: false } });
    expect(wrapper.find('#ticket-assignee').exists()).toBe(false);
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
    wrapper.unmount();
  });
});

// ADR-0091 §2: the tags sit under the topic, as chips named from the catalog; whoever may change them removes one from its chip and opens the choice for the rest.
describe('the tags of the ticket', () => {
  it('says how many there are and offers their choice beside the label, so the line under it is all for the tags', () => {
    const wrapper = fields({ tagIds: ['tg-churn', 'tg-old'] });
    const head = wrapper.get('.fields__row--tags .fields__tags-head');
    expect(head.get('[data-part="tags-count"]').text()).toBe('2');
    expect(head.find('[data-part="edit-tags"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="ticket-tags"]').find('[data-part="edit-tags"]').exists()).toBe(false);
  });

  it('says that there are none on the line of the label, with no count and no empty line under it, also to who may add them', () => {
    const wrapper = fields({ tagIds: [] });
    expect(wrapper.get('.fields__row--tags').element.children).toHaveLength(1);
    expect(wrapper.find('.fields__tags-head [data-part="ticket-tags"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="ticket-tags"]').text()).toBe(es.tags.ticket.none);
    expect(wrapper.find('[data-part="tags-count"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="edit-tags"]').exists()).toBe(true);
  });

  it('are named from the catalog in the order they were added, an archived one marked, as text', () => {
    const wrapper = fields({ tagIds: ['tg-old', 'tg-churn'] });
    expect(wrapper.findAll('[data-part="tag-name"]').map((name) => name.text())).toEqual(['Migración', 'Riesgo de churn']);
    expect(wrapper.findAll('[data-part="tag"]')[0]!.text()).toContain(es.tags.archivedSuffix);
  });

  it('take one away from its chip and open the choice, for an agent who may change them', async () => {
    const wrapper = fields({ tagIds: ['tg-churn'] });
    await wrapper.get('[data-part="remove-tag"]').trigger('click');
    expect(wrapper.emitted('remove-tag')).toEqual([['tg-churn']]);
    expect(wrapper.get('[data-part="remove-tag"]').attributes('aria-label')).toBe(es.tags.remove.replace('{name}', 'Riesgo de churn'));
    await wrapper.get('[data-part="edit-tags"]').trigger('click');
    expect(wrapper.emitted('edit-tags')).toHaveLength(1);
  });

  it('are only read by who may not change them, «Sin etiquetas» when there are none', () => {
    const quiet = { ...readOnly, tags: false };
    const wrapper = fields({ tagIds: ['tg-churn'] }, { capabilities: quiet });
    expect(wrapper.find('[data-part="remove-tag"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="edit-tags"]').exists()).toBe(false);
    expect(fields({}, { capabilities: quiet }).get('[data-part="ticket-tags"]').text()).toBe(es.tags.ticket.none);
  });
});
