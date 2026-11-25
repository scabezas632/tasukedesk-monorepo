import { describe, expect, it, vi } from 'vitest';
import type { AgentMe, ProductAgent, Status, TicketBulkActionResults, Topic } from '@tasuke/sdk';
import { agentHueOf } from '../agent-hue';
import { createLookup } from '../directory';
import { actionOf, bulkActionsOf, bulkAnnouncementText, bulkChoices, bulkRefusalText, createTicketBulkActions, isConfirmation } from '../ticket-bulk-actions';
import type { BulkTicket } from '../ticket-bulk-actions';

const agent = (id: string, displayName: string, active = true): ProductAgent => ({ id, displayName, active });
const status = (id: string, category: Status['category'], archived = false): Status => ({ id, name: id, category, archived, syncRole: null });
const topic = (id: string, name: string, parentTopicId: string | null = null, archived = false): Topic => ({ id, name, archived, productId: 'p', parentTopicId, depth: parentTopicId === null ? 1 : 2 });
const lookup = createLookup({
  defaultNewStatusId: 'new',
  statuses: [status('new', 'NEW'), status('solved', 'SOLVED'), status('open', 'OPEN'), status('old', 'ON_HOLD', true)],
  topics: [topic('app', 'App'), topic('login', 'Login', 'app'), topic('gone', 'Viejo', null, true)],
  teams: [],
  agents: [agent('me', 'Ada'), agent('bo', 'Bruno'), agent('off', 'Otto', false)],
  companies: [],
});
const me = { kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['help'], tenant: { id: 'x', slug: 'default', name: 'Default' } } as unknown as AgentMe;
const t = (key: string, params?: Record<string, unknown>) => (params === undefined ? key : `${key}${JSON.stringify(params)}`);
const tickets: BulkTicket[] = [
  { id: 't1', number: 'UNO-1', subject: 'Caída' },
  { id: 't2', number: 'UNO-2', subject: null },
  { id: 't3', number: 'UNO-3', subject: 'Otra' },
];

describe('the bulk actions a list offers (ADR-0084 §7)', () => {
  it('are all but «Restaurar» on the lists, and only «Restaurar» on the discarded one', () => {
    expect(bulkActionsOf('inbox')).toEqual(['ASSIGN', 'SET_PRIORITY', 'SET_TOPIC', 'SET_STATUS_CATEGORY', 'RELATE', 'DISCARD']);
    expect(bulkActionsOf('unassigned')).not.toContain('RESTORE');
    expect(bulkActionsOf('discarded')).toEqual(['RESTORE']);
  });
});

