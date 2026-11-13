import { attachmentSchema, ticketOpenedSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FILES } from './support/files.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const FILE_NAME = 'Captura de Jane Canary.png';
const JOHN = { sub: 'user-8', email: 'john.roe@acme.example.com', name: 'John Roe' };

/** ADR-0111 through the real app: a customer uploads from the widget, then opens a ticket or replies with the files. */
describe('customer attachments through the app (ADR-0111)', () => {
  const w = ticketingWorld();

  const uploadAs = (headers: Record<string, string>, content: Buffer = FILES.png, filename = FILE_NAME) =>
    w.as(w.http.post('/v1/me/attachments'), headers).attach('file', content, { filename, contentType: 'application/octet-stream' });
  const uploaded = async (claims: Record<string, unknown> = {}): Promise<string> => attachmentSchema.parse((await uploadAs(await w.customer(claims)).expect(201)).body).id;
  const open = (body: Record<string, unknown>, headers: Record<string, string>) => w.as(w.http.post('/v1/tickets'), headers).send(body);

  it('stores the upload pending, owned by the contact and the product, with no ticket', async () => {
    const res = await uploadAs(await w.customer()).expect(201);
    expect(attachmentSchema.parse(res.body)).toEqual({ id: expect.any(String), filename: FILE_NAME, contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED', expiredAt: null });
    const row = await w.connection.collection('attachments').findOne({ _id: toBinary((res.body as { id: string }).id) });
    expect(row).toMatchObject({ state: 'PENDING', ticketId: null, messageId: null, uploaderType: 'CONTACT', productId: toBinary(w.productA), pii: { filename: FILE_NAME } });
  });

  it('keeps customer and agent uploads apart: an agent token is refused on /v1/me/attachments, a customer token on the agent route', async () => {
    const { id: ticketId } = ticketOpenedSchema.parse((await open({ body: SECRET_BODY }, await w.customer()).expect(201)).body);
    expect(w.problem(await uploadAs(w.agent(w.ada)).expect(401)).status).toBe(401);
    expect(w.problem(await uploadAs(w.service(w.serviceKeyA)).expect(401)).status).toBe(401);
    expect(w.problem(await w.http.post('/v1/me/attachments').attach('file', FILES.png, 'a.png').expect(401)).status).toBe(401);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), await w.customer()).attach('file', FILES.png, 'a.png').expect(401);
    // An agent may not link a customer's upload to a note either.
    const file = await uploaded();
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'x', attachmentIds: [file] }).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
  });

  it('refuses an executable and a file over the per-file limit, as for an agent', async () => {
    const before = await w.count('attachments');
    expect(w.problem(await uploadAs(await w.customer(), FILES.exe, 'factura.pdf').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    expect(w.problem(await uploadAs(await w.customer(), Buffer.concat([FILES.pdf, Buffer.alloc(10 * 1024 * 1024)]), 'big.pdf').expect(413)).code).toBe('ATTACHMENT_TOO_LARGE');
    expect(await w.count('attachments')).toBe(before); // the collection is not emptied between the tests
  });
});

/** ADR-0111 §3 with small numbers: the rate limit per contact (in Mongo) and the cap of pending uploads. */
describe('customer attachments through the app: the abuse brakes (ADR-0111 §3)', () => {
  const w = ticketingWorld({ customerUploads: { rateLimit: { limit: 3, windowSeconds: 600 }, maxPendingPerContact: 2 } });
  const upload = (headers: Record<string, string>) => w.as(w.http.post('/v1/me/attachments'), headers).attach('file', FILES.png, { filename: 'a.png', contentType: 'image/png' });

  it('refuses a new upload with 422 while the contact has the most pending ones', async () => {
    const claims = { sub: 'user-quota', email: 'quota@acme.example.com' };
    await upload(await w.customer(claims)).expect(201);
    await upload(await w.customer(claims)).expect(201);
    expect(w.problem(await upload(await w.customer(claims)).expect(422)).code).toBe('TOO_MANY_ATTACHMENTS');
    await upload(await w.customer(JOHN)).expect(201); // another contact has a cap of their own
  });

});
