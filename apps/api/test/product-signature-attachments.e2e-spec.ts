import { replyScheduledSchema, signatureAttachmentListSchema, signatureAttachmentSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { FILES } from './support/files.js';
import type { Headers } from './support/ticketing-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';

/**
 * The files of a product's signature through the real app (ADR-0087 §5, assumption A6): its PRODUCT_ADMIN uploads, lists and removes them; every agent of the product
 * reads their bytes; the signature shows them as `![alt](attachment:<id>)` and a reply keeps the resolved markdown, the smart fields escaped.
 */
describe('products through the app: /v1/products/:productId/reply-settings/signature-attachments', () => {
  const world = configurationWorld();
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
    await w.connection.collection('product_signature_attachments').deleteMany({});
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
});
