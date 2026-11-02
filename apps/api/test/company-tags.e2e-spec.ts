import { companyTagAssignmentListSchema, companyTagsByProductSchema, companyTagsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_TAG_NAME = 'Secret tag name';
const SECRET_COMPANY_NAME = 'Secret company name';

/** The tags of a company, per company and product, through the real app (ADR-0091 §3, §7, §8): the PRODUCT_ADMIN sets them, the members read them, audit keeps ids. */
describe('company tags through the app: /v1/products/:productId/company-tags and /v1/companies/:companyId/tags', () => {
  const world = configurationWorld();
  const { w } = world;

  const set = (who: Headers, companyId: string, tagIds: readonly string[], productId = w.productA) =>
    w.as(w.http.put(`/v1/products/${productId}/company-tags/${companyId}`), who).send({ tagIds });
  const companies = (who: Headers, query = '', productId = w.productA) => w.as(w.http.get(`/v1/products/${productId}/company-tags${query}`), who);
  const ofCompany = (who: Headers, companyId: string) => w.as(w.http.get(`/v1/companies/${companyId}/tags`), who);
  const company = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const tag = async (admin: Headers, name: string): Promise<string> => ((await w.as(w.http.post(`/v1/products/${w.productA}/tags`), admin).send({ name }).expect(201)).body as { id: string }).id;

  it('lets the PRODUCT_ADMIN set the whole set of a company, and every member read it per product and per company', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [churn, migration] = [await tag(admin, 'Riesgo de churn'), await tag(admin, 'En migración')];
    const [acme, globex] = [await company('Acme'), await company('Globex')];
    const res = await set(admin, acme.toUpperCase(), [churn, migration]).expect(200);
    expect(companyTagsSchema.parse(res.body)).toEqual({ tagIds: [churn, migration] });
    expect((await set(admin, acme, [migration]).expect(200)).body).toEqual({ tagIds: [migration] });
    await set(admin, globex, [churn]).expect(200);
    const agent = (await world.agentWith(w.productA, 'AGENT')).headers;
    const page = companyTagAssignmentListSchema.parse((await companies(agent, '?limit=1').expect(200)).body);
    expect(page.items).toHaveLength(1);
    const rest = companyTagAssignmentListSchema.parse((await companies(agent, `?limit=5&cursor=${page.nextCursor ?? ''}`).expect(200)).body);
    expect([...page.items, ...rest.items].sort((a, b) => a.companyName.localeCompare(b.companyName))).toEqual([
      { companyId: acme, companyName: 'Acme', tagIds: [migration] },
      { companyId: globex, companyName: 'Globex', tagIds: [churn] },
    ]);
    expect(companyTagsByProductSchema.parse((await ofCompany(w.agent(w.ada), acme).expect(200)).body)).toEqual({ items: [{ productId: w.productA, productName: 'Product AAA', tagIds: [migration] }] });
    expect((await ofCompany(w.agent(w.bob), acme).expect(200)).body).toEqual({ items: [{ productId: w.productB, productName: 'Product BBB', tagIds: [] }] });
    await set(admin, acme, []).expect(200);
    expect((await ofCompany(w.agent(w.ada), acme).expect(200)).body).toEqual({ items: [{ productId: w.productA, productName: 'Product AAA', tagIds: [] }] });
  });

  it('adds only active tags of the product with 422 COMPANY_TAG_NOT_AVAILABLE, and keeps one archived since it was given', async () => {
    const admin = await world.productAdminOf(w.productA);
    const [churn, migration] = [await tag(admin, 'Churn'), await tag(admin, 'Migración')];
    const [acme, globex] = [await company('Acme'), await company('Globex')];
    await set(admin, acme, [churn]).expect(200);
    await w.as(w.http.post(`/v1/tags/${churn}/archive`), admin).expect(204);
    expect(w.problem(await set(admin, globex, [churn]).expect(422)).code).toBe('COMPANY_TAG_NOT_AVAILABLE');
    expect(w.problem(await set(admin, globex, [UNKNOWN]).expect(422)).code).toBe('COMPANY_TAG_NOT_AVAILABLE');
    expect((await set(admin, acme, [churn, migration]).expect(200)).body).toEqual({ tagIds: [churn, migration] });
  });

  it('refuses a body that is not a set of ids or holds more than 50 with 422 VALIDATION_FAILED', async () => {
    const admin = await world.productAdminOf(w.productA);
    const acme = await company('Acme');
    expect(w.problem(await set(admin, acme, ['churn']).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await set(admin, acme, Array.from({ length: 51 }, () => UNKNOWN)).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await w.as(w.http.put(`/v1/products/${w.productA}/company-tags/${acme}`), admin).send({ tagIds: [], productId: w.productB }).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('refuses the write to an agent, a supervisor and an admin of another product, and the reads to a non-member', async () => {
    const admin = await world.productAdminOf(w.productA);
    const churn = await tag(admin, 'Churn');
    const acme = await company('Acme');
    for (const who of [(await world.agentWith(w.productA, 'AGENT')).headers, (await world.agentWith(w.productA, 'SUPERVISOR')).headers, await world.productAdminOf(w.productB)]) {
      expect(w.problem(await set(who, acme, [churn]).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    await companies(await world.productAdminOf(w.productB)).expect(403);
    expect((await w.connection.collection('company_tags').countDocuments())).toBe(0);
  });

  it('answers 404 for a company or a product that does not exist', async () => {
    const admin = await world.productAdminOf(w.productA);
    expect(w.problem(await set(admin, UNKNOWN, []).expect(404)).code).toBe('COMPANY_NOT_FOUND');
    expect(w.problem(await set(admin, 'acme', []).expect(404)).code).toBe('COMPANY_NOT_FOUND');
    expect(w.problem(await ofCompany(admin, UNKNOWN).expect(404)).code).toBe('COMPANY_NOT_FOUND');
  });

  it('audits the change with the set of tag ids (never a tag or company name), records nothing for the same set, and writes nothing to a ticket history', async () => {
    const admin = await world.productAdminOf(w.productA);
    const churn = await tag(admin, SECRET_TAG_NAME);
    const acme = await company(SECRET_COMPANY_NAME);
    await set(admin, acme, [churn]).expect(200);
    await set(admin, acme, [churn]).expect(200);
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('TagCatalog', w.productA)).filter((e) => e.eventType === 'products.company-tags-changed');
    expect(entries.map((e) => [e.facts, e.actor.type])).toEqual([[{ companyId: acme, productId: w.productA, tagIds: [churn] }, 'AGENT']]); // who added it, and which
    const outbox = await w.connection.collection('outbox').find({ type: 'products.company-tags-changed' }).toArray();
    expect(outbox.map((e) => e.payload as unknown)).toEqual([{ companyId: acme, productId: w.productA, tagIds: [churn] }]);
    expect(await w.connection.collection('ticket_activity').countDocuments({ type: 'products.company-tags-changed' })).toBe(0);
    expect(JSON.stringify([entries, outbox])).not.toContain(SECRET_TAG_NAME);
    expect(JSON.stringify([entries, outbox])).not.toContain(SECRET_COMPANY_NAME);
  });
});
