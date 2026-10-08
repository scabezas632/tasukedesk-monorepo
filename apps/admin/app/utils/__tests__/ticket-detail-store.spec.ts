import { describe, expect, it, vi } from 'vitest';
import { createTicketCache } from '../ticket-cache';
import { createTicketDetailStore } from '../ticket-detail-store';
import type { AgentTicketView, WorkflowVersion } from '@tasuke/sdk';

const view = (overrides: Partial<AgentTicketView> = {}): AgentTicketView =>
  ({ id: 't1', number: 'IBU-1', productId: 'p', ownerTeamId: 'team', priority: 'NORMAL', statusId: 's-new', statusCategory: 'NEW', assigneeId: null, subject: null, excerpt: 'x', workflowVersion: 2, messages: [], discard: null, viewer: 'AGENT', ...overrides }) as AgentTicketView;
const workflow: WorkflowVersion = { id: 'w', number: 2, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] };
const problem = (code: string) => Object.assign(new Error(code), { statusCode: 409, data: { code } });

function setup(initial: AgentTicketView = view()) {
  let current = initial;
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    if (url.startsWith('/api/products/')) return Promise.resolve(workflow);
    if (options?.method === undefined || options.method === 'GET') return Promise.resolve(current);
    return Promise.resolve(undefined);
  });
  const cache = createTicketCache((id: string) => api(`/api/tickets/${id}`) as Promise<AgentTicketView>, 60_000);
  const notify = vi.fn();
  const changed = vi.fn();
  const store = createTicketDetailStore({ api: api as never, cache, notify, onChanged: changed });
  return { store, api, notify, changed, cache, serve: (next: AgentTicketView) => (current = next) };
}
const calls = (api: ReturnType<typeof setup>['api'], method: string) => api.mock.calls.filter(([, options]) => (options)?.method === method);

describe('opening a ticket', () => {
  it('loads it and the workflow version it was created with', async () => {
    const { store, api } = setup();
    await store.open('t1');
    expect(store.state).toMatchObject({ status: 'ready' });
    expect(store.state.ticket?.number).toBe('IBU-1');
    expect(api).toHaveBeenCalledWith('/api/products/p/workflow-versions/2');
    expect(store.state.workflow).toEqual(workflow);
  });

  it('shows at once what the cache already has, and swaps in the fresh ticket when it comes', async () => {
    const { store, cache, serve } = setup(view({ priority: 'NORMAL' }));
    await cache.get('t1');
    serve(view({ priority: 'URGENT' }));
    const opening = store.open('t1');
    expect(store.state).toMatchObject({ status: 'ready' });
    expect(store.state.ticket?.priority).toBe('NORMAL');
    await opening;
    expect(store.state.ticket?.priority).toBe('URGENT');
  });

  it('fails with the error and lets the agent try again', async () => {
    const { store, api } = setup();
    api.mockRejectedValueOnce(problem('TICKET_NOT_FOUND'));
    await store.open('t1');
    expect(store.state.status).toBe('error');
    expect(store.state.error).toMatchObject({ data: { code: 'TICKET_NOT_FOUND' } });
    await store.open('t1');
    expect(store.state.status).toBe('ready');
  });

  it('forgets the previous ticket, and ignores the answer of one the agent already left', async () => {
    const { store, api } = setup();
    let release: (value: AgentTicketView) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise<AgentTicketView>((resolve) => (release = resolve)));
    const slow = store.open('t1');
    expect(store.state.ticket).toBeUndefined();
    const fast = store.open('t2');
    await fast;
    release(view({ id: 't1', number: 'IBU-OLD' }));
    await slow;
    expect(store.state.ticket?.number).not.toBe('IBU-OLD');
  });
});

describe('an internal note', () => {
  it('is posted, announced, and the ticket and the list are refreshed; it reports that it went through', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    expect(await store.addNote('Pedir logs')).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/notes', { method: 'POST', body: { body: 'Pedir logs' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.noteAdded' });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('reports a failure with the code of the API, and says the note did not go through', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('NOTE_NOT_ALLOWED'));
    expect(await store.addNote('x')).toBe(false);
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'NOTE_NOT_ALLOWED' });
    expect(changed).not.toHaveBeenCalled();
  });

  it('cannot be added twice at once', async () => {
    const { store, api } = setup();
    await store.open('t1');
    api.mockClear();
    await Promise.all([store.addNote('uno'), store.addNote('uno')]);
    expect(calls(api, 'POST')).toHaveLength(1);
  });
});

