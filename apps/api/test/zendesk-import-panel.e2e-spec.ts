import { randomBytes } from 'node:crypto';
import { problemDetailsSchema, zendeskImportSetupSchema, zendeskImportSetupStatusSchema, zendeskMappingSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { ZendeskImportModule } from '../src/ticketing/infrastructure/import/zendesk-import.module.js';
import { BRAND_ID, FakeZendesk, at, json } from '../src/ticketing/infrastructure/import/zendesk/__tests__/fake-zendesk.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';

const SUPPORT = 'soporte@acme.example.com';
const TOKEN = 'zd-panel-secret-token';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * The Zendesk import from the panel through the real application (ADR-0079): the organization administrator connects Zendesk (a fake), saves the mapping
 * checked against Tasuke, moves it to and from the command's file, and runs the import in the background.
 */
describe('the Zendesk import from the panel: /v1/imports/zendesk', () => {
  let zendesk = new FakeZendesk();
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    imports: [ZendeskImportModule],
    zendeskFetch: (input, init) => zendesk.fetch(input, init),
  });
  const { w } = world;
  const mapping = () => ({ brands: { [String(BRAND_ID)]: { productId: w.productA, mailboxAddress: SUPPORT } }, groups: { '3701': w.helpDeskA } });

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    const names = ['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'attachments', 'scheduled_tasks', 'ticket_activity'];
    await Promise.all([...names, 'zendesk_import_runs', 'zendesk_import_items', 'zendesk_import_connections', 'zendesk_import_setups'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    zendesk = new FakeZendesk();
    zendesk.on(at('/api/v2/users/me.json'), json({ user: { id: 1, role: 'admin' } }));
    await connectMailbox(w, await world.productAdminOf(w.productA), google, SUPPORT, w.productA);
    await w.as(w.http.put('/v1/imports/zendesk/connection'), world.owner).send({ subdomain: 'acme', email: 'admin@acme.example', apiToken: TOKEN }).expect(200);
  });

  describe('the setup (ADR-0079 §3)', () => {
    it('saves a mapping Tasuke accepts, reads it back, exports it as the command\'s file and imports that file again', async () => {
      expect(zendeskImportSetupStatusSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup'), world.owner).expect(200)).body)).toEqual({ setup: null });

      const saved = zendeskImportSetupSchema.parse((await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: mapping() }).expect(200)).body);
      expect(saved).toMatchObject({ mapping: { ...mapping(), customStatuses: {}, priorities: {} }, finishedAt: null, complete: true });

      const exported = await w.as(w.http.get('/v1/imports/zendesk/setup/export'), world.owner).expect(200);
      expect(exported.headers['content-disposition']).toBe('attachment; filename="zendesk-mapping.json"');
      expect(exported.headers['cache-control']).toBe('no-store');
      expect(zendeskMappingSchema.parse(exported.body)).toEqual(mapping());

      const imported = zendeskImportSetupSchema.parse((await w.as(w.http.post('/v1/imports/zendesk/setup/import'), world.owner).send({ brands: mapping().brands }).expect(200)).body);
      expect(imported.mapping.groups).toEqual({});
      const events = await w.connection.collection('outbox').find({ type: 'ticketing.zendesk-import-setup-changed' }).sort({ occurredAt: 1 }).toArray();
      expect(events.map((event) => (event['payload'] as { source: string }).source)).toEqual(['EDITOR', 'FILE']);
      expect(JSON.stringify(events)).not.toContain(SUPPORT);
    });

    it('refuses a mailbox that is not connected to the product with the section and a reason, and a file in another format', async () => {
      const refused = await w.as(w.http.put('/v1/imports/zendesk/setup'), world.owner).send({ mapping: { brands: { '1': { productId: w.productA, mailboxAddress: 'other@acme.example.com' } } } }).expect(422);
      expect(problemDetailsSchema.parse(refused.body)).toMatchObject({ code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'MAILBOX_NOT_CONNECTED' });
      expect(JSON.stringify(refused.body)).not.toContain('other@acme.example.com');

      const malformed = await w.as(w.http.post('/v1/imports/zendesk/setup/import'), world.owner).send({ brand: {} }).expect(422);
      expect(problemDetailsSchema.parse(malformed.body).code).toBe('VALIDATION_FAILED');
      expect(problemDetailsSchema.parse((await w.as(w.http.get('/v1/imports/zendesk/setup/export'), world.owner).expect(409)).body).code).toBe('ZENDESK_IMPORT_SETUP_INCOMPLETE');
    });

    it.each([
      ['get', '/v1/imports/zendesk/setup'],
      ['put', '/v1/imports/zendesk/setup'],
      ['post', '/v1/imports/zendesk/setup/import'],
      ['get', '/v1/imports/zendesk/setup/export'],
    ] as const)('answers 403 to a product administrator: %s %s', async (method, path) => {
      const body = method === 'put' ? { mapping: mapping() } : mapping();
      const res = await w.as(w.http[method](path), await world.productAdminOf(w.productA)).send(method === 'get' ? undefined : body).expect(403);
      expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    });
  });
});
