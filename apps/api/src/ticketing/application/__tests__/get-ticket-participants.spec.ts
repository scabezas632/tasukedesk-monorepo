import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { LogFields } from '../../../shared/application/app-logger.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { GetTicketParticipants } from '../get-ticket-participants.js';
import type { ParticipantContact, ParticipantContactsDirectory } from '../ports/participant-contacts.directory.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { freezeTicket, officer } from '../../../../test/support/frozen-data.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const BOB_CONTACT = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const MAILBOX = '00000000-0000-7000-8000-0000000000d1';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** The contacts port over a fixed list; it records what it was asked, so a test can prove an address never left for a reader who may not see it. */
class FakeParticipantContacts implements ParticipantContactsDirectory {
  readonly asked: Array<{ addresses: readonly string[]; productId: string }> = [];
  failing = false;
  constructor(private readonly known: readonly ParticipantContact[]) {}
  contactsByAddresses(addresses: readonly string[], productId: string): Promise<readonly ParticipantContact[]> {
    this.asked.push({ addresses: [...addresses], productId });
    if (this.failing) return Promise.reject(new Error('contacts store unavailable'));
    return Promise.resolve(this.known.filter((contact) => addresses.includes(contact.address)));
  }
}

class RecordingLogger {
  readonly lines: Array<{ level: string; event: string; fields?: LogFields }> = [];
  info(event: string, fields?: LogFields): void {
    this.lines.push({ level: 'info', event, ...(fields === undefined ? {} : { fields }) });
  }
  warn(event: string, fields?: LogFields): void {
    this.lines.push({ level: 'warn', event, ...(fields === undefined ? {} : { fields }) });
  }
  error(event: string, fields?: LogFields): void {
    this.lines.push({ level: 'error', event, ...(fields === undefined ? {} : { fields }) });
  }
}

