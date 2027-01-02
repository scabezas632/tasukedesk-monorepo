import { describe, expect, it, vi } from 'vitest';
import { computed, nextTick, ref } from 'vue';
import type { AgentMe, ProductAgent } from '@tasuke/sdk';
import { createLookup } from '../directory';
import { assignChoiceText, assignmentText, assignNoteKey, createTicketAssignments } from '../ticket-assignments';
import type { AssignableTicket, AssignChoice } from '../ticket-assignments';

const PRODUCT = 'p';
const agent = (id: string, displayName: string, active = true): ProductAgent => ({ id, displayName, active });
const AGENTS = [agent('me', 'Ada'), agent('bo', 'Bruno'), agent('ce', 'Celia'), agent('gone', 'Gonzalo', false)];
const lookup = createLookup({ defaultNewStatusId: 'new', statuses: [], topics: [], teams: [], agents: AGENTS, companies: [] });
const me = (overrides: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: ['help'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' }, ...overrides });
const ticket = (overrides: Partial<AssignableTicket> = {}): AssignableTicket => ({ id: 't1', number: 'UNO-1', productId: PRODUCT, ownerTeamId: 'help', assigneeId: null, statusId: 'open', statusCategory: 'OPEN', discard: null, ...overrides });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { data: { statusCode: status, data: { code } } });

function setup(assign: (ticketId: string, agentId: string | null) => Promise<unknown> = () => Promise.resolve(undefined), viewer: AgentMe | undefined = me()) {
  const refresh = vi.fn<(item: AssignableTicket) => Promise<void>>(() => Promise.resolve());
  const assignSpy = vi.fn(assign);
  const assignments = createTicketAssignments({ me: () => viewer, lookup: () => lookup, assign: assignSpy, refresh });
  return { assignments, refresh, assign: assignSpy };
}
const shape = (choices: AssignChoice[] | undefined) => (choices ?? []).map((choice) => [choice.kind, choice.agentId, choice.current, choice.disabled]);

describe('who a ticket of the inbox can be given to', () => {
  it('is the viewer first («Asignarme»), then the other active agents of the product by name, then nobody', () => {
    const { assignments } = setup();
    expect(shape(assignments.choices(ticket()))).toEqual([
      ['me', 'me', false, false],
      ['agent', 'bo', false, false],
      ['agent', 'ce', false, false],
      ['nobody', null, true, false],
    ]);
    expect(assignments.choices(ticket())?.map((choice) => choice.name)).toEqual(['Ada', 'Bruno', 'Celia', '']);
  });

  it('marks the current assignee, and keeps one who is no longer active as a choice that cannot be pressed', () => {
    const { assignments } = setup();
    expect(shape(assignments.choices(ticket({ assigneeId: 'bo' })))).toEqual([
      ['me', 'me', false, false],
      ['agent', 'bo', true, false],
      ['agent', 'ce', false, false],
      ['nobody', null, false, false],
    ]);
    expect(shape(assignments.choices(ticket({ assigneeId: 'gone' }))).slice(-2)).toEqual([
      ['agent', 'gone', true, true],
      ['nobody', null, false, false],
    ]);
  });

  it('offers no «Asignarme» to a viewer who is not an active agent of the product (a platform admin without a role, say)', () => {
    const { assignments } = setup(undefined, me({ id: 'outsider' }));
    expect(shape(assignments.choices(ticket())).map(([kind]) => kind)).toEqual(['agent', 'agent', 'agent', 'nobody']);
  });

  it('is not known while the signed-in agent is not read yet, and is everyone once they are, «Asignarme» and an inactive current assignee included', async () => {
    const viewer = ref<AgentMe>();
    const assignments = createTicketAssignments({ me: () => viewer.value, lookup: () => lookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    const item = ticket({ assigneeId: 'gone' });
    const lines = computed(() => assignments.choices(item));
    expect(lines.value).toBeUndefined();
    expect(assignNoteKey(assignments, item)).toBe('inbox.assign.loading');
    viewer.value = me();
    await nextTick();
    expect(shape(lines.value)).toEqual([
      ['me', 'me', false, false],
      ['agent', 'bo', false, false],
      ['agent', 'ce', false, false],
      ['agent', 'gone', true, true],
      ['nobody', null, false, false],
    ]);
    expect(assignNoteKey(assignments, item)).toBeUndefined();
  });

  // Invariant: a CLOSED or discarded ticket takes no change (409 TICKET_NOT_MODIFIABLE); the list offers no assignee for it and says why.
  it.each([
    ['discarded', ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } })],
    ['closed', ticket({ statusCategory: 'CLOSED' })],
    ['erased', ticket({ statusCategory: 'SOLVED', erasedAt: '2026-10-08T08:00:00.000Z' })], // ADR-0191 §4
    ['frozen', ticket({ frozenAt: '2026-10-08T08:00:00.000Z' })], // ADR-0191 §5
  ])('is nobody when the ticket is %s, and no assignment is asked for', async (why, item) => {
    const { assignments, assign } = setup();
    expect(assignments.still(item)).toBe(why);
    expect(assignments.choices(item)).toEqual([]);
    expect(assignNoteKey(assignments, item)).toBe(`inbox.assign.still.${why}`);
    const unread = createTicketAssignments({ me: () => undefined, lookup: () => lookup, assign: () => Promise.resolve(), refresh: () => Promise.resolve() });
    expect(assignNoteKey(unread, item)).toBe(`inbox.assign.still.${why}`); // why it takes no change does not wait for the signed-in agent
    expect(await assignments.assign(item, 'bo')).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('is everyone while the ticket is open or solved', () => {
    const { assignments } = setup();
    expect(assignments.still(ticket({ statusCategory: 'SOLVED' }))).toBeUndefined();
    expect(assignments.choices(ticket({ statusCategory: 'SOLVED' }))).toHaveLength(4);
  });
});

describe('giving a ticket of the inbox to someone', () => {
  it('asks the API, keeps the ticket busy until it answers, then refreshes the list and announces who has it', async () => {
    let answer: () => void = () => undefined;
    const { assignments, assign, refresh } = setup(() => new Promise<void>((resolve) => (answer = resolve)));
    const item = ticket();
    const assigning = assignments.assign(item, 'bo');
    expect(assign).toHaveBeenCalledWith('t1', 'bo');
    expect(assignments.state.assigning).toEqual({ t1: 'bo' });
    expect(refresh).not.toHaveBeenCalled(); // not optimistic: nothing changes before the API says so
    answer();
    expect(await assigning).toBe(true);
    expect(refresh).toHaveBeenCalledWith(item);
    expect(assignments.state.assigning).toEqual({});
    expect(assignments.state.announcement).toMatchObject({ kind: 'assigned', ticketId: 't1', number: 'UNO-1', name: 'Bruno' });
  });

  it('takes the ticket away from who has it with nobody (`null`)', async () => {
    const { assignments, assign } = setup();
    expect(await assignments.assign(ticket({ assigneeId: 'bo' }), null)).toBe(true);
    expect(assign).toHaveBeenCalledWith('t1', null);
    expect(assignments.state.announcement).toMatchObject({ kind: 'unassigned', ticketId: 't1', number: 'UNO-1' });
  });

  it.each([
    [403, 'ASSIGNMENT_NOT_ALLOWED'],
    [409, 'TICKET_NOT_MODIFIABLE'],
    [422, 'ASSIGNEE_NOT_IN_PRODUCT'],
    [500, 'UNKNOWN'],
  ])('leaves the ticket as it was when the API refuses with %i %s, and keeps the code to say why', async (statusCode, code) => {
    const { assignments, refresh } = setup(() => Promise.reject(refusal(statusCode, code)));
    expect(await assignments.assign(ticket(), 'bo')).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(assignments.state.assigning).toEqual({});
    expect(assignments.state.failures).toEqual({ t1: { code } });
    expect(assignments.state.announcement).toMatchObject({ kind: 'refused', ticketId: 't1', number: 'UNO-1', code });
  });

  it('clears the refusal when the ticket is given again, and numbers each announcement', async () => {
    const { assignments, assign } = setup(() => Promise.reject(refusal(409, 'TICKET_NOT_MODIFIABLE')));
    await assignments.assign(ticket(), 'bo');
    const first = assignments.state.announcement?.id;
    assign.mockResolvedValueOnce(undefined);
    await assignments.assign(ticket(), 'bo');
    expect(assignments.state.failures).toEqual({});
    expect(assignments.state.announcement?.id).not.toBe(first);
  });

  it('asks nothing for who already has it, nor a second time while the first waits', async () => {
    let answer: () => void = () => undefined;
    const { assignments, assign } = setup(() => new Promise<void>((resolve) => (answer = resolve)));
    expect(await assignments.assign(ticket({ assigneeId: 'bo' }), 'bo')).toBe(false);
    expect(await assignments.assign(ticket(), null)).toBe(false);
    const first = assignments.assign(ticket(), 'ce');
    expect(await assignments.assign(ticket(), 'bo')).toBe(false);
    answer();
    await first;
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('keeps the assignment when the refresh after it fails: the list catches up on the next one', async () => {
    const { assignments, refresh } = setup();
    refresh.mockRejectedValueOnce(new Error('offline'));
    expect(await assignments.assign(ticket(), 'bo')).toBe(true);
    expect(assignments.state.assigning).toEqual({});
  });
});

describe('what is said aloud after an assignment', () => {
  const t = (key: string, params: Record<string, string> = {}) => `${key}(${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(',')})`;
  const has = (key: string) => key === 'errors.TICKET_NOT_MODIFIABLE';

  it('is nothing before any, who has the ticket now, that nobody has it, or the refusal with its reason in words', () => {
    expect(assignmentText(undefined, t, has)).toBe('');
    expect(assignmentText({ id: 1, kind: 'assigned', ticketId: 't1', number: 'UNO-1', name: 'Bruno' }, t, has)).toBe('inbox.assign.assigned(number=UNO-1,name=Bruno)');
    expect(assignmentText({ id: 2, kind: 'unassigned', ticketId: 't1', number: 'UNO-1' }, t, has)).toBe('inbox.assign.unassigned(number=UNO-1)');
    expect(assignmentText({ id: 3, kind: 'refused', ticketId: 't1', number: 'UNO-1', code: 'TICKET_NOT_MODIFIABLE' }, t, has)).toBe('inbox.assign.refused(number=UNO-1,reason=errors.TICKET_NOT_MODIFIABLE())');
    expect(assignmentText({ id: 4, kind: 'refused', ticketId: 't1', number: 'UNO-1', code: 'SOMETHING_NEW' }, t, has)).toBe('inbox.assign.refused(number=UNO-1,reason=errors.UNKNOWN())');
  });

  it('names the lines of a picker: «Asignarme», an agent (marked when no longer active), or nobody', () => {
    const line = { agentId: 'bo', name: 'Bruno', current: false, disabled: false };
    expect(assignChoiceText({ ...line, kind: 'me' }, t)).toBe('inbox.assign.me()');
    expect(assignChoiceText({ ...line, kind: 'agent' }, t)).toBe('Bruno');
    expect(assignChoiceText({ ...line, kind: 'agent', disabled: true }, t)).toBe('Bruno inbox.row.inactive()');
    expect(assignChoiceText({ ...line, kind: 'nobody', agentId: null, name: '' }, t)).toBe('inbox.row.unassigned()');
  });
});
