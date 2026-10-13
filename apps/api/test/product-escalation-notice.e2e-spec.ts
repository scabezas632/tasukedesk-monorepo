import { escalationNoticeSettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../src/shared/kernel/escalation-notice-template.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const TEMPLATE = 'Hola {{contact.firstName}}: revisamos {{ticket.number}} con otro equipo.\n{{product.name}}';

/** The escalation notice through the real app (ADR-0053 §1-3): read by the agents of the product, set by its PRODUCT_ADMIN, audited without the text. */
describe('products through the app: /v1/products/:productId/escalation-notice', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/escalation-notice`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/escalation-notice`), who).send(body as object);

  it('is off until the PRODUCT_ADMIN turns it on, offering the default text in the customer language; then it is what was configured', async () => {
    expect(escalationNoticeSettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toEqual({ enabled: false, template: null, defaultTemplate: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es });

    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, { enabled: true, template: TEMPLATE }).expect(204);

    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual({ enabled: true, template: TEMPLATE, defaultTemplate: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es });
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.escalation-notice-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('revisamos');
  });

  it('is the PRODUCT_ADMIN\'s to change: an AGENT and a SUPERVISOR get a 403 and nothing changes', async () => {
    for (const who of [w.ada, w.sam]) expect(w.problem(await configure(w.agent(who), w.productA, { enabled: true, template: TEMPLATE }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await w.connection.collection('products').findOne({ _id: toBinary(w.productA) })).toMatchObject({ escalationNotice: null });
  });

  it.each([
    ['the team of the escalation as a field', { enabled: false, template: 'Lo revisa {{escalation.team}}' }, 422, 'INVALID_ESCALATION_NOTICE_SETTINGS'],
    ['the subject of the ticket as a field', { enabled: false, template: '{{ticket.subject}}' }, 422, 'INVALID_ESCALATION_NOTICE_SETTINGS'],
    ['turning it on without a template', { enabled: true, template: null }, 422, 'INVALID_ESCALATION_NOTICE_SETTINGS'],
    ['a text over 2,000 characters', { enabled: false, template: 'x'.repeat(2001) }, 422, 'VALIDATION_FAILED'],
    ['a field the setting does not have', { enabled: false, template: null, subject: 'Hola' }, 422, 'VALIDATION_FAILED'],
  ])('refuses %s, never repeating the value', async (_, body, status, code) => {
    const res = await configure(await world.productAdminOf(w.productA), w.productA, body).expect(status);
    expect(w.problem(res).code).toBe(code);
    expect(JSON.stringify(res.body)).not.toContain('escalation.team');
  });

  // The unit of the signature (decision of 2026-10-09): code points of the trimmed NFC text, at the HTTP boundary too.
  it.each([
    ['2,000 characters outside the BMP', '\u{1F600}'.repeat(2000), 204, '\u{1F600}'.repeat(2000)],
    ['2,000 accents typed in two parts, kept composed', 'e\u0301'.repeat(2000), 204, '\u00e9'.repeat(2000)],
    ['2,001 characters outside the BMP', '\u{1F600}'.repeat(2001), 422, null],
    ['2,001 accents typed in two parts', 'e\u0301'.repeat(2001), 422, null],
  ])('measures %s as the domain does', async (_, template, status, kept) => {
    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, { enabled: false, template }).expect(status);
    if (kept !== null) expect(((await read(admin, w.productA).expect(200)).body as { template: string }).template).toBe(kept);
  });

  it('tells an agent of another product that they may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/escalation-notice`).send({ enabled: false, template: null }).expect(401);
  });
});