describe('GetTicketParticipants (ADR-0127: who a reply goes in copy to, addresses for the help desk only)', () => {
  let tickets: InMemoryTicketRepository;
  let conversations: InMemoryEmailConversationRepository;
  let contacts: FakeParticipantContacts;
  let logger: RecordingLogger;
  let escalatedTeams: readonly string[];
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 5000;

  const helpDeskAgent = agent(ADA, 'AGENT', [HELP_DESK]);
  const query = () =>
    new GetTicketParticipants({
      tickets,
      access: new TicketAccessPolicy(),
      conversations,
      contacts,
      escalatedTeams: { teamsOf: () => Promise.resolve(escalatedTeams), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) },
      logger,
    });

  const open = async (): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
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

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    conversations = new InMemoryEmailConversationRepository();
    contacts = new FakeParticipantContacts([
      { address: 'bob@acme.example.com', contactId: BOB_CONTACT, displayName: 'Bob Stone' },
      { address: 'jane@acme.example.com', contactId: JANE, displayName: 'Jane Doe' },
    ]);
    logger = new RecordingLogger();
    escalatedTeams = [];
    ticketId = await open();
  });

  it('gives a member of the owner help desk every participant in arrival order, with the contact name when the address is a contact of the product', async () => {
    await converse(['bob@acme.example.com', 'carol@supplier.example.org', 'boss@acme.example.com']);

    const read = expectOk(await query().execute({ actor: helpDeskAgent, ticketId }));

    expect(read).toEqual({
      count: 3,
      participants: [
        { address: 'bob@acme.example.com', contactId: BOB_CONTACT, displayName: 'Bob Stone' },
        { address: 'carol@supplier.example.org' },
        { address: 'boss@acme.example.com' },
      ],
    });
    expect(contacts.asked).toEqual([{ addresses: ['bob@acme.example.com', 'carol@supplier.example.org', 'boss@acme.example.com'], productId: PRODUCT }]);
  });

  // ADR-0191 §5
  it('says only how many they are while the data of the ticket are frozen, and asks nobody who; the privacy officer of the help desk reads them', async () => {
    await converse(['bob@acme.example.com']);
    await freezeTicket(tickets, ticketId);
    expect(expectOk(await query().execute({ actor: helpDeskAgent, ticketId }))).toEqual({ count: 1 });
    expect(contacts.asked).toEqual([]);
    expect(expectOk(await query().execute({ actor: officer(helpDeskAgent), ticketId })).participants).toEqual([{ address: 'bob@acme.example.com', contactId: BOB_CONTACT, displayName: 'Bob Stone' }]);
  });

  // ADR-0141 §5: the help desk is told which participants an agent added and no reply has gone to yet, to offer «Incluir la conversación»; nobody else is told.
  it('marks, for the help desk only, the participants an agent added that await their first reply, and no other', async () => {
    await converse(['bob@acme.example.com']);
    const conversation = (await conversations.findByTicket(ticketId)).unwrap();
    conversation.changeByAgent({ add: ['carol@supplier.example.org'], remove: [] });
    expectOk(await conversations.save(conversation));

    expect(expectOk(await query().execute({ actor: helpDeskAgent, ticketId }))).toEqual({
      count: 2,
      participants: [{ address: 'bob@acme.example.com', contactId: BOB_CONTACT, displayName: 'Bob Stone' }, { address: 'carol@supplier.example.org', awaitingFirstReply: true }],
    });
    expect(expectOk(await query().execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId }))).toEqual({ count: 2 });
  });

  it('marks nobody once a delivered reply went to the participant', async () => {
    await converse([]);
    const conversation = (await conversations.findByTicket(ticketId)).unwrap();
    conversation.changeByAgent({ add: ['carol@supplier.example.org'], remove: [] });
    conversation.markReplyDelivered(['carol@supplier.example.org']);
    expectOk(await conversations.save(conversation));

    expect(expectOk(await query().execute({ actor: helpDeskAgent, ticketId }))).toEqual({ count: 1, participants: [{ address: 'carol@supplier.example.org' }] });
  });

  it('leaves the ticket contact out, as the reply does (ADR-0048 §8: the contact is «Para», never in copy)', async () => {
    await converse(['jane@acme.example.com', 'bob@acme.example.com']);

    expect(expectOk(await query().execute({ actor: helpDeskAgent, ticketId }))).toEqual({
      count: 1,
      participants: [{ address: 'bob@acme.example.com', contactId: BOB_CONTACT, displayName: 'Bob Stone' }],
    });
    expect(expectOk(await query().execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId }))).toEqual({ count: 1 });
  });

  it.each([
    ['a SUPERVISOR outside the help desk team', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the help desk team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['an agent of the product in another team', agent(GRACE, 'AGENT', [SPECIALISTS])],
    ['a VIEWER of the product', agent(GRACE, 'VIEWER', [])],
    ['a VIEWER that some data put in the help desk team', agent(GRACE, 'VIEWER', [HELP_DESK])],
  ])('gives %s the count only, without asking the contacts for any address (ADR-0057 §3)', async (_, actor) => {
    await converse(['bob@acme.example.com', 'carol@supplier.example.org']);

    const read = expectOk(await query().execute({ actor, ticketId }));

    expect(read).toEqual({ count: 2 });
    expect('participants' in read).toBe(false);
    expect(contacts.asked).toEqual([]);
  });

  it('gives a specialist of an escalation of the ticket the count only', async () => {
    escalatedTeams = [SPECIALISTS];
    await converse(['bob@acme.example.com']);

    expect(expectOk(await query().execute({ actor: agent(GRACE, 'AGENT', [SPECIALISTS]), ticketId }))).toEqual({ count: 1 });
  });

  it('answers a ticket without an e-mail conversation with nobody in copy', async () => {
    expect(expectOk(await query().execute({ actor: helpDeskAgent, ticketId }))).toEqual({ count: 0, participants: [] });
    expect(expectOk(await query().execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId }))).toEqual({ count: 0 });
    expect(contacts.asked).toEqual([]);
  });

  it.each([
    ['an agent of another product', agent(GRACE, 'PRODUCT_ADMIN', [HELP_DESK], OTHER_PRODUCT)],
    ['an agent without memberships', agent(GRACE, null, [HELP_DESK])],
    ['the customer who owns the ticket (agents only, as the activity)', customer],
  ])('is "not found" for %s, as reading the ticket', async (_, actor) => {
    await converse(['bob@acme.example.com']);

    expectErr(await query().execute({ actor, ticketId }), TicketNotFoundError);
    expect(contacts.asked).toEqual([]);
  });

  it('is "not found" for a ticket that does not exist and for a value that is not an id', async () => {
    expectErr(await query().execute({ actor: helpDeskAgent, ticketId: '00000000-0000-7000-8000-000000000999' }), TicketNotFoundError);
    expectErr(await query().execute({ actor: helpDeskAgent, ticketId: 'not-an-id' }), TicketNotFoundError);
  });

  it('still lists the addresses when the contacts cannot answer, without names, and logs the ticket id only', async () => {
    contacts.failing = true;
    await converse(['bob@acme.example.com', 'carol@supplier.example.org']);

    const read = expectOk(await query().execute({ actor: helpDeskAgent, ticketId }));

    expect(read).toEqual({ count: 2, participants: [{ address: 'bob@acme.example.com' }, { address: 'carol@supplier.example.org' }] });
    expect(logger.lines).toEqual([{ level: 'warn', event: 'ticket_participant_contacts_unavailable', fields: { ticketId } }]);
    expect(JSON.stringify(logger.lines)).not.toContain('@');
  });
});
