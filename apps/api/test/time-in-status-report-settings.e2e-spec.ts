import { satisfactionSurveySettingsSchema, timeInStatusReportSettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0114 decision 12 through the real app: the least role that reads the time in status report of a product, read by its agents and set by its PRODUCT_ADMIN,
 * independent of the CSAT report role.
 */
describe('the time in status report setting through the app: /v1/products/:productId/time-in-status-report', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/time-in-status-report`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/time-in-status-report`), who).send(body as object);

  it('is PRODUCT_ADMIN for any agent of the product until its PRODUCT_ADMIN changes it, audited once', async () => {
    expect(timeInStatusReportSettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toEqual({ minimumRole: 'PRODUCT_ADMIN' });

    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, { minimumRole: 'SUPERVISOR' }).expect(204);
    await configure(admin, w.productA, { minimumRole: 'SUPERVISOR' }).expect(204); // the same role writes nothing

    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual({ minimumRole: 'SUPERVISOR' });
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.time-in-status-report-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }]);
  });

  it('is independent of the CSAT report role', async () => {
    const admin = await world.productAdminOf(w.productA);
    const csat = async () => satisfactionSurveySettingsSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/satisfaction-survey`), admin).expect(200)).body).reportMinimumRole;
    const before = await csat();
    await configure(admin, w.productA, { minimumRole: 'AGENT' }).expect(204);
    expect(await csat()).toBe(before);
  });

  it('is the PRODUCT_ADMIN\'s to change: everybody else gets a 403 and nothing changes', async () => {
    for (const who of await world.notAdminsOfA()) expect(w.problem(await configure(who, w.productA, { minimumRole: 'AGENT' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    const stored = await w.connection.collection('products').findOne({ _id: toBinary(w.productA) });
    expect(stored?.['timeInStatusReport'] ?? null).toBeNull();
  });

  it.each([
    ['a role that does not exist', { minimumRole: 'OWNER' }],
    ['no role', {}],
    ['a field the setting does not have', { minimumRole: 'AGENT', name: 'TI' }],
  ])('refuses %s (422 VALIDATION_FAILED)', async (_, body) => {
    expect(w.problem(await configure(await world.productAdminOf(w.productA), w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('tells an agent of another product it may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/time-in-status-report`).send({ minimumRole: 'AGENT' }).expect(401);
  });
});
