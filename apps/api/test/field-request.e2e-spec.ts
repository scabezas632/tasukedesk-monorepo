import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import { automationRuleCreatedSchema, customFieldCreatedSchema, ticketActivityPageSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { SEND_SYSTEM_NOTICE_TASK } from '../src/ticketing/application/system-notice-task.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { FILES } from './support/files.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_EMAIL, SECRET_NAME } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/** ADR-0145 through the real app: an e-mail opens a ticket, a rule asks for its missing fields, and the customer completes them from the link. */
describe('the request of the missing fields by e-mail, through the app (ADR-0145)', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
    apiPublicUrl: 'https://api.desk.example.com',
  });
  const { w } = world;
  let admin: Headers;
  let mailbox: string;

  afterAll(async () => {
    await google.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [
        'support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'scheduled_tasks', 'system_notices', 'system_notice_quotas',
        'field_requests', 'ticket_activity', 'automation_rules', 'automation_rule_orders', 'automation_rule_runs', 'automation_ticket_tallies', 'custom_field_catalogs',
      ].map((name) => w.connection.collection(name).deleteMany({})),
    );
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    mailbox = await connectMailbox(w, admin, google, SUPPORT, w.productA);
  });

  const addField = async (body: object): Promise<void> => {
    customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/custom-fields`), admin).send({ defaultRule: 'REQUIRED', visibleToCustomer: true, ...body }).expect(201)).body);
  };
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const receive = async (id: string, headers: readonly string[], body: string): Promise<void> => {
    google.deliver(
      SUPPORT,
      [
        `From: "${SECRET_NAME}" <${SECRET_EMAIL}>`, `To: ${SUPPORT}`, `Message-ID: <${id}@example.org>`, ...headers,
        'Authentication-Results: mx.google.com; dkim=pass header.d=acme.example.com', 'Content-Type: text/plain; charset=utf-8', '', body,
      ].join('\r\n'),
    );
    await w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId: mailbox });
    await settle();
  };
  const sendDueNotices = async (): Promise<void> => {
    await w.connection.collection('scheduled_tasks').updateMany({ type: SEND_SYSTEM_NOTICE_TASK, status: 'PENDING' }, { $set: { runAt: w.clock.now() } });
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    await settle();
  };

  it('sends the link, shows the empty fields only, saves what the customer completes and corrects, and forgets the link in the answer that quotes it', async () => {
    await addField({ key: 'invoice', label: 'Número de factura', type: 'TEXT' });
    await addField({ key: 'copy', label: 'Copia de la factura', type: 'FILE', maxFiles: 2, accepts: ['IMAGE'] });
    const rule = automationRuleCreatedSchema.parse(
      (
        await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), admin)
          .send({
            name: 'Pedir los datos que faltan', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, stopProcessing: false,
            conditions: { all: [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }], any: [] },
            actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta:\n{{ticket.missingFields}}\n\nComplétalos aquí: {{ticket.missingFieldsLink}}' }],
          })
          .expect(201)
      ).body,
    );
    await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules/${rule.id}/enable`), admin).expect(204);

    await receive('first', ['Subject: Factura'], 'Necesito ayuda con mi factura');
    await sendDueNotices();
    const sent = await Promise.all(google.sent(SUPPORT).map((mail) => PostalMime.parse(mail.raw)));
    const asking = sent.find((mail) => mail.text?.includes('Nos falta:'));
    expect(asking?.text).toContain('- Número de factura');
    expect(asking?.text).not.toContain('Necesito ayuda');
    const link = /https:\/\/api\.desk\.example\.com(\/v1\/public\/field-requests\/[\w.%-]+)/.exec(asking?.text ?? '');
    const path = link?.[1] as string;
    const ticketId = fromBinary((await w.connection.collection('tickets').findOne({ productId: toBinary(w.productA) }))?._id as never);
    expect(await w.connection.collection('field_requests').countDocuments({ ticketId: toBinary(ticketId) })).toBe(1);
    const token = path.slice(path.lastIndexOf('/') + 1);
    expect(token).toMatch(/^[\w-]{22}$/);
    const links = await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('field_request_links').find({}).toArray();
    expect(links).not.toHaveLength(0);
    expect(JSON.stringify(links)).not.toContain(token);

    const page = await w.http.get(path).expect(200);
    expect(page.text).toContain('Número de factura');
    expect(page.text).not.toContain(SECRET_NAME);
    expect(page.text).not.toContain('Necesito ayuda');
    expect(page.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });

    const field = (key: string): string => new RegExp(`name="([^"]*${key})"`).exec(page.text)?.[1] as string;
    const saved = await w.http.post(path).field(field('invoice'), 'F-9876').attach(field('copy'), FILES.png, 'factura.png').expect(303);
    expect(saved.headers['location']).toBe(`./${token}?saved=1`);
    await settle();
    const after = await w.http.get(path).expect(200);
    expect(after.text).not.toContain('F-9876');
    expect(after.text).not.toContain('factura.png');
    expect(after.text).toContain('Solicitud completa');

    // ADR-0163 §8: the page still takes a correction of what came through the same link.
    expect(after.text).toContain('name="r.invoice"');
    await w.http.post(path).field('r.invoice', 'F-5555').expect(303);
    await settle();

    const ticket = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as unknown;
    expect(JSON.stringify(ticket)).toContain('F-5555');
    expect(JSON.stringify(ticket)).not.toContain('F-9876');
    expect(JSON.stringify(ticket)).toContain('factura.png');
    const activity = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items;
    expect(activity.filter((line) => line.type === 'CUSTOM_FIELDS_CHANGED')).toEqual([expect.objectContaining({ origin: 'FIELD_REQUEST' }), expect.objectContaining({ origin: 'FIELD_REQUEST' })]);

    await receive('second', ['Subject: Re: Factura', 'In-Reply-To: <first@example.org>', 'References: <first@example.org>'], `Listo, gracias.\r\n\r\nEl lun, 14 dic 2026, Soporte <${SUPPORT}> escribió:\r\n\r\n> Complétalos aquí: ${link?.[0] as string}`);
    const thread = await w.connection.collection('messages').find({ ticketId: toBinary(ticketId) }).toArray();
    expect(thread.map((message) => (message['pii'] as { body: string }).body)).toContainEqual(expect.stringContaining('Listo, gracias.'));
    expect(JSON.stringify(thread)).not.toContain('field-requests');
  });

  // ADR-0145 §8: «Pedir al cliente», without any rule.
  it('carries the link in the e-mail of a reply that asks for the fields, never in the stored reply, and asks for nothing until it leaves', async () => {
    await addField({ key: 'invoice', label: 'Número de factura', type: 'TEXT' });
    await receive('first', ['Subject: Factura'], 'Necesito ayuda con mi factura');
    const ticketId = fromBinary((await w.connection.collection('tickets').findOne({ productId: toBinary(w.productA) }))?._id as never);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Nos falta el número de factura.', requestMissingFields: true }).expect(201);
    expect(await w.connection.collection('field_requests').countDocuments({})).toBe(0);

    w.clock.advance({ seconds: 11 }); // past the undo window
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    await settle();
    const sent = await Promise.all(google.sent(SUPPORT).map((mail) => PostalMime.parse(mail.raw)));
    const asking = sent.find((mail) => mail.text?.includes('Nos falta el número de factura.'));
    const path = /https:\/\/api\.desk\.example\.com(\/v1\/public\/field-requests\/[\w.%-]+)/.exec(asking?.text ?? '')?.[1] as string;
    expect((await w.http.get(path).expect(200)).text).toContain('Número de factura');
    expect(await w.connection.collection('field_requests').countDocuments({ ticketId: toBinary(ticketId) })).toBe(1);

    const ticket = JSON.stringify((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(ticket).toContain('"requestMissingFields":true');
    expect(ticket).not.toContain('field-requests');
  });

  it('answers the same page to a link that is not one, and saves nothing', async () => {
    const page = await w.http.get('/v1/public/field-requests/not-a-token').expect(200);
    expect(page.text).toContain('Este enlace ya no está disponible');
    expect((await w.http.post('/v1/public/field-requests/not-a-token').field('f.invoice', 'x').expect(200)).text).toContain('Este enlace ya no está disponible');
  });
});
