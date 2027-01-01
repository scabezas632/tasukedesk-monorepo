import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { freezeTicket, officer } from '../../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { TicketingAutomationTicketDirectory } from '../ticketing-automation-ticket.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADMIN = '00000000-0000-7000-8000-0000000000e9';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

describe('TicketingAutomationTicketDirectory (ADR-0148 §2: ticketing names a ticket to whoever reads it)', () => {
  let tickets: InMemoryTicketRepository;
  let directory: TicketingAutomationTicketDirectory;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-14T12:00:00.000Z')), ids);

  const store = async (n: number, productId: string, subject: string | null): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', n)),
          productId,
          ownerTeamId: TEAM,
          statusId: NEW,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Canary', email: 'jane@canary.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), subject, version: 0 })));
    return opened.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    directory = new TicketingAutomationTicketDirectory(tickets, new TicketAccessPolicy());
  });

  it('names the tickets the admin reads by number and subject, and nothing of the customer', async () => {
    const [mine, untitled] = [await store(7, PRODUCT, 'No puedo entrar'), await store(8, PRODUCT, null)];
    const found = await directory.readableOf(admin, [mine, untitled]);
    expect([...found]).toEqual([
      [mine, { id: mine, number: 'IBU-7', subject: 'No puedo entrar', productId: PRODUCT }],
      [untitled, { id: untitled, number: 'IBU-8', subject: null, productId: PRODUCT }],
    ]);
  });

  it('names a ticket whose data are frozen without its subject, except to the privacy officer (ADR-0191 §5)', async () => {
    const frozen = await store(7, PRODUCT, 'No puedo entrar');
    await freezeTicket(tickets, frozen);
    const withheld = { id: frozen, number: 'IBU-7', subject: null, productId: PRODUCT, contentWithheld: true };
    expect([(await directory.readableOf(admin, [frozen])).get(frozen), (await directory.readableByNumber(admin, 'IBU-7')).unwrap()]).toEqual([withheld, withheld]);
    expect((await directory.readableOf(officer(admin), [frozen])).get(frozen)).toEqual({ id: frozen, number: 'IBU-7', subject: 'No puedo entrar', productId: PRODUCT });
  });

  it('leaves out a ticket of a product the admin has no role in, one that is gone and a value that is not an id', async () => {
    const foreign = await store(9, OTHER_PRODUCT, 'Ajeno');
    expect((await directory.readableOf(admin, [foreign, '00000000-0000-7000-8000-0000000000ff', 'nope'])).size).toBe(0);
    expect((await directory.readableOf(admin, [])).size).toBe(0);
  });

  it('finds a ticket by the number a person types, in any case and with spaces around, only for who reads it', async () => {
    const mine = await store(7, PRODUCT, 'No puedo entrar');
    await store(9, OTHER_PRODUCT, 'Ajeno');
    expect((await directory.readableByNumber(admin, ' ibu-7 ')).unwrap().id).toBe(mine);
    for (const number of ['IBU-9', 'IBU-70', 'ibu', '']) expect((await directory.readableByNumber(admin, number)).isNone()).toBe(true);
  });
});
