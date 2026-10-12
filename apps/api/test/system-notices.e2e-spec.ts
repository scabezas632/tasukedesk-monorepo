import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SendSystemNotice } from '../src/ticketing/application/send-system-notice.js';
import type { SystemNoticeKind } from '../src/ticketing/application/system-notice.policy.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const TEMPLATE = 'Hola, registramos tu mensaje «{{ticket.subject}}» con el número {{ticket.number}}.\n\nEquipo de {{product.name}}';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/**
 * The automatic notices of golden rule 1 through the app, against the fake of Gmail: the acknowledgement of ADR-0050 (TicketOpened from the outbox schedules it,
 * the scheduler task sends it through the system notice port) and the NOT_SUPPORT notice of ADR-0035 §3-4.
 */
describe('email through the app: automatic notices', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
  });
  const { w } = world;
  let admin: Headers;
  let support: string;
  let sequence = 0;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(
      ['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'scheduled_tasks', 'system_notices', 'system_notice_quotas'].map((name) => w.connection.collection(name).deleteMany({})),
    );
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
    await w.as(w.http.put(`/v1/products/${w.productA}/acknowledgement`), admin).send({ enabled: true, template: TEMPLATE }).expect(204);
  });

  const poll = (mailboxId = support) => w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId });
  const mail = (headers: readonly string[], options: { authenticated?: boolean } = {}): string => {
    sequence += 1;
    return [...headers, `Message-ID: <m${String(sequence)}@example.org>`, ...(options.authenticated === false ? [] : ['Authentication-Results: mx.google.com; dkim=pass header.d=example.org']), '', 'Mi tarjeta 4111 no funciona'].join('\r\n');
  };
  /** What the scheduler runner would do: the dispatcher hands TicketOpened to its consumers, then every notice task due runs once. */
  const runNotices = async (): Promise<void> => {
    await w.dispatcher.drain();
    const tasks = await w.connection.collection('scheduled_tasks').find({ type: 'ticketing.send-system-notice', status: 'PENDING' }).toArray();
    for (const task of tasks) {
      const payload = task['payload'] as { ticketId: string; messageId: string; kind: SystemNoticeKind };
      await w.app.get(SendSystemNotice).execute({ tenantId: TEST_TENANT_ID, ...payload, attempt: 1 });
      await w.connection.collection('scheduled_tasks').updateOne({ _id: task._id }, { $set: { status: 'COMPLETED' } });
    }
  };
  const notices = async () => Promise.all(google.sent(SUPPORT).map((sent) => PostalMime.parse(sent.raw)));
  const recordsByReason = async (): Promise<string[]> => (await w.connection.collection('system_notices').find().toArray()).map((doc) => String(doc['reason'] ?? doc['status']));

  it('acknowledges a new e-mail ticket once, in its thread, as an automatic reply with the number and never the message', async () => {
    google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido']));
    await poll();
    await runNotices();
    await runNotices(); // a redelivered event, a task run again

    const sent = await notices();
    expect(sent).toHaveLength(1);
    const ticket = await w.connection.collection('tickets').findOne({});
    expect(sent[0]).toMatchObject({ to: [{ address: 'jane@example.org' }], subject: 'Re: Mi pedido', inReplyTo: `<m${String(sequence)}@example.org>` });
    const productName = String((await w.connection.collection('products').findOne({ prefix: 'AAA' }))?.['name']);
    expect(sent[0]?.text).toBe(`Hola, registramos tu mensaje «Mi pedido» con el número ${String(ticket?.['number'])}.\n\nEquipo de ${productName}`);
    expect(sent[0]?.text).not.toContain('4111');
    expect(sent[0]?.headers.find((header) => header.key === 'auto-submitted')?.value).toBe('auto-replied');
    expect(google.sent(SUPPORT)[0]?.threadId).toBe([...google.account(SUPPORT).messages.values()][0]?.threadId);

    await w.dispatcher.drain();
    const audit = await w.audit.listByAggregate('Ticket', fromBinary(ticket?._id as never));
    expect(audit.filter((entry) => entry.eventType === 'ticketing.acknowledgement-sent')).toHaveLength(1);
  });

  it('does not acknowledge an unauthenticated sender, a noreply address, automatic mail nor the e-mail of a product that has it off', async () => {
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Sin firma'], { authenticated: false }));
    google.deliver(SUPPORT, mail(['From: noreply@example.org', `To: ${SUPPORT}`, 'Subject: Pedido 77']));
    google.deliver(SUPPORT, mail(['From: bo@example.org', `To: ${SUPPORT}`, 'Subject: Fuera de la oficina', 'Auto-Submitted: auto-replied']));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
    expect((await recordsByReason()).sort()).toEqual(['SENDER_NOT_AUTHENTICATED', 'SYSTEM_ADDRESS']); // the automatic mail opened no ticket at all (ADR-0024)

    await w.as(w.http.put(`/v1/products/${w.productA}/acknowledgement`), admin).send({ enabled: false, template: TEMPLATE }).expect(204);
    google.deliver(SUPPORT, mail(['From: cy@example.org', `To: ${SUPPORT}`, 'Subject: Hola']));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
  });

  it('never sends through a READ_ONLY mailbox, and never in triage', async () => {
    await w.as(w.http.put(`/v1/mailboxes/${support}`), admin).send({ aliases: [], plusAddressing: false, mode: 'READ_ONLY' }).expect(204);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Sombra']));
    await poll();
    const contact = await connectMailbox(w, world.owner, google, 'contacto@acme.example.com', null);
    google.deliver('contacto@acme.example.com', mail(['From: jane@example.org', 'To: contacto@acme.example.com', 'Subject: Consulta general']));
    await poll(contact);
    await runNotices();
    expect(google.sent(SUPPORT)).toEqual([]);
    expect(google.sent('contacto@acme.example.com')).toEqual([]);
    expect(await recordsByReason()).toEqual(['MAILBOX_READ_ONLY']);
  });

  it('acknowledges at most three e-mails of one address in 24 hours', async () => {
    for (let i = 0; i < 4; i += 1) google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, `Subject: Pedido ${String(i)}`]));
    await poll();
    await runNotices();
    expect(google.sent(SUPPORT)).toHaveLength(3);
    expect((await recordsByReason()).filter((reason) => reason === 'RATE_LIMITED')).toHaveLength(1);
  });

  it('tells a customer who writes on a ticket discarded as NOT_SUPPORT, once, with the fixed text and nothing of the ticket', async () => {
    await w.as(w.http.put(`/v1/products/${w.productA}/acknowledgement`), admin).send({ enabled: false, template: null }).expect(204);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Quiero comprar']));
    await poll();
    const first = sequence;
    const ticket = await w.connection.collection('tickets').findOne({});
    const ticketId = fromBinary(ticket?._id as never);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'NOT_SUPPORT' }).expect(200);

    for (let i = 0; i < 2; i += 1) google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Quiero comprar', `In-Reply-To: <m${String(first)}@example.org>`]));
    await poll();
    await runNotices();

    const sent = await notices();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ subject: 'Tu mensaje no llegó a soporte', to: [{ address: 'jane@example.org' }], replyTo: [{ address: SUPPORT }] });
    expect(google.sent(SUPPORT)[0]?.raw).not.toMatch(/Quiero comprar|4111|AAA-/);
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);
  });
});