describe('changing the priority', () => {
  it('repaints at once and keeps it when the API accepts', async () => {
    const { store, api, serve, notify } = setup();
    await store.open('t1');
    serve(view({ priority: 'URGENT' }));
    const changing = store.changePriority('URGENT');
    expect(store.state.ticket?.priority).toBe('URGENT');
    await changing;
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/priority', { method: 'PUT', body: { priority: 'URGENT' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.priorityChanged' });
  });

  it('goes back to the old priority and says why when the API refuses', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('PRIORITY_CHANGE_NOT_ALLOWED'));
    await store.changePriority('URGENT');
    expect(store.state.ticket?.priority).toBe('NORMAL');
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'PRIORITY_CHANGE_NOT_ALLOWED' });
    expect(changed).not.toHaveBeenCalled();
  });

  it('asks for nothing when the priority is the one it has', async () => {
    const { store, api } = setup();
    await store.open('t1');
    api.mockClear();
    await store.changePriority('NORMAL');
    expect(api).not.toHaveBeenCalled();
  });
});

describe('moving the ticket to another status', () => {
  it('asks for the move, announces it with the name of the status, and reloads', async () => {
    const { store, api, notify, serve, changed } = setup();
    await store.open('t1');
    serve(view({ statusId: 's-prog', statusCategory: 'OPEN' }));
    await store.transition('s-prog', 'En progreso');
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/transitions', { method: 'POST', body: { statusId: 's-prog' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.moved', params: { status: 'En progreso' } });
    expect(store.state.ticket?.statusId).toBe('s-prog');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('keeps a move the workflow refused blocked, with its code, and does not make a toast of it', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TRANSITION_VALIDATION_FAILED'));
    await store.transition('s-done', 'Resuelto');
    expect(store.state.blocked).toEqual({ 's-done': 'TRANSITION_VALIDATION_FAILED' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('tells any other failure as a toast and blocks nothing', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('API_UNREACHABLE'));
    await store.transition('s-prog', 'En progreso');
    expect(store.state.blocked).toEqual({});
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'API_UNREACHABLE' });
  });

  it('forgets the blocked moves when the ticket changes status, or another ticket is opened', async () => {
    const { store, api, serve } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await store.transition('s-done', 'Resuelto');
    serve(view({ statusId: 's-prog', statusCategory: 'OPEN' }));
    await store.transition('s-prog', 'En progreso');
    expect(store.state.blocked).toEqual({});
    api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await store.transition('s-wait', 'Esperando');
    await store.open('t2');
    expect(store.state.blocked).toEqual({});
  });
});

describe('a blocked move', () => {
  it('can be tried again once something about the ticket changed: who has it, or any change that went through', async () => {
    const { store, api, serve } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await store.transition('s-prog', 'En progreso');
    expect(store.state.blocked).toEqual({ 's-prog': 'TRANSITION_NOT_ALLOWED' });
    serve(view({ assigneeId: 'a1' }));
    await store.assign('a1');
    expect(store.state.blocked).toEqual({});
  });

  it('is cleared when the ticket is read again and somebody else took it', async () => {
    const { store, api, serve } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await store.transition('s-prog', 'En progreso');
    serve(view({ assigneeId: 'a2' }));
    await store.open('t1');
    expect(store.state.blocked).toEqual({});
  });
});

describe('the other changes', () => {
  it.each([
    ['rewrites the subject', (s: ReturnType<typeof setup>['store']) => s.changeSubject('Nuevo asunto'), '/api/tickets/t1/subject', 'PUT', { subject: 'Nuevo asunto' }, 'tickets.toast.subjectChanged'],
    ['clears the subject', (s: ReturnType<typeof setup>['store']) => s.changeSubject(null), '/api/tickets/t1/subject', 'PUT', { subject: null }, 'tickets.toast.subjectChanged'],
    ['assigns', (s: ReturnType<typeof setup>['store']) => s.assign('a1'), '/api/tickets/t1/assignee', 'PUT', { agentId: 'a1' }, 'tickets.toast.assigned'],
    ['discards', (s: ReturnType<typeof setup>['store']) => s.discard('SPAM'), '/api/tickets/t1/discard', 'POST', { reason: 'SPAM' }, 'tickets.toast.discarded'],
    ['restores', (s: ReturnType<typeof setup>['store']) => s.restore(), '/api/tickets/t1/restore', 'POST', undefined, 'tickets.toast.restored'],
  ])('%s', async (_label, act, url, method, body, key) => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    await act(store);
    expect(api).toHaveBeenCalledWith(url, body === undefined ? { method } : { method, body });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('splits a message and announces the number of the new ticket', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockResolvedValueOnce({ id: 't9', number: 'IBU-9' } as never);
    await store.split('m1');
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/messages/m1/split', { method: 'POST' });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.split', params: { number: 'IBU-9' } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('tells a refusal with its code', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TICKET_NOT_DISCARDABLE'));
    await store.discard('SPAM');
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'TICKET_NOT_DISCARDABLE' });
  });
});