describe('the values of a bulk action', () => {
  const choices = (type: Parameters<typeof bulkChoices>[0]) => bulkChoices(type, { me, lookup, tickets, t, separator: ' › ' });

  it('marks a person by their name and nobody by what they are, never by the words of the choice', () => {
    const named = createLookup({ defaultNewStatusId: 'new', statuses: [], topics: [], teams: [], agents: [agent('me', 'Grace Hopper'), agent('same', 'inbox.row.unassigned'), agent('other', 'inbox.assign.me')], companies: [] });
    const marks = Object.fromEntries(bulkChoices('ASSIGN', { me, lookup: named, tickets, t, separator: ' › ' }).map((choice) => [choice.value, choice.mark]));
    expect(marks.me).toEqual({ kind: 'initials', initials: 'GH', hue: agentHueOf('me') }); // «Asignarme», with the initials of who that is
    expect(marks.same).toEqual({ kind: 'initials', initials: 'I', hue: agentHueOf('same') }); // an agent called like «Sin asignar» is still someone
    expect(marks.other).toEqual({ kind: 'initials', initials: 'I', hue: agentHueOf('other') }); // and one called like «Asignarme» is not the viewer
    expect(marks.none).toEqual({ kind: 'nobody' });
  });

  it('marks a priority with its tape and a category with its seal, and leaves the other choices as words', () => {
    expect(choices('SET_PRIORITY').find((choice) => choice.value === 'HIGH')?.mark).toEqual({ kind: 'tape', priority: 'HIGH' });
    expect(choices('SET_STATUS_CATEGORY').find((choice) => choice.value === 'SOLVED')?.mark).toEqual({ kind: 'seal', category: 'SOLVED' });
    for (const type of ['SET_TOPIC', 'RELATE', 'DISCARD'] as const) expect(choices(type).every((choice) => choice.mark === undefined)).toBe(true);
  });

  it('assigns as the assignee picker does: «Asignarme», the other active agents of the product, «Sin asignar»', () => {
    expect(choices('ASSIGN')).toEqual([
      { value: 'me', label: 'inbox.assign.me', mark: { kind: 'initials', initials: 'A', hue: agentHueOf('me') } },
      { value: 'bo', label: 'Bruno', mark: { kind: 'initials', initials: 'B', hue: agentHueOf('bo') } },
      { value: 'none', label: 'inbox.row.unassigned', mark: { kind: 'nobody' } },
    ]);
    // ADR-0121 §4: a viewer of the product is listed in the directory and never offered.
    const withViewer = createLookup({ defaultNewStatusId: 'new', statuses: [], topics: [], teams: [], agents: [agent('me', 'Ada'), { ...agent('vi', 'Vera'), assignable: false }], companies: [] });
    expect(bulkChoices('ASSIGN', { me, lookup: withViewer, tickets, t, separator: ' › ' }).map((choice) => choice.value)).toEqual(['me', 'none']);
    expect(actionOf('ASSIGN', 'bo')).toEqual({ type: 'ASSIGN', agentId: 'bo' });
    expect(actionOf('ASSIGN', 'none')).toEqual({ type: 'ASSIGN', agentId: null });
  });

  it('offers the four priorities, highest first', () => {
    expect(choices('SET_PRIORITY').map((choice) => choice.value)).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW']);
    expect(choices('SET_PRIORITY')[0]?.label).toBe('tickets.priority.URGENT');
    expect(actionOf('SET_PRIORITY', 'HIGH')).toEqual({ type: 'SET_PRIORITY', priority: 'HIGH' });
  });

  it('offers the active topics of the product, each by its whole path', () => {
    expect(choices('SET_TOPIC')).toEqual([
      { value: 'app', label: 'App' },
      { value: 'login', label: 'App › Login' },
    ]);
    expect(actionOf('SET_TOPIC', 'login')).toEqual({ type: 'SET_TOPIC', topicId: 'login' });
  });

  it('offers the categories that have a status in use, in the order of the flow', () => {
    expect(choices('SET_STATUS_CATEGORY').map((choice) => choice.value)).toEqual(['NEW', 'OPEN', 'SOLVED']);
    expect(choices('SET_STATUS_CATEGORY')[0]?.label).toBe('tickets.category.NEW');
    expect(actionOf('SET_STATUS_CATEGORY', 'SOLVED')).toEqual({ type: 'SET_STATUS_CATEGORY', category: 'SOLVED' });
  });

  it('relates to a main ticket among the selected ones, named by number and subject', () => {
    expect(choices('RELATE')).toEqual([
      { value: 't1', label: 'UNO-1 · Caída' },
      { value: 't2', label: 'UNO-2' },
      { value: 't3', label: 'UNO-3 · Otra' },
    ]);
    expect(actionOf('RELATE', 't3')).toEqual({ type: 'RELATE', mainTicketId: 't3' });
  });

  it('discards with one reason, and restores with no value', () => {
    expect(choices('DISCARD').map((choice) => [choice.value, choice.label])).toEqual([
      ['SPAM', 'tickets.discard.reason.SPAM'],
      ['AUTOMATED', 'tickets.discard.reason.AUTOMATED'],
      ['NOT_SUPPORT', 'tickets.discard.reason.NOT_SUPPORT'],
    ]);
    expect(actionOf('DISCARD', 'SPAM')).toEqual({ type: 'DISCARD', reason: 'SPAM' });
    expect(choices('RESTORE')).toEqual([]);
    expect(actionOf('RESTORE', '')).toEqual({ type: 'RESTORE' });
  });
});

describe('the word that confirms a bulk action (ADR-0084 §6)', () => {
  it('is the word of the catalog, whatever the case and the spaces around it', () => {
    expect(isConfirmation('  Confirmar ', 'confirmar')).toBe(true);
    expect(isConfirmation('CONFIRM', 'confirm')).toBe(true);
    expect(isConfirmation('confirma', 'confirmar')).toBe(false);
    expect(isConfirmation('', 'confirmar')).toBe(false);
  });
});

const problem = (code: string) => Object.assign(new Error(code), { data: { statusCode: 422, data: { code } } });

