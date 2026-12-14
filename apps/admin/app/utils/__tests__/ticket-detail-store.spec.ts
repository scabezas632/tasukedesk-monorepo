import { describe, expect, it, vi } from 'vitest';
import { createTicketCache } from '../ticket-cache';
import { changeErrorKey, createTicketDetailStore } from '../ticket-detail-store';
import type { AgentTicketView, WorkflowVersion } from '@tasuke/sdk';

const view = (overrides: Partial<AgentTicketView> = {}): AgentTicketView =>
  ({ id: 't1', number: 'IBU-1', productId: 'p', ownerTeamId: 'team', priority: 'NORMAL', statusId: 's-new', statusCategory: 'NEW', assigneeId: null, subject: null, originalSubject: null, excerpt: 'x', workflowVersion: 2, messages: [], discard: null, viewer: 'AGENT', ...overrides }) as AgentTicketView;
const workflow: WorkflowVersion = { id: 'w', number: 2, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] };
const problem = (code: string, reason?: string) => Object.assign(new Error(code), { statusCode: 409, data: { code, ...(reason !== undefined && { reason }) } });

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

describe('linking the customer to a company (ADR-0041: from the ticket, so the ticket follows)', () => {
  const customer = view({ contact: { contactId: 'ct1', displayName: 'Jane', companyId: null } });

  it('links through the ticket, announces it, reads the ticket again and tells the list; the customer is never named', async () => {
    const { store, api, notify, changed, serve } = setup(customer);
    await store.open('t1');
    serve(view({ contact: { contactId: 'ct1', displayName: 'Jane', companyId: 'c1' } }));
    expect(await store.linkCompany('c1')).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/customer-company', { method: 'PUT', body: { companyId: 'c1' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'config.toast.companyLinked' });
    expect(store.state.ticket?.contact.companyId).toBe('c1');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('also updates the other open tickets only when asked, and says so', async () => {
    const { store, api, notify } = setup(customer);
    await store.open('t1');
    expect(await store.linkCompany('c1', true)).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/customer-company', { method: 'PUT', body: { companyId: 'c1', includeOtherOpenTickets: true } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'config.toast.companyLinkedMany' });
  });

  it('takes the customer out of the company with null, this ticket only, whatever else was asked, and says so', async () => {
    const { store, api, notify } = setup(view({ contact: { contactId: 'ct1', displayName: 'Jane', companyId: 'c1' } }));
    await store.open('t1');
    expect(await store.linkCompany(null, true)).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/customer-company', { method: 'PUT', body: { companyId: null } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'config.toast.companyUnlinked' });
  });

  it('keeps the reason in the failure for the dialog that asked, announces nothing and does not touch the list when the API refuses', async () => {
    const { store, api, notify, changed } = setup(customer);
    await store.open('t1');
    api.mockRejectedValueOnce(problem('CUSTOMER_COMPANY_LINK_NOT_ALLOWED'));
    expect(await store.linkCompany('c1')).toBe(false);
    expect(store.state.failure).toBe('CUSTOMER_COMPANY_LINK_NOT_ALLOWED');
    expect(notify).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('does nothing without an open ticket', async () => {
    const { store, api } = setup(customer);
    expect(await store.linkCompany('c1')).toBe(false);
    expect(calls(api, 'PUT')).toEqual([]);
  });
});

describe('counting the other open tickets of the customer', () => {
  it('asks the API about the ticket on screen and answers the number', async () => {
    const { store, api } = setup();
    await store.open('t1');
    api.mockResolvedValueOnce({ count: 3 } as never);
    expect(await store.countOtherOpenTickets()).toBe(3);
    expect(api).toHaveBeenLastCalledWith('/api/tickets/t1/customer-open-tickets');
  });

  it('answers nothing when the count cannot be read, without announcing an error or blocking the link', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('INTERNAL'));
    expect(await store.countOtherOpenTickets()).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
    expect(store.state.failure).toBeUndefined();
  });

  it('drops the answer of a ticket the agent already left', async () => {
    const { store, api } = setup();
    await store.open('t1');
    let release: (value: { count: number }) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise<{ count: number }>((resolve) => (release = resolve)) as never);
    const asking = store.countOtherOpenTickets();
    await store.open('t2');
    release({ count: 9 });
    expect(await asking).toBeUndefined();
  });

  it('answers nothing without an open ticket', async () => {
    const { store, api } = setup();
    expect(await store.countOtherOpenTickets()).toBeUndefined();
    expect(api).not.toHaveBeenCalled();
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

  it('sends the files of a note and of a reply with their text (ADR-0049)', async () => {
    const { store, api } = setup();
    await store.open('t1');
    expect(await store.addNote('', ['a1', 'a2'])).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/notes', { method: 'POST', body: { body: '', attachmentIds: ['a1', 'a2'] } });
    await store.reply('Adjunto la factura', ['a3']);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Adjunto la factura', attachmentIds: ['a3'] } });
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

  it('keeps a move the workflow refused blocked, with its code and reason, and does not make a toast of it', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TRANSITION_VALIDATION_FAILED', 'NO_OPEN_ESCALATIONS'));
    await store.transition('s-done', 'Resuelto');
    expect(store.state.blocked).toEqual({ 's-done': { code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' } });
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
  const refuseMove = async (ctx: ReturnType<typeof setup>) => {
    await ctx.store.open('t1');
    ctx.api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await ctx.store.transition('s-prog', 'En progreso');
    expect(ctx.store.state.blocked).toEqual({ 's-prog': { code: 'TRANSITION_NOT_ALLOWED' } });
  };

  // What was refused may be allowed now: the conditions of a move depend on the ticket, so any change that went through lifts the blocks, not only a change of status or assignee.
  it.each([
    ['a note', (s: ReturnType<typeof setup>['store']) => s.addNote('Una nota')],
    ['a new assignee', (s: ReturnType<typeof setup>['store']) => s.assign('a1')],
    ['a new priority', (s: ReturnType<typeof setup>['store']) => s.changePriority('URGENT')],
  ])('can be tried again once %s went through', async (_label, act) => {
    const ctx = setup();
    await refuseMove(ctx);
    await act(ctx.store);
    expect(ctx.store.state.blocked).toEqual({});
  });

  it('stays blocked when the next change is refused too: nothing about the ticket changed', async () => {
    const ctx = setup();
    await refuseMove(ctx);
    ctx.api.mockRejectedValueOnce(problem('NOTE_NOT_ALLOWED'));
    await ctx.store.addNote('x');
    expect(ctx.store.state.blocked).toEqual({ 's-prog': { code: 'TRANSITION_NOT_ALLOWED' } });
  });

  it('is forgotten when a ticket is opened, the same one again or another', async () => {
    const ctx = setup();
    await refuseMove(ctx);
    await ctx.store.open('t1');
    expect(ctx.store.state.blocked).toEqual({});
    ctx.api.mockRejectedValueOnce(problem('TRANSITION_NOT_ALLOWED'));
    await ctx.store.transition('s-prog', 'En progreso');
    await ctx.store.open('t2');
    expect(ctx.store.state.blocked).toEqual({});
  });
});

// F64: one change at a time, and the agent can move to another ticket while it is on its way. What it brings back belongs to the ticket it was asked for.
describe('a change that ends after the agent moved to another ticket', () => {
  function slowChange() {
    const ctx = setup();
    let finish: (outcome: 'ok' | Error) => void = () => undefined;
    const pending = new Promise<unknown>((resolve, reject) => (finish = (outcome) => (outcome === 'ok' ? resolve(undefined) : reject(outcome))));
    return { ...ctx, pending, finish };
  }

  it('does not touch the blocked moves of the new ticket when it went through', async () => {
    const ctx = slowChange();
    await ctx.store.open('t1');
    ctx.api.mockImplementationOnce((() => ctx.pending) as never);
    const changing = ctx.store.addNote('Para el ticket uno');
    await ctx.store.open('t2');
    ctx.store.state.blocked = { 's-done': { code: 'TRANSITION_VALIDATION_FAILED' } }; // what the new ticket has learned by now
    ctx.finish('ok');
    await changing;
    expect(ctx.store.state.blocked).toEqual({ 's-done': { code: 'TRANSITION_VALIDATION_FAILED' } });
    expect(ctx.store.state.id).toBe('t2');
  });

  it('does not block a move of the new ticket when the old one was refused, and says it to the agent as a toast', async () => {
    const ctx = slowChange();
    await ctx.store.open('t1');
    ctx.api.mockImplementationOnce((() => ctx.pending) as never);
    const moving = ctx.store.transition('s-done', 'Resuelto');
    await ctx.store.open('t2');
    ctx.finish(problem('TRANSITION_VALIDATION_FAILED'));
    await moving;
    expect(ctx.store.state.blocked).toEqual({});
    expect(ctx.store.state.failure).toBeUndefined();
    expect(ctx.notify).toHaveBeenCalledWith({ kind: 'error', code: 'TRANSITION_VALIDATION_FAILED' });
  });

  it('keeps the fresh ticket on screen and still tells the list and the cache that the old one changed', async () => {
    const ctx = slowChange();
    await ctx.store.open('t1');
    ctx.api.mockImplementationOnce((() => ctx.pending) as never);
    const changing = ctx.store.addNote('Para el ticket uno');
    ctx.serve(view({ id: 't2', number: 'IBU-2' }));
    await ctx.store.open('t2');
    ctx.finish('ok');
    await changing;
    expect(ctx.store.state.ticket?.number).toBe('IBU-2');
    expect(ctx.changed).toHaveBeenCalledTimes(1);
    expect(ctx.notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.noteAdded' });
  });
});

describe('a change whose fresh read afterwards fails', () => {
  it('still says it went through and tells the list; the ticket on screen stays as it was until the next refresh', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockResolvedValueOnce(undefined); // the change
    api.mockRejectedValueOnce(problem('API_UNREACHABLE')); // the read after it
    expect(await store.addNote('Pedir logs')).toBe(true);
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.noteAdded' });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(store.state.failure).toBeUndefined();
    expect(store.state.ticket?.number).toBe('IBU-1');
    expect(store.state.busy).toBe(false);
  });

  it('puts the fresh ticket of the one asked for on screen only while it is still the open one', async () => {
    const ctx = setup();
    await ctx.store.open('t1');
    let release: (value: AgentTicketView) => void = () => undefined;
    ctx.api.mockResolvedValueOnce(undefined); // the change
    ctx.api.mockImplementationOnce((() => new Promise<AgentTicketView>((resolve) => (release = resolve)))); // the slow read after it
    const changing = ctx.store.addNote('x');
    await Promise.resolve();
    ctx.serve(view({ id: 't2', number: 'IBU-2' }));
    await ctx.store.open('t2');
    release(view({ id: 't1', number: 'IBU-OLD-ONE' }));
    await changing;
    expect(ctx.store.state.ticket?.number).toBe('IBU-2');
  });
});

describe('a refusal the screen shows where it was asked', () => {
  it('keeps the code of a refused subject change in state and does not make a toast of it', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('SUBJECT_CHANGE_NOT_ALLOWED'));
    expect(await store.changeSubject('x')).toBe(false);
    expect(store.state.failure).toBe('SUBJECT_CHANGE_NOT_ALLOWED');
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps the code of a refused topic change for the dialog that asked, without a toast', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TOPIC_NOT_AVAILABLE'));
    expect(await store.changeTopic('tp1')).toBe(false);
    expect(store.state.failure).toBe('TOPIC_NOT_AVAILABLE');
    expect(notify).not.toHaveBeenCalled();
  });

  it('forgets the code when the next change starts', async () => {
    const { store, api } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('SUBJECT_CHANGE_NOT_ALLOWED'));
    await store.changeSubject('x');
    await store.changeSubject('y');
    expect(store.state.failure).toBeUndefined();
  });
});

describe('a ticket shown from the cache whose fresh copy cannot be read', () => {
  it('says what is on screen may be old, and clears that when a fresh read works', async () => {
    const { store, cache, api } = setup();
    await cache.get('t1');
    api.mockResolvedValueOnce(workflow); // the workflow is asked for first
    api.mockRejectedValueOnce(problem('API_UNREACHABLE'));
    await store.open('t1');
    expect(store.state.status).toBe('ready');
    expect(store.state.stale).toBe(true);
    await store.open('t1');
    expect(store.state.stale).toBe(false);
  });

  it('is not stale when there was nothing on screen: that is an error, not an old ticket', async () => {
    const { store, api } = setup();
    api.mockRejectedValueOnce(problem('API_UNREACHABLE'));
    await store.open('t1');
    expect(store.state).toMatchObject({ status: 'error', stale: false });
  });
});

describe('the other changes', () => {
  it.each([
    ['rewrites the subject', (s: ReturnType<typeof setup>['store']) => s.changeSubject('Nuevo asunto'), '/api/tickets/t1/subject', 'PUT', { subject: 'Nuevo asunto' }, 'tickets.toast.subjectChanged'],
    ['clears the subject', (s: ReturnType<typeof setup>['store']) => s.changeSubject(null), '/api/tickets/t1/subject', 'PUT', { subject: null }, 'tickets.toast.subjectChanged'],
    ['changes the topic', (s: ReturnType<typeof setup>['store']) => s.changeTopic('tp1'), '/api/tickets/t1/topic', 'PUT', { topicId: 'tp1' }, 'tickets.toast.topicChanged'],
    ['assigns', (s: ReturnType<typeof setup>['store']) => s.assign('a1'), '/api/tickets/t1/assignee', 'PUT', { agentId: 'a1' }, 'tickets.toast.assigned'],
    ['unassigns (ADR-0063 §3)', (s: ReturnType<typeof setup>['store']) => s.assign(null), '/api/tickets/t1/assignee', 'PUT', { agentId: null }, 'tickets.toast.unassigned'],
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

  // ADR-0095 section 10: a split into another product sends the product, the topic and the reason; a refusal is the dialog's to say, with its reason.
  it('splits a message into another product and announces the number of the new ticket', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockResolvedValueOnce({ id: 't9', number: 'ABC-12' } as never);
    const request = { productId: 'p2', topicId: 'tp2', reason: 'Es de otro producto' };
    expect(await store.splitToProduct('m1', request)).toEqual({ split: true });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/messages/m1/split', { method: 'POST', body: request });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.splitToProduct', params: { number: 'ABC-12' } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('answers a refused split into another product with its code and reason, without a toast', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TICKET_NOT_MOVABLE', 'DESTINATION_HAS_NO_MAILBOX'));
    expect(await store.splitToProduct('m1', { productId: 'p2', reason: 'x' })).toEqual({ split: false, refusal: { code: 'TICKET_NOT_MOVABLE', reason: 'DESTINATION_HAS_NO_MAILBOX' } });
    expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }));
  });

  // ADR-0095 section 9: the move announces the new number and reads the ticket again, now discarded as moved; a refusal is the dialog's to say, with its reason.
  it('moves the ticket to another product and announces the number of the new ticket', async () => {
    const { store, api, notify, changed } = setup();
    await store.open('t1');
    api.mockResolvedValueOnce({ fromTicketId: 't1', toTicketId: 't9', number: 'ABC-12' } as never);
    const request = { productId: 'p2', reason: 'Es de otro producto', noteIds: ['n1'] };
    expect(await store.moveToProduct(request)).toEqual({ moved: true });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/product-move', { method: 'POST', body: request });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.movedToProduct', params: { number: 'ABC-12' } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('answers a refused move with its code and reason, without a toast', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TICKET_NOT_MOVABLE', 'OPEN_ESCALATIONS'));
    expect(await store.moveToProduct({ productId: 'p2', reason: 'x' })).toEqual({ moved: false, refusal: { code: 'TICKET_NOT_MOVABLE', reason: 'OPEN_ESCALATIONS' } });
    expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }));
  });

  it('tells a refusal with its code', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('TICKET_NOT_DISCARDABLE'));
    await store.discard('SPAM');
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'TICKET_NOT_DISCARDABLE' });
  });
});

