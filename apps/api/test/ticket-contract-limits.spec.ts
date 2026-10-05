import { openTicketRequestSchema, ticketMessageRequestSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { cleanDisplayName } from '../src/contacts/domain/contact.js';
import { normalizeEmail } from '../src/contacts/domain/email.js';
import { isAcceptableMessageBody, MAX_MESSAGE_BODY } from '../src/ticketing/domain/message.js';
import { cleanExternalId } from '../src/ticketing/domain/ticket.js';

/**
 * The wire schema of `@tasuke/contracts` cannot import the domain, so the numbers it checks are written twice. This is the gate between
 * them: each limit is the same on both sides of the boundary, so a request the schema lets in is never refused by the domain for the
 * length alone (a 422 that the contract did not announce), nor does the schema refuse what the domain would take.
 */
describe('the limits of the ticket contracts are the limits of the domain', () => {
  const body = (length: number): string => 'x'.repeat(length);
  const open = (extra: Record<string, unknown>) => openTicketRequestSchema.safeParse({ body: 'x', ...extra }).success;

  it('message body: MAX_MESSAGE_BODY characters in the opening request, in a message and in a note, and not one more', () => {
    for (const [length, accepted] of [[MAX_MESSAGE_BODY, true], [MAX_MESSAGE_BODY + 1, false]] as const) {
      expect(isAcceptableMessageBody(body(length)), `domain ${length}`).toBe(accepted);
      expect(ticketMessageRequestSchema.safeParse({ body: body(length) }).success, `message ${length}`).toBe(accepted);
      expect(openTicketRequestSchema.safeParse({ body: body(length) }).success, `opening ${length}`).toBe(accepted);
    }
  });

  it('external id: 200 characters, and not one more', () => {
    for (const [length, accepted] of [[200, true], [201, false]] as const) {
      expect(cleanExternalId(body(length)) !== undefined, `domain ${length}`).toBe(accepted);
      expect(open({ externalId: body(length) }), `contract ${length}`).toBe(accepted);
    }
  });

  it('requester name: 200 characters, and not one more', () => {
    for (const [length, accepted] of [[200, true], [201, false]] as const) {
      expect(cleanDisplayName(body(length)) !== undefined, `domain ${length}`).toBe(accepted);
      expect(open({ requester: { email: 'jane@acme.example.com', displayName: body(length) } }), `contract ${length}`).toBe(accepted);
    }
  });

  // The longest address there can be: 64 characters before the @ and labels of at most 63 characters after it.
  it('requester address: 254 characters, and not one more', () => {
    const addressOfLength = (length: number): string => {
      const fixed = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.`; // 64 + 1 + 63 + 1 + 63 + 1 = 193
      const rest = length - fixed.length - '.com'.length; // the label that is left, before ".com"
      return `${fixed}${'d'.repeat(rest)}.com`;
    };
    for (const [length, accepted] of [[254, true], [255, false]] as const) {
      const address = addressOfLength(length);
      expect(address).toHaveLength(length);
      expect(normalizeEmail(address) !== undefined, `domain ${length}`).toBe(accepted);
      expect(open({ requester: { email: address } }), `contract ${length}`).toBe(accepted);
    }
  });
});
