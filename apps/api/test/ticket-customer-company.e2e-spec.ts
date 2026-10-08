import { describe, expect, it, vi } from 'vitest';
import type { TicketRepository } from '../src/ticketing/domain/ticket.repository.js';
import { TICKET_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { ConcurrencyError } from '../src/shared/kernel/domain-error.js';
import { Err } from '../src/shared/kernel/result.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * Linking the customer of a ticket to a company from the ticket, through the real app (ADR-0041, which amends ADR-0034 for the company field): the PRODUCT_ADMIN of the product links the
 * customer, the snapshot of this ticket follows, and with `includeOtherOpenTickets` so does that of the customer's other open tickets in the product. A solved, closed or discarded ticket
 * is never rewritten. The customer's address and name are personal data: no event, audit entry or answer of these routes carries them.
 */
describe('tickets through the app: linking the customer to a company from a ticket', () => {
  const world = configurationWorld();
  const { w } = world;

  const openFor = async (customer: Promise<Headers>): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), await customer).send({ body: SECRET_BODY }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const jane = (): Promise<Headers> => w.customer({ sub: 'jane-1' });
  const john = (): Promise<Headers> => w.customer({ sub: 'john-1', email: 'john.canary@acme.example.com', name: 'John Canary' });
  const setCategory = (ticketId: string, statusCategory: string) => w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusCategory } });
  const companyOf = async (ticketId: string): Promise<string | null> => {
    const doc = await w.stored(ticketId);
    const id = (doc?.['contact'] as { companyId?: never } | undefined)?.companyId;
    return id === null || id === undefined ? null : fromBinary(id);
  };
  const company = async (name = 'Acme'): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const link = (who: Headers, ticketId: string, body: unknown) => w.as(w.http.put(`/v1/tickets/${ticketId}/customer-company`), who).send(body as object);
  const openCount = (who: Headers, ticketId: string) => w.as(w.http.get(`/v1/tickets/${ticketId}/customer-open-tickets`), who);

  it('links the customer: 204, the contact is linked, the snapshot of this ticket follows and the other tickets stay as they were', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [here, other] = [await openFor(jane()), await openFor(jane())];
    const acme = await company();
    const res = await link(admin, here, { companyId: acme }).expect(204);
    expect(res.text).toBe('');
    expect(await companyOf(here)).toBe(acme);
    expect(await companyOf(other)).toBeNull();
    const contact = await w.connection.collection('contacts').findOne({ _id: (await w.stored(here))?.['contactId'] as never });
    expect(fromBinary(contact?.['companyId'] as never)).toBe(acme);
  });

  it('shows the count of the other open tickets, and asks nothing when there are none', async () => {
    const admin = await world.productAdminOf(w.productA);
    const only = await openFor(jane());
    expect((await openCount(admin, only).expect(200)).body).toEqual({ count: 0 });
    const [second, third, solved, closed, discarded] = [await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(jane())];
    await setCategory(solved, 'SOLVED');
    await setCategory(closed, 'CLOSED');
    await w.as(w.http.post(`/v1/tickets/${discarded}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await openFor(john());
    await w.as(w.http.post('/v1/tickets'), await w.customer({ sub: 'jane-1' }, w.productB, 'B')).send({ body: SECRET_BODY }).expect(201);
    const res = await openCount(admin, second).expect(200);
    expect(res.body).toEqual({ count: 2 }); // the first and the third: not itself, not solved, closed or discarded, not John, not product B
    expect(JSON.stringify(res.body)).not.toContain(third);
  });

  it('updates the other open tickets of the customer too when asked, and never a solved, closed or discarded one, another customer or another product', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [here, open1, open2, solved, closed, discarded, johns] = [await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(jane()), await openFor(john())];
    await setCategory(solved, 'SOLVED');
    await setCategory(closed, 'CLOSED');
    await w.as(w.http.post(`/v1/tickets/${discarded}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    const inB = ((await w.as(w.http.post('/v1/tickets'), await w.customer({ sub: 'jane-1' }, w.productB, 'B')).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const acme = await company();
    await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(204);
    for (const id of [here, open1, open2]) expect(await companyOf(id), id).toBe(acme);
    for (const id of [solved, closed, discarded, johns, inB]) expect(await companyOf(id), id).toBeNull();
  });

  it('unlinks with null from this ticket only, and keeps the company of the others', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [here, other] = [await openFor(jane()), await openFor(jane())];
    const acme = await company();
    await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(204);
    await link(admin, here, { companyId: null }).expect(204);
    expect(await companyOf(here)).toBeNull();
    expect(await companyOf(other)).toBe(acme);
    const contact = await w.connection.collection('contacts').findOne({ _id: (await w.stored(here))?.['contactId'] as never });
    expect(contact?.['companyId']).toBeNull();
  });

  it('records ticket-company-changed per rewritten ticket and the audit trail keeps ids only, never the name or the address of the customer', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [here, other] = [await openFor(jane()), await openFor(jane())];
    const acme = await company('Acme Canary Corp');
    await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(204);
    await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(204); // nothing left to change
    await w.dispatcher.drain();
    for (const id of [here, other]) {
      const trail = (await w.audit.listByAggregate('Ticket', id)).filter((e) => e.eventType === 'ticketing.ticket-company-changed');
      expect(trail.map((e) => e.facts)).toEqual([{ ticketId: id, productId: w.productA, from: null, to: acme }]);
    }
    const everything = JSON.stringify([await w.connection.collection('outbox').find({}).toArray(), await w.connection.collection('audit_entries').find({}).toArray()]);
    for (const secret of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME, 'Acme Canary Corp']) expect(everything, secret).not.toContain(secret);
  });

  // ADR-0041: the link of the contact and the snapshots of the tickets are ONE transaction. The contact is linked first (through the port of the contacts context, which writes in the same
  // unit of work), so a ticket that cannot be saved afterwards has to take the link with it. Real store, real transaction: nothing here is a fake.
  describe('when a ticket cannot be saved after the contact was linked', () => {
    const stored = async (ticketId: string) => {
      const doc = await w.stored(ticketId);
      const contact = await w.connection.collection('contacts').findOne({ _id: doc?.['contactId'] as never });
      return { ticketCompany: await companyOf(ticketId), contactCompany: contact?.['companyId'] === null || contact?.['companyId'] === undefined ? null : fromBinary(contact['companyId'] as never) };
    };
    const outboxOf = (types: string[]) => w.connection.collection('outbox').countDocuments({ type: { $in: types } });

    it.each([
      ['answers a conflict', 409, (id: string) => Promise.resolve(Err(new ConcurrencyError('Ticket', id)))],
      ['throws', 500, (): Promise<never> => Promise.reject(new Error('the store went away'))],
    ])('undoes the link of the contact, the snapshot already written and the events when the third save %s', async (_, status, failure) => {
      const admin = await world.productAdminOf(w.productA);
      const [here, o1, o2] = [await openFor(jane()), await openFor(jane()), await openFor(jane())];
      const acme = await company();
      const events = ['contacts.contact-company-changed', 'ticketing.ticket-company-changed'];
      const before = await outboxOf(events);
      const repository = w.app.get<TicketRepository>(TICKET_REPOSITORY);
      const real = repository.save.bind(repository);
      let saves = 0;
      const spy = vi.spyOn(repository, 'save').mockImplementation((ticket) => ((saves += 1) === 3 ? (failure(ticket.id)) : real(ticket)));
      try {
        await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(status);
      } finally {
        spy.mockRestore();
      }
      expect(saves).toBe(3); // the contact was linked, this ticket and one more were saved: the third is the one that failed
      for (const id of [here, o1, o2]) expect(await stored(id), id).toEqual({ ticketCompany: null, contactCompany: null });
      expect(await outboxOf(events)).toBe(before);
      // and the same request goes through once the store works again
      await link(admin, here, { companyId: acme, includeOtherOpenTickets: true }).expect(204);
      for (const id of [here, o1, o2]) expect(await stored(id), id).toEqual({ ticketCompany: acme, contactCompany: acme });
    });
  });

  it('answers 404 COMPANY_NOT_FOUND for a company that does not exist and changes nothing at all', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [here, other] = [await openFor(jane()), await openFor(jane())];
    expect(w.problem(await link(admin, here, { companyId: UNKNOWN, includeOtherOpenTickets: true }).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
    expect([await companyOf(here), await companyOf(other)]).toEqual([null, null]);
  });

  it.each([
    ['no company', {}],
    ['a company that is not an id', { companyId: 'acme' }],
    ['a contact in the body', { companyId: null, contactId: UNKNOWN }],
    ['an include flag that is not a boolean', { companyId: null, includeOtherOpenTickets: 'yes' }],
  ])('refuses %s as a body (422 VALIDATION_FAILED)', async (_, body) => {
    const admin = await world.productAdminOf(w.productA);
    const here = await openFor(jane());
    expect(w.problem(await link(admin, here, body).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('refuses to unlink and update the other tickets in one request (422 INVALID_TICKET_DATA naming the field)', async () => {
    const admin = await world.productAdminOf(w.productA);
    const here = await openFor(jane());
    const res = await link(admin, here, { companyId: null, includeOtherOpenTickets: true }).expect(422);
    expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_DATA' });
    expect(res.text).toContain('includeOtherOpenTickets');
  });

  it('refuses everybody who is not the PRODUCT_ADMIN of the product but sees the ticket (403), for the link and for the count', async () => {
    const here = await openFor(jane());
    const acme = await company();
    for (const who of [w.agent(w.ada), w.agent(w.sam)]) {
      expect(w.problem(await link(who, here, { companyId: acme }).expect(403)).code).toBe('CUSTOMER_COMPANY_LINK_NOT_ALLOWED');
      expect(w.problem(await openCount(who, here).expect(403)).code).toBe('CUSTOMER_COMPANY_LINK_NOT_ALLOWED');
    }
    expect(await companyOf(here)).toBeNull();
  });

  it('answers 404 to whoever does not see the ticket (another product\'s admin, the platform admin without a membership, an id that is not one)', async () => {
    const here = await openFor(jane());
    const acme = await company();
    const adminB = await world.productAdminOf(w.productB);
    for (const who of [adminB, world.owner, w.agent(w.bob)]) {
      expect(w.problem(await link(who, here, { companyId: acme }).expect(404)).code).toBe('TICKET_NOT_FOUND');
      await openCount(who, here).expect(404);
    }
    await link(await world.productAdminOf(w.productA), 'IBU-1', { companyId: acme }).expect(404);
    expect(await companyOf(here)).toBeNull();
  });

  it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
    const here = await openFor(jane());
    const acme = await company();
    await link(await jane(), here, { companyId: acme }).expect(401);
    await link(w.service(w.serviceKeyA), here, { companyId: acme }).expect(401);
    await w.http.put(`/v1/tickets/${here}/customer-company`).send({ companyId: acme }).expect(401);
    await w.as(w.http.get(`/v1/tickets/${here}/customer-open-tickets`), await jane()).expect(401);
  });
});