describe('applying a bulk action', () => {
  it('sends the tickets in order with the action, says it is applying, then counts each outcome and reads the list again', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const apply = vi.fn(() => new Promise<TicketBulkActionResults>((resolve) => (answer = resolve as (value: unknown) => void)));
    const refresh = vi.fn(() => Promise.resolve());
    const bulk = createTicketBulkActions({ apply, refresh });
    const done = bulk.run(tickets, { type: 'SET_PRIORITY', priority: 'HIGH' }, 'Alta');
    expect(apply).toHaveBeenCalledWith({ ticketIds: ['t1', 't2', 't3'], action: { type: 'SET_PRIORITY', priority: 'HIGH' } });
    expect(bulk.state.applying).toEqual({ count: 3 });
    answer({
      results: [
        { ticketId: 't1', outcome: 'CHANGED' },
        { ticketId: 't2', outcome: 'UNCHANGED' },
        { ticketId: 't3', outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE', reason: 'CLOSED' },
      ],
    });
    const outcome = await done;
    expect(outcome).toMatchObject({ kind: 'applied', type: 'SET_PRIORITY', value: 'Alta', changed: 1, unchanged: 1, refused: [{ ticketId: 't3', number: 'UNO-3', code: 'TICKET_NOT_MODIFIABLE', reason: 'CLOSED' }] });
    expect(bulk.state.outcome).toEqual(outcome);
    expect(bulk.state.applying).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows the summary as soon as the API answers, without waiting for the list to be read again', async () => {
    const refresh = vi.fn(() => new Promise<void>(() => undefined)); // a refresh that never ends
    const bulk = createTicketBulkActions({ apply: () => Promise.resolve({ results: [{ ticketId: 't1', outcome: 'CHANGED' as const }] }), refresh });
    const outcome = await bulk.run(tickets, { type: 'SET_PRIORITY', priority: 'LOW' }, 'Baja');
    expect(outcome).toMatchObject({ kind: 'applied', changed: 1 });
    expect(bulk.state.outcome).toEqual(outcome);
    expect(bulk.state.applying).toBeUndefined();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps quiet about a refresh that fails after the action', async () => {
    const bulk = createTicketBulkActions({ apply: () => Promise.resolve({ results: [] }), refresh: () => Promise.reject(new Error('offline')) });
    expect(await bulk.run(tickets, { type: 'RESTORE' }, '')).toMatchObject({ kind: 'applied' });
  });

  it('leaves out the number of a refused ticket it was not given, never naming it by its id', async () => {
    const bulk = createTicketBulkActions({ apply: () => Promise.resolve({ results: [{ ticketId: 'elsewhere', outcome: 'REFUSED' as const, code: 'TICKET_NOT_FOUND' }] }), refresh: () => Promise.resolve() });
    const outcome = await bulk.run(tickets, { type: 'RESTORE' }, '');
    expect(outcome?.kind === 'applied' ? outcome.refused : []).toEqual([{ ticketId: 'elsewhere', number: undefined, code: 'TICKET_NOT_FOUND' }]);
  });

  it('keeps the main ticket of a relation, to open it and reply from it', async () => {
    const bulk = createTicketBulkActions({ apply: () => Promise.resolve({ results: tickets.map((ticket) => ({ ticketId: ticket.id, outcome: 'CHANGED' })) }), refresh: () => Promise.resolve() });
    expect(await bulk.run(tickets, { type: 'RELATE', mainTicketId: 't2' }, 'UNO-2')).toMatchObject({ kind: 'applied', main: { id: 't2', number: 'UNO-2' } });
  });

  it('says why the whole action was refused, and changes nothing on screen', async () => {
    const refresh = vi.fn(() => Promise.resolve());
    const bulk = createTicketBulkActions({ apply: () => Promise.reject(problem('TICKETS_OF_SEVERAL_PRODUCTS')), refresh });
    expect(await bulk.run(tickets, { type: 'RESTORE' }, '')).toMatchObject({ kind: 'failed', code: 'TICKETS_OF_SEVERAL_PRODUCTS' });
    expect(refresh).not.toHaveBeenCalled();
    expect(bulk.state.applying).toBeUndefined();
  });

  it('asks nothing while an action is still applying', async () => {
    const apply = vi.fn(() => new Promise<TicketBulkActionResults>(() => undefined));
    const bulk = createTicketBulkActions({ apply, refresh: () => Promise.resolve() });
    void bulk.run(tickets, { type: 'RESTORE' }, '');
    expect(await bulk.run(tickets, { type: 'RESTORE' }, '')).toBeUndefined();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('forgets the summary when asked', async () => {
    const bulk = createTicketBulkActions({ apply: () => Promise.resolve({ results: [] }), refresh: () => Promise.resolve() });
    await bulk.run([], { type: 'RESTORE' }, '');
    bulk.dismiss();
    expect(bulk.state.outcome).toBeUndefined();
  });
});

describe('the words of a bulk action', () => {
  const has = (key: string) => ['errors.TICKET_NOT_MODIFIABLE', 'errors.NO_TRANSITION_TO_CATEGORY'].includes(key);

  it('say a refusal by the copy of its code, or the general one', () => {
    expect(bulkRefusalText({ ticketId: 't', number: 'UNO-1', code: 'NO_TRANSITION_TO_CATEGORY' }, t, has)).toBe('errors.NO_TRANSITION_TO_CATEGORY');
    expect(bulkRefusalText({ ticketId: 't', number: 'UNO-1', code: 'SOMETHING_NEW' }, t, has)).toBe('errors.UNKNOWN');
    expect(bulkRefusalText({ ticketId: 't', number: 'UNO-1', code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' }, t, has)).toBe('escalations.panel.solvedBlocked');
  });

  it('announce how many changed, stayed and were refused, or why it failed', () => {
    expect(bulkAnnouncementText({ id: 1, kind: 'applied', type: 'SET_PRIORITY', value: 'Alta', changed: 2, unchanged: 0, refused: [{ ticketId: 't', number: 'UNO-1', code: 'X' }] }, t, has)).toBe(
      'inbox.bulk.announce{"changed":2,"unchanged":0,"refused":1}',
    );
    expect(bulkAnnouncementText({ id: 2, kind: 'failed', type: 'RESTORE', code: 'TICKETS_OF_SEVERAL_PRODUCTS' }, t, has)).toBe('inbox.bulk.failed{"reason":"errors.UNKNOWN"}');
  });
});
