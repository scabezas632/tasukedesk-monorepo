import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { EmailConversation, MAX_PARTICIPANTS } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { TicketSource } from '../../domain/ticket-vocabulary.js';
import { ApplyReplyDeliveredEffects } from '../apply-reply-delivered-effects.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const WAITING = '00000000-0000-7000-8000-0000000000c4';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FIRST = '00000000-0000-7000-8000-0000000000d8';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';

/** ADR-0141 §3, §5, §7: the copy changes of a reply are applied to the ticket when it is delivered (golden rule 4), by its author, once. */
describe('ApplyReplyDeliveredEffects: the copy changes of the reply (ADR-0141)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let apply: ApplyReplyDeliveredEffects;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const deliveredAt = new Date('2026-06-01T12:05:00.000Z');

  const open = async (source: TicketSource): Promise<void> => {
    const opened = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', 1)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source, contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: FIRST, firstMessageBody: 'Help' },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  };
  const startConversation = async (participants: readonly string[], addedByAgent: readonly string[] = []): Promise<void> => {
    const conversation = EmailConversation.start({ ticketId, participants, senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } });
    if (addedByAgent.length > 0) expectOk(conversation.changeByAgent({ add: addedByAgent, remove: [] }));
    expectOk(await conversations.save(conversation));
  };
  /** A reply that reached the customer, with the copy changes it carried. */
  const delivered = async (copyChange?: { add: string[]; remove: string[] }, cc?: string[]): Promise<string> => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Done', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), ...(copyChange === undefined ? {} : { copyChange }) }, system()));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(system(), cc === undefined ? {} : { cc }));
    expectOk(await messages.save(reply));
    return reply.id;
  };
  const run = (messageId: string) => apply.execute({ tenantId: TEST_TENANT_ID, ticketId, messageId, deliveredAt });
  const conversationNow = async () => (await conversations.findByTicket(ticketId)).unwrap();
  const changes = () => events.events.filter((event) => event.type === 'ticketing.ticket-participants-changed');

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.setWaitingCustomer(PRODUCT, WAITING);
    const workflows = new FakeWorkflowDirectory();
    workflows.reference(PRODUCT, 1, WAITING);
    apply = new ApplyReplyDeliveredEffects({ tickets, messages, statuses, workflows, unitOfWork: new InMemoryUnitOfWork(), contexts, sla: slaKeeper(), escalations: new FakeOpenEscalationsReader(), conversations, events, logger });
  });

  describe('on an e-mail ticket', () => {
    beforeEach(async () => {
      await open('EMAIL');
      await startConversation(['jane@acme.example.com', 'bo@example.org']);
    });

    it('applies what the reply adds and removes to the copy of the ticket', async () => {
      expectOk(await run(await delivered({ add: ['New@Example.org'], remove: ['bo@example.org'] })));
      expect((await conversationNow()).copyRecipients('jane@acme.example.com')).toEqual(['new@example.org']);
    });

    it('records ONE event with how many entered and left, never who, attributed to the author of the reply', async () => {
      expectOk(await run(await delivered({ add: ['new@example.org', 'other@example.org'], remove: ['bo@example.org'] })));
      expect(changes().map((event) => [event.actor, event.payload])).toEqual([[{ type: 'AGENT', id: ADA }, { ticketId, productId: PRODUCT, addedCount: 2, removedCount: 1 }]]);
      expect(JSON.stringify(events.events)).not.toContain('@example.org');
    });

    it('takes the addresses it left with out of the list of the ones awaiting their first reply', async () => {
      await conversations.save(EmailConversation.fromSnapshot({ ...(await conversationNow()).toSnapshot(), awaitingFirstReply: ['bo@example.org'] }));
      expectOk(await run(await delivered()));
      expect((await conversationNow()).awaitingFirstReply).toEqual([]);
    });

    it('clears the address an agent added from the awaiting list as soon as the reply that went to it is delivered', async () => {
      expectOk(await run(await delivered({ add: ['new@example.org'], remove: [] })));
      expect((await conversationNow()).awaitingFirstReply).toEqual([]);
      expect((await conversationNow()).hasParticipant('new@example.org')).toBe(true);
    });

    it('records nothing when the reply changes nothing, and leaves the conversation as it was', async () => {
      const before = (await conversationNow()).toSnapshot();
      expectOk(await run(await delivered()));
      expect(changes()).toEqual([]);
      expect((await conversationNow()).toSnapshot()).toEqual(before);
    });

    it('records nothing for changes that were already applied (an address already in copy, one already gone)', async () => {
      expectOk(await run(await delivered({ add: ['bo@example.org'], remove: ['gone@example.org'] })));
      expect(changes()).toEqual([]);
    });

    it('adds only the additions the e-mail went to: one its delivery left out stays out', async () => {
      expectOk(await run(await delivered({ add: ['new@example.org', 'help@acme.example.com'], remove: [] }, ['bo@example.org', 'new@example.org'])));
      expect((await conversationNow()).participants).toContain('new@example.org');
      expect((await conversationNow()).participants).not.toContain('help@acme.example.com');
      expect(changes()[0]?.payload).toMatchObject({ addedCount: 1, removedCount: 0 });
    });

    it('clears from the awaiting list only the addresses the e-mail went to: one added after it left still awaits', async () => {
      const conversation = await conversationNow();
      expectOk(conversation.changeByAgent({ add: ['late@example.org'], remove: [] }));
      expectOk(await conversations.save(conversation));
      expectOk(await run(await delivered(undefined, ['bo@example.org'])));
      expect((await conversationNow()).awaitingFirstReply).toEqual(['late@example.org']);
    });

    it('applies the changes of a reply that failed and was resent when the resend is delivered (ADR-0061)', async () => {
      const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Done', signature: null, senderName: 'Ada', sendAt: clock.now(), copyChange: { add: ['new@example.org'], remove: [] } }, system()));
      expectOk(reply.startSending());
      expectOk(reply.markFailed('RECIPIENT_REJECTED', system()));
      expectOk(await messages.save(reply));
      expectOk(await run(reply.id));
      expect((await conversationNow()).participants).not.toContain('new@example.org');
      const resent = (await messages.findById(reply.id)).unwrap();
      expectOk(resent.resend(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } })));
      expectOk(resent.startSending());
      expectOk(resent.markDelivered(system(), { cc: ['bo@example.org', 'new@example.org'] }));
      expectOk(await messages.save(resent));
      expectOk(await run(reply.id));
      expect((await conversationNow()).participants).toContain('new@example.org');
      expect(changes()).toHaveLength(1);
    });

    it('applies the changes once however many times the delivery arrives', async () => {
      const messageId = await delivered({ add: ['new@example.org'], remove: [] });
      expectOk(await run(messageId));
      expectOk(await run(messageId));
      expect(changes()).toHaveLength(1);
      expect((await conversationNow()).participants.filter((address) => address === 'new@example.org')).toHaveLength(1);
    });

    it('changes nothing for a reply that was not delivered (undone or failed)', async () => {
      const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Done', signature: null, senderName: 'Ada', sendAt: clock.now(), copyChange: { add: ['new@example.org'], remove: ['bo@example.org'] } }, system()));
      expectOk(reply.startSending());
      expectOk(reply.markFailed('RECIPIENT_REJECTED', system()));
      expectOk(await messages.save(reply));
      expectOk(await run(reply.id));
      expect((await conversationNow()).participants).toEqual(['jane@acme.example.com', 'bo@example.org']);
      expect(changes()).toEqual([]);
    });

    it('applies the removals and the additions that fit when the copy filled up while the reply waited, and warns with ids only', async () => {
      const crowd = Array.from({ length: MAX_PARTICIPANTS - 1 }, (_, index) => `p${String(index)}@example.org`);
      expectOk(await conversations.save(EmailConversation.fromSnapshot({ ...(await conversationNow()).toSnapshot(), participants: ['jane@acme.example.com', ...crowd] })));
      const messageId = await delivered({ add: ['a@example.org', 'b@example.org'], remove: ['p0@example.org'] });
      expectOk(await run(messageId));
      const now = await conversationNow();
      expect(now.participants).toHaveLength(MAX_PARTICIPANTS);
      expect(now.hasParticipant('p0@example.org')).toBe(false);
      expect(now.hasParticipant('a@example.org')).toBe(true);
      expect(now.hasParticipant('b@example.org')).toBe(false);
      expect(changes().map((event) => event.payload)).toEqual([{ ticketId, productId: PRODUCT, addedCount: 1, removedCount: 1 }]);
      expect(JSON.stringify(logger.warnings)).not.toContain('@example.org');
      expect(logger.warnings.length > 0).toBe(true);
    });
  });

  it('does nothing for a ticket that has no conversation (the widget or the API)', async () => {
    await open('WEB');
    expect(expectOk(await run(await delivered()))).toEqual({ applied: true });
    expect(changes()).toEqual([]);
  });
});
