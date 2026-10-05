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

  /**
   * The domain trims what it keeps (an id, a name, an address) and measures what is left, so a request padded with blanks is the same request: the
   * wire measures the trimmed text too, instead of refusing 200 characters that arrive with a space around them. What is blank once trimmed is
   * refused by both. Padding is spaces, a tab and a line break, none of them part of the value.
   */
  const padded = (text: string): string => `  \t${text}\n `;

  it('external id: 200 characters, and not one more, padded or not', () => {
    for (const [text, accepted, label] of [[body(200), true, '200'], [body(201), false, '201'], [padded(body(200)), true, 'padded 200'], [padded(body(201)), false, 'padded 201'], ['   ', false, 'blank']] as const) {
      expect(cleanExternalId(text) !== undefined, `domain ${label}`).toBe(accepted);
      expect(open({ externalId: text }), `contract ${label}`).toBe(accepted);
    }
  });

  it('requester name: 200 characters, and not one more, padded or not', () => {
    for (const [text, accepted, label] of [[body(200), true, '200'], [body(201), false, '201'], [padded(body(200)), true, 'padded 200'], [padded(body(201)), false, 'padded 201'], ['   ', false, 'blank']] as const) {
      expect(cleanDisplayName(text) !== undefined, `domain ${label}`).toBe(accepted);
      expect(open({ requester: { email: 'jane@acme.example.com', displayName: text } }), `contract ${label}`).toBe(accepted);
    }
  });

  // The name is kept in NFC (so 200 characters are 200 however the accents were typed): 201 decomposed characters that compose to 200 are a name.
  it('requester name: measured in the form the domain keeps it in', () => {
    const decomposed = `${'x'.repeat(199)}é`; // 201 code units, 200 once composed
    expect(cleanDisplayName(decomposed) !== undefined, 'domain').toBe(true);
    expect(open({ requester: { email: 'jane@acme.example.com', displayName: decomposed } }), 'contract').toBe(true);
  });

  // The longest address there can be: 64 characters before the @ and labels of at most 63 characters after it.
  it('requester address: 254 characters, and not one more, padded or not', () => {
    const addressOfLength = (length: number): string => {
      const fixed = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.`; // 64 + 1 + 63 + 1 + 63 + 1 = 193
      const rest = length - fixed.length - '.com'.length; // the label that is left, before ".com"
      return `${fixed}${'d'.repeat(rest)}.com`;
    };
    for (const [length, accepted] of [[254, true], [255, false]] as const) {
      const address = addressOfLength(length);
      expect(address).toHaveLength(length);
      for (const [text, label] of [[address, `${length}`], [padded(address), `padded ${length}`]] as const) {
        expect(normalizeEmail(text) !== undefined, `domain ${label}`).toBe(accepted);
        expect(open({ requester: { email: text } }), `contract ${label}`).toBe(accepted);
      }
    }
  });
});
