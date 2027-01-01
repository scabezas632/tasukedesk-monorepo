import { timeInStatusReportSettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The least role that read the page «Tiempo en estado» of a product (ADR-0114 decision 12), before report dashboards replaced it (ADR-0192 §8). Nothing sets
 * it any more; its GET is deprecated and still answers what the product stored.
 */
describe('the legacy /v1/products/:productId/time-in-status-report setting', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/time-in-status-report`), who);

  it('has no PUT any more, not even for the PRODUCT_ADMIN', async () => {
    await w.as(w.http.put(`/v1/products/${w.productA}/time-in-status-report`), await world.productAdminOf(w.productA)).send({ minimumRole: 'AGENT' }).expect(404);
  });

  it('still reads what the product stored through its deprecated GET, PRODUCT_ADMIN when it stored none', async () => {
    const minimum = async () => timeInStatusReportSettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body);
    expect(await minimum()).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productA) }, { $set: { timeInStatusReport: { minimumRole: 'SUPERVISOR' } } });
    expect(await minimum()).toEqual({ minimumRole: 'SUPERVISOR' });
  });

  it('tells an agent of another product it may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.get(`/v1/products/${w.productA}/time-in-status-report`).expect(401);
  });
});
