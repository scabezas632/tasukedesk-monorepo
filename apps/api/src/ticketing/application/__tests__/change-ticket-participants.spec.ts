import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { EmailConversation, MAX_PARTICIPANTS } from '../../domain/email-conversation.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InvalidParticipantAddressError,
  ParticipantChangeNotAllowedError,
  ParticipantIsContactError,
  ParticipantIsSupportMailboxError,
  ParticipantLimitReachedError,
  TicketHasNoEmailConversationError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../../domain/ticketing.errors.js';
import { ChangeTicketParticipants } from '../change-ticket-participants.js';
import { GetTicketParticipants } from '../get-ticket-participants.js';
import type { SupportAddressDirectory } from '../ports/system-notice.log.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const MAILBOX = '00000000-0000-7000-8000-0000000000d1';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** The support mailboxes of the installation, as the e-mail context answers them: a fixed set of addresses. */
class FakeSupportAddresses implements SupportAddressDirectory {
  constructor(private readonly mailboxes: readonly string[]) {}
  isMailboxAddress(address: string): Promise<boolean> {
    return Promise.resolve(this.mailboxes.includes(address));
  }
}

// ADR-0141 §1, §2, §6, §7, §8: an agent of the owner help desk adds and removes the people in copy on an e-mail ticket.
describe('ChangeTicketParticipants (ADR-0141: the agent adds and removes who is in copy)', () => {
  let tickets: InMemoryTicketRepository;
  let conversations: InMemoryEmailConversationRepository;
  let events: InMemoryEventRecorder;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 7000;

  const helpDeskAgent = agent(ADA, 'AGENT', [HELP_DESK]);
  const policy = new TicketAccessPolicy();
  const change = () => {
    const readers = { tickets, access: policy, conversations };
    return new ChangeTicketParticipants({
      tickets,
      access: policy,
      conversations,
      supportAddresses: new FakeSupportAddresses(['soporte@ibuilder.example.com']),
      participants: new GetTicketParticipants(readers),
      events,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(), ids),
    });
  };

  const open = async (source: 'EMAIL' | 'WEB' = 'EMAIL'): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'Jane@Acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    return opened.id;
  };
  const converse = async (participants: readonly string[]): Promise<void> => {
    expectOk(await conversations.save(EmailConversation.start({ ticketId, participants, senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
  };
  const stored = async (): Promise<EmailConversation> => (await conversations.findByTicket(ticketId)).unwrap();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    conversations = new InMemoryEmailConversationRepository();
    events = new InMemoryEventRecorder();
    ticketId = await open();
  });

  it('adds addresses, normalized, and answers the copy as the help desk reads it, the new ones marked as awaiting their first reply', async () => {
    await converse(['boss@acme.example.com']);

    const view = expectOk(await change().execute({ actor: helpDeskAgent, ticketId, add: ['  Vendor@Supplier.EXAMPLE.com '] }));

    expect(view).toEqual({ count: 2, participants: [{ address: 'boss@acme.example.com' }, { address: 'vendor@supplier.example.com', awaitingFirstReply: true }] });
    expect((await stored()).participants).toEqual(['boss@acme.example.com', 'vendor@supplier.example.com']);
  });

  it('refuses a frozen ticket, whose copies stay as they were (ADR-0191 §5)', async () => {
    await converse(['boss@acme.example.com']);
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...(await tickets.findById(ticketId)).unwrap().toSnapshot(), frozenAt: new Date(0) })));
    expect(expectErr(await change().execute({ actor: helpDeskAgent, ticketId, remove: ['boss@acme.example.com'] }), TicketNotModifiableError).reason).toBe('FROZEN');
    expect((await stored()).participants).toEqual(['boss@acme.example.com']);
  });

  it('removes any address, the one the customer copied too', async () => {
    await converse(['boss@acme.example.com', 'it@acme.example.com']);

    const view = expectOk(await change().execute({ actor: helpDeskAgent, ticketId, remove: ['BOSS@acme.example.com'] }));

    expect(view).toEqual({ count: 1, participants: [{ address: 'it@acme.example.com' }] });
  });

  it('records ONE event with how many entered and left, and never an address (golden rule 7)', async () => {
    await converse(['boss@acme.example.com', 'it@acme.example.com']);

    expectOk(await change().execute({ actor: helpDeskAgent, ticketId, add: ['a@supplier.example.com', 'b@supplier.example.com'], remove: ['boss@acme.example.com'] }));

    expect(events.events.map((event) => [event.type, event.aggregateType, event.aggregateId, event.productId, event.actor, event.payload])).toEqual([
      ['ticketing.ticket-participants-changed', 'Ticket', ticketId, PRODUCT, { type: 'AGENT', id: ADA }, { ticketId, productId: PRODUCT, addedCount: 2, removedCount: 1 }],
    ]);
    expect(JSON.stringify(events.events)).not.toMatch(/supplier|boss|acme\.example\.com@|@/);
  });

  it('writes and records nothing when nothing changes: an address that is there is added again and one that is not is removed', async () => {
    await converse(['boss@acme.example.com']);
    const before = await stored();

    const view = expectOk(await change().execute({ actor: helpDeskAgent, ticketId, add: ['Boss@Acme.example.com'], remove: ['nobody@acme.example.com'] }));

    expect(view).toEqual({ count: 1, participants: [{ address: 'boss@acme.example.com' }] });
    expect(events.events).toEqual([]);
    expect((await stored()).version).toBe(before.version);
  });

  it('is the same read as GetTicketParticipants when nothing is asked', async () => {
    await converse(['boss@acme.example.com']);
    expect(expectOk(await change().execute({ actor: helpDeskAgent, ticketId }))).toEqual({ count: 1, participants: [{ address: 'boss@acme.example.com' }] });
    expect(events.events).toEqual([]);
  });

  describe('who may (ADR-0141 §2, golden rule 1)', () => {
    it.each([
      ['a SUPERVISOR outside the help desk team', agent(GRACE, 'SUPERVISOR', [])],
      ['a PRODUCT_ADMIN outside the help desk team', agent(GRACE, 'PRODUCT_ADMIN', [])],
      ['an agent of the product in another team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a VIEWER that some data put in the help desk team', agent(GRACE, 'VIEWER', [HELP_DESK])],
    ])('refuses %s, who reads the ticket, and changes nothing', async (_, actor) => {
      await converse(['boss@acme.example.com']);

      const refused = expectErr(await change().execute({ actor, ticketId, add: ['vendor@supplier.example.com'] }), ParticipantChangeNotAllowedError);

      expect(refused.code).toBe('PARTICIPANT_CHANGE_NOT_ALLOWED');
      expect((await stored()).participants).toEqual(['boss@acme.example.com']);
      expect(events.events).toEqual([]);
    });

    it.each([
      ['an agent without a role in the product', agent(GRACE, null, [])],
      ['the customer', customer],
    ])('tells %s the ticket does not exist', async (_, actor) => {
      await converse([]);
      expectErr(await change().execute({ actor, ticketId, add: ['vendor@supplier.example.com'] }), TicketNotFoundError);
    });

    it('tells an id that is not a ticket it does not exist', async () => {
      expectErr(await change().execute({ actor: helpDeskAgent, ticketId: 'IBU-1', add: ['vendor@supplier.example.com'] }), TicketNotFoundError);
    });
  });

  it('refuses a ticket that is not an e-mail one (it has no conversation), with an explained error', async () => {
    const web = await open('WEB');
    const refused = expectErr(await change().execute({ actor: helpDeskAgent, ticketId: web, add: ['vendor@supplier.example.com'] }), TicketHasNoEmailConversationError);
    expect(refused.code).toBe('TICKET_HAS_NO_EMAIL_CONVERSATION');
    expect(events.events).toEqual([]);
  });

  describe('which addresses (ADR-0141 §6)', () => {
    beforeEach(async () => {
      await converse(['boss@acme.example.com']);
    });

    it.each([
      ['the contact of the ticket, however it is typed', ' jane@ACME.example.com ', ParticipantIsContactError, 'PARTICIPANT_IS_CONTACT'],
      ['a support mailbox of the organization', 'soporte@ibuilder.example.com', ParticipantIsSupportMailboxError, 'PARTICIPANT_IS_SUPPORT_MAILBOX'],
      ['a subaddress of a support mailbox', 'Soporte+IBU-1042@ibuilder.example.com', ParticipantIsSupportMailboxError, 'PARTICIPANT_IS_SUPPORT_MAILBOX'],
      ['a value that is not an address', 'not an address', InvalidParticipantAddressError, 'INVALID_PARTICIPANT_ADDRESS'],
    ] as Array<[string, string, abstract new (...args: never[]) => DomainError, string]>)('refuses to add %s, alongside a good one, and changes nothing', async (_, address, errorClass, code) => {
      const refused = expectErr(await change().execute({ actor: helpDeskAgent, ticketId, add: ['vendor@supplier.example.com', address] }), errorClass);

      expect(refused).toMatchObject({ code });
      expect(refused.message).not.toContain('@'); // never echoes the address (golden rule 7)
      expect((await stored()).participants).toEqual(['boss@acme.example.com']);
      expect(events.events).toEqual([]);
    });

    it('refuses to remove the contact: it is the «Para» and is not changed from here', async () => {
      expectErr(await change().execute({ actor: helpDeskAgent, ticketId, remove: ['jane@acme.example.com'] }), ParticipantIsContactError);
    });

    it('takes a copy that stays within the cap, and refuses, with an explained error, one that would pass it', async () => {
      const fill = Array.from({ length: MAX_PARTICIPANTS - 1 }, (_, n) => `p${n}@acme.example.com`);
      expectOk(await change().execute({ actor: helpDeskAgent, ticketId, add: fill })); // 1 + 49 = 50
      expect((await stored()).participants).toHaveLength(MAX_PARTICIPANTS);

      const refused = expectErr(await change().execute({ actor: helpDeskAgent, ticketId, add: ['one-more@supplier.example.com'] }), ParticipantLimitReachedError);

      expect(refused).toMatchObject({ code: 'PARTICIPANT_LIMIT_REACHED', limit: MAX_PARTICIPANTS });
      expect((await stored()).participants).toHaveLength(MAX_PARTICIPANTS);
      expect(events.events).toHaveLength(1); // only the change that went through
    });
  });
});
