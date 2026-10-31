import { attachmentRetentionPreviewSchema, replyScheduledSchema, signatureAttachmentListSchema, signatureAttachmentSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { FILES } from './support/files.js';
import type { Headers } from './support/ticketing-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';

/**
 * The files of a product's signature through the real app (ADR-0087 §5, assumption A6): its PRODUCT_ADMIN uploads, lists and removes them; every agent of the product
 * reads their bytes; the signature shows them as `![alt](attachment:<id>)` and a reply keeps the resolved markdown, the smart fields escaped. A detached file is
 * purged once the organization's retention, counted from its detachment, runs out (ADR-0072 §7-§10, decision S1). The runner is driven by hand.
 */
describe('products through the app: /v1/products/:productId/reply-settings/signature-attachments', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  const base = (productId: string) => `/v1/products/${productId}/reply-settings/signature-attachments`;
  const upload = (who: Headers, content: Buffer = FILES.png, filename = 'Logo Acme.png', productId = w.productA): request.Test =>
    w.as(w.http.post(base(productId)), who).attach('file', content, { filename, contentType: 'application/octet-stream' });
  const list = (who: Headers) => w.as(w.http.get(base(w.productA)), who);
  const download = (who: Headers, id: string, disposition?: 'inline') => w.as(w.http.get(`${base(w.productA)}/${id}`).query(disposition === undefined ? {} : { disposition }), who);
  const remove = (who: Headers, id: string) => w.as(w.http.delete(`${base(w.productA)}/${id}`), who);
  const configure = (who: Headers, signature: string) =>
    w.as(w.http.put(`/v1/products/${w.productA}/reply-settings`), who).send({ undoWindowSeconds: 30, senderName: 'AGENT_AND_PRODUCT', signature, customerLanguage: 'es', quoteMode: 'NONE' });
  const storedBytes = (fileId: string): Promise<number> => w.count('attachment_contents.files', { _id: toBinary(fileId) });

  beforeEach(async () => {
    await Promise.all(['product_signature_attachments', 'retention_settings', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
  });

  it('keeps a logo of the PRODUCT_ADMIN, lists it, lets the signature show it, and keeps the resolved markdown with a reply', async () => {
    const admin = await world.productAdminOf(w.productA);
    const uploaded = signatureAttachmentSchema.parse((await upload(admin).expect(201)).body);
    expect(uploaded).toMatchObject({ fileName: 'Logo Acme.png', size: FILES.png.length, scanStatus: 'NOT_SCANNED' });
    expect(await storedBytes(uploaded.id)).toBe(1);
    const row = await w.connection.collection('product_signature_attachments').findOne({ _id: toBinary(uploaded.id) });
    expect(row).toMatchObject({ pii: { filename: 'Logo Acme.png' }, type: 'png', detachedAt: null });
    expect(signatureAttachmentListSchema.parse((await list(admin).expect(200)).body).items).toEqual([uploaded]);

    await configure(admin, `![Acme](attachment:${uploaded.id})\n**{{agent.displayName}}** · {{product.name}}`).expect(204);
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: '**Hola**' }).expect(201)).body);
    const message = await w.connection.collection('messages').findOne({ _id: toBinary(reply.id) });
    expect((message?.['pii'] as { signature?: string } | undefined)?.signature).toBe(
      `![Acme](attachment:${uploaded.id})\n**Ada Lovelace** · Product AAA`,
    );

    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.reply-settings-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }, { productId: w.productA }]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('Logo Acme');
  });

  it('serves the bytes to every agent of the product, inline for an image asked for so, with the headers of a ticket file; detached files too', async () => {
    const admin = await world.productAdminOf(w.productA);
    const { id } = signatureAttachmentSchema.parse((await upload(admin).expect(201)).body);
    const inline = await download(w.agent(w.ada), id, 'inline').expect(200);
    expect(inline.headers['content-type']).toBe('image/png');
    expect(inline.headers['content-disposition']).toMatch(/^inline;/);
    expect([inline.headers['x-content-type-options'], inline.headers['content-security-policy'], inline.headers['cache-control']]).toEqual(['nosniff', 'sandbox', 'private, no-store']);
    expect(Buffer.from(inline.body as Buffer).equals(FILES.png)).toBe(true);
    const attached = await download(w.agent(w.sam), id).expect(200);
    expect(attached.headers['content-type']).toBe('application/octet-stream');
    expect(attached.headers['content-disposition']).toMatch(/^attachment;/);

    await remove(admin, id).expect(204);
    expect(signatureAttachmentListSchema.parse((await list(admin).expect(200)).body).items).toEqual([]);
    expect(await storedBytes(id)).toBe(1); // a stored reply may still show it: only detached, no purge yet
    await download(w.agent(w.ada), id, 'inline').expect(200);

    // ADR-0038: a role in THIS product; the platform mark alone reads nothing.
    for (const who of await world.notMembersOfA()) expect(w.problem(await download(who, id).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await download(w.agent(w.ada), '01900000-0000-7000-8000-0000000000f9').expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
    expect(w.problem(await download(w.agent(w.ada), 'not-an-id').expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
  });

  it('takes only raster images a browser draws, at most 1 MiB each and three in all, and nothing without a file', async () => {
    const admin = await world.productAdminOf(w.productA);
    expect(w.problem(await upload(admin, FILES.pdf, 'logo.pdf').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    expect(w.problem(await upload(admin, FILES.svg, 'logo.svg').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    expect(w.problem(await upload(admin, FILES.exe, 'logo.png').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    const big = Buffer.concat([FILES.png, Buffer.alloc(1024 * 1024)]);
    expect(w.problem(await upload(admin, big, 'big.png').expect(413)).code).toBe('ATTACHMENT_TOO_LARGE');
    expect(w.problem(await w.as(w.http.post(base(w.productA)), admin).expect(422)).code).toBe('INVALID_ATTACHMENT');
    for (const [content, name] of [[FILES.png, 'a.png'], [FILES.jpeg, 'b.jpg'], [FILES.gif, 'c.gif']] as const) await upload(admin, content, name).expect(201);
    expect(w.problem(await upload(admin, FILES.webp, 'd.webp').expect(422)).code).toBe('TOO_MANY_ATTACHMENTS');
    expect(await w.count('product_signature_attachments')).toBe(3);
  });

  it('is the PRODUCT_ADMIN\'s to change and list: everybody else gets a 403 and nothing is kept', async () => {
    for (const who of await world.notAdminsOfA()) {
      expect(w.problem(await upload(who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await list(who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    expect(await w.count('product_signature_attachments')).toBe(0);
    await w.http.post(base(w.productA)).attach('file', FILES.png, 'a.png').expect(401);
  });

  it('refuses to detach a file the signature shows (422 ATTACHMENT_IN_USE), and a template that shows a file it does not have', async () => {
    const admin = await world.productAdminOf(w.productA);
    const { id } = signatureAttachmentSchema.parse((await upload(admin).expect(201)).body);
    const refused = await configure(admin, '![Acme](attachment:01900000-0000-7000-8000-0000000000f9)').expect(422);
    expect(w.problem(refused)).toMatchObject({ code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason: 'ATTACHMENT_NOT_LISTED' });
    await configure(admin, `![Acme](attachment:${id})`).expect(204);
    expect(w.problem(await remove(admin, id).expect(422))).toMatchObject({ code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason: 'ATTACHMENT_IN_USE' });
    expect(w.problem(await remove(admin, '01900000-0000-7000-8000-0000000000f9').expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
    await configure(admin, '{{agent.displayName}}').expect(204);
    await remove(admin, id).expect(204);
  });

  it('purges a file detached longer ago than the retention once it is saved: its bytes and name go, it reads as expired (410), the audit says how many', async () => {
    const DAY_MS = 86_400_000;
    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    const admin = await world.productAdminOf(w.productA);
    const detached = signatureAttachmentSchema.parse((await upload(admin).expect(201)).body).id;
    const attached = signatureAttachmentSchema.parse((await upload(admin, FILES.png, 'Otro.png').expect(201)).body).id;
    await configure(admin, `![Acme](attachment:${attached})`).expect(204);
    await remove(admin, detached).expect(204);
    expect(await w.count('scheduled_tasks', { type: 'products.expire-signature-attachments', status: 'PENDING' })).toBe(1); // the detach schedules the purge
    const longAgo = new Date(w.clock.now().getTime() - 8 * DAY_MS);
    await w.connection.collection('product_signature_attachments').updateMany({}, { $set: { uploadedAt: longAgo } });
    await w.connection.collection('product_signature_attachments').updateOne({ _id: toBinary(detached) }, { $set: { detachedAt: longAgo } });

    await runner.runDue(); // nobody saved the retention: it only reports
    await download(w.agent(w.ada), detached).expect(200);
    expect(await storedBytes(detached)).toBe(1);

    // ADR-0072 §10: the count the administrator confirms includes the detached file, from its detachment whatever the start mode (A1); never the attached one.
    const preview = (days: number, startsFrom: string) => w.as(w.http.get('/v1/installation/attachment-retention/preview').query({ days, startsFrom }), w.agent(w.root));
    const due = { count: 1, bytes: FILES.png.length, signatureFiles: { count: 1, bytes: FILES.png.length } };
    expect(attachmentRetentionPreviewSchema.parse((await preview(7, 'UPLOADED').expect(200)).body)).toEqual(due);
    expect((await preview(7, 'TICKET_RESOLVED').expect(200)).body).toEqual(due);
    expect((await preview(9, 'UPLOADED').expect(200)).body).toEqual({ count: 0, bytes: 0, signatureFiles: { count: 0, bytes: 0 } });

    await w.as(w.http.put('/v1/installation/attachment-retention'), w.agent(w.root)).send({ days: 7, startsFrom: 'UPLOADED', confirmedCount: 1 }).expect(200);
    await w.dispatcher.drain(); // the save brings the run forward
    await runner.runDue();
    await w.dispatcher.drain();

    expect(w.problem(await download(w.agent(w.ada), detached).expect(410)).code).toBe('ATTACHMENT_EXPIRED'); // as a ticket's file (ADR-0072 §8)
    expect(w.problem(await download(w.agent(w.ada), detached, 'inline').expect(410)).code).toBe('ATTACHMENT_EXPIRED');
    expect(w.problem(await w.as(w.http.get(`${base(w.productB)}/${detached}`), w.agent(w.bob)).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND'); // asked under another product, by its agent: never said to exist
    expect(w.problem(await download(w.agent(w.ada), '01900000-0000-7000-8000-0000000000f9').expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
    expect(await storedBytes(detached)).toBe(0);
    const row = await w.connection.collection('product_signature_attachments').findOne({ _id: toBinary(detached) });
    expect(row).toMatchObject({ expiryState: 'EXPIRED', detachedAt: longAgo });
    expect([row?.['pii'], row?.['sha256']]).toEqual([undefined, undefined]);
    await download(w.agent(w.ada), attached).expect(200); // the file the signature still has stays, however old
    expect(await storedBytes(attached)).toBe(1);
    const events = await w.connection.collection('outbox').find({ type: 'products.signature-attachments-expired' }).toArray();
    expect(events.map((event): unknown => event.payload)).toEqual([{ productId: w.productA, attachmentIds: [detached], count: 1, bytes: FILES.png.length }]);
    expect(JSON.stringify(events)).not.toContain('Logo Acme');
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.signature-attachments-expired');
    expect(entries.map((e) => [e.actor, e.facts])).toEqual([[{ type: 'SYSTEM', id: 'attachment-retention' }, { productId: w.productA, count: 1 }]]);
  });
});
