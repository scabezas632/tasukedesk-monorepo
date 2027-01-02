import { attachmentSchema, customerMessageCreatedSchema, customerTicketViewSchema, ticketOpenedSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { ScanStatus } from '../src/ticketing/domain/attachment.js';
import { MalwareScannerUnavailable } from '../src/ticketing/application/ports/malware.scanner.js';
import type { MalwareScanner } from '../src/ticketing/application/ports/malware.scanner.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { FILES } from './support/files.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const FILE_NAME = 'Captura de Jane Canary.png';
const JOHN = { sub: 'user-8', email: 'john.roe@acme.example.com', name: 'John Roe' };

/** Collects a binary answer as a Buffer (supertest only buffers text and JSON by itself). */
const binary = (req: request.Test): request.Test =>
  req.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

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

  it('opens a ticket with the uploads, which the customer then reads and downloads from the thread', async () => {
    const [png, pdf] = [await uploaded(), attachmentSchema.parse((await uploadAs(await w.customer(), FILES.pdf, 'factura.pdf').expect(201)).body).id];
    const { id: ticketId } = ticketOpenedSchema.parse((await open({ body: SECRET_BODY, attachmentIds: [png, pdf] }, await w.customer()).expect(201)).body);
    expect(await w.count('attachments', { _id: { $in: [toBinary(png), toBinary(pdf)] }, state: 'LINKED', ticketId: toBinary(ticketId) })).toBe(2);
    const view = customerTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body);
    expect(view.messages[0]?.attachments?.map((file) => file.id)).toEqual([png, pdf]);
    const download = await binary(w.as(w.http.get(`/v1/tickets/${ticketId}/attachments/${png}`), await w.customer())).expect(200);
    expect(Buffer.from(download.body as Buffer)).toEqual(FILES.png);
  });

  it('accepts a reply with files only, and still refuses a new ticket without text', async () => {
    const { id: ticketId } = ticketOpenedSchema.parse((await open({ body: SECRET_BODY }, await w.customer()).expect(201)).body);
    const file = await uploaded();
    expect(w.problem(await open({ body: '', attachmentIds: [file] }, await w.customer()).expect(422)).code).toBe('VALIDATION_FAILED');
    const created = customerMessageCreatedSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: '', attachmentIds: [file] }).expect(201)).body);
    expect(created.ticketId).toBe(ticketId);
    expect(await w.connection.collection('messages').findOne({ _id: toBinary(created.id) })).toMatchObject({ visibility: 'PUBLIC', attachmentIds: [toBinary(file)] });
    expect(await w.count('attachments', { _id: toBinary(file), state: 'LINKED', messageId: toBinary(created.id), ticketId: toBinary(ticketId) })).toBe(1);
  });

  it('refuses the upload of another contact (409, nothing written) and of another product', async () => {
    const johns = await uploaded(JOHN);
    const tickets = await w.count('tickets');
    expect(w.problem(await open({ body: SECRET_BODY, attachmentIds: [johns] }, await w.customer()).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
    expect(await w.count('tickets')).toBe(tickets); // the ticket was rolled back with the link
    const { id: ticketId } = ticketOpenedSchema.parse((await open({ body: SECRET_BODY }, await w.customer()).expect(201)).body);
    const messages = await w.count('messages', { ticketId: toBinary(ticketId) });
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'mine?', attachmentIds: [johns] }).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
    expect(await w.count('messages', { ticketId: toBinary(ticketId) })).toBe(messages);
    expect(await w.count('attachments', { _id: toBinary(johns), state: 'PENDING' })).toBe(1);
    const ofB = attachmentSchema.parse((await uploadAs(await w.customer({}, w.productB, 'B')).expect(201)).body).id;
    expect(w.problem(await open({ body: SECRET_BODY, attachmentIds: [ofB] }, await w.customer()).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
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

  it('refuses attachments from a service with an API key (403) and opens nothing', async () => {
    const file = await uploaded();
    const tickets = await w.count('tickets');
    const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: 'jane@acme.example.com' }, attachmentIds: [file] }).expect(403);
    expect(w.problem(res).code).toBe('ATTACHMENT_UPLOAD_NOT_ALLOWED');
    expect(await w.count('tickets')).toBe(tickets);
    expect(await w.count('attachments', { _id: toBinary(file), state: 'PENDING' })).toBe(1);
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

  it('answers 429 with Retry-After past the uploads of a contact in the window, even once their files were linked', async () => {
    const claims = { sub: 'user-burst', email: 'burst@acme.example.com' };
    const ids = [];
    for (let i = 0; i < 2; i += 1) ids.push(attachmentSchema.parse((await upload(await w.customer(claims)).expect(201)).body).id);
    await w.as(w.http.post('/v1/tickets'), await w.customer(claims)).send({ body: SECRET_BODY, attachmentIds: ids }).expect(201);
    await upload(await w.customer(claims)).expect(201);
    const refused = await upload(await w.customer(claims)).expect(429);
    expect(w.problem(refused).code).toBe('RATE_LIMITED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    w.clock.advance({ seconds: 601 });
    await upload(await w.customer(claims)).expect(201);
  });
});

/** With a configured antivirus: an infected file is refused with nothing kept (ADR-0111 §3), and one it does not answer about is held until it does (ADR-0194). */
describe('customer attachments through the app: a configured antivirus (ADR-0111 §3, ADR-0194)', () => {
  const scanner = new (class implements MalwareScanner {
    answer: ScanStatus | 'UNAVAILABLE' = ScanStatus.CLEAN;
    scan(): Promise<ScanStatus> {
      return this.answer === 'UNAVAILABLE' ? Promise.reject(new MalwareScannerUnavailable()) : Promise.resolve(this.answer);
    }
  })();
  const w = ticketingWorld({ malwareScanner: scanner, scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  const upload = (headers: Record<string, string>) => w.as(w.http.post('/v1/me/attachments'), headers).attach('file', FILES.png, { filename: 'a.png', contentType: 'image/png' });

  const opened = async (attachmentId: string): Promise<string> =>
    ticketOpenedSchema.parse((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, attachmentIds: [attachmentId] }).expect(201)).body).id;
  const read = async (ticketId: string) => customerTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body).messages[0];
  const download = (headers: Record<string, string>, ticketId: string, id: string): request.Test => w.as(w.http.get(`/v1/tickets/${ticketId}/attachments/${id}`), headers);
  beforeEach(async () => {
    await w.connection.collection('scheduled_tasks').deleteMany({}); // the clock starts over in each test: the task the one before left would be due in the future
  });
  /** The next run of the held files: 15 minutes is the longest it waits. */
  const scanAgain = async (): Promise<void> => {
    w.clock.advance({ minutes: 15 });
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
  };

  it('answers 422 ATTACHMENT_REJECTED for an infected file, and keeps nothing of it', async () => {
    scanner.answer = ScanStatus.INFECTED;
    const before = await w.count('attachments');
    const res = await upload(await w.customer()).expect(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(w.problem(res).code).toBe('ATTACHMENT_REJECTED');
    expect(await w.count('attachments')).toBe(before);
  });

  it('holds a file while the scanner does not answer: the customer sends it, reads that it is being checked, and downloads it once it is clean (ADR-0194)', async () => {
    scanner.answer = 'UNAVAILABLE';
    const held = attachmentSchema.parse((await upload(await w.customer()).expect(201)).body);
    expect(held.scanStatus).toBe('PENDING');
    const ticketId = await opened(held.id);
    expect(await read(ticketId)).toMatchObject({ attachments: [], heldAttachments: [{ id: held.id, filename: 'a.png', contentType: 'image/png', size: FILES.png.length, state: 'CHECKING' }] });
    expect(w.problem(await download(await w.customer(), ticketId, held.id).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
    await scanAgain();
    expect((await read(ticketId))?.heldAttachments).toHaveLength(1); // the scanner is still down
    scanner.answer = ScanStatus.CLEAN;
    await scanAgain();
    const message = await read(ticketId);
    expect(message?.attachments?.map((file) => file.id)).toEqual([held.id]);
    expect(message).not.toHaveProperty('heldAttachments');
    expect(Buffer.from((await binary(download(await w.customer(), ticketId, held.id)).expect(200)).body as Buffer)).toEqual(FILES.png);
  });

  it('never serves a held file the scanner then finds infected, and tells the customer only that it was not accepted (ADR-0194 §4)', async () => {
    scanner.answer = 'UNAVAILABLE';
    const held = attachmentSchema.parse((await upload(await w.customer()).expect(201)).body);
    const ticketId = await opened(held.id);
    scanner.answer = ScanStatus.INFECTED;
    await scanAgain();
    const res = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
    expect(customerTicketViewSchema.parse(res.body).messages[0]).toMatchObject({ attachments: [], heldAttachments: [{ id: held.id, state: 'NOT_ACCEPTED' }] });
    expect(JSON.stringify(res.body)).not.toMatch(/INFECTED/);
    await download(await w.customer(), ticketId, held.id).expect(409);
  });
});
