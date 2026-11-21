import { cannedResponseAttachmentSchema, cannedResponseCreatedSchema, replyScheduledSchema, cannedResponseHistorySchema, cannedResponseListSchema, offeredCannedResponseListSchema, renderedCannedResponseSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateCannedResponse } from '../src/canned-responses/application/canned-response-administration.js';
import { AddCannedResponseAttachment } from '../src/canned-responses/application/canned-response-attachments.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FILES } from './support/files.js';
import { expectOk } from './support/result.js';
import { adminOf, SECRET_BODY, SECRET_EMAIL, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';

/**
 * Quick replies through the real wiring (ADR-0080 §5, §6, §9, §10): administration, the picker of a composer, the render with its fields resolved at insert time,
 * the history over the audit trail and the Problem Details of every refusal. Agents only; no answer carries the customer's address or full name (golden rule 7).
 */
describe('quick replies through the app (ADR-0080)', () => {
  const w = ticketingWorld();

  beforeEach(async () => {
    await w.connection.collection('canned_responses').deleteMany({});
    await w.connection.collection('canned_response_attachments').deleteMany({});
  });

  const openTicket = async (): Promise<{ id: string; number: string }> => {
    const id = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    return { id, number: (await w.stored(id))?.['number'] as string };
  };
  const create = (body: Record<string, unknown>, who = w.agent(w.ada)): request.Test => w.as(w.http.post('/v1/canned-responses'), who).send({ productId: w.productA, usage: 'ANY', ...body });
  const createdId = async (body: Record<string, unknown>, who = w.agent(w.ada)): Promise<string> => cannedResponseCreatedSchema.parse((await create(body, who).expect(201)).body).id;
  const offered = (query: Record<string, string>, who = w.agent(w.ada)): request.Test => w.as(w.http.get('/v1/canned-responses').query(query), who);
  const render = (id: string, body: Record<string, unknown>, who = w.agent(w.ada)): request.Test => w.as(w.http.post(`/v1/canned-responses/${id}/render`), who).send(body);
  const productReply = async (overrides: Record<string, unknown> = {}): Promise<string> =>
    expectOk(
      await w.app.get(CreateCannedResponse).execute({ actor: adminOf(w.productA), productId: w.productA, scope: 'PRODUCT', usage: 'ANY', title: 'Producto', shortcut: null, topicIds: [], text: 'Gracias por escribir a {{product.name}}', ...overrides }),
    ).cannedResponseId;
  const upload = (id: string, content: Buffer = FILES.pdf, filename = 'Cotización.pdf', who = w.agent(w.ada)): request.Test =>
    w.as(w.http.post(`/v1/canned-responses/${id}/attachments`), who).attach('file', content, { filename, contentType: 'application/octet-stream' });
  const uploadedId = async (id: string, content?: Buffer, filename?: string): Promise<string> => cannedResponseAttachmentSchema.parse((await upload(id, content, filename).expect(201)).body).id;
  const storedBytes = (fileId: string): Promise<number> => w.count('attachment_contents.files', { _id: toBinary(fileId) });
  const expectNoContact = (res: request.Response): void => {
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|Canary|4242`));
  };

  it('offers a help desk agent the product, team and personal replies on a ticket, and renders one with its fields resolved', async () => {
    const ticket = await openTicket();
    const personal = await createdId({ scope: 'PERSONAL', title: 'Mi saludo', shortcut: 'saludo', text: 'Hola {{contact.firstName}}, soy {{agent.displayName}}. Tu caso es {{ticket.number}} en {{product.name}}.' });
    const team = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Del equipo', text: 'Revisamos tu caso' });
    const product = await productReply();
    await productReply({ title: 'Solo notas', usage: 'INTERNAL_ONLY', text: 'Nota interna' });

    const picker = await offered({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200);
    const items = offeredCannedResponseListSchema.parse(picker.body).items;
    expect(items.map((item) => [item.id, item.scope, item.teamName])).toEqual([
      [personal, 'PERSONAL', null],
      [team, 'TEAM', 'Mesa de ayuda'],
      [product, 'PRODUCT', null],
    ]);
    expectNoContact(picker);
    const notes = offeredCannedResponseListSchema.parse((await offered({ ticketId: ticket.id, composer: 'INTERNAL_NOTE', q: 'NOTAS' }).expect(200)).body).items;
    expect(notes.map((item) => item.title)).toEqual(['Solo notas']);

    const outboxBefore = await w.count('outbox');
    const rendered = await render(personal, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200);
    expect(renderedCannedResponseSchema.parse(rendered.body)).toEqual({ cannedResponseId: personal, text: `Hola Jane, soy Ada Lovelace. Tu caso es ${ticket.number} en Product AAA.`, textFormat: 'MARKDOWN', attachments: [], skipped: [] });
    expectNoContact(rendered);
    expect(await w.count('outbox')).toBe(outboxBefore); // a render sends and records nothing (ADR-0080 §1)
  });

  it('never inserts an INTERNAL_ONLY reply nor a specialist team reply in a reply to the customer, and puts it in a note', async () => {
    const ticket = await openTicket();
    const internal = await productReply({ title: 'Interna', usage: 'INTERNAL_ONLY' });
    const refused = await render(internal, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(409);
    expect(w.problem(refused)).toMatchObject({ status: 409, code: 'CANNED_RESPONSE_INTERNAL_ONLY' });
    expect(refused.headers['content-type']).toContain('application/problem+json');
    await render(internal, { ticketId: ticket.id, composer: 'INTERNAL_NOTE' }).expect(200);

    const [specialists] = (await w.teamIdsOf(w.grace)) as [string];
    const billing = await createdId({ scope: 'TEAM', teamId: specialists, title: 'De especialistas', text: 'Revisado' }, w.agent(w.grace));
    expect(w.problem(await render(billing, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }, w.agent(w.grace)).expect(409))).toMatchObject({ code: 'CANNED_RESPONSE_INTERNAL_ONLY' });
    const forGrace = offeredCannedResponseListSchema.parse((await offered({ ticketId: ticket.id, composer: 'INTERNAL_NOTE' }, w.agent(w.grace)).expect(200)).body).items;
    expect(forGrace.find((item) => item.id === billing)).toMatchObject({ usage: 'INTERNAL_ONLY', teamName: 'Facturación' });
  });

  it('administers a team reply over HTTP and answers its history from the audit trail, newest first and without its text', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Reembolso', shortcut: 'reembolso', text: 'Texto secreto de la respuesta' });
    await w.as(w.http.patch(`/v1/canned-responses/${id}`), w.agent(w.ada)).send({ title: 'Reembolso total' }).expect(204);
    await w.as(w.http.post(`/v1/canned-responses/${id}/archive`), w.agent(w.ada)).expect(204);
    const managed = (includeArchived: string) => w.as(w.http.get('/v1/canned-responses/managed').query({ productId: w.productA, scope: 'TEAM', teamId: w.helpDeskA, includeArchived }), w.agent(w.ada));
    expect(cannedResponseListSchema.parse((await managed('false').expect(200)).body).items).toEqual([]);
    const archived = cannedResponseListSchema.parse((await managed('true').expect(200)).body).items;
    expect(archived.map((item) => [item.title, item.shortcut, item.status, item.effectiveUsage])).toEqual([['Reembolso total', 'reembolso', 'ARCHIVED', 'ANY']]);
    await w.as(w.http.post(`/v1/canned-responses/${id}/restore`), w.agent(w.ada)).expect(204);

    await w.dispatcher.drain();
    const history = await w.as(w.http.get(`/v1/canned-responses/${id}/history`), w.agent(w.ada)).expect(200);
    expect(cannedResponseHistorySchema.parse(history.body).items.map((item) => [item.change, item.actor])).toEqual([
      ['RESTORED', { type: 'AGENT', id: w.ada }],
      ['ARCHIVED', { type: 'AGENT', id: w.ada }],
      ['UPDATED', { type: 'AGENT', id: w.ada }],
      ['CREATED', { type: 'AGENT', id: w.ada }],
    ]);
    expect(JSON.stringify(history.body)).not.toMatch(/Reembolso|secreto/);

    await w.as(w.http.delete(`/v1/canned-responses/${id}`), w.agent(w.ada)).expect(409);
    await w.as(w.http.post(`/v1/canned-responses/${id}/archive`), w.agent(w.ada)).expect(204);
    await w.as(w.http.delete(`/v1/canned-responses/${id}`), w.agent(w.ada)).expect(204);
    expect(w.problem(await w.as(w.http.get(`/v1/canned-responses/${id}/history`), w.agent(w.ada)).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
  });

  it('keeps the own files of a reply: uploads them by the rules of an attachment, lists them, removes them, and deletes them with the reply (ADR-0080 §7, §8)', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Cotización', text: 'Adjunto la cotización' });
    const uploaded = await upload(id).expect(201);
    expect(cannedResponseAttachmentSchema.parse(uploaded.body)).toMatchObject({ fileName: 'Cotización.pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED' });
    const pdf = cannedResponseAttachmentSchema.parse(uploaded.body).id;
    const png = await uploadedId(id, FILES.png, 'captura.png');
    expect(await storedBytes(pdf)).toBe(1);
    const row = await w.connection.collection('canned_response_attachments').findOne({ _id: toBinary(pdf) });
    expect(row).toMatchObject({ pii: { filename: 'Cotización.pdf' }, type: 'pdf' });

    const managed = () => w.as(w.http.get('/v1/canned-responses/managed').query({ productId: w.productA, scope: 'TEAM', teamId: w.helpDeskA, includeArchived: 'true' }), w.agent(w.ada));
    const [listed] = cannedResponseListSchema.parse((await managed().expect(200)).body).items;
    expect(listed?.attachments.map((file) => [file.id, file.fileName])).toEqual([[pdf, 'Cotización.pdf'], [png, 'captura.png']]);
    const ticket = await openTicket();
    const [offeredItem] = offeredCannedResponseListSchema.parse((await offered({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200)).body).items;
    expect(offeredItem?.attachmentCount).toBe(2);

    // The rules of ADR-0049: an executable is refused whatever it is called; a reply the caller does not manage takes nothing.
    expect(w.problem(await upload(id, FILES.exe, 'factura.pdf').expect(415))).toMatchObject({ code: 'ATTACHMENT_TYPE_NOT_ALLOWED' });
    expect(w.problem(await upload(id, FILES.pdf, 'a.pdf', w.agent(w.grace)).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.post(`/v1/canned-responses/${id}/attachments`), w.agent(w.ada)).expect(422))).toMatchObject({ code: 'INVALID_ATTACHMENT' });

    await w.as(w.http.delete(`/v1/canned-responses/${id}/attachments/${png}`), w.agent(w.ada)).expect(204);
    expect(await storedBytes(png)).toBe(0);
    expect(w.problem(await w.as(w.http.delete(`/v1/canned-responses/${id}/attachments/${png}`), w.agent(w.ada)).expect(404))).toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' });

    // The events of the changes carry ids only, never a file name (ADR-0080 §10).
    expect(JSON.stringify(await w.connection.collection('outbox').find({ aggregateId: toBinary(id) }).toArray())).not.toMatch(/Cotizaci|captura/);

    // Archiving keeps the files; deleting the archived reply deletes them from the store.
    await w.as(w.http.post(`/v1/canned-responses/${id}/archive`), w.agent(w.ada)).expect(204);
    expect(w.problem(await upload(id).expect(409))).toMatchObject({ code: 'CANNED_RESPONSE_ARCHIVED' });
    expect(await storedBytes(pdf)).toBe(1);
    await w.as(w.http.delete(`/v1/canned-responses/${id}`), w.agent(w.ada)).expect(204);
    expect(await storedBytes(pdf)).toBe(0);
    expect(await w.count('canned_response_attachments')).toBe(0);
  });

  it('serves the own files of a reply to whoever reads it, like a ticket\'s, and never one the scanner holds back (ADR-0080 §7, ADR-0049 §4-§5)', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Descargas', text: 'Adjunto la cotización' });
    const pdf = await uploadedId(id);
    const png = await uploadedId(id, FILES.png, 'captura.png');
    const download = (fileId: string, who = w.agent(w.ada), query: Record<string, string> = {}): request.Test =>
      w.as(w.http.get(`/v1/canned-responses/${id}/attachments/${fileId}`).query(query), who).buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

    const file = await download(pdf).expect(200);
    expect(file.body).toEqual(FILES.pdf);
    expect(file.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-length': String(FILES.pdf.length),
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
    expect(file.headers['content-disposition']).toMatch(/^attachment; .*filename\*=UTF-8''Cotizaci%C3%B3n\.pdf/);
    // A raster image asked for inline is a preview; a PDF asked for inline is still a download.
    const preview = await download(png, w.agent(w.ada), { disposition: 'inline' }).expect(200);
    expect(preview.headers['content-type']).toBe('image/png');
    expect(preview.headers['content-disposition']).toMatch(/^inline; /);
    expect((await download(pdf, w.agent(w.ada), { disposition: 'inline' }).expect(200)).headers['content-disposition']).toMatch(/^attachment; /);

    // Whoever does not see the reply, and a file of another reply, are "not found"; an archived reply's page still shows its files.
    expect(w.problem(await w.as(w.http.get(`/v1/canned-responses/${id}/attachments/${pdf}`), w.agent(w.grace)).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
    const other = await productReply({ title: 'Otra' });
    expect(w.problem(await w.as(w.http.get(`/v1/canned-responses/${other}/attachments/${pdf}`), w.agent(w.ada)).expect(404))).toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' });
    await w.as(w.http.post(`/v1/canned-responses/${id}/archive`), w.agent(w.ada)).expect(204);
    await download(pdf).expect(200);

    await w.connection.collection('canned_response_attachments').updateOne({ _id: toBinary(png) }, { $set: { scanStatus: 'INFECTED' } }); // as a scanner would have said
    const held = await w.as(w.http.get(`/v1/canned-responses/${id}/attachments/${png}`), w.agent(w.ada)).expect(409);
    expect(w.problem(held)).toMatchObject({ code: 'ATTACHMENT_NOT_AVAILABLE' });
    expect(held.headers['content-disposition']).toBeUndefined();
    expect(JSON.stringify(held.body)).not.toContain('captura');
    await w.connection.collection('canned_response_attachments').updateOne({ _id: toBinary(png) }, { $set: { scanStatus: 'PENDING' } });
    await w.as(w.http.get(`/v1/canned-responses/${id}/attachments/${png}`), w.agent(w.ada)).expect(409);
  });

  it('inserts the clean files of a reply as pending uploads of the ticket, holds back an infected one, and sends the copy with the reply (ADR-0080 §7)', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Con archivos', text: 'Adjunto la cotización' });
    const pdf = await uploadedId(id);
    const png = await uploadedId(id, FILES.png, 'captura.png');
    await w.connection.collection('canned_response_attachments').updateOne({ _id: toBinary(png) }, { $set: { scanStatus: 'INFECTED' } }); // as a scanner would have said
    const ticket = await openTicket();

    const rendered = renderedCannedResponseSchema.parse((await render(id, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200)).body);
    expect(rendered.attachments).toEqual([{ id: expect.any(String) as string, fileName: 'Cotización.pdf', size: FILES.pdf.length, scanStatus: 'NOT_SCANNED' }]);
    expect(rendered.skipped).toEqual([{ fileName: 'captura.png', reason: 'INFECTED' }]);
    const copy = rendered.attachments[0];
    if (copy === undefined) throw new Error('expected a copy');
    expect(copy.id).not.toBe(pdf);
    expect(await w.connection.collection('attachments').findOne({ _id: toBinary(copy.id) })).toMatchObject({ ticketId: toBinary(ticket.id), uploadedBy: toBinary(w.ada), state: 'PENDING' });
    expect(await storedBytes(copy.id)).toBe(1);

    // The copy is a pending upload like any other: the reply links it in its own transaction, and deleting the quick reply later does not touch it.
    const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticket.id}/replies`), w.agent(w.ada)).send({ body: rendered.text, attachmentIds: [copy.id] }).expect(201)).body);
    expect(await w.connection.collection('attachments').findOne({ _id: toBinary(copy.id) })).toMatchObject({ state: 'LINKED', messageId: toBinary(reply.id) });
    await w.as(w.http.post(`/v1/canned-responses/${id}/archive`), w.agent(w.ada)).expect(204);
    await w.as(w.http.delete(`/v1/canned-responses/${id}`), w.agent(w.ada)).expect(204);
    expect(await storedBytes(pdf)).toBe(0);
    expect(await storedBytes(copy.id)).toBe(1);
  });

  it('saves custom field placeholders by the syntax of their key, and fills one the ticket has no value for with nothing (ADR-0118 §13)', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Con campos', text: 'Hola' });
    const patch = (text: string): request.Test => w.as(w.http.patch(`/v1/canned-responses/${id}`), w.agent(w.ada)).send({ text });
    expect(w.problem(await patch('Obra {{ticket.fields.1st}}').expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'UNKNOWN_FIELD' });
    await patch('Hola {{contact.firstName}}, obra [{{ticket.fields.project}}]').expect(204);
    const ticket = await openTicket();
    for (const composer of ['CUSTOMER_REPLY', 'INTERNAL_NOTE']) {
      expect(renderedCannedResponseSchema.parse((await render(id, { ticketId: ticket.id, composer }).expect(200)).body).text).toBe('Hola Jane, obra \\[\\]');
    }
  });

  it('keeps its text in markdown with its own files inline, and inserts it with the references pointing at the copies (ADR-0087 §6)', async () => {
    const id = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Con logo', text: 'Hola' });
    const png = await uploadedId(id, FILES.png, 'logo.png');
    const pdf = await uploadedId(id);
    const patch = (text: string): request.Test => w.as(w.http.patch(`/v1/canned-responses/${id}`), w.agent(w.ada)).send({ text });
    expect(w.problem(await patch('Hola <b>{{contact.firstName}}</b>').expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'HTML_NOT_ALLOWED' });
    expect(w.problem(await patch(`![cotización](attachment:${pdf})`).expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'ATTACHMENT_NOT_INLINE_IMAGE' });
    expect(w.problem(await patch('![x](attachment:00000000-0000-7000-8000-0000000009ff)').expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'ATTACHMENT_NOT_LISTED' });
    await patch(`![logo](attachment:${png}) **Hola** {{contact.firstName}}: la [cotización](attachment:${pdf})`).expect(204);
    // A file the text references stays until the text no longer does.
    expect(w.problem(await w.as(w.http.delete(`/v1/canned-responses/${id}/attachments/${pdf}`), w.agent(w.ada)).expect(422))).toMatchObject({ field: 'text', reason: 'ATTACHMENT_IN_TEXT' });

    const ticket = await openTicket();
    const rendered = renderedCannedResponseSchema.parse((await render(id, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200)).body);
    const [logoCopy, pdfCopy] = rendered.attachments.map((copy) => copy.id);
    expect(rendered).toMatchObject({ text: `![logo](attachment:${logoCopy ?? ''}) **Hola** Jane: la [cotización](attachment:${pdfCopy ?? ''})`, textFormat: 'MARKDOWN', skipped: [] });
    // What the composer got is a reply the API takes as it is, with the copies.
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/replies`), w.agent(w.ada)).send({ body: rendered.text, attachmentIds: rendered.attachments.map((copy) => copy.id) }).expect(201);

    // A file held back since: its reference becomes its text, so the reply is still accepted.
    await w.connection.collection('canned_response_attachments').updateOne({ _id: toBinary(png) }, { $set: { scanStatus: 'INFECTED' } });
    const again = renderedCannedResponseSchema.parse((await render(id, { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(200)).body);
    expect(again.text).toBe(`logo **Hola** Jane: la [cotización](attachment:${again.attachments[0]?.id ?? ''})`);
    await w.as(w.http.post(`/v1/tickets/${ticket.id}/replies`), w.agent(w.ada)).send({ body: again.text, attachmentIds: again.attachments.map((copy) => copy.id) }).expect(201);
  });

  it('inserts only the text in the notes of an escalation and reports its files left out', async () => {
    const id = await productReply({ title: 'Para derivaciones', text: 'Revisado' });
    expectOk(await w.app.get(AddCannedResponseAttachment).execute({ actor: adminOf(w.productA), cannedResponseId: id, filename: 'Cotización.pdf', content: FILES.pdf }));
    const ticket = await openTicket();
    const [specialists] = (await w.teamIdsOf(w.grace)) as [string];
    const { escalationId } = (await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Motivo', summary: 'Resumen' }).expect(201)).body as { escalationId: string };
    const attachmentsBefore = await w.count('attachments');
    const rendered = renderedCannedResponseSchema.parse((await render(id, { escalationId, composer: 'ESCALATION_NOTE' }, w.agent(w.grace)).expect(200)).body);
    expect(rendered).toMatchObject({ text: 'Revisado', textFormat: 'PLAIN', attachments: [], skipped: [{ fileName: 'Cotización.pdf', reason: 'COMPOSER_WITHOUT_FILES' }] });
    expect(await w.count('attachments')).toBe(attachmentsBefore);
  });

  it('keeps a personal reply out of the audit trail: its history is empty', async () => {
    const id = await createdId({ scope: 'PERSONAL', title: 'Mía', text: 'Hola' });
    await w.dispatcher.drain();
    expect(cannedResponseHistorySchema.parse((await w.as(w.http.get(`/v1/canned-responses/${id}/history`), w.agent(w.ada)).expect(200)).body).items).toEqual([]);
    expect(await w.count('audit_entries', { aggregateType: 'CannedResponse' })).toBe(0);
  });

  it('answers every refusal with a problem and lets in agents only', async () => {
    const ticket = await openTicket();
    const team = await createdId({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Del equipo', text: 'x' });
    const personal = await createdId({ scope: 'PERSONAL', title: 'Mía', text: 'x' });

    // A specialist does not manage the help desk's replies; a supervisor outside the team does not see them; an agent of another product reads no ticket of A.
    expect(w.problem(await create({ scope: 'TEAM', teamId: w.helpDeskA, title: 'Otra', text: 'x' }, w.agent(w.grace)).expect(403))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_ALLOWED' });
    expect(w.problem(await w.as(w.http.patch(`/v1/canned-responses/${team}`), w.agent(w.sam)).send({ title: 'x' }).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
    expect(w.problem(await w.as(w.http.patch(`/v1/canned-responses/${personal}`), w.agent(w.grace)).send({ title: 'x' }).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
    expect(w.problem(await offered({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }, w.agent(w.bob)).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_TARGET_NOT_FOUND' });
    expect(w.problem(await render(team, { ticketId: UNKNOWN, composer: 'CUSTOMER_REPLY' }).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_TARGET_NOT_FOUND' });
    expect(w.problem(await render('not-an-id', { ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(404))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_FOUND' });
    expect(w.problem(await create({ scope: 'TEAM', title: 'Sin equipo', text: 'x' }).expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'teamId' });
    expect(w.problem(await create({ scope: 'PERSONAL', title: 'Campo', text: 'Hola {{contact.email}}' }).expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'UNKNOWN_FIELD' });
    expect(w.problem(await create({ scope: 'PERSONAL', title: 'Mía', text: 'x' }).expect(409))).toMatchObject({ code: 'CANNED_RESPONSE_NAME_TAKEN', field: 'title' });
    expect(w.problem(await offered({ ticketId: ticket.id, composer: 'ESCALATION_NOTE' }).expect(422))).toMatchObject({ code: 'INVALID_CANNED_RESPONSE_QUERY', field: 'composer' });
    expect(w.problem(await offered({ ticketId: ticket.id, escalationId: UNKNOWN, composer: 'INTERNAL_NOTE' }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(w.problem(await w.as(w.http.get('/v1/canned-responses/managed').query({ productId: w.productA, scope: 'TEAM', teamId: w.helpDeskA }), w.agent(w.grace)).expect(403))).toMatchObject({ code: 'CANNED_RESPONSE_NOT_ALLOWED' });

    // Agents only (ADR-0080 §9): no token, a customer's token or a product API key is a 401.
    await w.http.get('/v1/canned-responses').query({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(401);
    await w.as(w.http.get('/v1/canned-responses').query({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }), await w.customer()).expect(401);
    await w.as(w.http.post(`/v1/canned-responses/${team}/render`), w.service(w.serviceKeyA)).send({ ticketId: ticket.id, composer: 'CUSTOMER_REPLY' }).expect(401);
    await w.as(w.http.post('/v1/canned-responses'), w.service(w.serviceKeyA)).send({ productId: w.productA, scope: 'PRODUCT', usage: 'ANY', title: 'x', text: 'x' }).expect(401);
  });
});
