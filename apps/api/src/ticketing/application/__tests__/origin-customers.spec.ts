import { describe, expect, it } from 'vitest';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import { MAX_ORIGIN_STEPS, OriginCustomers } from '../origin-customers.js';
import type { OriginTicket, OriginTicketReader } from '../ports/origin-ticket.reader.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const IMP = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA_CONTACT = '00000000-0000-7000-8000-0000000000ca';
const ACME = '00000000-0000-7000-8000-0000000000f1';

const agentOf = (...productIds: string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: productIds.map((productId) => ({ productId, role: 'AGENT' as const })), teamIds: [] });
const customerTicket = (ticketId: string): OriginTicket => ({ ticketId, source: 'EMAIL', productId: IMP, contact: { contactId: JANE, displayName: 'Jane Doe', companyId: ACME } });
const requestTicket = (ticketId: string): OriginTicket => ({ ticketId, source: 'INTERNAL', productId: TI, contact: { contactId: ADA_CONTACT, displayName: 'Ada Agent', companyId: null } });

/** The origin of each ticket, as the store answers it, with every question it got. */
class FakeOriginTickets implements OriginTicketReader {
  readonly asked: string[][] = [];
  constructor(private readonly origins: Readonly<Record<string, OriginTicket>>) {}
  originsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, OriginTicket>> {
    this.asked.push([...ticketIds]);
    return Promise.resolve(new Map(ticketIds.flatMap((id) => (this.origins[id] === undefined ? [] : [[id, this.origins[id]] as const]))));
  }
}
const customersOf = (reader: OriginTicketReader) => new OriginCustomers(reader, new TicketAccessPolicy());

describe('OriginCustomers (ADR-0147: the customer an internal request is about)', () => {
  it('names the customer and the company of the ticket the request came from, with the contact for whoever has a role in its product', async () => {
    const customerOf = await customersOf(new FakeOriginTickets({ request: customerTicket('origin') })).viewerFor(agentOf(TI, IMP), [{ id: 'request', source: 'INTERNAL' }]);
    expect(customerOf('request')).toEqual({ displayName: 'Jane Doe', companyId: ACME, contactId: JANE });
  });

  it('never gives the contact to an agent without a role in the product of that ticket: only the name and the company', async () => {
    const customerOf = await customersOf(new FakeOriginTickets({ request: customerTicket('origin') })).viewerFor(agentOf(TI), [{ id: 'request', source: 'INTERNAL' }]);
    expect(customerOf('request')).toEqual({ displayName: 'Jane Doe', companyId: ACME, contactId: null });
  });

  it('follows a request of a request up to the first ticket that is not one, asking once per step for the whole page', async () => {
    const reader = new FakeOriginTickets({ second: requestTicket('first'), first: customerTicket('origin'), other: customerTicket('another') });
    const customerOf = await customersOf(reader).viewerFor(agentOf(TI), [{ id: 'second', source: 'INTERNAL' }, { id: 'other', source: 'INTERNAL' }]);
    expect([customerOf('second')?.displayName, customerOf('other')?.displayName]).toEqual(['Jane Doe', 'Jane Doe']);
    expect(reader.asked).toEqual([['second', 'other'], ['first']]);
  });

  // ADR-0191 §4: the request keeps the agent who opened it as its contact, and there is no customer to name any more.
  it('names nobody when the data of that customer was erased', async () => {
    const erased: OriginTicket = { ...customerTicket('origin'), contact: { contactId: ERASED_PERSON.id, displayName: ERASED_PERSON.displayName, companyId: null } };
    const customerOf = await customersOf(new FakeOriginTickets({ request: erased })).viewerFor(agentOf(TI, IMP), [{ id: 'request', source: 'INTERNAL' }]);
    expect(customerOf('request')).toBeUndefined();
  });

  // ADR-0191 §5: the request is of who opened it, and the customer it is about is somebody whose data are frozen.
  it('names a customer whose data are frozen only to the privacy officer', async () => {
    const frozen: OriginTicket = { ...customerTicket('origin'), frozenAt: new Date('2027-01-09T12:00:00.000Z') };
    const namedTo = async (actor: ActorRef) => (await customersOf(new FakeOriginTickets({ request: frozen })).viewerFor(actor, [{ id: 'request', source: 'INTERNAL' }]))('request');
    expect(await namedTo(agentOf(TI, IMP))).toBeUndefined();
    expect(await namedTo({ ...agentOf(TI, IMP), privacyOfficer: true } as ActorRef)).toMatchObject({ displayName: 'Jane Doe' });
  });

  it('asks nothing for tickets that are not internal requests, and names nobody for them', async () => {
    const reader = new FakeOriginTickets({ mail: customerTicket('origin') });
    const customerOf = await customersOf(reader).viewerFor(agentOf(TI), [{ id: 'mail', source: 'EMAIL' }]);
    expect([customerOf('mail'), reader.asked]).toEqual([undefined, []]);
  });

  it('names nobody when the origin is not found, or when the chain is longer than the limit', async () => {
    const lost = await customersOf(new FakeOriginTickets({})).viewerFor(agentOf(TI), [{ id: 'request', source: 'INTERNAL' }]);
    expect(lost('request')).toBeUndefined();

    const loop = new FakeOriginTickets({ request: requestTicket('request') });
    const customerOf = await customersOf(loop).viewerFor(agentOf(TI), [{ id: 'request', source: 'INTERNAL' }]);
    expect([customerOf('request'), loop.asked.length]).toEqual([undefined, MAX_ORIGIN_STEPS]);
  });
});
