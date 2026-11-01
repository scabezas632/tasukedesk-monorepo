import { agentTicketViewSchema, attachmentSchema, messageCreatedSchema, replyCancelledSchema, replyScheduledSchema } from '@tasuke/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { FILES } from './support/files.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const FILE_NAME = 'Cotización de Jane Canary.pdf';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Attachments through the real app (ADR-0049): upload pending, link with the note or the reply that carries them, limits, and the cleanup of orphans. */
describe('tickets through the app: attachments', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  const openAsCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const uploadAs = (who: string, ticketId: string, content: Buffer = FILES.pdf, filename = FILE_NAME) =>
    w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(who)).attach('file', content, { filename, contentType: 'application/octet-stream' });
  const uploaded = async (ticketId: string, content: Buffer = FILES.pdf, filename = FILE_NAME): Promise<string> => attachmentSchema.parse((await uploadAs(w.ada, ticketId, content, filename).expect(201)).body).id;
  const agentView = async (ticketId: string) => agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);

  describe('POST /v1/tickets/{id}/attachments', () => {
    it('stores the file pending and answers its name, the type read from its bytes, its size and the scan status', async () => {
      const ticketId = await openAsCustomer();
      const res = await uploadAs(w.ada, ticketId).expect(201);
      expect(attachmentSchema.parse(res.body)).toEqual({ id: expect.any(String), filename: FILE_NAME, contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED', expiredAt: null });
      const id = (res.body as { id: string }).id;
      expect(await w.connection.collection('attachments').findOne({ _id: toBinary(id) })).toMatchObject({ state: 'PENDING', messageId: null, type: 'pdf', pii: { filename: FILE_NAME } });
      expect(await w.count('attachment_contents.files', { _id: toBinary(id) })).toBe(1);
    });

    it('refuses an executable whatever its name (415), a name that says another type (415) and a request without a file (422)', async () => {
      const ticketId = await openAsCustomer();
      expect(w.problem(await uploadAs(w.ada, ticketId, FILES.exe, 'factura.pdf').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
      expect(w.problem(await uploadAs(w.ada, ticketId, FILES.png, 'factura.pdf').expect(415)).code).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).field('note', 'x').expect(400)).status).toBe(400);
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).send({}).expect(422)).code).toBe('INVALID_ATTACHMENT');
      expect(await w.count('attachments', { ticketId: toBinary(ticketId) })).toBe(0);
    });

    it('stops reading a file over the per-file limit and answers 413 (ADR-0049 §2)', async () => {
      const ticketId = await openAsCustomer();
      const big = Buffer.concat([FILES.pdf, Buffer.alloc(10 * 1024 * 1024)]);
      expect(w.problem(await uploadAs(w.ada, ticketId, big).expect(413)).code).toBe('ATTACHMENT_TOO_LARGE');
      expect(await w.count('attachments', { ticketId: toBinary(ticketId) })).toBe(0);
    });

    it('is for whoever may write a note: the customer is refused (401: agents only) and an agent who does not see the ticket is told it does not exist', async () => {
      const ticketId = await openAsCustomer();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), await w.customer()).attach('file', FILES.pdf, 'a.pdf').expect(401);
      await w.http.post(`/v1/tickets/${ticketId}/attachments`).attach('file', FILES.pdf, 'a.pdf').expect(401);
      for (const who of [w.grace, w.bob]) expect(w.problem(await uploadAs(who, ticketId).expect(404)).code).toBe('TICKET_NOT_FOUND');
    });
  });

  describe('a note and a reply carry the files uploaded for them', () => {
    it('links the files of an internal note, which may have no text (ADR-0049 §7)', async () => {
      const ticketId = await openAsCustomer();
      const [pdf, png] = [await uploaded(ticketId), await uploaded(ticketId, FILES.png, 'captura.png')];
      const { id } = messageCreatedSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [pdf, png] }).expect(201)).body);
      expect(await w.connection.collection('messages').findOne({ _id: toBinary(id) })).toMatchObject({ visibility: 'INTERNAL', attachmentIds: [toBinary(pdf), toBinary(png)] });
      expect(await w.count('attachments', { messageId: toBinary(id), state: 'LINKED' })).toBe(2);
      expect((await agentView(ticketId)).messages.find((m) => m.id === id)?.body).toBe('');
    });

    it('links the files of a reply, and refuses one another agent uploaded or one already sent (409), writing nothing', async () => {
      const ticketId = await openAsCustomer();
      const file = await uploaded(ticketId);
      const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'Adjunto la cotización', attachmentIds: [file] }).expect(201)).body);
      expect(await w.connection.collection('attachments').findOne({ _id: toBinary(file) })).toMatchObject({ state: 'LINKED', messageId: toBinary(reply.id) });
      const messages = await w.count('messages', { ticketId: toBinary(ticketId) });
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: 'again', attachmentIds: [file] }).expect(409)).code).toBe('ATTACHMENT_NOT_AVAILABLE');
      expect(await w.count('messages', { ticketId: toBinary(ticketId) })).toBe(messages); // rolled back with its link
    });

    it('gives the files of an undone reply back pending, with the text, so that its author sends them again (ADR-0087)', async () => {
      const ticketId = await openAsCustomer();
      const [png, pdf] = [await uploaded(ticketId, FILES.png, 'captura.png'), await uploaded(ticketId)];
      const body = `mira ![captura](attachment:${png}) y [la cotización](attachment:${pdf})`;
      const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body, attachmentIds: [png, pdf] }).expect(201)).body);

      const undone = replyCancelledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies/${reply.id}/cancel`), w.agent(w.ada)).expect(200)).body);
      expect(undone).toEqual({
        id: reply.id,
        body,
        bodyFormat: 'MARKDOWN',
        attachments: [
          { id: png, filename: 'captura.png', contentType: 'image/png', size: FILES.png.length, scanStatus: 'NOT_SCANNED', expiredAt: null },
          { id: pdf, filename: FILE_NAME, contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED', expiredAt: null },
        ],
      });
      expect(await w.count('attachments', { _id: { $in: [toBinary(png), toBinary(pdf)] }, state: 'PENDING', messageId: null })).toBe(2);
      const again = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/replies`), w.agent(w.ada)).send({ body: `${body}.`, attachmentIds: [png, pdf] }).expect(201)).body);
      expect(await w.count('attachments', { messageId: toBinary(again.id), state: 'LINKED' })).toBe(2);
      // The agent's thread shows each file under the reply it went with, never under the undone one too.
      const thread = agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).messages;
      const filesOf = (messageId: string) => (thread.find((message) => message.id === messageId)?.attachments ?? []).map((file) => file.id);
      expect(filesOf(reply.id)).toEqual([]);
      expect(filesOf(again.id)).toEqual([png, pdf]);
    });

    it('answers 404 for a file that does not exist and 422 for no text and no file', async () => {
      const ticketId = await openAsCustomer();
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'x', attachmentIds: ['00000000-0000-7000-8000-00000000beef'] }).expect(404)).code).toBe('ATTACHMENT_NOT_FOUND');
      expect(w.problem(await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: ' ', attachmentIds: [] }).expect(422)).code).toBe('VALIDATION_FAILED');
    });
  });

  it('deletes an upload nobody linked a day later, on the scheduler, and keeps the linked ones (ADR-0049 §1)', async () => {
    const ticketId = await openAsCustomer();
    const orphan = await uploaded(ticketId);
    const kept = await uploaded(ticketId);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'kept', attachmentIds: [kept] }).expect(201);
    w.clock.advance({ milliseconds: DAY_MS });
    await runner.runDue();
    expect(await w.count('attachments', { _id: toBinary(orphan) })).toBe(0);
    expect(await w.count('attachment_contents.files', { _id: toBinary(orphan) })).toBe(0);
    expect(await w.count('attachments', { _id: toBinary(kept) })).toBe(1);
    expect(await w.count('attachment_contents.files', { _id: toBinary(kept) })).toBe(1);
    // A recurring task: it is there again for the next day, with nothing personal in it.
    const task = await w.connection.collection('scheduled_tasks').findOne({ type: 'ticketing.purge-pending-attachments', status: 'PENDING' });
    expect(task).toMatchObject({ payload: {} });
    expect(JSON.stringify(task)).not.toContain('Canary');
  });
});
