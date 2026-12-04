import { describe, expect, it } from 'vitest';
import { EmailConversation } from '../email-conversation.js';

const FROM_TICKET = '00000000-0000-7000-8000-0000000000a1';
const TO_TICKET = '00000000-0000-7000-8000-0000000000a2';
const MAILBOX = '00000000-0000-7000-8000-0000000000b1';

// ADR-0095 §4: a copied message drops its Message-ID, but the participants of the conversation are the ticket's and go with the case, so the rules of
// ADR-0048 §4 (who may write by e-mail, who is in copy) still hold in the new ticket.
describe('EmailConversation.copyFor (the conversation of a moved ticket, ADR-0095 §4)', () => {
  const source = (): EmailConversation =>
    EmailConversation.start({ ticketId: FROM_TICKET, participants: ['Boss@Acme.example.com', 'it@acme.example.com'], senderAuthenticated: false, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } });

  it('keeps the participants and whether the sender was authenticated, under the new ticket, with no thread of any mailbox', () => {
    const copy = source().copyFor(TO_TICKET);
    expect(copy.toSnapshot()).toEqual({ id: TO_TICKET, version: 0, participants: ['boss@acme.example.com', 'it@acme.example.com'], awaitingFirstReply: [], senderAuthenticated: false, threads: [] });
  });

  it('leaves the source unchanged', () => {
    const conversation = source();
    const before = conversation.toSnapshot();
    conversation.copyFor(TO_TICKET);
    expect(conversation.toSnapshot()).toEqual(before);
  });

  it('refuses a ticket that is not an id, or its own ticket: a bug of the caller', () => {
    expect(() => source().copyFor('IBU-1')).toThrow();
    expect(() => source().copyFor(FROM_TICKET)).toThrow();
  });
});