describe('replying to the customer (ADR-0008)', () => {
  it('schedules a reply through the BFF, says when it leaves, and reads the ticket again', async () => {
    const { store, api, notify } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', sendAt: '2026-10-08T10:00:10.000Z' } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    expect(await store.reply('Hola')).toEqual({ id: 'r1', sendAt: '2026-10-08T10:00:10.000Z' });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Hola' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.replyScheduled' });
  });

  // ADR-0058 §3: the mark travels with the reply only when the agent set it; the API refuses it without an open escalation.
  it('sends «Esperar respuesta del cliente» with the reply only when it is set, and says why the API refused it', async () => {
    const { store, api, notify } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', sendAt: '2026-10-08T10:00:10.000Z' } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    await store.reply('¿Nos envías una captura?', [], true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: '¿Nos envías una captura?', awaitCustomerReply: true } });
    await store.reply('Seguimos revisando', [], false);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Seguimos revisando' } });
    api.mockRejectedValueOnce(problem('REPLY_MARK_NOT_APPLICABLE'));
    expect(await store.reply('Hola', ['a1'], true)).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'REPLY_MARK_NOT_APPLICABLE' });
  });

  // ADR-0141 §3, §5: the copy changes and the conversation travel with the reply, only when the agent set them.
  it('sends the changes of the copy and «Incluir la conversación» with the reply only when there are some', async () => {
    const { store, api } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', sendAt: '2026-10-08T10:00:10.000Z' } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    await store.reply('Hola', [], false, { cc: { add: ['ana@acme.example.com'] }, includeConversation: true });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Hola', cc: { add: ['ana@acme.example.com'] }, includeConversation: true } });
    await store.reply('Hola', [], false, {});
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Hola' } });
    api.mockRejectedValueOnce(problem('PARTICIPANT_IS_CONTACT'));
    expect(await store.reply('Hola', [], false, { cc: { add: ['jane@acme.example.com'] } })).toBeUndefined();
  });

  // ADR-0145 §8: the link to complete the missing fields is an option of the reply, sent only when the agent left it on, and it comes back with an undone one.
  it('sends the link to complete the missing fields with the reply only when it is on, and hands it back with an undone one', async () => {
    const { store, api } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', body: 'Hola', bodyFormat: 'MARKDOWN', requestMissingFields: true } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    await store.reply('Hola', [], false, { requestMissingFields: true });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Hola', requestMissingFields: true } });
    await store.reply('Adiós', [], false, { requestMissingFields: false });
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies', { method: 'POST', body: { body: 'Adiós' } });
    expect(await store.cancelReply('r1')).toEqual({ body: 'Hola', bodyFormat: 'MARKDOWN', attachments: [], requestMissingFields: true });
  });

  it('hands back the copy changes and the conversation mark of an undone reply with its text', async () => {
    const { store, api } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', body: 'Hola', bodyFormat: 'MARKDOWN', cc: { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, includeConversation: true } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    expect(await store.cancelReply('r1')).toEqual({ body: 'Hola', bodyFormat: 'MARKDOWN', attachments: [], cc: { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, includeConversation: true });
  });

  it('answers undefined when the API refuses, and says why', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('REPLY_NOT_ALLOWED'));
    expect(await store.reply('Hola')).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'REPLY_NOT_ALLOWED' });
  });

  it('undoes a reply and hands its text back to edit, with the format it was written in (ADR-0087 §4)', async () => {
    const { store, api } = setup();
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', body: 'Hola **Jane**', bodyFormat: 'MARKDOWN' } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    expect(await store.cancelReply('r1')).toEqual({ body: 'Hola **Jane**', bodyFormat: 'MARKDOWN', attachments: [] }); // an answer without files: none come back
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies/r1/cancel', { method: 'POST' });
  });

  it('hands back the files of an undone reply, pending again, with its text', async () => {
    const { store, api } = setup();
    const file = { id: 'a1', filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'CLEAN', expiredAt: null };
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'POST' ? { id: 'r1', body: '![captura](attachment:a1)', bodyFormat: 'MARKDOWN', attachments: [file] } : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    expect(await store.cancelReply('r1')).toEqual({ body: '![captura](attachment:a1)', bodyFormat: 'MARKDOWN', attachments: [file] });
  });

  // ADR-0087 §2: a body outside the subset says why, with the reason the API gave.
  it.each([
    ['reply', (store: ReturnType<typeof setup>['store']) => store.reply('<b>Hola</b>')],
    ['note', (store: ReturnType<typeof setup>['store']) => store.addNote('<b>Hola</b>')],
  ])('says the reason of a refused %s body, and only when the API gave one', async (_, send) => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('INVALID_MESSAGE_MARKDOWN', 'HTML_NOT_ALLOWED'));
    await send(store);
    expect(notify).toHaveBeenLastCalledWith({ kind: 'error', code: 'INVALID_MESSAGE_MARKDOWN', reason: 'HTML_NOT_ALLOWED' });
    api.mockRejectedValueOnce(problem('INVALID_MESSAGE_MARKDOWN'));
    await send(store);
    expect(notify).toHaveBeenLastCalledWith({ kind: 'error', code: 'INVALID_MESSAGE_MARKDOWN' });
  });

  it('resends a failed reply', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    expect(await store.resendReply('r1')).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/replies/r1/resend', { method: 'POST' });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.replyResent' });
  });

  it('reads the ticket again quietly while a reply is on its way, to see it leave', async () => {
    const { store, api, serve } = setup();
    await store.open('t1');
    serve(view({ number: 'IBU-2' }));
    await store.refresh();
    expect(store.state.ticket?.number).toBe('IBU-2');
    expect(calls(api, 'POST')).toEqual([]);
  });

  it('never runs two quiet reads at once: a refresh asked while one is on its way waits for it', async () => {
    const { store, api } = setup();
    await store.open('t1');
    const reads = (): number => api.mock.calls.filter(([url]) => url === '/api/tickets/t1').length;
    const before = reads();
    let release: (value: AgentTicketView) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise<AgentTicketView>((resolve) => (release = resolve)));
    const first = store.refresh();
    const second = store.refresh();
    expect(reads()).toBe(before + 1);
    release(view({ number: 'IBU-3' }));
    await Promise.all([first, second]);
    expect(store.state.ticket?.number).toBe('IBU-3');
    await store.refresh();
    expect(reads()).toBe(before + 2);
  });

  it('reads again quietly after an open that threw before its read', async () => {
    const { store, api, cache } = setup();
    await store.open('t1');
    vi.spyOn(cache, 'peek').mockImplementationOnce(() => {
      throw new Error('broken cache');
    });
    await expect(store.open('t1')).rejects.toThrow('broken cache');
    const reads = (): number => api.mock.calls.filter(([url]) => url === '/api/tickets/t1').length;
    const before = reads();
    await store.refresh();
    expect(reads()).toBe(before + 1);
  });

  it('does not read again quietly while the ticket is still being opened', async () => {
    const { store, api } = setup();
    let release: (value: AgentTicketView) => void = () => undefined;
    api.mockImplementationOnce(() => new Promise<AgentTicketView>((resolve) => (release = resolve)));
    const opening = store.open('t1');
    await store.refresh();
    expect(api.mock.calls.filter(([url]) => url === '/api/tickets/t1')).toHaveLength(1);
    release(view());
    await opening;
  });
});

