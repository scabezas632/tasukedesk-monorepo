import { randomBytes } from 'node:crypto';
import type { Connection } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { TransitionTicket } from '../src/ticketing/application/transition-ticket.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { gmailMail } from '../src/email/infrastructure/mime/__tests__/fixtures/synthetic-mail.js';
import type { Headers } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const BILLING = 'facturas@acme.example.com';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/** Mail into tickets through the real app and the fake of Gmail (ADR-0048 §2-7, ADR-0024): no real Google call, the poller run by hand. */
describe('email through the app: inbound mail', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
  });
  const { w } = world;
  let admin: Headers;
  let support: string;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'attachments', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
  });

  const poll = (mailboxId = support) => w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId });
  const mail = (headers: readonly string[], body = 'Sigue sin llegar mi pedido'): string =>
    [...headers, 'Authentication-Results: mx.google.com; dkim=pass header.d=example.org', 'Content-Type: text/plain; charset=utf-8', '', body].join('\r\n');
  const tickets = () => w.connection.collection('tickets').find({}, { sort: { createdAt: 1, _id: 1 } }).toArray();
  const messagesOf = (ticketId: unknown) => w.connection.collection('messages').find({ ticketId }).toArray();

  it('opens a ticket of the product from a new e-mail, with its subject, and labels the e-mail processed', async () => {
    const delivered = google.deliver(SUPPORT, mail(['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Subject: Mi pedido', 'Message-ID: <first@example.org>']));
    expect((await poll()).kind).toBe('NEXT');
    const [ticket] = await tickets();
    expect(ticket).toMatchObject({ source: 'EMAIL', productId: toBinary(w.productA), number: 'AAA-1' });
    expect(ticket?.['pii']).toMatchObject({ subject: 'Mi pedido' });
    const [message] = await messagesOf(ticket?._id);
    expect(message).toMatchObject({ email: { messageId: 'first@example.org', senderAuthenticated: true }, pii: { body: 'Sigue sin llegar mi pedido' } });
    expect(google.labelsOf(SUPPORT, delivered.id)).toContain('Tasuke/Procesado');
    expect((await poll()).kind).toBe('NEXT'); // nothing new: nothing written
    expect(await tickets()).toHaveLength(1);
    const outbox = await w.connection.collection('outbox').find({ type: 'ticketing.ticket-opened' }).toArray();
    expect(JSON.stringify(outbox)).not.toMatch(/jane|pedido/i);
  });

  it('shows the agents the e-mail details: an unverified sender, the original HTML as a derived file, the files it could not keep', async () => {
    const raw = [
      'From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Captura', 'Message-ID: <html@example.org>', 'Content-Type: multipart/mixed; boundary=b', '',
      '--b', 'Content-Type: text/html; charset=utf-8', '', '<p>Mira <b>esto</b></p>',
      '--b', 'Content-Type: application/octet-stream; name=setup.exe', 'Content-Disposition: attachment; filename=setup.exe', 'Content-Transfer-Encoding: base64', '', 'TVqQAAMAAAA=',
      '--b--',
    ].join('\r\n');
    google.deliver(SUPPORT, raw);
    await poll();
    const ticketId = fromBinary((await tickets())[0]?._id as never);
    const view = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { messages: Array<{ body: string; email: unknown; attachments: Array<{ filename: string; derived?: boolean; contentType: string }> }> };
    const [message] = view.messages;
    expect(message?.body).toBe('Mira esto');
    expect(message?.email).toEqual({ senderAuthenticated: false, quoteStart: null, truncated: false, rejectedAttachments: [{ filename: 'setup.exe', size: 8, reason: 'TYPE_NOT_ALLOWED' }], signatureStart: null, inlineImages: [] });
    expect(message?.attachments).toEqual([expect.objectContaining({ filename: 'correo-original.html.txt', derived: true, contentType: 'text/plain; charset=utf-8' })]);
  });

  it('shows the agents where the signature of a Gmail e-mail starts and which attachment its inline logo is (ADR-0073 §1-2)', async () => {
    const raw = new TextDecoder().decode(gmailMail()).replace('To: soporte@help.example', `To: ${SUPPORT}\r\nMessage-ID: <signed@acme.example>`);
    google.deliver(SUPPORT, raw);
    await poll();
    const ticketId = fromBinary((await tickets())[0]?._id as never);
    type View = { messages: Array<{ body: string; email: { signatureStart: number | null; quoteStart: number | null; inlineImages: Array<{ start: number; length: number; attachmentId: string }> }; attachments: Array<{ id: string; filename: string }> }> };
    const view = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as View;
    const [message] = view.messages;
    const body = message?.body ?? '';
    expect(body.slice(message?.email.signatureStart ?? 0)).toMatch(/^-- \nJane Doe/);
    expect(message?.email.signatureStart).toBeLessThan(message?.email.quoteStart ?? 0);
    const logo = message?.attachments.find((file) => file.filename === 'logo.png');
    expect(message?.email.inlineImages).toEqual([{ start: body.indexOf('[image: Logo]'), length: '[image: Logo]'.length, attachmentId: logo?.id }]);
    expect(body).not.toContain('[image: Banner]'); // a remote image of the signature is never downloaded: its marker is removed
  });

  it('records where each link of a Gmail e-mail stands when its text/plain and HTML parts agree, the URL kept in the body (ADR-0108 §4)', async () => {
    const raw = new TextDecoder().decode(gmailMail()).replace('To: soporte@help.example', `To: ${SUPPORT}\r\nMessage-ID: <linked@acme.example>`);
    google.deliver(SUPPORT, raw);
    await poll();
    const ticketId = fromBinary((await tickets())[0]?._id as never);
    type View = { messages: Array<{ body: string; links: Array<{ start: number; length: number; hiddenStart: number; hiddenLength: number; href: string }> }> };
    const view = (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as View;
    const [message] = view.messages;
    const body = message?.body ?? '';
    const start = body.indexOf('Pedro <https://acme.example/pedro>');
    expect(start).toBeGreaterThan(0);
    expect(message?.links).toEqual([{ start, length: 5, hiddenStart: start + 5, hiddenLength: ' <https://acme.example/pedro>'.length, href: 'https://acme.example/pedro' }]);
  });

  it('threads an answer back by In-Reply-To and by the subaddress, and opens a new ticket for an unauthenticated non-participant', async () => {
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Mi pedido', 'Message-ID: <first@example.org>']));
    await poll();
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <second@example.org>', 'In-Reply-To: <first@example.org>'], 'Gracias'));
    google.deliver(SUPPORT, mail(['From: jane@example.org', 'To: soporte+AAA-1@acme.example.com', 'Subject: Otra cosa', 'Message-ID: <third@example.org>'], 'Por subdirección'));
    google.deliver(SUPPORT, ['From: mallory@evil.example.net', `To: soporte+AAA-1@acme.example.com`, 'Subject: Re: Mi pedido', 'Message-ID: <forged@evil.example.net>', 'In-Reply-To: <first@example.org>', '', 'Soy Jane'].join('\r\n'));
    await poll();
    const all = await tickets();
    expect(all.map((ticket) => String(ticket['number']))).toEqual(['AAA-1', 'AAA-2']);
    expect((await messagesOf(all[0]?._id)).map((message) => (message['email'] as { messageId: string }).messageId)).toEqual(['first@example.org', 'second@example.org', 'third@example.org']);
    expect((await messagesOf(all[1]?._id))[0]).toMatchObject({ email: { messageId: 'forged@evil.example.net', senderAuthenticated: false } });
  });

  // ADR-0095 section 7: the old thread of a ticket moved to another product leads to the ticket it became, one hop, for an authenticated sender only.
  it('adds an authenticated answer to the thread of a moved ticket to the ticket it became, and opens a new ticket for an unauthenticated one', async () => {
    await connectMailbox(w, await world.productAdminOf(w.productB), google, BILLING, w.productB);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Mi pedido', 'Message-ID: <first@example.org>']));
    await poll();
    const [origin] = await tickets();
    const fromTicketId = fromBinary(origin?._id as never);
    const moved = (await w.as(w.http.post(`/v1/tickets/${fromTicketId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: 'Wrong product' }).expect(200)).body as { toTicketId: string };
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <late@example.org>', 'In-Reply-To: <first@example.org>'], 'Sigo esperando'));
    google.deliver(SUPPORT, ['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <unverified@example.org>', 'In-Reply-To: <first@example.org>', '', 'Sin firma'].join('\r\n'));
    await poll();
    const late = (await w.connection.collection('messages').find({ 'email.messageId': 'late@example.org' }).toArray()).map((message) => fromBinary(message['ticketId'] as never));
    expect(late).toEqual([moved.toTicketId]);
    expect((await messagesOf(origin?._id)).map((message) => (message['email'] as { messageId?: string } | undefined)?.messageId)).not.toContain('late@example.org');
    const unverified = await w.connection.collection('messages').findOne({ 'email.messageId': 'unverified@example.org' });
    expect([fromTicketId, moved.toTicketId]).not.toContain(fromBinary(unverified?.['ticketId'] as never));
    expect((await tickets()).map((ticket) => String(ticket['number']))).toEqual(['AAA-1', 'BBB-1', 'AAA-2']);
  });

  // ADR-0095 section 7: the thread of a CLOSED ticket leads to the last of its follow-ups; when that one was moved, the e-mail takes the hop too.
  it('adds an authenticated answer to the thread of a CLOSED ticket whose follow-up was moved to the ticket that follow-up became', async () => {
    await connectMailbox(w, await world.productAdminOf(w.productB), google, BILLING, w.productB);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Mi pedido', 'Message-ID: <first@example.org>']));
    await poll();
    const [closed] = await tickets();
    const closedId = fromBinary(closed?._id as never);
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: w.ada, tenantAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], teamIds: await w.teamIdsOf(w.ada) };
    for (const status of [catalog.statuses.find((s) => s.syncRole === 'REOPEN'), catalog.statuses.find((s) => s.category === 'SOLVED'), catalog.statuses.find((s) => s.category === 'CLOSED')]) {
      expectOk(await w.app.get(TransitionTicket).execute({ actor, ticketId: closedId, toStatusId: status?.id as string }));
    }
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <again@example.org>', 'In-Reply-To: <first@example.org>'], 'Volvió a fallar'));
    await poll();
    const followUp = (await tickets()).find((ticket) => String(ticket['number']) === 'AAA-2');
    const followUpId = fromBinary(followUp?._id as never);
    const moved = (await w.as(w.http.post(`/v1/tickets/${followUpId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: 'Wrong product' }).expect(200)).body as { toTicketId: string };
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <late@example.org>', 'In-Reply-To: <first@example.org>'], 'Sigo esperando'));
    await poll();
    const late = (await w.connection.collection('messages').find({ 'email.messageId': 'late@example.org' }).toArray()).map((message) => fromBinary(message['ticketId'] as never));
    expect(late).toEqual([moved.toTicketId]);
    expect((await tickets()).map((ticket) => String(ticket['number']))).toEqual(['AAA-1', 'AAA-2', 'BBB-1']);
  });

  it('threads the answer of a requester who is also an agent back as their customer message, not as a note (ADR-0048, update of 2026-10-19)', async () => {
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.grace) }, { $set: { email: 'grace@example.org' } }); // a specialist: does not see the ticket
    google.deliver(SUPPORT, mail(['From: grace@example.org', `To: ${SUPPORT}`, 'Subject: Mi acceso', 'Message-ID: <first@example.org>']));
    await poll();
    google.deliver(SUPPORT, mail(['From: grace@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi acceso', 'Message-ID: <second@example.org>', 'In-Reply-To: <first@example.org>'], 'Sigue igual'));
    await poll();
    const all = await tickets();
    expect(all.map((ticket) => String(ticket['number']))).toEqual(['AAA-1']);
    expect((await messagesOf(all[0]?._id)).map((message) => [String(message['visibility']), (message['author'] as { type: string }).type])).toEqual([['PUBLIC', 'CONTACT'], ['PUBLIC', 'CONTACT']]);
  });

  it('puts an e-mail to the default mailbox, or to the mailboxes of two products, in the triage queue that every agent with a team works (ADR-0051)', async () => {
    const contact = await connectMailbox(w, world.owner, google, 'contacto@acme.example.com', null);
    await connectMailbox(w, await world.productAdminOf(w.productB), google, BILLING, w.productB);
    google.deliver('contacto@acme.example.com', mail(['From: "Jane Doe" <jane@example.org>', 'To: contacto@acme.example.com', 'Subject: Consulta general', 'Message-ID: <default@example.org>'], 'No sé a quién escribir'));
    google.deliver(SUPPORT, mail(['From: john@example.org', `To: ${SUPPORT}, ${BILLING}`, 'Subject: Factura y pedido', 'Message-ID: <both@example.org>']));
    await poll(contact);
    await poll(support);
    const queue = (await w.as(w.http.get('/v1/triage/tickets'), w.agent(w.ada)).expect(200)).body as { items: Array<{ id: string; number: string; source: string; subject: string | null }> };
    expect(queue.items.map(({ number, source, subject }) => ({ number, source, subject }))).toEqual(
      expect.arrayContaining([
        { number: expect.stringMatching(/^TRI-/) as unknown, source: 'EMAIL', subject: 'Consulta general' },
        { number: expect.stringMatching(/^TRI-/) as unknown, source: 'EMAIL', subject: 'Factura y pedido' },
      ]),
    );
    expect(queue.items).toHaveLength(2);
    const general = queue.items.find((item) => item.subject === 'Consulta general');
    const view = (await w.as(w.http.get(`/v1/triage/tickets/${String(general?.id)}`), w.agent(w.ada)).expect(200)).body as { messages: Array<{ body: string }> };
    expect(view.messages.map((message) => message.body)).toEqual(['No sé a quién escribir']);
  });

  it('opens one ticket for one e-mail that reached two mailboxes (Bcc), whichever is read first', async () => {
    const billing = await connectMailbox(w, await world.productAdminOf(w.productB), google, BILLING, w.productB);
    const raw = mail(['From: jane@example.org', 'To: list@example.org', 'Subject: Hola', 'Message-ID: <bcc@example.org>']);
    google.deliver(SUPPORT, raw);
    google.deliver(BILLING, raw);
    await poll(billing);
    await poll(support);
    const all = await tickets();
    expect(all).toHaveLength(1);
    expect(fromBinary(all[0]?.['productId'] as never)).toBe(w.productB);
  });

  it('ignores spam, automatic replies and our own mail: nothing stored, every one labelled', async () => {
    const spam = google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Message-ID: <spam@example.org>']), { labelIds: ['SPAM'] });
    const away = google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Auto-Submitted: auto-replied', 'Message-ID: <away@example.org>']));
    const loop = google.deliver(SUPPORT, mail([`From: ${BILLING}`, `To: ${SUPPORT}`, 'Message-ID: <loop@example.org>']));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').insertOne({ _id: BILLING as never, tenantId: toBinary(TEST_TENANT_ID), mailboxId: toBinary('00000000-0000-7000-8000-0000000000ee') });
    await poll();
    expect(await tickets()).toHaveLength(0);
    for (const message of [spam, away, loop]) expect(google.labelsOf(SUPPORT, message.id)).toContain('Tasuke/Procesado');
  });

  it('reads a message once a person takes it out of spam', async () => {
    const spam = google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Message-ID: <notspam@example.org>']), { labelIds: ['SPAM'] });
    await poll();
    google.notSpam(SUPPORT, spam.id);
    await poll();
    expect(await tickets()).toHaveLength(1);
  });

  it('disconnects the mailbox when Google revoked the grant, pauses, and resynchronizes 7 days when the history expired', async () => {
    google.expireHistory(SUPPORT);
    google.deliver(SUPPORT, mail(['From: jane@example.org', `To: ${SUPPORT}`, 'Message-ID: <later@example.org>']));
    google.expireHistory(SUPPORT);
    expect((await poll()).kind).toBe('NEXT');
    expect(await tickets()).toHaveLength(1);
    google.revoke(SUPPORT);
    expect((await poll()).kind).toBe('PAUSED');
    const [row] = ((await w.as(w.http.get('/v1/mailboxes'), admin).expect(200)).body as { items: Array<{ status: string; disconnectReason: string; lastSyncAt: string | null }> }).items;
    expect(row).toMatchObject({ status: 'DISCONNECTED', disconnectReason: 'REVOKED' });
    expect(row?.lastSyncAt).not.toBeNull();
  });
});
