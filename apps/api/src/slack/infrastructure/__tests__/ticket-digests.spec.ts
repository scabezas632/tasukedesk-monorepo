import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import { Escalation } from '../../../escalations/domain/escalation.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Message } from '../../../ticketing/domain/message.js';
import { Ticket } from '../../../ticketing/domain/ticket.js';
import { StoreTicketDigests } from '../ticket-digests.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000d1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000d2';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const MESSAGE = '00000000-0000-7000-8000-0000000000e1';
const SNAPSHOT_EMAIL = 'jane.canary@acme.example.com';
const CURRENT_EMAIL = 'jane@new-acme.example.com';

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);

/**
 * ADR-0070 §6: the digests a Slack thread is written from replace the exact e-mail of the ticket's contact (as the ticket keeps it and as the contact has it
 * now) in every text a person wrote, before the text reaches the Slack context, whatever the integration content setting says. Nothing else is touched.
 */
describe('StoreTicketDigests: the safety net for the customer e-mail (ADR-0070 §6)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let escalations: InMemoryEscalationRepository;
  let contacts: InMemoryContactRepository;
  let digests: StoreTicketDigests;
  let ticketId: string;
  let ctx: DomainContext;

  const agents = { displayNameOf: (): Promise<Option<string>> => Promise.resolve(Some('Ana')) };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    escalations = new InMemoryEscalationRepository();
    contacts = new InMemoryContactRepository();
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] },
    });
    digests = new StoreTicketDigests(
      { tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts },
      'es',
    );
    const snapshot = aTriageTicket({ subject: `Escribe a ${SNAPSHOT_EMAIL}`, contactId: CONTACT });
    ticketId = snapshot.id;
    await run(async () => {
      await tickets.save(Ticket.fromSnapshot(snapshot));
      await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Jane Doe', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null }));
    });
  });

  const aMessage = (body: string): Promise<unknown> =>
    run(() =>
      messages.save(
        Message.fromSnapshot({ id: MESSAGE, version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body, createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds: [] }),
      ),
    );

  it('replaces the e-mail the ticket keeps and the one the contact has now, in any letter case, in a mirrored message', async () => {
    await aMessage(`Saludos,\nJane\n${SNAPSHOT_EMAIL.toUpperCase()} · ${CURRENT_EMAIL} · soporte@acme.example.com`);

    const digest = await run(() => digests.messageOf(MESSAGE));

    expect(digest?.body).toBe('Saludos,\nJane\n[correo del cliente] · [correo del cliente] · soporte@acme.example.com');
  });

  it('replaces it in the subject the parent shows', async () => {
    expect((await run(() => digests.ticketOf(ticketId)))?.subject).toBe('Escribe a [correo del cliente]');
  });

  it('replaces it in an escalation note, with the contacts of the tickets of the escalation', async () => {
    await run(async () => {
      const escalation = Escalation.open(
        { productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: { id: SPECIALISTS, productId: PRODUCT, level: 2 }, reason: 'Needs a look', summary: 'Login fails' },
        ctx,
      ).unwrap();
      const noteId = escalation.addNote(`Le escribí a ${SNAPSHOT_EMAIL}`, ctx).unwrap();
      await escalations.save(escalation);
      expect((await digests.escalationNoteOf(escalation.id, noteId))?.body).toBe('Le escribí a [correo del cliente]');
    });
  });

  it('writes the mark in the installation language', async () => {
    const english = new StoreTicketDigests({ tickets, messages, products: new InMemoryProductRepository(), companies: new InMemoryCompanyRepository(), agents, escalations, contacts }, 'en');
    await aMessage(`Mail me at ${SNAPSHOT_EMAIL}`);

    expect((await run(() => english.messageOf(MESSAGE)))?.body).toBe("Mail me at [customer's e-mail]");
  });
});
