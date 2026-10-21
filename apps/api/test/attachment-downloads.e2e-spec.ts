import { attachmentSchema, customerTicketViewSchema, agentTicketViewSchema, messageCreatedSchema, replyScheduledSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { AttachmentRepository } from '../src/ticketing/domain/attachment.repository.js';
import { ATTACHMENT_REPOSITORY } from '../src/ticketing/ticketing.tokens.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { FILES } from './support/files.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

/** Collects a binary answer as a Buffer (supertest only buffers text and JSON by itself). */
const binary = (req: request.Test): request.Test =>
  req.buffer(true).parse((res, done) => {
    const parts: Buffer[] = [];
    res.on('data', (part: Buffer) => parts.push(part));
    res.on('end', () => done(null, Buffer.concat(parts)));
  });

/** Downloads through the real app (ADR-0049 §4): the authorization of the message, the headers that keep a file from running, and the views that list files. */
describe('tickets through the app: downloading attachments', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } });
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const uploaded = async (ticketId: string, content: Buffer, filename: string): Promise<string> =>
    attachmentSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', content, filename).expect(201)).body).id;
  const download = (ticketId: string, attachmentId: string, query = '') => w.http.get(`/v1/tickets/${ticketId}/attachments/${attachmentId}${query}`);

  it('streams a file of a note to an agent who sees the ticket, as a download that cannot run in a browser', async () => {
    const ticketId = await openAsCustomer();
    const file = await uploaded(ticketId, FILES.pdf, 'Cotización "final".pdf');
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [file] }).expect(201);

    const res = await binary(w.as(download(ticketId, file), w.agent(w.sam))).expect(200);
    expect((res.body as Buffer).equals(FILES.pdf)).toBe(true);
    expect(res.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-length': String(FILES.pdf.length),
      'content-disposition': `attachment; filename="Cotizaci_n _final_.pdf"; filename*=UTF-8''Cotizaci%C3%B3n%20%22final%22.pdf`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
  });

  it('shows a raster image inline only when asked, for the preview of the panel; any other file stays a download', async () => {
    const ticketId = await openAsCustomer();
    const [png, pdf] = [await uploaded(ticketId, FILES.png, 'captura.png'), await uploaded(ticketId, FILES.pdf, 'a.pdf')];
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'x', attachmentIds: [png, pdf] }).expect(201);
    const inline = await binary(w.as(download(ticketId, png, '?disposition=inline'), w.agent(w.ada))).expect(200);
    expect(inline.headers).toMatchObject({ 'content-type': 'image/png', 'content-disposition': `inline; filename="captura.png"; filename*=UTF-8''captura.png`, 'content-security-policy': 'sandbox' });
    const forced = await binary(w.as(download(ticketId, pdf, '?disposition=inline'), w.agent(w.ada))).expect(200);
    expect(forced.headers['content-disposition']).toMatch(/^attachment;/);
    expect(w.problem(await w.as(download(ticketId, pdf, '?disposition=open'), w.agent(w.ada)).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('answers 401 without a session, and 404 to an agent of another product, as for the message itself; an agent of another team of the product reads it (ADR-0063)', async () => {
    const ticketId = await openAsCustomer();
    const file = await uploaded(ticketId, FILES.png, 'a.png');
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'x', attachmentIds: [file] }).expect(201);
    await download(ticketId, file).expect(401);
    for (const who of [w.bob, w.root]) expect(w.problem(await w.as(download(ticketId, file), w.agent(who)).expect(404)).code).toBe('TICKET_NOT_FOUND');
    await w.as(download(ticketId, file), w.agent(w.grace)).expect(200);
  });

  it('answers 404 to the customer for a file of an internal note and of a reply not yet sent, and hands them the file once the reply was sent', async () => {
    const ticketId = await openAsCustomer();
    const internal = await uploaded(ticketId, FILES.png, 'interno.png');
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'x', attachmentIds: [internal] }).expect(201);
    expect(w.problem(await w.as(download(ticketId, internal), await w.customer()).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');

    const sent = await uploaded(ticketId, FILES.pdf, 'factura.pdf');
    const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Adjunto', attachmentIds: [sent] }).expect(201)).body);
    expect(w.problem(await w.as(download(ticketId, sent), await w.customer()).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
    w.clock.advance({ seconds: 10 });
    await runner.runDue();
    const res = await binary(w.as(download(ticketId, sent), await w.customer())).expect(200);
    expect((res.body as Buffer).equals(FILES.pdf)).toBe(true);

    // The customer's view lists the files of what they may read, and nothing of the note.
    const view = customerTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body);
    expect(view.messages.find((m) => m.id === reply.id)?.attachments).toEqual([{ id: sent, filename: 'factura.pdf', contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED', expiredAt: null }]);
    expect(JSON.stringify(view)).not.toContain(internal);
    expect(JSON.stringify(view)).not.toContain('interno.png');
  });

  it('lists the files of every message in the agent view', async () => {
    const ticketId = await openAsCustomer();
    const file = await uploaded(ticketId, FILES.png, 'captura.png');
    const { id } = messageCreatedSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [file] }).expect(201)).body);
    const view = agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(view.messages.find((m) => m.id === id)?.attachments).toEqual([{ id: file, filename: 'captura.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED', expiredAt: null }]);
    expect(view.messages.filter((m) => m.id !== id).every((m) => m.attachments.length === 0)).toBe(true);
  });

  // ADR-0072 §8: what the expiry of the retention leaves (the task itself is ADR-0072 §7; here its repository steps stand in for it).
  it('answers 410 without a name for an expired file to whoever may read its message, 404 to anybody else, and lists it without its name', async () => {
    const ticketId = await openAsCustomer();
    const file = await uploaded(ticketId, FILES.pdf, 'Jane Canary - RUT.pdf');
    const { id } = messageCreatedSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [file] }).expect(201)).body);
    const expiredAt = new Date('2027-01-11T03:00:00.000Z');
    const attachments = w.app.get<AttachmentRepository>(ATTACHMENT_REPOSITORY);
    await w.app.get<TenantContext>(TENANT_CONTEXT).run(TEST_TENANT_ID, async () => {
      expect(await attachments.claimForExpiry(file)).toBe(true);
      expect(await attachments.markExpired(file, expiredAt)).toBe(true);
    });

    const res = await w.as(download(ticketId, file), w.agent(w.sam)).expect(410);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(w.problem(res).code).toBe('ATTACHMENT_EXPIRED');
    expect(JSON.stringify(res.body)).not.toContain('Canary');
    expect(w.problem(await w.as(download(ticketId, file), await w.customer()).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND'); // an internal note's file
    expect(w.problem(await w.as(download(ticketId, file), w.agent(w.bob)).expect(404)).code).toBe('TICKET_NOT_FOUND');

    const view = agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(view.messages.find((m) => m.id === id)?.attachments).toEqual([{ id: file, filename: null, contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED', expiredAt: expiredAt.toISOString() }]);
  });
});
