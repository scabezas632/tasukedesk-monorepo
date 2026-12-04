import { describe, expect, it } from 'vitest';
import { EmailConversation, MAX_PARTICIPANTS } from '../email-conversation.js';
import type { EmailConversationSnapshot } from '../email-conversation.js';
import { ParticipantLimitReachedError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MOVED_TICKET = '00000000-0000-7000-8000-0000000000a2';
const MAILBOX = '00000000-0000-7000-8000-0000000000b1';

const conversation = (participants: readonly string[] = ['boss@acme.example.com']): EmailConversation =>
  EmailConversation.start({ ticketId: TICKET, participants, senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } });

const many = (count: number, prefix = 'p'): string[] => Array.from({ length: count }, (_, index) => `${prefix}${index}@acme.example.com`);

// ADR-0141 §1, §5, §6: an agent adds and removes participants of an e-mail conversation, and the conversation remembers which of the addresses an agent added have
// not received a reply yet.
describe('EmailConversation.changeByAgent (ADR-0141 §1, §6)', () => {
  it('adds an address normalized, after the others, and tells it awaits its first reply', () => {
    const c = conversation();
    const outcome = c.changeByAgent({ add: ['  Vendor@Supplier.EXAMPLE.com '], remove: [] });
    expect(outcome.isOk()).toBe(true);
    expect(outcome.unwrap()).toEqual({ added: ['vendor@supplier.example.com'], removed: [] });
    expect(c.participants).toEqual(['boss@acme.example.com', 'vendor@supplier.example.com']);
    expect(c.awaitingFirstReply).toEqual(['vendor@supplier.example.com']);
  });

  it('is a no-op to add a participant that is already there, and an address typed twice counts once', () => {
    const c = conversation();
    const outcome = c.changeByAgent({ add: ['BOSS@acme.example.com', 'new@acme.example.com', ' new@acme.example.com'], remove: [] });
    expect(outcome.unwrap()).toEqual({ added: ['new@acme.example.com'], removed: [] });
    expect(c.awaitingFirstReply).toEqual(['new@acme.example.com']); // the customer's own copy never awaits anything
  });

  it('removes any participant, the one the customer copied too, and takes it out of the awaiting list', () => {
    const c = conversation(['boss@acme.example.com', 'it@acme.example.com']);
    c.changeByAgent({ add: ['vendor@supplier.example.com'], remove: [] });
    const outcome = c.changeByAgent({ add: [], remove: ['Boss@Acme.example.com', 'vendor@supplier.example.com'] });
    expect(outcome.unwrap()).toEqual({ added: [], removed: ['boss@acme.example.com', 'vendor@supplier.example.com'] });
    expect(c.participants).toEqual(['it@acme.example.com']);
    expect(c.awaitingFirstReply).toEqual([]);
  });

  it('is a no-op for an address the same change adds and removes: it keeps its place and nothing is counted', () => {
    const c = conversation(['boss@acme.example.com', 'it@acme.example.com']);
    const outcome = c.changeByAgent({ add: ['Boss@acme.example.com', 'vendor@supplier.example.com'], remove: ['boss@acme.example.com', 'VENDOR@supplier.example.com'] });
    expect(outcome.unwrap()).toEqual({ added: [], removed: [] });
    expect(c.participants).toEqual(['boss@acme.example.com', 'it@acme.example.com']);
    expect(c.awaitingFirstReply).toEqual([]);
  });

  it('is a no-op to remove an address that is not there', () => {
    const c = conversation();
    expect(c.changeByAgent({ add: [], remove: ['nobody@acme.example.com'] }).unwrap()).toEqual({ added: [], removed: [] });
    expect(c.participants).toEqual(['boss@acme.example.com']);
  });

  it('accepts a change that leaves exactly MAX_PARTICIPANTS addresses', () => {
    const c = conversation(many(MAX_PARTICIPANTS - 1));
    expect(c.changeByAgent({ add: ['last@acme.example.com'], remove: [] }).isOk()).toBe(true);
    expect(c.participants).toHaveLength(MAX_PARTICIPANTS);
  });

  it('refuses, whole, a change that would pass MAX_PARTICIPANTS: the agent is told, nothing is cut', () => {
    const c = conversation(many(MAX_PARTICIPANTS));
    const before = c.toSnapshot();
    const outcome = c.changeByAgent({ add: ['one-more@acme.example.com', 'gone@acme.example.com'], remove: ['p0@acme.example.com'] });
    expect(outcome.isErr()).toBe(true);
    expect(outcome.unwrapErr()).toBeInstanceOf(ParticipantLimitReachedError);
    expect(outcome.unwrapErr()).toMatchObject({ code: 'PARTICIPANT_LIMIT_REACHED', limit: MAX_PARTICIPANTS });
    expect(c.toSnapshot()).toEqual(before);
  });

  it('counts the removals of the same change against the cap', () => {
    const c = conversation(many(MAX_PARTICIPANTS));
    expect(c.changeByAgent({ add: ['one-more@acme.example.com'], remove: ['p0@acme.example.com'] }).isOk()).toBe(true);
    expect(c.participants).toHaveLength(MAX_PARTICIPANTS);
  });

  it('keeps the silent cut of a customer e-mail (join), unchanged', () => {
    const c = conversation(many(MAX_PARTICIPANTS - 1));
    c.join(['x1@acme.example.com', 'x2@acme.example.com'], { mailboxId: MAILBOX, threadId: 'thread-1' });
    expect(c.participants).toHaveLength(MAX_PARTICIPANTS);
    expect(c.participants.at(-1)).toBe('x1@acme.example.com');
    expect(c.awaitingFirstReply).toEqual([]);
  });
});

