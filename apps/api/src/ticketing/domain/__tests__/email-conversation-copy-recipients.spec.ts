import { describe, expect, it } from 'vitest';
import { EmailConversation } from '../email-conversation.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MAILBOX = '00000000-0000-7000-8000-0000000000b1';

// ADR-0048 §8, ADR-0127 §1: a reply goes to the contact and in copy to every other participant; the panel shows the same list.
describe('EmailConversation.copyRecipients (who a reply goes in copy to)', () => {
  const conversation = (participants: readonly string[]): EmailConversation =>
    EmailConversation.start({ ticketId: TICKET, participants, senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } });

  it('lists the participants in the order they arrived', () => {
    expect(conversation(['boss@acme.example.com', 'it@acme.example.com']).copyRecipients('jane@acme.example.com')).toEqual(['boss@acme.example.com', 'it@acme.example.com']);
  });

  it('leaves out the contact, however their address is typed', () => {
    expect(conversation(['jane@acme.example.com', 'it@acme.example.com']).copyRecipients(' Jane@ACME.example.com ')).toEqual(['it@acme.example.com']);
  });

  it('is empty without participants', () => {
    expect(conversation([]).copyRecipients('jane@acme.example.com')).toEqual([]);
  });
});