describe('the words of a refused change', () => {
  const catalog = new Set(['errors.INVALID_MESSAGE_MARKDOWN', 'errors.REPLY_NOT_ALLOWED', 'errors.UNKNOWN', 'tickets.editor.reasons.HTML_NOT_ALLOWED']);
  const has = (key: string): boolean => catalog.has(key);

  it('says why a body was refused by its reason (ADR-0087 §2), and by its code when the reason has no copy or there is none', () => {
    expect(changeErrorKey({ kind: 'error', code: 'INVALID_MESSAGE_MARKDOWN', reason: 'HTML_NOT_ALLOWED' }, has)).toBe('tickets.editor.reasons.HTML_NOT_ALLOWED');
    expect(changeErrorKey({ kind: 'error', code: 'INVALID_MESSAGE_MARKDOWN', reason: 'SOMETHING_NEW' }, has)).toBe('errors.INVALID_MESSAGE_MARKDOWN');
    expect(changeErrorKey({ kind: 'error', code: 'INVALID_MESSAGE_MARKDOWN' }, has)).toBe('errors.INVALID_MESSAGE_MARKDOWN');
  });

  it('says any other refusal by its code, whatever reason it carries', () => {
    expect(changeErrorKey({ kind: 'error', code: 'REPLY_NOT_ALLOWED', reason: 'HTML_NOT_ALLOWED' }, has)).toBe('errors.REPLY_NOT_ALLOWED');
    expect(changeErrorKey({ kind: 'error', code: 'NOT_IN_THE_CATALOG' }, has)).toBe('errors.UNKNOWN');
  });
});

