import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { EmailConversation, MAX_PARTICIPANTS } from '../../domain/email-conversation.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidParticipantAddressError, ParticipantIsContactError, ParticipantIsSupportMailboxError, ParticipantLimitReachedError, TicketHasNoEmailConversationError } from '../../domain/ticketing.errors.js';
import { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import type { SupportAddressDirectory } from '../ports/system-notice.log.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MAILBOX = '00000000-0000-7000-8000-0000000000d1';

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

class FakeSupportAddresses implements SupportAddressDirectory {
  isMailboxAddress(address: string): Promise<boolean> {
    return Promise.resolve(address === 'soporte@ibuilder.example.com');
  }
}

// ADR-0141 §3, §5, §8: a reply carries what it adds to and removes from the ticket's copy, and the conversation mark. Stored only: the delivery applies them.
describe('ReplyToCustomer: the copy changes and «Incluir la conversación» (ADR-0141 §3, §5, §8)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let scheduler: InMemoryScheduler;
  let reply: ReplyToCustomer;
  let deps: ConstructorParameters<typeof ReplyToCustomer>[0];
  let cancel: CancelReplyDelivery;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), ids);

  const converse = async (participants: readonly string[]): Promise<void> => {
    expectOk(await conversations.save(EmailConversation.start({ ticketId, participants, senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
  };
  const write = (extra: { cc?: { add?: readonly string[]; remove?: readonly string[] }; includeConversation?: boolean }) => reply.execute({ bodyFormat: 'MARKDOWN', actor: ada, ticketId, body: 'Hola', ...extra });
  const stored = async (messageId: string) => (await messages.findById(messageId)).unwrap();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme Billing', { signature: null });
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    const agents = new FakeAgentDirectory();
    agents.set(ADA, 'Ada Lovelace');
    scheduler = new InMemoryScheduler(ids);
    const uow = new InMemoryUnitOfWork();
    const access = new TicketAccessPolicy();
    deps = { tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork: uow, contexts, conversations, supportAddresses: new FakeSupportAddresses() };
    reply = new ReplyToCustomer(deps);
    cancel = new CancelReplyDelivery({ tickets, messages, access, scheduler, unitOfWork: uow, contexts });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    messages.clear();
    await converse(['boss@acme.example.com']);
  });

  it('stores what the reply adds and removes, normalized, and the mark, and leaves the copy of the ticket as it is until the delivery', async () => {
    const created = expectOk(await write({ cc: { add: [' Vendor@Supplier.example.com ', 'vendor@supplier.example.com'], remove: ['BOSS@acme.example.com'] }, includeConversation: true }));

    const message = await stored(created.messageId);
    expect(message.copyChange).toEqual({ add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] });
    expect(message.includesConversation).toBe(true);
    const conversation = (await conversations.findByTicket(ticketId)).unwrap();
    expect(conversation.participants).toEqual(['boss@acme.example.com']);
    expect(conversation.awaitingFirstReply).toEqual([]);
    expect(JSON.stringify(messages.outbox)).not.toContain('supplier'); // the events never carry an address (golden rule 7)
  });

  it('is a reply as before without them, also when they are empty', async () => {
    for (const extra of [{}, { cc: { add: [], remove: [] }, includeConversation: false }, { cc: {} }]) {
      const message = await stored(expectOk(await write(extra)).messageId);
      expect(message.copyChange).toEqual({ add: [], remove: [] });
      expect(message.includesConversation).toBe(false);
      expect(message.toSnapshot().reply).not.toHaveProperty('copyChange');
    }
    expect(scheduler.pending()).toHaveLength(3);
  });

  describe('a ticket that is not an e-mail one (it has no conversation)', () => {
    beforeEach(() => {
      reply = new ReplyToCustomer({ ...deps, conversations: new InMemoryEmailConversationRepository() });
    });

    it.each([
      ['copy changes', { cc: { add: ['vendor@supplier.example.com'] } }],
      ['copy changes that only remove', { cc: { remove: ['boss@acme.example.com'] } }],
      ['«Incluir la conversación»', { includeConversation: true }],
    ])('refuses %s, with an explained error, and schedules nothing', async (_, extra) => {
      const refused = expectErr(await write(extra), TicketHasNoEmailConversationError);
      expect(refused.code).toBe('TICKET_HAS_NO_EMAIL_CONVERSATION');
      expect(scheduler.pending()).toEqual([]);
      expect(messages.outbox).toEqual([]);
    });

    it('takes a reply that asks for none of them, as before', async () => {
      expectOk(await write({}));
      expectOk(await write({ cc: { add: [], remove: [] }, includeConversation: false }));
    });
  });

  it.each([
    ['the contact of the ticket', ' Jane@ACME.example.com', ParticipantIsContactError],
    ['a support mailbox', 'soporte@ibuilder.example.com', ParticipantIsSupportMailboxError],
    ['something that is not an address', 'not an address', InvalidParticipantAddressError],
  ] as Array<[string, string, abstract new (...args: never[]) => DomainError]>)('refuses to add %s, and schedules nothing', async (_, address, errorClass) => {
    const refused = expectErr(await write({ cc: { add: ['vendor@supplier.example.com', address] } }), errorClass);
    expect(refused.message).not.toContain('@');
    expect(scheduler.pending()).toEqual([]);
    expect(messages.outbox).toEqual([]);
  });

  it('counts the cap on the copy the reply would leave: the current one, plus what it adds, less what it removes', async () => {
    await conversations.save(EmailConversation.fromSnapshot({ ...(await conversations.findByTicket(ticketId)).unwrap().toSnapshot(), participants: Array.from({ length: MAX_PARTICIPANTS }, (_, n) => `p${n}@acme.example.com`) }));

    expect(expectErr(await write({ cc: { add: ['one-more@supplier.example.com'] } }), ParticipantLimitReachedError)).toMatchObject({ code: 'PARTICIPANT_LIMIT_REACHED', limit: MAX_PARTICIPANTS });
    expectOk(await write({ cc: { add: ['one-more@supplier.example.com'], remove: ['p0@acme.example.com'] } }));
    expect(scheduler.pending()).toHaveLength(1);
  });

  describe('the undo (ADR-0141 §3)', () => {
    it('gives the composer back the copy changes and the mark, and the copy of the ticket stays as it was', async () => {
      const { messageId } = expectOk(await write({ cc: { add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] }, includeConversation: true }));

      const cancelled = expectOk(await cancel.execute({ actor: ada, ticketId, messageId }));

      expect(cancelled).toMatchObject({ messageId, body: 'Hola', copyChange: { add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] }, includeConversation: true });
      expect((await conversations.findByTicket(ticketId)).unwrap().participants).toEqual(['boss@acme.example.com']);
    });

    it('gives back no change and no mark for a reply that had none, as before', async () => {
      const { messageId } = expectOk(await write({}));
      expect(expectOk(await cancel.execute({ actor: ada, ticketId, messageId }))).toMatchObject({ copyChange: { add: [], remove: [] }, includeConversation: false });
    });
  });
});
