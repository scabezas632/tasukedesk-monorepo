import { beforeEach, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { EmailConversation } from '../../../domain/email-conversation.js';
import type { EmailConversationRepository } from '../../../domain/email-conversation.repository.js';

export interface EmailConversationRepositoryWorld {
  readonly repository: EmailConversationRepository;
  reset(): Promise<void>;
}

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MAILBOX = '00000000-0000-7000-8000-0000000000e1';
const OTHER_MAILBOX = '00000000-0000-7000-8000-0000000000e2';

/** The suite both the in-memory and the Mongo repository must pass. */
export function emailConversationRepositoryContract(make: () => Promise<EmailConversationRepositoryWorld>): void {
  let world: EmailConversationRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const reload = async (): Promise<EmailConversation> => (await world.repository.findByTicket(TICKET)).unwrap();

  it('starts the conversation of a ticket and keeps who takes part and its thread per mailbox, the latest first', async () => {
    const conversation = EmailConversation.start({ ticketId: TICKET, participants: ['ana@example.org', 'ana@example.org', 'bo@example.org'], senderAuthenticated: false, thread: { mailboxId: MAILBOX, threadId: 't1' } });
    expectOk(await world.repository.save(conversation));
    const loaded = await reload();
    expect(loaded.toSnapshot()).toEqual({ id: TICKET, version: 1, participants: ['ana@example.org', 'bo@example.org'], awaitingFirstReply: [], senderAuthenticated: false, threads: [{ mailboxId: MAILBOX, threadId: 't1' }] });
    expect(loaded.join(['cy@example.org'], { mailboxId: OTHER_MAILBOX, threadId: 't2' })).toBe(true);
    expectOk(await world.repository.save(loaded));
    const again = await reload();
    expect(again.hasParticipant('cy@example.org')).toBe(true);
    expect(again.threadIn(MAILBOX)).toBe('t1');
    expect(again.threadIn(OTHER_MAILBOX)).toBe('t2');
    expect(again.toSnapshot().threads[0]?.mailboxId).toBe(OTHER_MAILBOX);
  });

  // ADR-0141 §5: the addresses an agent added that await their first reply are stored with the conversation and survive a reload.
  it('keeps the participants an agent added that await their first reply, and lets a delivered reply clear them', async () => {
    expectOk(await world.repository.save(EmailConversation.start({ ticketId: TICKET, participants: ['ana@example.org'], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
    const conversation = await reload();
    expect(conversation.changeByAgent({ add: ['Vendor@Supplier.example.org', 'legal@supplier.example.org'], remove: [] }).isOk()).toBe(true);
    expectOk(await world.repository.save(conversation));
    const stored = await reload();
    expect(stored.participants).toEqual(['ana@example.org', 'vendor@supplier.example.org', 'legal@supplier.example.org']);
    expect(stored.awaitingFirstReply).toEqual(['vendor@supplier.example.org', 'legal@supplier.example.org']);
    expect(stored.markReplyDelivered(['vendor@supplier.example.org'])).toBe(true);
    expectOk(await world.repository.save(stored));
    expect((await reload()).awaitingFirstReply).toEqual(['legal@supplier.example.org']);
  });

  it('refuses a stale write and a second start of the same conversation', async () => {
    expectOk(await world.repository.save(EmailConversation.start({ ticketId: TICKET, participants: [], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
    expectErr(await world.repository.save(EmailConversation.start({ ticketId: TICKET, participants: [], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't9' } })), ConcurrencyError);
    const [a, b] = [await reload(), await reload()];
    a.join(['x@example.org'], { mailboxId: MAILBOX, threadId: 't1' });
    b.join(['y@example.org'], { mailboxId: MAILBOX, threadId: 't1' });
    expectOk(await world.repository.save(a));
    expectErr(await world.repository.save(b), ConcurrencyError);
  });

  it('never finds the conversation of another organization, nor one for a value that is not an id', async () => {
    expectOk(await world.repository.save(EmailConversation.start({ ticketId: TICKET, participants: [], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
    expect((await world.repository.findByTicket('nope')).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => expect((await world.repository.findByTicket(TICKET)).isNone()).toBe(true));
  });
}
