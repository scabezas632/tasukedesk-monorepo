import { timeInStatusReportSettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The least role that read the page «Tiempo en estado» of a product (ADR-0114 decision 12), before report dashboards replaced it (ADR-0192 §8). Its PUT is gone
 * (410 with a problem that points at the dashboards); its GET is deprecated and still answers what the product stored.
 */
describe('the legacy /v1/products/:productId/time-in-status-report setting', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/time-in-status-report`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/time-in-status-report`), who).send(body as object);
  const stored = () => w.connection.collection('products').findOne({ _id: toBinary(w.productA) });

  it('answers 410 Gone to its PUT, even from the PRODUCT_ADMIN, pointing at the dashboards, and changes nothing', async () => {
    for (const who of [await world.productAdminOf(w.productA), w.agent(w.ada)]) {
      const problem = w.problem(await configure(who, w.productA, { minimumRole: 'AGENT' }).expect(410));
      expect(problem.code).toBe('TIME_IN_STATUS_REPORT_MOVED_TO_DASHBOARDS');
      expect(problem.detail).toMatch(/report-dashboards/);
    }
    expect((await stored())?.['timeInStatusReport'] ?? null).toBeNull();
  });

  it('still reads what the product stored through its deprecated GET, PRODUCT_ADMIN when it stored none', async () => {
    const minimum = async () => timeInStatusReportSettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body);
    expect(await minimum()).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productA) }, { $set: { timeInStatusReport: { minimumRole: 'SUPERVISOR' } } });
    expect(await minimum()).toEqual({ minimumRole: 'SUPERVISOR' });
  });

  it.each([
    ['a role that does not exist', { minimumRole: 'OWNER' }],
    ['no role', {}],
    ['a field the setting does not have', { minimumRole: 'AGENT', name: 'TI' }],
  ])('parses the PUT body before it answers 410: %s is 422 VALIDATION_FAILED', async (_, body) => {
    expect(w.problem(await configure(await world.productAdminOf(w.productA), w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('tells an agent of another product it may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/time-in-status-report`).send({ minimumRole: 'AGENT' }).expect(401);
  });
});
