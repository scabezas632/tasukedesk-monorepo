import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import { triageTicketViewSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import type { Headers } from './support/ticketing-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PollMailbox } from '../src/email/application/poll-mailbox.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { DeliverReply } from '../src/ticketing/application/deliver-reply.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import { connectMailbox } from './support/mailbox-connection.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { adminOf } from './support/ticketing-world.js';

const SUPPORT = 'soporte@acme.example.com';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
await google.start();

/** A reply of the panel leaving by the mailbox of the product, and the customer's answer coming back (ADR-0048 §8-9), against the fake of Gmail. */
describe('email through the app: replies', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: 'https://desk.acme.example.com/mailboxes/callback' }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
    scheduler: { enabled: false },
  });
  const { w } = world;
  let support: string;
  let admin: Headers;
  let ticketId: string;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(['support_mailboxes', 'mailbox_connection_attempts', 'mailbox_sync', 'email_conversations', 'email_sent_replies', 'attachments', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.reset();
    admin = await world.productAdminOf(w.productA);
    support = await connectMailbox(w, admin, google, SUPPORT, w.productA);
    google.deliver(SUPPORT, ['From: "Jane Doe" <jane@example.org>', `To: ${SUPPORT}`, 'Cc: bo@example.org', 'Subject: Mi pedido', 'Message-ID: <first@example.org>', 'Authentication-Results: mx.google.com; dkim=pass header.d=example.org', '', 'No llega'].join('\r\n'));
    await poll();
    ticketId = fromBinary((await w.connection.collection('tickets').findOne({}))?._id as never);
  });

  const poll = () => w.app.get(PollMailbox).execute({ tenantId: TEST_TENANT_ID, mailboxId: support });
  const deliver = (messageId: string, attempt = 1) => w.app.get(DeliverReply).execute({ tenantId: TEST_TENANT_ID, messageId, attempt });
  const reply = async (body: string, attachmentIds: string[] = []): Promise<string> => {
    const sent = await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body, ...(attachmentIds.length === 0 ? {} : { attachmentIds }) }).expect(201);
    w.clock.advance({ seconds: 11 }); // past the undo window
    return (sent.body as { id: string }).id;
  };

  it('answers to the mailbox\'s own address by default: no subaddress reaches the customer', async () => {
    expect(await deliver(await reply('Ya salió hoy.'))).toEqual({ kind: 'COMPLETED' });
    const parsed = await PostalMime.parse(google.sent(SUPPORT)[0]?.raw ?? '');
    expect(parsed.replyTo).toEqual([expect.objectContaining({ address: SUPPORT })]);
    expect(google.sent(SUPPORT)[0]?.raw).not.toContain('+AAA-1@');
  });

  it('leaves in the customer\'s Gmail thread with the conversation\'s headers, the subaddressed Reply-To when it is on, and the file, and the customer\'s answer threads back', async () => {
    await w.as(w.http.put(`/v1/mailboxes/${support}`), admin).send({ aliases: [], plusAddressing: true }).expect(204);
    const upload = await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', PNG, { filename: 'captura.png', contentType: 'image/png' }).expect(201);
    const replyId = await reply('Ya salió hoy.', [(upload.body as { id: string }).id]);
    expect(await deliver(replyId)).toEqual({ kind: 'COMPLETED' });

    const [sent] = google.sent(SUPPORT);
    const inbox = google.account(SUPPORT).messages;
    expect(sent?.threadId).toBe([...inbox.values()][0]?.threadId);
    const parsed = await PostalMime.parse(sent?.raw ?? '');
    expect(parsed).toMatchObject({
      from: { address: SUPPORT },
      to: [{ address: 'jane@example.org' }],
      cc: [{ address: 'bo@example.org' }],
      replyTo: [{ address: 'soporte+AAA-1@acme.example.com' }],
      subject: 'Re: Mi pedido',
      inReplyTo: '<first@example.org>',
    });
    expect(parsed.messageId).toMatch(/^<AAA-1\.[0-9a-f]{32}@acme\.example\.com>$/);
    expect(parsed.text).toContain('Ya salió hoy.');
    expect(parsed.text).not.toContain('No llega'); // ADR-0073 §3: a product quotes nothing until its PRODUCT_ADMIN turns the quote on
    expect(parsed.attachments.map((file) => file.filename)).toEqual(['captura.png']);
    const stored = await w.connection.collection('messages').findOne({ 'reply.status': 'SENT' });
    expect(`<${String((stored?.['email'] as { messageId: string }).messageId)}>`).toBe(parsed.messageId);

    google.deliver(SUPPORT, ['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <answer@example.org>', `In-Reply-To: ${parsed.messageId ?? ''}`, 'Authentication-Results: mx.google.com; dkim=pass header.d=example.org', '', 'Llegó, gracias'].join('\r\n'));
    await poll();
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);
    expect(await w.connection.collection('messages').countDocuments({ 'email.messageId': 'answer@example.org' })).toBe(1);
  });

  // ADR-0115 §4: the product is deactivated; the customer's answer to its ticket goes to triage, linked to that ticket, which neither gets it nor changes.
  it('sends the customer\'s answer to a ticket of an inactive product to triage, linked to that ticket, which does not change', async () => {
    const tickets = w.connection.collection('tickets');
    const original = await tickets.findOne({});
    await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), world.owner).expect(204);
    try {
      google.deliver(SUPPORT, ['From: jane@example.org', `To: ${SUPPORT}`, 'Subject: Re: Mi pedido', 'Message-ID: <late@example.org>', 'In-Reply-To: <first@example.org>', 'Authentication-Results: mx.google.com; dkim=pass header.d=example.org', '', 'Sigo esperando'].join('\r\n'));
      await poll();
      const triage = await tickets.findOne({ number: { $regex: '^TRI-' } });
      expect(triage).toMatchObject({ productId: null, state: 'PENDING_TRIAGE', origin: { kind: 'INACTIVE_PRODUCT_REPLY' } });
      expect(fromBinary(triage?.['origin']?.ticketId as never)).toBe(ticketId);
      expect(await tickets.findOne({ _id: original?.['_id'] as never })).toEqual(original);
      expect(await w.connection.collection('messages').countDocuments({ ticketId: original?.['_id'] })).toBe(1);
      // The triage team reads the number of the original; its id only whoever reads that ticket (Ada, of product A's help desk).
      const triageId = fromBinary(triage?._id as never);
      const inTriage = triageTicketViewSchema.parse((await w.as(w.http.get(`/v1/triage/tickets/${triageId}`), w.agent(w.ada)).expect(200)).body);
      expect(inTriage.origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', number: 'AAA-1', ticketId });
      // Classified into product B, it keeps the link: Bob, of B only, reads the number and not the id of a ticket he cannot open.
      await w.as(w.http.post(`/v1/triage/tickets/${triageId}/classification`), w.agent(w.ada)).send({ productId: w.productB }).expect(200);
      const classified = (await w.as(w.http.get(`/v1/tickets/${triageId}`), w.agent(w.bob)).expect(200)).body as { origin: unknown };
      expect(classified.origin).toEqual({ kind: 'INACTIVE_PRODUCT_REPLY', number: 'AAA-1', ticketId: null });
    } finally {
      await w.as(w.http.post(`/v1/products/${w.productA}/reactivate`), world.owner).expect(204);
    }
  });

  it('quotes the customer\'s last message, without its signature, once the PRODUCT_ADMIN turns the quote on (ADR-0073 §3)', async () => {
    const settings = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es' };
    await w.as(w.http.put(`/v1/products/${w.productA}/reply-settings`), admin).send({ ...settings, quoteMode: 'LAST_CUSTOMER_MESSAGE' }).expect(204);
    expect(await deliver(await reply('Ya salió hoy.'))).toEqual({ kind: 'COMPLETED' });
    const parsed = await PostalMime.parse(google.sent(SUPPORT)[0]?.raw ?? '');
    expect(parsed.text).toContain('Ya salió hoy.');
    expect(parsed.text).toContain('Mensaje del ');
    expect(parsed.text).toContain('> No llega');
  });

  // ADR-0087 §7: a reply of the panel is markdown; it leaves as text and HTML, its image and the signature's logo as cid: parts.
  it('sends a markdown reply as text and HTML, with the inline image of the reply and the logo of the signature as cid: parts and the other file attached', async () => {
    await w.connection.collection('product_signature_attachments').deleteMany({});
    const logo = await w.as(w.http.post(`/v1/products/${w.productA}/reply-settings/signature-attachments`), admin).attach('file', FILES.png, { filename: 'Logo Acme.png', contentType: 'application/octet-stream' }).expect(201);
    const logoId = (logo.body as { id: string }).id;
    await w.as(w.http.put(`/v1/products/${w.productA}/reply-settings`), admin).send({ undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: `**{{agent.displayName}}**\n\n![Acme](attachment:${logoId})`, customerLanguage: 'es', quoteMode: 'NONE' }).expect(204);
    const image = await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', PNG, { filename: 'captura.png', contentType: 'image/png' }).expect(201);
    const pdf = await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', FILES.pdf, { filename: 'factura.pdf', contentType: 'application/pdf' }).expect(201);
    const [imageId, pdfId] = [(image.body as { id: string }).id, (pdf.body as { id: string }).id];

    expect(await deliver(await reply(`Ya **salió**:\n\n![captura](attachment:${imageId})\n\nTe dejo la [factura.pdf](attachment:${pdfId}).`, [imageId, pdfId]))).toEqual({ kind: 'COMPLETED' });

    const raw = google.sent(SUPPORT)[0]?.raw ?? '';
    expect([...raw.matchAll(/^Content-Type: ([^;\r\n]+)/gm)].map((match) => match[1])).toEqual(['multipart/mixed', 'multipart/alternative', 'text/plain', 'multipart/related', 'text/html', 'image/png', 'image/png', 'application/pdf']);
    const parsed = await PostalMime.parse(raw);
    expect(parsed.text).toContain('Ya salió:\n\n[imagen: captura]\n\nTe dejo la factura.pdf.\n\n-- \nAda Lovelace\n\n[imagen: Acme]');
    expect(parsed.html).toContain('Ya <strong>salió</strong>:');
    expect(parsed.html).toContain('<strong>Ada Lovelace</strong>');
    expect(parsed.attachments.map((file) => [file.filename, file.disposition, file.related === true])).toEqual([
      ['captura.png', 'inline', true],
      ['Logo Acme.png', 'inline', true],
      ['factura.pdf', 'attachment', false],
    ]);
    for (const file of parsed.attachments.filter((each) => each.related === true)) expect(parsed.html).toContain(`src="cid:${(file.contentId ?? '').replace(/^<|>$/g, '')}"`);
  });

  it('never sends twice: an attempt whose answer was lost is found in the Sent mail by our Message-ID', async () => {
    const replyId = await reply('Una sola vez');
    expect(await deliver(replyId)).toEqual({ kind: 'COMPLETED' });
    await w.connection.collection('messages').updateOne({ 'reply.status': 'SENT' }, { $set: { 'reply.status': 'SENDING' } }); // as if the runner died after sending
    await w.connection.collection('email_sent_replies').deleteMany({}); // and the record of the send was lost too
    expect(await deliver(replyId, 2)).toEqual({ kind: 'COMPLETED' });
    expect(google.sent(SUPPORT)).toHaveLength(1);
  });

  it('fails a SENT reply with BOUNCED when Gmail\'s authenticated report of its To is polled, and opens no ticket (ADR-0061)', async () => {
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productA), teamId: w.helpDeskA, agentId: w.sam })); // Sam supervises the help desk
    await w.as(w.http.put(`/v1/tickets/${ticketId}/assignee`), w.agent(w.sam)).send({ agentId: w.sam }).expect(200);
    const replyId = await reply('Ya salió hoy.');
    expect(await deliver(replyId)).toEqual({ kind: 'COMPLETED' });
    const messageId = (await PostalMime.parse(google.sent(SUPPORT)[0]?.raw ?? '')).messageId ?? '';
    google.deliver(SUPPORT, [
      'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>', `To: ${SUPPORT}`, 'Subject: Delivery Status Notification (Failure)', 'Auto-Submitted: auto-replied', 'Message-ID: <dsn-1@mx.google.com>',
      'Authentication-Results: mx.google.com; dkim=pass header.i=@googlemail.com header.s=20230601', 'Content-Type: multipart/report; boundary="b1"; report-type=delivery-status', '',
      '--b1', 'Content-Type: text/plain', '', 'Address not found', '--b1', 'Content-Type: message/delivery-status', '', 'Reporting-MTA: dns; googlemail.com', '',
      'Final-Recipient: rfc822; jane@example.org', 'Action: failed', 'Status: 5.1.1', '', '--b1', 'Content-Type: text/rfc822-headers', '', `Message-ID: ${messageId}`, 'To: jane@example.org', 'Cc: bo@example.org', '', '--b1--', '',
    ].join('\r\n'));
    await poll();
    const stored = await w.connection.collection('messages').findOne({ 'reply.status': { $exists: true } });
    expect(stored?.['reply']).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' });
    expect(await w.connection.collection('outbox').countDocuments({ type: 'ticketing.reply-bounced' })).toBe(1);
    expect(await w.connection.collection('tickets').countDocuments()).toBe(1);

    await w.dispatcher.drain();
    await w.dispatcher.drain(); // a second pass delivers nothing new: the inboxes already hold the event
    // ADR-0061 §7: the author (Ada) and the assignee (Sam) hear of it, with the code and ids only; never the address (golden rule 7).
    for (const agentId of [w.ada, w.sam]) {
      const bell = await w.as(w.http.get('/v1/me/notifications'), w.agent(agentId)).expect(200);
      expect((bell.body as { items: Array<{ kind: string; bounceCode?: string | null }> }).items.filter((n) => n.kind === 'REPLY_BOUNCED').map((n) => n.bounceCode)).toEqual(['UNKNOWN_RECIPIENT']);
      expect(bell.text).not.toContain('jane@example.org');
    }
    // ADR-0061 §8: the contact's address is flagged, the address kept under `pii` only, and the flag is audited by id and code.
    const contact = await w.connection.collection('contacts').findOne({ 'pii.email': 'jane@example.org' });
    expect(contact?.['bounce']).toMatchObject({ code: 'UNKNOWN_RECIPIENT' });
    expect((contact?.['pii'] as { bouncedEmail?: string }).bouncedEmail).toBe('jane@example.org');
    const flagged = await w.connection.collection('outbox').find({ type: 'contacts.contact-address-bounced' }).toArray();
    expect(flagged.map((event) => (event['payload'] as { reason: string }).reason)).toEqual(['UNKNOWN_RECIPIENT']);
    // The detail shows both to the panel: the reply's code and the contact's flag with its date, never the address.
    const detail = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200);
    const body = detail.body as { contact: { addressBounce?: unknown }; messages: Array<{ id: string; reply: unknown }> };
    expect(body.messages.find((m) => m.id === replyId)?.reply).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT', deliveryDelayedAt: null });
    expect(body.contact.addressBounce).toEqual({ bouncedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as unknown, code: 'UNKNOWN_RECIPIENT' });
    expect(detail.text).not.toContain('jane@example.org');
  });

  it('waits without spending attempts while the mailbox is disconnected, and says the mailbox needs connecting', async () => {
    const replyId = await reply('Cuando vuelva la casilla');
    google.revoke(SUPPORT);
    const waited = await deliver(replyId);
    expect(waited.kind).toBe('DEFERRED');
    const waiting = await w.connection.collection('messages').findOne({ 'reply.status': 'SENDING' });
    expect(waiting?.['reply']).toMatchObject({ status: 'SENDING' });
    expect(((await w.as(w.http.get('/v1/mailboxes'), await world.productAdminOf(w.productA)).expect(200)).body as { items: Array<{ status: string }> }).items[0]?.status).toBe('DISCONNECTED');
    expect(google.sent(SUPPORT)).toHaveLength(0);
  });

  describe('of a READ_ONLY mailbox (decision of 2026-10-12)', () => {
    const setMode = (mode: 'ACTIVE' | 'READ_ONLY') => w.as(w.http.put(`/v1/mailboxes/${support}`), admin).send({ aliases: [], plusAddressing: false, mode }).expect(204);
    const view = async () => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { mailboxReadOnly?: boolean; messages: Array<{ id: string; reply: { status: string; failureReason: string | null } | null }> };

    it('refuses a public reply with 409 MAILBOX_READ_ONLY and sends nothing, while internal notes still work', async () => {
      await setMode('READ_ONLY');
      expect((await view()).mailboxReadOnly).toBe(true);
      const refused = await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Hola' }).expect(409);
      expect(w.problem(refused).code).toBe('MAILBOX_READ_ONLY');
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'Lo vemos en Zendesk' }).expect(201);
      expect(google.sent(SUPPORT)).toEqual([]);
    });

    it('fails a reply that waited when the mailbox became READ_ONLY, and never sends it after switching back; new replies leave again', async () => {
      const waiting = await reply('Ya salió hoy.');
      await setMode('READ_ONLY');
      expect(await deliver(waiting)).toEqual({ kind: 'COMPLETED' });
      expect((await view()).messages.find((message) => message.id === waiting)?.reply).toMatchObject({ status: 'FAILED', failureReason: 'MAILBOX_READ_ONLY' });
      await setMode('ACTIVE');
      expect((await view()).mailboxReadOnly).toBeUndefined();
      expect(await deliver(waiting)).toEqual({ kind: 'COMPLETED' });
      expect(google.sent(SUPPORT)).toEqual([]);
      expect(await deliver(await reply('Ahora sí.'))).toEqual({ kind: 'COMPLETED' });
      expect(google.sent(SUPPORT)).toHaveLength(1);
    });
  });
});
