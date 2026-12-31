import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Ticket } from '../../../../ticketing/domain/ticket.js';
import { RepositoryRequestTicketDirectory } from '../repository-request-ticket.directory.js';

describe('RepositoryRequestTicketDirectory', () => {
  const stored = { id: '019a0000-0000-7000-8000-000000000001', number: 'IBU-1042', subject: 'My data' } as unknown as Ticket;
  const directory = new RepositoryRequestTicketDirectory({ findByNumber: (number) => Promise.resolve(number === stored.number ? Some(stored) : None) });

  it('tells the id and the number of a ticket, and nothing else of it', async () => {
    expect((await directory.findByNumber('IBU-1042')).unwrap()).toEqual({ id: stored.id, number: 'IBU-1042' });
  });

  it('finds nothing for a number that no ticket has', async () => {
    expect((await directory.findByNumber('IBU-1')).isNone()).toBe(true);
  });
});
