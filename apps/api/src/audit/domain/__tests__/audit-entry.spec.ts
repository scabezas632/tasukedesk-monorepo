import { describe, expect, it } from 'vitest';
import { factsOf } from '../audit-entry.js';

describe('factsOf (allowlist: only ids and the known state facts survive)', () => {
  it('keeps ids, previous and new state, counts and categories', () => {
    expect(factsOf({ ticketId: 't-1', id: 'x', from: 'OPEN', to: 'SOLVED', status: 'OPEN', statusCategory: 'SOLVED', count: 3 })).toEqual({
      ticketId: 't-1',
      id: 'x',
      from: 'OPEN',
      to: 'SOLVED',
      status: 'OPEN',
      statusCategory: 'SOLVED',
      count: 3,
    });
  });

  it('keeps the identity facts: a role, a provider name and the platform admin mark (never a subject or an e-mail)', () => {
    expect(factsOf({ agentId: 'a-1', productId: 'p-1', role: 'AGENT', provider: 'google', platformAdmin: true, subject: 's-1', email: 'x' })).toEqual({
      agentId: 'a-1', productId: 'p-1', role: 'AGENT', provider: 'google', platformAdmin: true,
    });
  });

  it('keeps the products facts: a team level, its change and a product prefix (never a name)', () => {
    expect(factsOf({ teamId: 't-1', productId: 'p-1', level: 1, from: 2, to: 1, prefix: 'IBU', name: 'iBuilder', members: ['a-1'] })).toEqual({
      teamId: 't-1', productId: 'p-1', level: 1, from: 2, to: 1, prefix: 'IBU',
    });
  });

  it('drops nested values: a summary has facts, not documents', () => {
    expect(factsOf({ id: 'x', nested: { a: 1 }, list: [1, 2], from: { a: 1 } })).toEqual({ id: 'x' });
  });

  it.each(['contextId', 'tokenId', 'sampleId', 'externalTicketId'])(
    'keeps %s: it is an id, whatever words its name contains (no substring over-match)',
    (key) => {
      expect(factsOf({ [key]: 'a-1' })).toEqual({ [key]: 'a-1' });
    },
  );

  it.each([
    'email', 'Email', 'customeremail', 'e_mail', 'contact_phone', 'fullname', 'contactName', 'body', 'subject', 'text', 'notes',
    'accessToken', 'password', 'ticket_id', 'contextid', 'x', 'label', 'escalated', 'closedAt', '__proto__', 'constructor',
  ])('drops %s: it is not on the allowlist, however it is spelled (no substring under-match)', (key) => {
    const payload = JSON.parse(`{"ticketId":"t-1","${key}":"canary-value"}`) as Record<string, unknown>;
    expect(factsOf(payload)).toEqual({ ticketId: 't-1' });
  });

  it('drops a value that looks like an e-mail address even under an allowed key', () => {
    expect(factsOf({ ticketId: 't-1', from: 'canary@example.test', to: 'SOLVED' })).toEqual({ ticketId: 't-1', to: 'SOLVED' });
  });

  it('drops non-finite numbers and undefined', () => {
    expect(factsOf({ count: Number.NaN, from: undefined, to: 'X', id: Infinity, ticketId: 1 })).toEqual({ to: 'X', ticketId: 1 });
  });
});