describe('EmailConversation.markReplyDelivered (ADR-0141 §5)', () => {
  it('takes the recipients of a delivered reply out of the awaiting list, however typed, and tells when it changed', () => {
    const c = conversation();
    c.changeByAgent({ add: ['a@x.example.com', 'b@x.example.com', 'c@x.example.com'], remove: [] });
    expect(c.markReplyDelivered(['A@x.example.com', 'c@x.example.com', 'jane@acme.example.com'])).toBe(true);
    expect(c.awaitingFirstReply).toEqual(['b@x.example.com']);
    expect(c.markReplyDelivered(['jane@acme.example.com'])).toBe(false);
  });

  it('leaves the participants alone', () => {
    const c = conversation();
    c.changeByAgent({ add: ['a@x.example.com'], remove: [] });
    c.markReplyDelivered(['a@x.example.com']);
    expect(c.participants).toEqual(['boss@acme.example.com', 'a@x.example.com']);
  });
});

describe('EmailConversation snapshots with the awaiting list (ADR-0141 §5)', () => {
  it('round-trips the awaiting list', () => {
    const c = conversation();
    c.changeByAgent({ add: ['a@x.example.com'], remove: [] });
    expect(EmailConversation.fromSnapshot(c.toSnapshot()).awaitingFirstReply).toEqual(['a@x.example.com']);
  });

  it('reads a snapshot stored before this field as an empty list, with no migration', () => {
    const old = { id: TICKET, version: 3, participants: ['boss@acme.example.com'], senderAuthenticated: true, threads: [] };
    const c = EmailConversation.fromSnapshot(old as unknown as EmailConversationSnapshot);
    expect(c.awaitingFirstReply).toEqual([]);
    expect(c.toSnapshot().awaitingFirstReply).toEqual([]);
  });

  it('starts, and is imported, with nobody awaiting', () => {
    expect(conversation().awaitingFirstReply).toEqual([]);
    expect(EmailConversation.imported({ ticketId: TICKET }).awaitingFirstReply).toEqual([]);
  });

  it('goes with the case when the ticket moves (ADR-0095 §4), as the participants do', () => {
    const c = conversation();
    c.changeByAgent({ add: ['a@x.example.com'], remove: [] });
    const copy = c.copyFor(MOVED_TICKET);
    expect(copy.participants).toEqual(['boss@acme.example.com', 'a@x.example.com']);
    expect(copy.awaitingFirstReply).toEqual(['a@x.example.com']);
    copy.markReplyDelivered(['a@x.example.com']);
    expect(c.awaitingFirstReply).toEqual(['a@x.example.com']); // the source does not change
  });
});
