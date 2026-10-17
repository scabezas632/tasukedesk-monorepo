import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY, SECRET_EMAIL, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

interface Row {
  id: string;
  number: string;
  contact: { contactId: string; displayName: string; companyId: string | null };
}
interface Page {
  items: Row[];
  nextCursor: string | null;
}

/**
 * The history of a customer and of a company through the real app (ADR-0032, updated): `GET /v1/tickets?contactId=` and `?companyId=`, the same list as always with one more filter each.
 * The visibility is the list's: an agent never reads, through a company, a ticket of a team that is not theirs. The company is the one in the snapshot of each ticket, which a link made
 * from a ticket updates (ADR-0041). Nobody's address travels.
 */
describe('tickets through the app: the history of a customer and of a company', () => {
  const world = configurationWorld();
  const { w } = world;

  const openFor = async (customer: Promise<Headers>): Promise<string> => {
    const res = await w.as(w.http.post('/v1/tickets'), await customer).send({ body: SECRET_BODY }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  const jane = (): Promise<Headers> => w.customer({ sub: 'jane-1' });
  const john = (): Promise<Headers> => w.customer({ sub: 'john-1', email: 'john.canary@acme.example.com', name: 'John Canary' });
  const company = async (name = 'Acme'): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const link = (who: Headers, ticketId: string, companyId: string) => w.as(w.http.put(`/v1/tickets/${ticketId}/customer-company`), who).send({ companyId, includeOtherOpenTickets: true });
  const list = (who: Headers, query: string) => w.as(w.http.get(`/v1/tickets${query}`), who);
  const page = async (who: Headers, query: string): Promise<Page> => (await list(who, query).expect(200)).body as Page;
  const idsOf = (p: Page): string[] => p.items.map((row) => row.id);
  const contactOf = async (ticketId: string): Promise<string> => ((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.sam)).expect(200)).body as { contact: { contactId: string } }).contact.contactId;

  it('lists the tickets of one customer, newest first, and nobody else\'s', async () => {
    const [first, second] = [await openFor(jane()), await openFor(jane())];
    await openFor(john());
    const contactId = await contactOf(first);
    expect(idsOf(await page(w.agent(w.sam), `?contactId=${contactId}`))).toEqual([second, first]);
    expect(idsOf(await page(w.agent(w.sam), `?contactId=${contactId.toUpperCase()}&sort=oldest`))).toEqual([first, second]); // any spelling of the id
  });

  it('lists the tickets whose snapshot carries the company, as the link from a ticket leaves them', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [j1, j2, jo] = [await openFor(jane()), await openFor(jane()), await openFor(john())];
    const solo = await openFor(john());
    const acme = await company();
    expect(idsOf(await page(w.agent(w.sam), `?companyId=${acme}`))).toEqual([]);
    await link(admin, j1, acme).expect(204); // Jane's two open tickets
    await link(admin, jo, acme).expect(204); // John's two open tickets
    expect(new Set(idsOf(await page(w.agent(w.sam), `?companyId=${acme}`)))).toEqual(new Set([j1, j2, jo, solo]));
    expect(idsOf(await page(w.agent(w.sam), `?companyId=${acme.toUpperCase()}&contactId=${await contactOf(j1)}`))).toEqual([j2, j1]);
  });

  it('pages the history with a cursor, in order and without repeating, and refuses the cursor of another sort', async () => {
    const admin = await world.productAdminOf(w.productA);
    const all: string[] = [];
    for (let i = 0; i < 5; i += 1) all.push(await openFor(jane()));
    const acme = await company();
    await link(admin, all[0] as string, acme).expect(204);
    const first = await page(w.agent(w.sam), `?companyId=${acme}&limit=2`);
    expect(idsOf(first)).toEqual([all[4], all[3]]);
    const second = await page(w.agent(w.sam), `?companyId=${acme}&limit=2&cursor=${first.nextCursor}`);
    expect(idsOf(second)).toEqual([all[2], all[1]]);
    const third = await page(w.agent(w.sam), `?companyId=${acme}&limit=2&cursor=${second.nextCursor}`);
    expect(idsOf(third)).toEqual([all[0]]);
    expect(third.nextCursor).toBeNull();
    expect(w.problem(await list(w.agent(w.sam), `?companyId=${acme}&sort=oldest&cursor=${first.nextCursor}`).expect(422)).code).toBe('INVALID_TICKET_QUERY');
  });

  it('keeps the visibility of the list: through a company or a customer an agent reads only the tickets of their own products (ADR-0063)', async () => {
    const admin = await world.productAdminOf(w.productA);
    const mine = await openFor(jane());
    const acme = await company();
    await link(admin, mine, acme).expect(204);
    const contactId = await contactOf(mine);
    for (const query of [`?companyId=${acme}`, `?contactId=${contactId}`]) {
      expect(idsOf(await page(w.agent(w.ada), query))).toEqual([mine]); // Ada is in the help desk, the owner team
      expect(idsOf(await page(w.agent(w.grace), query))).toEqual([mine]); // another team of the product: they read every ticket of it
      expect(idsOf(await page(w.agent(w.bob), query))).toEqual([]); // an agent of another product
    }
  });

  it('never carries the address of the customer, only their name and company id as the list always did', async () => {
    const mine = await openFor(jane());
    const res = await list(w.agent(w.sam), `?contactId=${await contactOf(mine)}`).expect(200);
    expect(res.text).not.toContain(SECRET_EMAIL);
    expect((res.body as Page).items[0]?.contact).toEqual({ contactId: await contactOf(mine), displayName: expect.any(String) as string, companyId: null });
  });

  it.each([['companyId=acme'], ['contactId=jane@acme.example.com'], ['companyId='], ['contactId=1']])('refuses %s with a 422, never repeating it', async (query) => {
    const res = await list(w.agent(w.sam), `?${query}`).expect(422);
    expect(w.problem(res).code).toBe('VALIDATION_FAILED');
    expect(res.text).not.toContain('jane@acme');
  });

  it('answers an empty page for a company or a customer that does not exist', async () => {
    expect(await page(w.agent(w.sam), `?companyId=${UNKNOWN}`)).toEqual({ items: [], nextCursor: null });
    expect(await page(w.agent(w.sam), `?contactId=${UNKNOWN}`)).toEqual({ items: [], nextCursor: null });
  });
});
