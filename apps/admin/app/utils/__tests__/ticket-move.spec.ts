import { describe, expect, it } from 'vitest';
import type { AgentTicketView, TicketMoveTarget } from '@tasuke/sdk';
import { canMoveTicket, moveErrorKey, moveNoteChoices, readMoveDestinations } from '../ticket-move';

type Message = AgentTicketView['messages'][number];
const message = (id: string, overrides: Partial<Message>): Message =>
  ({ id, visibility: 'INTERNAL', author: { type: 'AGENT', id: 'a1' }, body: 'Nota', bodyFormat: 'PLAIN', createdAt: '2026-11-10T10:00:00.000Z', attachments: [], reply: null, ...overrides });

// ADR-0095 section 2: the owner help desk moves a ticket that is still being worked; the API decides the rest (escalations, a reply on its way, the destination).
describe('whether «Mover a otro producto» is offered', () => {
  it('is offered to the owner help desk on a ticket of the four working categories', () => {
    for (const statusCategory of ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD']) expect(canMoveTicket(true, { discard: null, statusCategory })).toBe(true);
  });

  it('is not offered on a solved, closed or discarded ticket, nor to anyone outside the owner help desk', () => {
    expect(canMoveTicket(true, { discard: null, statusCategory: 'SOLVED' })).toBe(false);
    expect(canMoveTicket(true, { discard: null, statusCategory: 'CLOSED' })).toBe(false);
    expect(canMoveTicket(true, { discard: { reason: 'SPAM' }, statusCategory: 'NEW' })).toBe(false);
    expect(canMoveTicket(false, { discard: null, statusCategory: 'OPEN' })).toBe(false);
  });
});

// ADR-0095 section 4: only internal notes an agent wrote may cross, the agent picks them.
describe('the notes the agent may carry', () => {
  it('lists the internal notes written by an agent, oldest first, with who wrote them and the start of the text on one line', () => {
    const messages = [
      message('m1', { visibility: 'PUBLIC', author: { type: 'CONTACT', id: 'ct1' } }),
      message('n2', { createdAt: '2026-11-11T10:00:00.000Z', body: 'Segunda\n\nnota   larga' }),
      message('n1', { author: { type: 'AGENT', id: 'a2' } }),
      message('n3', { author: { type: 'AUTOMATION', id: 'r1' } }),
    ];
    expect(moveNoteChoices(messages, (id) => (id === 'a1' ? 'Ada Agent' : undefined))).toEqual([
      { id: 'n1', author: undefined, createdAt: '2026-11-10T10:00:00.000Z', excerpt: 'Nota' },
      { id: 'n2', author: 'Ada Agent', createdAt: '2026-11-11T10:00:00.000Z', excerpt: 'Segunda nota larga' },
    ]);
  });

  it('cuts a long note to its start', () => {
    const [choice] = moveNoteChoices([message('n1', { body: 'x'.repeat(300) })], () => undefined);
    expect(choice?.excerpt).toBe(`${'x'.repeat(120)}…`);
  });
});

describe('the words of a refused move', () => {
  const has = (key: string): boolean => ['tickets.move.notMovable.OPEN_ESCALATIONS', 'errors.TICKET_MOVE_NOT_ALLOWED', 'errors.TICKET_NOT_MOVABLE'].includes(key);

  it('says why the ticket cannot move by the reason the API gave, or in general when it has no words for it', () => {
    expect(moveErrorKey('TICKET_NOT_MOVABLE', 'OPEN_ESCALATIONS', has)).toBe('tickets.move.notMovable.OPEN_ESCALATIONS');
    expect(moveErrorKey('TICKET_NOT_MOVABLE', 'SOMETHING_NEW', has)).toBe('errors.TICKET_NOT_MOVABLE');
    expect(moveErrorKey('TICKET_NOT_MOVABLE', undefined, has)).toBe('errors.TICKET_NOT_MOVABLE');
  });

  it('says any other refusal by its code', () => {
    expect(moveErrorKey('TICKET_MOVE_NOT_ALLOWED', undefined, has)).toBe('errors.TICKET_MOVE_NOT_ALLOWED');
    expect(moveErrorKey('NEVER_HEARD', undefined, has)).toBe('errors.UNKNOWN');
  });
});

describe('the products a ticket may be moved to', () => {
  const target = (id: string, name: string, topics: TicketMoveTarget['topics'] = []): TicketMoveTarget => ({ id, name, topics });

  it('are the destinations the API lists, in its order, without the product of the ticket', async () => {
    const reads: number[] = [];
    const topics = [{ id: 't1', name: 'Cuenta', parentTopicId: null, depth: 1 }, { id: 't2', name: 'Pagos', parentTopicId: 't1', depth: 2 }];
    const destinations = await readMoveDestinations('p1', () => {
      reads.push(1);
      return Promise.resolve({ items: [target('p4', 'Agenda'), target('p2', 'Obras', topics), target('p1', 'Portal')] });
    });
    expect(destinations).toEqual([
      { id: 'p4', name: 'Agenda', topics: [] },
      { id: 'p2', name: 'Obras', topics },
    ]);
    expect(reads).toHaveLength(1); // one read of the organization's destinations, never one per product
  });

  it('fails as the read fails: no partial list', async () => {
    await expect(readMoveDestinations('p1', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
  });
});
