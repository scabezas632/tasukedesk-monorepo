import { describe, expect, it } from 'vitest';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const customerTargets = {
  URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
  HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
  NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
  LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
};
const levelTargets = {
  URGENT: { takeMinutes: 30, resolveMinutes: 240 },
  HIGH: { takeMinutes: 120, resolveMinutes: 540 },
  NORMAL: { takeMinutes: 240, resolveMinutes: 1080 },
  LOW: { takeMinutes: 540, resolveMinutes: 2160 },
};
/** A first response within an hour for a NORMAL ticket, instead of the eight business hours of «Estándar». */
const PREMIUM = { name: 'Premium', customerTargets: { ...customerTargets, NORMAL: { firstResponseMinutes: 60, resolutionMinutes: 240 } }, defaultLevelTargets: levelTargets, levelTargets: [] };

/**
 * The SLA policy of the company of a ticket through the real app (ADR-0060): the clocks of a ticket start with the policy of the company in its snapshot (§4),
 * and linking the customer to a company from the ticket (ADR-0041) recomputes them with the new policy (§5). The product's calendar is the default one (business
 * hours), so the due instants are compared, not computed here.
 */
describe('tickets through the app: the SLA policy of the company of the ticket', () => {
  const world = configurationWorld();
  const { w } = world;

  const openFor = async (customer: Promise<Headers>): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await customer).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const jane = (): Promise<Headers> => w.customer({ sub: 'jane-1' });
  const john = (): Promise<Headers> => w.customer({ sub: 'john-1', email: 'john.canary@globex.example.com', name: 'John Canary' });
  const firstResponseDueOf = async (ticketId: string): Promise<string> => {
    const view = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { sla?: { firstResponse: { dueAt: string } } };
    return view.sla?.firstResponse.dueAt as string;
  };
  const firstResponseTargetOf = async (ticketId: string): Promise<number> => ((await w.stored(ticketId))?.['sla'] as { firstResponse: { targetMinutes: number } }).firstResponse.targetMinutes;
  const policyOf = async (ticketId: string): Promise<string | null> => {
    const sla = (await w.stored(ticketId))?.['sla'] as { policyId?: never } | undefined;
    return sla?.policyId === undefined || sla.policyId === null ? null : fromBinary(sla.policyId);
  };
  /** A company with the «Premium» policy in product A. */
  const premiumCompany = async (): Promise<{ admin: Headers; acme: string; premium: string }> => {
    const admin = await world.productAdminOf(w.productA);
    const acme = ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name: 'Acme' }).expect(201)).body as { id: string }).id;
    const premium = ((await w.as(w.http.post(`/v1/products/${w.productA}/sla/policies`), admin).send(PREMIUM).expect(201)).body as { id: string }).id;
    await w.as(w.http.put(`/v1/products/${w.productA}/sla/companies/${acme}`), admin).send({ policyId: premium }).expect(204);
    return { admin, acme, premium };
  };

  it('gives a ticket of a premium company a nearer first response than a ticket without company (§3, §4)', async () => {
    const { admin, acme, premium } = await premiumCompany();
    const linkedFrom = await openFor(jane());
    await w.as(w.http.put(`/v1/tickets/${linkedFrom}/customer-company`), admin).send({ companyId: acme }).expect(204);

    const ofAcme = await openFor(jane()); // Jane belongs to Acme now: the snapshot of her new ticket carries it
    const withoutCompany = await openFor(john());
    expect(Date.parse(await firstResponseDueOf(ofAcme))).toBeLessThan(Date.parse(await firstResponseDueOf(withoutCompany)));
    expect([await firstResponseTargetOf(ofAcme), await firstResponseTargetOf(withoutCompany)]).toEqual([60, 480]);
    expect(await policyOf(ofAcme)).toBe(premium);
    expect(await policyOf(withoutCompany)).toBe(w.productA); // «Estándar», the default policy: its id is the product's (ADR-0060 §8.1)
  });

  it('recomputes the clocks of a ticket from their start when its customer is linked to a company from it (§5)', async () => {
    const { admin, acme, premium } = await premiumCompany();
    const ticketId = await openFor(jane());
    const before = Date.parse(await firstResponseDueOf(ticketId));
    w.clock.advance({ minutes: 1 });
    await w.as(w.http.put(`/v1/tickets/${ticketId}/customer-company`), admin).send({ companyId: acme }).expect(204);
    expect(Date.parse(await firstResponseDueOf(ticketId))).toBeLessThan(before);
    expect(await firstResponseTargetOf(ticketId)).toBe(60);
    expect(await policyOf(ticketId)).toBe(premium);
  });

  // ADR-0092 §2, §5: a domain added to a company links its contacts without company, and their tickets without company follow, as the system.
  it('recomputes the clocks of a customer\'s ticket without company when a domain of the customer is added to the company, and tells it in the system\'s name', async () => {
    const { acme, premium } = await premiumCompany();
    const ticketId = await openFor(jane()); // jane.canary@acme.example.com, no company yet
    const others = await openFor(john()); // another domain: never reached
    const before = Date.parse(await firstResponseDueOf(ticketId));
    w.clock.advance({ minutes: 1 });
    await w.as(w.http.post(`/v1/companies/${acme}/domains`), world.owner).send({ domain: 'acme.example.com' }).expect(204);
    expect(await policyOf(ticketId), 'not inside the admin\'s request').toBe(w.productA);

    await w.dispatcher.drain(); // the contact is linked...
    await w.dispatcher.drain(); // ...and its tickets follow

    expect(Date.parse(await firstResponseDueOf(ticketId))).toBeLessThan(before);
    expect(await firstResponseTargetOf(ticketId)).toBe(60);
    expect(await policyOf(ticketId)).toBe(premium);
    expect(fromBinary(((await w.stored(ticketId))?.['contact'] as { companyId: never }).companyId)).toBe(acme);
    expect(await policyOf(others)).toBe(w.productA);
    const history = ((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body as { items: Array<Record<string, unknown>> }).items;
    expect(history.filter((item) => item.type === 'COMPANY_CHANGED')).toEqual([expect.objectContaining({ fromCompanyId: null, toCompanyId: acme, actor: { type: 'SYSTEM', id: null } })]);
  });

  it('names the policy of the clocks in the agent detail only, and marks it deleted once the product deletes it (§8.6, §8.8)', async () => {
    const { admin, acme, premium } = await premiumCompany();
    const ticketId = await openFor(jane());
    await w.as(w.http.put(`/v1/tickets/${ticketId}/customer-company`), admin).send({ companyId: acme }).expect(204);
    const detail = async () => ((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { sla?: Record<string, unknown> }).sla;
    expect(await detail()).toMatchObject({ policyId: premium, policyName: 'Premium', policyDeleted: false });
    const row = ((await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200)).body as { items: Array<{ id: string }> }).items.find((item) => item.id === ticketId);
    expect(JSON.stringify(row)).not.toMatch(/policy/i);
    expect(JSON.stringify((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await jane()).expect(200)).body)).not.toMatch(/policy|Premium/i);

    await w.as(w.http.delete(`/v1/products/${w.productA}/sla/policies/${premium}`), admin).expect(204);
    expect(await detail()).toMatchObject({ policyId: premium, policyName: null, policyDeleted: true }); // «Política eliminada»: the clocks keep its targets
    expect(await firstResponseTargetOf(ticketId)).toBe(60);
  });
});