// ADR-0110 §3: a change refused for open dependencies waits for the agent's confirmation, and is repeated with it.
describe('a change of status with open dependencies', () => {
  const OPEN = [{ ticketId: 'd1', number: 'TI-4', productId: 'ti' }];
  const refused = () => Object.assign(new Error('refused'), { statusCode: 409, data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES', openDependencies: OPEN } });

  it('keeps the refusal with the open dependencies for the warning, and makes no toast of it', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(refused());
    expect(await store.transition('s-done', 'Resuelto')).toBe(false);
    expect(store.state.dependencyRefusal).toEqual({ statusId: 's-done', statusName: 'Resuelto', openDependencies: OPEN });
    expect(store.state.blocked).toEqual({});
    expect(notify).not.toHaveBeenCalled();
  });

  it('repeats the change with the confirmation, and forgets the refusal', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(refused());
    await store.transition('s-done', 'Resuelto');
    expect(await store.transition('s-done', 'Resuelto', true)).toBe(true);
    expect(calls(api, 'POST').at(-1)).toEqual(['/api/tickets/t1/transitions', { method: 'POST', body: { statusId: 's-done', confirmOpenDependencies: true } }]);
    expect(store.state.dependencyRefusal).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.moved', params: { status: 'Resuelto' } });
  });

  it('forgets the refusal when another ticket is opened, or the agent gives up', async () => {
    const { store, api } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(refused());
    await store.transition('s-done', 'Resuelto');
    store.dismissDependencyRefusal();
    expect(store.state.dependencyRefusal).toBeUndefined();
    api.mockRejectedValueOnce(refused());
    await store.transition('s-done', 'Resuelto');
    await store.open('t2');
    expect(store.state.dependencyRefusal).toBeUndefined();
  });
});

// ADR-0141 §4: the copy changes at once from the «En copia» row; the answer is the view the API gives back.
describe('changing the people in copy (ADR-0141 §4)', () => {
  it('sends the change through the BFF, answers the view and announces it', async () => {
    const { store, api, notify } = setup();
    const answer = { count: 1, participants: [{ address: 'ana@acme.example.com' }] };
    api.mockImplementation(((url: string, options?: { method?: string }) =>
      Promise.resolve(options?.method === 'PATCH' ? answer : url.startsWith('/api/products/') ? workflow : view())) as never);
    await store.open('t1');
    expect(await store.changeParticipants({ add: ['ana@acme.example.com'] })).toEqual(answer);
    expect(api).toHaveBeenCalledWith('/api/tickets/t1/participants', { method: 'PATCH', body: { add: ['ana@acme.example.com'] } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'tickets.toast.copyChanged' });
  });

  it('answers undefined and says why when the API refuses', async () => {
    const { store, api, notify } = setup();
    await store.open('t1');
    api.mockRejectedValueOnce(problem('PARTICIPANT_LIMIT_REACHED'));
    expect(await store.changeParticipants({ add: ['ana@acme.example.com'] })).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'PARTICIPANT_LIMIT_REACHED' });
  });
});
