import { acknowledgementSettingsSchema, escalationNoticeSettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../src/shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../src/shared/kernel/escalation-notice-template.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { configureLegacyNotice } from './support/legacy-notice-settings.js';

const ACKNOWLEDGEMENT = 'Hola, registramos «{{ticket.subject}}» como {{ticket.number}}.\n{{product.name}}';
const ESCALATION_NOTICE = 'Hola {{contact.firstName}}: revisamos {{ticket.number}} con otro equipo.\n{{product.name}}';

/**
 * The settings the acknowledgement (ADR-0050) and the escalation notice (ADR-0053) had before ADR-0085 §9 made them pre-created automation rules. Their PUT is
 * gone (410 with a problem that points at the rules); their GET is deprecated and still answers what the product stored.
 */
describe.each([
  { path: 'acknowledgement', kind: 'acknowledgement' as const, template: ACKNOWLEDGEMENT, schema: acknowledgementSettingsSchema, defaultTemplate: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES.es, field: 'acknowledgement' },
  { path: 'escalation-notice', kind: 'escalationNotice' as const, template: ESCALATION_NOTICE, schema: escalationNoticeSettingsSchema, defaultTemplate: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es, field: 'escalationNotice' },
])('the legacy /v1/products/:productId/$path setting', ({ path, kind, template, schema, defaultTemplate, field }) => {
  const world = configurationWorld();
  const { w } = world;
  const url = (productId: string) => `/v1/products/${productId}/${path}`;

  it('answers 410 Gone to its PUT, even from the PRODUCT_ADMIN, pointing at the automation rules, and changes nothing', async () => {
    const admin = await world.productAdminOf(w.productA);
    for (const who of [admin, w.agent(w.ada)]) {
      const res = await w.as(w.http.put(url(w.productA)), who).send({ enabled: true, template }).expect(410);
      expect(res.headers['content-type']).toContain('application/problem+json');
      const problem = w.problem(res);
      expect(problem.code).toBe('NOTICE_SETTINGS_MOVED_TO_AUTOMATION_RULES');
      expect(problem.detail).toMatch(/automation rules/);
      expect(JSON.stringify(res.body)).not.toContain('registramos');
    }
    expect(await w.connection.collection('products').findOne({ _id: toBinary(w.productA) })).toMatchObject({ [field]: null });
  });

  it('still reads what the product stored through its deprecated GET', async () => {
    expect(schema.parse((await w.as(w.http.get(url(w.productA)), w.agent(w.ada)).expect(200)).body)).toEqual({ enabled: false, template: null, defaultTemplate });
    await configureLegacyNotice(w.app, kind, w.productA, { enabled: true, template });
    expect((await w.as(w.http.get(url(w.productA)), w.agent(w.ada)).expect(200)).body).toEqual({ enabled: true, template, defaultTemplate });
  });

  it('parses the PUT body before it answers 410: a malformed one is 422, even from the PRODUCT_ADMIN', async () => {
    const admin = await world.productAdminOf(w.productA);
    for (const body of [{ enabled: 'yes', template: null }, { enabled: false, template: null, subject: 'Hola' }]) {
      const res = await w.as(w.http.put(url(w.productA)), admin).send(body).expect(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe('VALIDATION_FAILED');
    }
  });

  it('keeps its doors: no credentials or a customer token is 401, and an agent of another product may not read it', async () => {
    await w.http.put(url(w.productA)).send({ enabled: false, template: null }).expect(401);
    await w.http.get(url(w.productA)).expect(401);
    const customer = await w.customer();
    await w.as(w.http.get(url(w.productA)), customer).expect(401);
    await w.as(w.http.put(url(w.productA)), customer).send({ enabled: false, template: null }).expect(401);
    expect(w.problem(await w.as(w.http.get(url(w.productA)), w.agent(w.bob)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });
});
