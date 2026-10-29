import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { TicketRepository } from '../../../../ticketing/domain/ticket.repository.js';
import { RepositoryTicketNumberReader } from '../ticket-number.reader.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';

describe('RepositoryTicketNumberReader', () => {
  it('reads the human-readable number of a ticket', async () => {
    const tickets = { findById: (id: string) => Promise.resolve(id === TICKET ? Some({ toSnapshot: () => ({ number: 'IBU-1042' }) }) : None) } as unknown as TicketRepository;
    const reader = new RepositoryTicketNumberReader(tickets);
    expect(await reader.numberOf(TICKET)).toBe('IBU-1042');
    expect(await reader.numberOf('00000000-0000-7000-8000-0000000000e2')).toBeUndefined();
  });
});
