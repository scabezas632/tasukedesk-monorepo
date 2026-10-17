import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeContactTicketPresence } from '../../../../test/fakes/fake-contact-ticket-presence.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Contact } from '../../domain/contact.js';
import { FlagBouncedAddress } from '../flag-bounced-address.js';
import type { FlagBouncedAddressCommand } from '../flag-bounced-address.js';

const TICKET = '00000000-0000-7000-8000-0000000000f1';
const JANE = 'jane@acme.example.com';
const BOUNCED_AT = new Date('2026-10-13T09:00:00.000Z');
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contacts-bounced-address' } as const;

/** ADR-0061 §8: contacts marks the address a reply bounced from, read from the ticket (the event never carries it). */
describe('FlagBouncedAddress', () => {
  let contacts: InMemoryContactRepository;
  let tickets: FakeContactTicketPresence;
  let flag: FlagBouncedAddress;
  let contactId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-13T10:00:00.000Z')), new FakeIdGenerator());

  beforeEach(async () => {
    contacts = new InMemoryContactRepository();
    tickets = new FakeContactTicketPresence();
    flag = new FlagBouncedAddress(contacts, tickets, new InMemoryUnitOfWork(), contexts);
    const contact = expectOk(Contact.create({ email: JANE, displayName: 'Jane' }, contexts.create({ actor: system })));
    expectOk(await contacts.save(contact));
    contactId = contact.id;
    contacts.outbox.length = 0;
  });

  const command = (override: Partial<FlagBouncedAddressCommand> = {}): FlagBouncedAddressCommand => ({ actor: system, contactId, ticketId: TICKET, code: 'UNKNOWN_RECIPIENT', bouncedAt: BOUNCED_AT, ...override });
  const flagOf = async () => (await contacts.findById(contactId)).unwrap().toSnapshot().bouncedAddress;

  it('flags the contact when the reply went to its current address, recording the contact id and the code', async () => {
    tickets.addTicket(TICKET, contactId, 'JANE@acme.example.com');
    expect(expectOk(await flag.execute(command()))).toEqual({ flagged: true });
    expect(await flagOf()).toEqual({ email: JANE, code: 'UNKNOWN_RECIPIENT', at: BOUNCED_AT });
    expect(contacts.outbox.map((e) => [e.type, e.payload])).toEqual([['contacts.contact-address-bounced', { contactId, reason: 'UNKNOWN_RECIPIENT' }]]);
  });

  it('flags nothing when the reply went to an address the contact no longer has, or the ticket is unknown', async () => {
    tickets.addTicket(TICKET, contactId, 'old@acme.example.com');
    expect(expectOk(await flag.execute(command()))).toEqual({ flagged: false });
    expect(expectOk(await flag.execute(command({ ticketId: '00000000-0000-7000-8000-0000000000f9' })))).toEqual({ flagged: false });
    expect(await flagOf()).toBeNull();
    expect(contacts.outbox).toEqual([]);
  });

  it('flags nothing for a contact that does not exist', async () => {
    tickets.addTicket(TICKET, contactId, JANE);
    expect(expectOk(await flag.execute(command({ contactId: '00000000-0000-7000-8000-0000000000d9' })))).toEqual({ flagged: false });
  });

  it('is idempotent: the same bounce again records nothing more', async () => {
    tickets.addTicket(TICKET, contactId, JANE);
    expectOk(await flag.execute(command()));
    expect(expectOk(await flag.execute(command()))).toEqual({ flagged: false });
    expect(contacts.outbox).toHaveLength(1);
  });
});
