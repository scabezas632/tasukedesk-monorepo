import { describe, expect, it, vi } from 'vitest';
import type { Status, WorkflowVersion } from '@tasuke/sdk';
import { createLookup } from '../directory';
import { announcementText, createKanbanMoves, moveNoteKey } from '../kanban-moves';
import type { MovableTicket } from '../kanban-moves';
import { createWorkflowVersions } from '../workflow-versions';

const status = (id: string, name: string, category: Status['category'], archived = false): Status => ({ id, name, category, archived, syncRole: null });
const STATUSES = [status('new', 'Nuevo', 'NEW'), status('open', 'En progreso', 'OPEN'), status('old', 'Antiguo', 'OPEN', true), status('done', 'Resuelto', 'SOLVED')];
const lookup = createLookup({ defaultNewStatusId: 'new', statuses: STATUSES, topics: [], teams: [], agents: [], companies: [] });
const edge = (fromStatusId: string, toStatusId: string) => ({ fromStatusId, toStatusId, conditions: {}, validators: [] });
/** Version 1 moves a new ticket to open (or to the archived status); version 2 also lets it go straight to done. */
const VERSIONS: Record<number, WorkflowVersion> = {
  1: { id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [edge('new', 'open'), edge('new', 'old'), edge('open', 'done')] },
  2: { id: 'w2', number: 2, productId: 'p', publishedAt: '2026-10-02T00:00:00.000Z', transitions: [edge('new', 'open'), edge('new', 'done')] },
} as unknown as Record<number, WorkflowVersion>;
const ticket = (overrides: Partial<MovableTicket> = {}): MovableTicket => ({ id: 't1', number: 'UNO-1', productId: 'p', statusId: 'new', workflowVersion: 1, ...overrides });
const refusal = (status: number, code: string) => Object.assign(new Error(code), { data: { statusCode: status, data: { code } } });

function setup(transition: (ticketId: string, statusId: string, confirm?: boolean) => Promise<unknown> = () => Promise.resolve(undefined)) {
  const fetchVersion = vi.fn((_productId: string, number: number) => Promise.resolve(VERSIONS[number] as WorkflowVersion));
  const refresh = vi.fn<(statusIds: readonly string[]) => Promise<void>>(() => Promise.resolve());
  const transitionSpy = vi.fn(transition);
  const moves = createKanbanMoves({ workflows: createWorkflowVersions(fetchVersion), lookup: () => lookup, transition: transitionSpy, refresh });
  return { moves, fetchVersion, refresh, transition: transitionSpy };
}
const names = (moves: ReturnType<typeof setup>['moves'], item: MovableTicket) => moves.targets(item)?.map((move) => move.name);

