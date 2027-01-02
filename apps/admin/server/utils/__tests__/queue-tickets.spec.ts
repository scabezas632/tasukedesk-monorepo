import { describe, expect, it } from 'vitest';
import type { EscalationSummary } from '@tasuke/sdk';
import { queueTicketsOf } from '../queue-tickets';

const summary = (ticketIds: string[], tickets: EscalationSummary['tickets']): EscalationSummary => ({
  id: 'e1',
  ticketIds,
  tickets,
  state: 'PENDING',
  teamId: 'tech',
  level: 2,
  redirectCount: 0,
  takerId: null,
  productId: 'p',
  ownerTeamId: 'desk',
  openedAt: '2026-10-13T10:00:00.000Z',
  legStartedAt: '2026-10-13T10:00:00.000Z',
});

describe('queueTicketsOf', () => {
  it('says of a ticket that its data are frozen, and that they are withheld, only when the API does (ADR-0191 §5)', () => {
    const frozen = { frozenAt: '2026-10-08T07:00:00.000Z', contentWithheld: true } as const;
    const ticket = { id: 'tk1', number: 'IBU-7', priority: 'HIGH', subject: null, excerpt: '' } as const;
    expect(queueTicketsOf([{ ticketIds: ['tk1'], tickets: [{ ...ticket, ...frozen }] }] as never).tk1).toMatchObject(frozen);
    expect(Object.keys(queueTicketsOf([{ ticketIds: ['tk1'], tickets: [ticket] }] as never).tk1!)).not.toContain('frozenAt');
  });

  it('names each ticket by its number, subject, excerpt and priority, keeping the subject and the excerpt apart', () => {
    const tickets = queueTicketsOf([
      summary(['tk1', 'tk2'], [
        { id: 'tk1', number: 'IBU-7', priority: 'HIGH', subject: 'Exportar obras', excerpt: 'No puedo exportar' },
        { id: 'tk2', number: 'IBU-8', priority: 'LOW', subject: null, excerpt: 'Tampoco me deja' },
      ]),
    ]);
    expect(tickets).toEqual({
      tk1: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: null, tagIds: [] },
      tk2: { number: 'IBU-8', subject: null, excerpt: 'Tampoco me deja', priority: 'LOW', topicId: null, tagIds: [] },
    });
  });

  it('lists a ticket the API does not name as null', () => {
    expect(queueTicketsOf([summary(['tk1', 'tk9'], [{ id: 'tk1', number: 'IBU-7', priority: 'NORMAL', subject: 'A', excerpt: 'b' }])])).toEqual({
      tk1: { number: 'IBU-7', subject: 'A', excerpt: 'b', priority: 'NORMAL', topicId: null, tagIds: [] },
      tk9: null,
    });
  });

  it('names the topic and the tags of each ticket by id (ADR-0155), and none for a ticket the API sends without them', () => {
    const tickets = queueTicketsOf([
      summary(['tk1', 'tk2'], [
        { id: 'tk1', number: 'IBU-7', priority: 'HIGH', subject: 'A', excerpt: 'b', topicId: 'login', tagIds: ['billing', 'vip'] },
        { id: 'tk2', number: 'IBU-8', priority: 'LOW', subject: 'C', excerpt: 'd' },
      ]),
    ]);
    expect(tickets.tk1).toMatchObject({ topicId: 'login', tagIds: ['billing', 'vip'] });
    expect(tickets.tk2).toMatchObject({ topicId: null, tagIds: [] });
  });

  it('carries nothing of the customer (golden rule 7)', () => {
    const tickets = queueTicketsOf([summary(['tk1'], [{ id: 'tk1', number: 'IBU-7', priority: 'NORMAL', subject: null, excerpt: 'x', contact: { displayName: 'Jane' } } as unknown as EscalationSummary['tickets'][number]])]);
    expect(Object.keys(tickets.tk1 ?? {}).sort()).toEqual(['excerpt', 'number', 'priority', 'subject', 'tagIds', 'topicId']);
  });
});
