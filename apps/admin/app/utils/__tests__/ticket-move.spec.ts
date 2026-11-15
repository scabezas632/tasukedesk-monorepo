import { describe, expect, it } from 'vitest';
import type { AgentTicketView, Product, Topic } from '@tasuke/sdk';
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
  const product = (id: string, name: string, active = true): Product => ({ id, name, active, prefix: 'ABC', customerIdentity: null });
  const topic = (id: string, name: string, parentTopicId: string | null, depth: number, archived = false): Topic => ({ id, productId: 'x', name, parentTopicId, depth, archived });

  it('are the other active products, by name, each with its active topics, parents first', async () => {
    const asked: string[] = [];
    const destinations = await readMoveDestinations([product('p1', 'Portal'), product('p2', 'Obras'), product('p3', 'Viejo', false), product('p4', 'Agenda')], 'p1', (id) => {
      asked.push(id);
      return Promise.resolve(id === 'p2' ? [topic('t2', 'Pagos', 't1', 2), topic('t1', 'Cuenta', null, 1), topic('t3', 'Antiguo', null, 1, true)] : []);
    });
    expect(destinations).toEqual([
      { id: 'p4', name: 'Agenda', topics: [] },
      { id: 'p2', name: 'Obras', topics: [{ id: 't1', name: 'Cuenta', parentTopicId: null, depth: 1 }, { id: 't2', name: 'Pagos', parentTopicId: 't1', depth: 2 }] },
    ]);
    expect(asked.sort()).toEqual(['p2', 'p4']);
  });
});