describe('the moves of a card on the kanban board', () => {
  it('are the edges of the ticket OWN workflow version that leave its status, never to an archived status', async () => {
    const { moves, fetchVersion } = setup();
    const [first, second] = [ticket(), ticket({ id: 't2', workflowVersion: 2 })];
    await moves.prepare([first, second, ticket({ id: 't3' })]);
    expect(names(moves, first)).toEqual(['En progreso']);
    expect(names(moves, second)).toEqual(['En progreso', 'Resuelto']);
    expect(names(moves, ticket({ statusId: 'open' }))).toEqual(['Resuelto']);
    expect(fetchVersion.mock.calls).toEqual([
      ['p', 1],
      ['p', 2],
    ]); // one read per version, however many cards
  });

  it('are unknown until the version is read, and none for a ticket in no workflow, which is not movable', async () => {
    const { moves, fetchVersion } = setup();
    expect(moves.targets(ticket())).toBeUndefined();
    const outside = ticket({ id: 't9', workflowVersion: null });
    expect(moves.movable(outside)).toBe(false);
    expect(moves.movable(ticket())).toBe(true);
    await moves.prepare([outside]);
    expect(moves.targets(outside)).toEqual([]);
    expect(fetchVersion).not.toHaveBeenCalled();
  });

  it('says when the version could not be read, and reads it again on the next prepare', async () => {
    const { moves, fetchVersion } = setup();
    fetchVersion.mockRejectedValueOnce(new Error('offline'));
    await moves.prepare([ticket()]);
    expect(moves.targetsFailed(ticket())).toBe(true);
    expect(moves.targets(ticket())).toBeUndefined();
    await moves.prepare([ticket()]);
    expect(moves.targetsFailed(ticket())).toBe(false);
    expect(names(moves, ticket())).toEqual(['En progreso']);
  });

  it('asks the API for the transition, keeps the card moving until it answers, then refreshes both columns and announces it', async () => {
    let answer: () => void = () => undefined;
    const { moves, transition, refresh } = setup(() => new Promise<void>((resolve) => (answer = resolve)));
    const item = ticket();
    await moves.prepare([item]);
    const moving = moves.move(item, 'open');
    expect(transition).toHaveBeenCalledWith('t1', 'open');
    expect(moves.state.moving).toEqual({ t1: 'open' });
    expect(refresh).not.toHaveBeenCalled(); // not optimistic: nothing moves before the API says so
    answer();
    expect(await moving).toBe(true);
    expect(refresh).toHaveBeenCalledWith(['new', 'open']);
    expect(moves.state.moving).toEqual({});
    expect(moves.state.announcement).toMatchObject({ kind: 'moved', ticketId: 't1', number: 'UNO-1', status: 'En progreso' });
  });

  it.each([
    [403, 'TRANSITION_NOT_ALLOWED'],
    [409, 'INVALID_TRANSITION'],
    [409, 'TRANSITION_VALIDATION_FAILED'],
    [500, 'UNKNOWN'],
  ])('leaves the card where it was when the API refuses with %i %s, and keeps the code to say why', async (statusCode, code) => {
    const { moves, refresh } = setup(() => Promise.reject(refusal(statusCode, code)));
    const item = ticket();
    await moves.prepare([item]);
    expect(await moves.move(item, 'open')).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(moves.state.moving).toEqual({});
    expect(moves.state.failures).toEqual({ t1: { statusId: 'open', code } });
    expect(moves.state.announcement).toMatchObject({ kind: 'refused', ticketId: 't1', number: 'UNO-1', status: 'En progreso', code });
  });

  it('keeps the reason of a refusal with its code, for the board to choose its words by it (ADR-0064 §4)', async () => {
    const refused = Object.assign(new Error('refused'), { data: { statusCode: 409, data: { code: 'TRANSITION_VALIDATION_FAILED', field: 'statusId', reason: 'NO_OPEN_ESCALATIONS' } } });
    const { moves } = setup(() => Promise.reject(refused));
    const item = ticket();
    await moves.prepare([item]);
    await moves.move(item, 'open');
    expect(moves.state.failures).toEqual({ t1: { statusId: 'open', code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' } });
    expect(moves.state.announcement).toMatchObject({ kind: 'refused', code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' });
  });

  it('clears the refusal of a card when it is moved again', async () => {
    const { moves, transition } = setup(() => Promise.reject(refusal(409, 'INVALID_TRANSITION')));
    const item = ticket();
    await moves.prepare([item]);
    await moves.move(item, 'open');
    transition.mockResolvedValueOnce(undefined);
    await moves.move(item, 'open');
    expect(moves.state.failures).toEqual({});
  });

  it('never asks for a move that is not an edge of the ticket, nor a second move of a card on its way', async () => {
    let answer: () => void = () => undefined;
    const { moves, transition } = setup(() => new Promise<void>((resolve) => (answer = resolve)));
    const item = ticket();
    await moves.prepare([item]);
    expect(await moves.move(item, 'done')).toBe(false); // version 1 has no edge new → done
    expect(await moves.move(item, 'old')).toBe(false); // archived: never a destination
    expect(await moves.move(ticket({ workflowVersion: null }), 'open')).toBe(false);
    const first = moves.move(item, 'open');
    expect(await moves.move(item, 'open')).toBe(false);
    answer();
    await first;
    expect(transition).toHaveBeenCalledTimes(1);
  });

  it('numbers each announcement, so the same words said twice are announced twice', async () => {
    const { moves } = setup(() => Promise.reject(refusal(409, 'INVALID_TRANSITION')));
    const item = ticket();
    await moves.prepare([item]);
    await moves.move(item, 'open');
    const first = moves.state.announcement?.id;
    await moves.move(item, 'open');
    expect(moves.state.announcement?.id).not.toBe(first);
  });
});

// Invariant: a CLOSED or discarded ticket does not move. The API refuses it anyway; the screens offer no destination for it and say why.
describe('a ticket that does not move', () => {
  it.each([
    ['discarded', ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } })],
    ['closed', ticket({ statusCategory: 'CLOSED' })],
    ['erased', ticket({ statusCategory: 'SOLVED', erasedAt: '2026-10-08T08:00:00.000Z' })], // ADR-0191 §4
    ['frozen', ticket({ frozenAt: '2026-10-08T08:00:00.000Z' })], // ADR-0191 §5
  ])('is still when it is %s: not movable, no destinations, and no move asked for', async (why, item) => {
    const { moves, transition } = setup();
    await moves.prepare([item]);
    expect(moves.still(item)).toBe(why);
    expect(moves.movable(item)).toBe(false);
    expect(moves.targets(item)).toEqual([]);
    expect(await moves.move(item, 'open')).toBe(false);
    expect(transition).not.toHaveBeenCalled();
  });

  it('is not still while it is open, nor solved', () => {
    const { moves } = setup();
    expect(moves.still(ticket({ statusCategory: 'OPEN' }))).toBeUndefined();
    expect(moves.still(ticket({ statusCategory: 'SOLVED' }))).toBeUndefined();
  });
});

describe('what is said aloud after a move', () => {
  const t = (key: string, params: Record<string, string> = {}) => `${key}(${Object.entries(params).map(([name, value]) => `${name}=${value}`).join(',')})`;
  const has = (key: string) => key.startsWith('errors.');

  it('is nothing before any move, the move with its destination, or the refusal with its reason in words', () => {
    expect(announcementText(undefined, t, has)).toBe('');
    expect(announcementText({ id: 1, kind: 'moved', ticketId: 't1', number: 'UNO-1', status: 'Resuelto' }, t, has)).toBe('inbox.kanban.move.moved(number=UNO-1,status=Resuelto)');
    expect(announcementText({ id: 2, kind: 'refused', ticketId: 't1', number: 'UNO-1', status: 'Resuelto', code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' }, t, has)).toBe(
      'inbox.kanban.move.refused(number=UNO-1,status=Resuelto,reason=escalations.panel.solvedBlocked())',
    );
  });
});


describe('the words of a list of destinations with nothing to press', () => {
  it('say why a ticket never moves, that the destinations are being read or could not be, that there are none, or nothing when there are some', async () => {
    const { moves, fetchVersion } = setup();
    expect(moveNoteKey(moves, ticket({ statusCategory: 'CLOSED' }))).toBe('inbox.menu.still.closed');
    expect(moveNoteKey(moves, ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-08T08:00:00.000Z' } }))).toBe('inbox.menu.still.discarded');
    expect(moveNoteKey(moves, ticket())).toBe('inbox.kanban.move.loading');
    expect(moveNoteKey(moves, ticket({ workflowVersion: null }))).toBe('inbox.kanban.move.none');
    fetchVersion.mockRejectedValueOnce(new Error('offline'));
    await moves.prepare([ticket()]);
    expect(moveNoteKey(moves, ticket())).toBe('inbox.kanban.move.failed');
    await moves.prepare([ticket()]);
    expect(moveNoteKey(moves, ticket())).toBeUndefined();
    expect(moveNoteKey(moves, ticket({ statusId: 'done' }))).toBe('inbox.kanban.move.none');
  });
});

// ADR-0110 §3: a move refused for open dependencies is not a failure of the card: the board asks for the confirmation and repeats the move with it.
describe('a move of a ticket with open dependencies', () => {
  const OPEN = [{ ticketId: 'd1', number: 'TI-4', productId: 'ti' }];
  const refused = () => Object.assign(new Error('refused'), { data: { statusCode: 409, data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES', openDependencies: OPEN } } });

  it('asks to confirm, and moves the card once confirmed', async () => {
    const { moves, transition, refresh } = setup((_ticketId, _statusId, confirm?: boolean) => (confirm === true ? Promise.resolve(undefined) : Promise.reject(refused())));
    const item = ticket({ statusId: 'open' });
    await moves.prepare([item]);
    expect(await moves.move(item, 'done')).toBe(false);
    expect(moves.state.failures).toEqual({});
    expect(moves.state.confirming).toEqual({ item, statusId: 'done', status: 'Resuelto', openDependencies: OPEN });

    expect(await moves.confirm()).toBe(true);
    expect(transition).toHaveBeenLastCalledWith('t1', 'done', true);
    expect(moves.state.confirming).toBeUndefined();
    expect(refresh).toHaveBeenCalledWith(['open', 'done']);
    expect(moves.state.announcement).toMatchObject({ kind: 'moved', ticketId: 't1', status: 'Resuelto' });
  });

  it('leaves the card where it was when the agent gives up', async () => {
    const { moves, transition } = setup(() => Promise.reject(refused()));
    const item = ticket({ statusId: 'open' });
    await moves.prepare([item]);
    await moves.move(item, 'done');
    moves.cancel();
    expect(moves.state.confirming).toBeUndefined();
    expect(transition).toHaveBeenCalledTimes(1);
  });
});
