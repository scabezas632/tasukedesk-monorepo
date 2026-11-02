import { mongo } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import type { MigrationDb } from '../migration.js';
import { expiredAttachmentReferences } from '../scripts/2026-11-01-001-expired-attachment-references.js';

interface Row {
  _id: string;
  [field: string]: unknown;
}

const GONE = '00000000-0000-7000-8000-0000000000f1';
const KEPT = '00000000-0000-7000-8000-0000000000f2';
const ACME = 'tenant-acme';
const GLOBEX = 'tenant-globex';
const NAMING = `Va [contrato-juan.pdf](attachment:${GONE}) y ![contrato-juan](attachment:${GONE}) firmado`;

const attachment = (id: string, ticketId: string, state: string, tenantId = ACME): Row => ({ _id: id, tenantId, ticketId, state });
const message = (id: string, ticketId: string, pii: Record<string, unknown>, extra: Record<string, unknown> = {}, tenantId = ACME): Row => ({ _id: id, tenantId, ticketId, bodyFormat: 'MARKDOWN', version: 3, visibility: 'PUBLIC', reply: { status: 'SENT' }, pii, ...extra });

/** Decision D1 (ADR-0072 §8) for the files whose retention ran out before it: their bodies stop naming them, in the markdown and in the search form. */
describe('migration 2026-11-01-001-expired-attachment-references', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  const warnings: string[] = [];
  const context = { tenantIds: [], log: { warn: (line: string) => warnings.push(line) } };
  const messages = () => db.collection<Row>('messages');
  const attachments = () => db.collection<Row>('attachments');
  const tickets = () => db.collection<Row>('tickets');
  const replies = () => db.collection<Row>('common_replies');
  const stored = (id: string) => messages().findOne({ _id: id });

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all([messages().deleteMany({}), attachments().deleteMany({}), tickets().deleteMany({}), replies().deleteMany({})]);
    warnings.length = 0;
  });

  it('runs on every organization location, after the bodies have their search form', () => {
    expect(expiredAttachmentReferences.target).toBe('organization');
    expect(expiredAttachmentReferences.id > '2026-10-30-003-message-search-text').toBe(true);
  });

  it('takes an expired file out of the markdown and of the search form, and nothing else of the message', async () => {
    await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
    await messages().insertOne(message('m1', 't1', { body: 'Va contrato-juan.pdf y contrato-juan firmado', markdown: NAMING, signature: 'Ana' }));

    await expiredAttachmentReferences.up(db, context);

    expect(await stored('m1')).toEqual(message('m1', 't1', { body: 'Va y firmado', markdown: 'Va y firmado', signature: 'Ana' }));
  });

  it('leaves the references to files that did not expire, on any state of the retention', async () => {
    await attachments().insertMany([attachment(GONE, 't1', 'EXPIRED'), attachment(KEPT, 't1', 'EXPIRING')]);
    await messages().insertOne(message('m1', 't1', { body: 'x', markdown: `[a.pdf](attachment:${GONE}) [b.pdf](attachment:${KEPT})` }));

    await expiredAttachmentReferences.up(db, context);

    expect((await stored('m1'))?.['pii']).toEqual({ body: 'b.pdf', markdown: `[b.pdf](attachment:${KEPT})` });
  });

  it('never rewrites a message of another organization, a PLAIN body or a body without a reference', async () => {
    await attachments().insertMany([attachment(GONE, 't1', 'EXPIRED', ACME)]);
    const others = [
      message('other-tenant', 't1', { body: 'x', markdown: NAMING }, {}, GLOBEX),
      message('plain', 't1', { body: `[a.pdf](attachment:${GONE})` }, { bodyFormat: 'PLAIN' }),
      message('no-reference', 't1', { body: 'x', markdown: 'Hola  \\*sin\\* archivo' }),
    ];
    await messages().insertMany(others);

    await expiredAttachmentReferences.up(db, context);

    for (const row of others) expect(await stored(row._id)).toEqual(row);
  });

  it('is idempotent', async () => {
    await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
    await messages().insertOne(message('m1', 't1', { body: 'x', markdown: NAMING }));

    await expiredAttachmentReferences.up(db, context);
    const first = await stored('m1');
    await expiredAttachmentReferences.up(db, context);

    expect(await stored('m1')).toEqual(first);
  });

  it('walks every page of expired files, and several in one message', async () => {
    const ids = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000a3'];
    await attachments().insertMany(ids.map((id) => attachment(id, 't1', 'EXPIRED')));
    await messages().insertOne(message('m1', 't1', { body: 'x', markdown: ids.map((id, n) => `[f${String(n)}.pdf](attachment:${id})`).join(' ') + ' fin' }));

    await expiredAttachmentReferences.up(db, context, 2);

    expect(((await stored('m1'))?.['pii'] as { markdown: string }).markdown.trim()).toBe('fin');
  });

  it('counts a body that does not parse in one warning, with no id or text, and goes on', async () => {
    await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
    await messages().insertMany([message('broken', 't1', { body: '<b>x</b>', markdown: '<b>x</b>' }), message('m1', 't1', { body: 'x', markdown: NAMING })]);

    await expiredAttachmentReferences.up(db, context);

    expect(warnings).toEqual(['expired-attachment-references: 1 markdown message bodies do not parse and keep their text']);
    expect(((await stored('broken'))?.['pii'] as { markdown: string }).markdown).toBe('<b>x</b>');
    expect(((await stored('m1'))?.['pii'] as { markdown: string }).markdown).not.toContain('contrato-juan');
  });

  describe('a PLAIN e-mail, whose markers stand for its files (ADR-0073 §1)', () => {
    const MARKER = '[image: contrato-juan.png]';
    const mail = (id: string, ticketId: string, body: string, email: Record<string, unknown>, tenantId = ACME): Row => message(id, ticketId, { body }, { bodyFormat: 'PLAIN', email: { messageId: `${id}@x`, quoteStart: null, signatureStart: null, inlineImages: [], ...email } }, tenantId);
    const markerAt = (body: string, text: string, attachmentId: string) => ({ start: body.indexOf(text), length: text.length, attachmentId });

    it('takes the marker of an expired file out of the body, moves the fold and keeps the marker of a file that stays', async () => {
      await attachments().insertMany([attachment(GONE, 't1', 'EXPIRED'), attachment(KEPT, 't1', 'LINKED')]);
      const body = `Mira\n${MARKER}\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x`;
      await messages().insertOne(mail('m1', 't1', body, { signatureStart: body.indexOf('Ana'), quoteStart: body.indexOf('El lunes'), inlineImages: [markerAt(body, MARKER, GONE), markerAt(body, '[image: logo.png]', KEPT)] }));

      await expiredAttachmentReferences.up(db, context);

      const after = 'Mira\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x';
      const row = await stored('m1');
      expect(row?.['pii']).toEqual({ body: after });
      expect(row?.['email']).toEqual({ messageId: 'm1@x', signatureStart: after.indexOf('Ana'), quoteStart: after.indexOf('El lunes'), inlineImages: [markerAt(after, '[image: logo.png]', KEPT)] });
      expect(row?.['version']).toBe(3);
    });

    it('reads a message stored before the format as PLAIN', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      const body = `Mira ${MARKER} ya`;
      const old = mail('m1', 't1', body, { inlineImages: [markerAt(body, MARKER, GONE)] });
      delete old['bodyFormat'];
      await messages().insertOne(old);

      await expiredAttachmentReferences.up(db, context);

      expect((await stored('m1'))?.['pii']).toEqual({ body: 'Mira ya' });
    });

    it('takes a repeat and a later quote of the registered label, and leaves a marker it cannot tie to the file', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      const body = `${MARKER} y ${MARKER}`;
      await messages().insertMany([mail('m1', 't1', body, { inlineImages: [{ start: 0, length: MARKER.length, attachmentId: GONE }] }), mail('m2', 't1', `Sigo\n> ${MARKER}\n> [image: logo remoto]`, {})]);

      await expiredAttachmentReferences.up(db, context);

      expect((await stored('m1'))?.['pii']).toEqual({ body: ' y' });
      expect((await stored('m2'))?.['pii']).toEqual({ body: 'Sigo\n> [image: logo remoto]' });
    });

    it('takes the name out of the excerpt that came from the body, and leaves any other, of any organization', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      const body = `${MARKER}\nMi factura`;
      await messages().insertOne(mail('m1', 't1', body, { inlineImages: [markerAt(body, MARKER, GONE)] }));
      await tickets().insertMany([
        { _id: 't1', tenantId: ACME, version: 2, pii: { subject: null, excerpt: `${MARKER} Mi factura` } },
        { _id: 't2', tenantId: GLOBEX, version: 2, pii: { subject: null, excerpt: `${MARKER} Mi factura` } },
      ]);

      await expiredAttachmentReferences.up(db, context);

      expect(await tickets().findOne({ _id: 't1' })).toEqual({ _id: 't1', tenantId: ACME, version: 2, pii: { subject: null, excerpt: 'Mi factura' } });
      expect(((await tickets().findOne({ _id: 't2' }))?.['pii'] as { excerpt: string }).excerpt).toContain('contrato-juan');
    });

    it('reads «(sin texto)» in an excerpt whose first message was nothing but the marker', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      await messages().insertOne(mail('m1', 't1', MARKER, { inlineImages: [markerAt(MARKER, MARKER, GONE)] }));
      await tickets().insertOne({ _id: 't1', tenantId: ACME, pii: { excerpt: MARKER } });

      await expiredAttachmentReferences.up(db, context);

      expect(((await tickets().findOne({ _id: 't1' }))?.['pii'] as { excerpt: string }).excerpt).toBe('(sin texto)');
    });

    it('takes the name out of an excerpt a markdown body gave', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      const markdown = `Va [contrato-juan.pdf](attachment:${GONE}) firmado`;
      await messages().insertOne(message('m1', 't1', { body: 'x', markdown }));
      await tickets().insertOne({ _id: 't1', tenantId: ACME, pii: { excerpt: markdown } });

      await expiredAttachmentReferences.up(db, context);

      expect(((await tickets().findOne({ _id: 't1' }))?.['pii'] as { excerpt: string }).excerpt).toBe('Va firmado');
    });

    it('is idempotent on a PLAIN body, with its offsets', async () => {
      await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
      const body = `${MARKER} y\nfin`;
      await messages().insertOne(mail('m1', 't1', body, { quoteStart: body.indexOf('fin'), inlineImages: [markerAt(body, MARKER, GONE)] }));

      await expiredAttachmentReferences.up(db, context);
      const first = await stored('m1');
      await expiredAttachmentReferences.up(db, context);

      expect(await stored('m1')).toEqual(first);
    });
  });

  describe('the copy a split made of a message with markers (ADR-0035 §5)', () => {
    const MARKER = '[image: contrato-juan.png]';
    const original = (body: string, tenantId = ACME): Row => message('m1', 't1', { body }, { bodyFormat: 'PLAIN', email: { messageId: `${tenantId}@x`, quoteStart: null, signatureStart: null, inlineImages: [{ start: body.indexOf(MARKER), length: MARKER.length, attachmentId: GONE }] } }, tenantId);
    const copy = (id: string, ticketId: string, body: string, tenantId = ACME): Row => message(id, ticketId, { body }, { bodyFormat: 'PLAIN', reply: null, author: { type: 'CONTACT' }, createdAt: new Date('2026-10-01T00:00:00Z') }, tenantId);
    const split = (id: string, excerpt: string, tenantId = ACME): Row => ({ _id: id, tenantId, origin: { kind: 'SPLIT', ticketId: 't1', messageId: 'm1' }, pii: { excerpt } });
    const excerptOfTicket = async (id: string) => ((await tickets().findOne({ _id: id }))?.['pii'] as { excerpt: string }).excerpt;

    it.each([['EXPIRED'], ['LINKED']])('takes the marker out of the copy and its excerpt with the file %s, since no later expiry reaches a copy without files', async (state) => {
      const body = `Hola\n${MARKER}\nGracias`;
      await attachments().insertOne(attachment(GONE, 't1', state));
      await messages().insertMany([original(body), copy('c1', 'split-1', body)]);
      await tickets().insertOne(split('split-1', `Hola ${MARKER} Gracias`));

      await expiredAttachmentReferences.up(db, context);

      expect((await stored('c1'))?.['pii']).toEqual({ body: 'Hola\nGracias' });
      expect(await excerptOfTicket('split-1')).toBe('Hola Gracias');
    });

    it('reads «(sin texto)» when the marker was all the copy said', async () => {
      await messages().insertMany([original(MARKER), copy('c1', 'split-1', MARKER)]);
      await tickets().insertOne(split('split-1', MARKER));

      await expiredAttachmentReferences.up(db, context);

      expect((await stored('c1'))?.['pii']).toEqual({ body: '(sin texto)' });
      expect(await excerptOfTicket('split-1')).toBe('(sin texto)');
    });

    it('only touches the first message of the split ticket, of its own organization, and is idempotent', async () => {
      const body = `Hola ${MARKER}`;
      await messages().insertMany([original(body), copy('c1', 'split-1', body), { ...copy('c2', 'split-1', `Sigo ${MARKER}`), createdAt: new Date('2026-10-02T00:00:00Z') }, copy('other', 'split-1', body, GLOBEX)]);
      await tickets().insertOne(split('split-1', body));

      await expiredAttachmentReferences.up(db, context);
      const first = await stored('c1');
      await expiredAttachmentReferences.up(db, context);

      expect(first?.['pii']).toEqual({ body: 'Hola' });
      expect(await stored('c1')).toEqual(first);
      expect((await stored('c2'))?.['pii']).toEqual({ body: `Sigo ${MARKER}` });
      expect((await stored('other'))?.['pii']).toEqual({ body });
    });
  });

  describe('the record of a common reply (ADR-0076 §4)', () => {
    const SOURCE = '00000000-0000-7000-8000-0000000000e1';
    const OTHER = '00000000-0000-7000-8000-0000000000e2';
    const COPY = '00000000-0000-7000-8000-0000000000e3';
    const LIVE = '00000000-0000-7000-8000-0000000000e4';
    const BODY = `Va [contrato-juan.pdf](attachment:${SOURCE}) y [otro.pdf](attachment:${OTHER})`;
    const record = (id: string, extra: Record<string, unknown> = {}, tenantId = ACME): Row => ({ _id: id, tenantId, version: 4, bodyFormat: 'MARKDOWN', attachmentIds: [SOURCE, OTHER], tickets: [{ ticketId: 't1', attachmentIds: [COPY, LIVE] }], pii: { body: BODY }, ...extra });
    const bodyOf = async (id: string) => ((await replies().findOne({ _id: id }))?.['pii'] as { body: string }).body;

    it('takes a source out when a ticket\'s copy of it expired, and keeps the version and the other source', async () => {
      await attachments().insertOne(attachment(COPY, 't1', 'EXPIRED'));
      await replies().insertOne(record('r1'));

      await expiredAttachmentReferences.up(db, context);

      expect(await replies().findOne({ _id: 'r1' })).toEqual(record('r1', { pii: { body: `Va y [otro.pdf](attachment:${OTHER})` } }));
    });

    it('takes a source out when the source itself expired, linked by a message', async () => {
      await attachments().insertOne(attachment(SOURCE, 't1', 'EXPIRED'));
      await replies().insertOne(record('r1'));

      await expiredAttachmentReferences.up(db, context);

      expect(await bodyOf('r1')).toBe(`Va y [otro.pdf](attachment:${OTHER})`);
    });

    it('leaves a record of another organization, a PLAIN one, and one whose files stay; and is idempotent', async () => {
      await attachments().insertOne(attachment(COPY, 't1', 'EXPIRED'));
      const others = [record('other-tenant', {}, GLOBEX), record('plain', { bodyFormat: 'PLAIN', pii: { body: 'Plano' } }), record('live', { tickets: [{ ticketId: 't9', attachmentIds: [LIVE, LIVE] }], attachmentIds: [SOURCE, OTHER] })];
      await replies().insertMany([...others, record('r1')]);

      await expiredAttachmentReferences.up(db, context);
      const first = await replies().findOne({ _id: 'r1' });
      await expiredAttachmentReferences.up(db, context);

      for (const row of others) expect(await replies().findOne({ _id: row._id })).toEqual(row);
      expect(await replies().findOne({ _id: 'r1' })).toEqual(first);
    });

    it('counts a record body that does not parse in the warning', async () => {
      await attachments().insertOne(attachment(COPY, 't1', 'EXPIRED'));
      await replies().insertOne(record('r1', { pii: { body: '<b>x</b>' } }));

      await expiredAttachmentReferences.up(db, context);

      expect(warnings).toEqual(['expired-attachment-references: 1 markdown message bodies do not parse and keep their text']);
    });
  });

  // A mismatch between a stored id and a reference leaves the name in the body with no error: every id here is stored as the repositories store it.
  describe('with the ids stored as BSON UUIDs, as every repository stores them', () => {
    const uuid = (id: string) => new mongo.UUID(id);
    const TENANT = '00000000-0000-7000-8000-0000000000a0';
    const TICKET = '00000000-0000-7000-8000-0000000000b1';
    const SPLIT = '00000000-0000-7000-8000-0000000000b2';
    const MESSAGE = '00000000-0000-7000-8000-0000000000c1';
    const COPY = '00000000-0000-7000-8000-0000000000c2';
    const RECORD = '00000000-0000-7000-8000-0000000000d1';
    const MARKER = '[image: contrato-juan.png]';
    const insertRaw = (name: string, row: Record<string, unknown>) => db.collection(name).insertOne(row);
    const rawOf = (name: string, id: string) => db.collection(name).findOne({ _id: uuid(id) } as never);
    const goneFile = () => insertRaw('attachments', { _id: uuid(GONE), tenantId: uuid(TENANT), ticketId: uuid(TICKET), state: 'EXPIRED' });

    it.each([
      ['in the case it was stored', GONE],
      ['in upper case', GONE.toUpperCase()],
    ])('takes out a markdown reference written %s', async (_, reference) => {
      await goneFile();
      await insertRaw('messages', { _id: uuid(MESSAGE), tenantId: uuid(TENANT), ticketId: uuid(TICKET), bodyFormat: 'MARKDOWN', pii: { body: 'x', markdown: `Va [contrato-juan.pdf](attachment:${reference}) firmado` } });

      await expiredAttachmentReferences.up(db, context);

      expect((await rawOf('messages', MESSAGE))?.['pii']).toEqual({ body: 'Va firmado', markdown: 'Va firmado' });
    });

    it('takes out the marker registered with a Binary id, and the excerpt follows on a ticket stored by a Binary id', async () => {
      await goneFile();
      const body = `Hola ${MARKER}`;
      await insertRaw('messages', { _id: uuid(MESSAGE), tenantId: uuid(TENANT), ticketId: uuid(TICKET), bodyFormat: 'PLAIN', pii: { body }, email: { quoteStart: null, signatureStart: null, inlineImages: [{ start: 5, length: MARKER.length, attachmentId: uuid(GONE) }] } });
      await insertRaw('tickets', { _id: uuid(TICKET), tenantId: uuid(TENANT), pii: { excerpt: body } });

      await expiredAttachmentReferences.up(db, context);

      expect((await rawOf('messages', MESSAGE))?.['pii']).toEqual({ body: 'Hola' });
      expect((await rawOf('tickets', TICKET))?.['pii']).toEqual({ excerpt: 'Hola' });
    });

    it('takes the marker out of a split copy whose origin is a Binary id', async () => {
      const body = `Hola ${MARKER}`;
      await insertRaw('messages', { _id: uuid(MESSAGE), tenantId: uuid(TENANT), ticketId: uuid(TICKET), bodyFormat: 'PLAIN', pii: { body }, email: { inlineImages: [{ start: 5, length: MARKER.length, attachmentId: uuid(GONE) }] } });
      await insertRaw('messages', { _id: uuid(COPY), tenantId: uuid(TENANT), ticketId: uuid(SPLIT), bodyFormat: 'PLAIN', pii: { body }, createdAt: new Date('2026-10-01T00:00:00Z') });
      await insertRaw('tickets', { _id: uuid(SPLIT), tenantId: uuid(TENANT), origin: { kind: 'SPLIT', ticketId: uuid(TICKET) }, pii: { excerpt: body } });

      await expiredAttachmentReferences.up(db, context);

      expect((await rawOf('messages', COPY))?.['pii']).toEqual({ body: 'Hola' });
    });

    it('takes a source out of a common reply\'s record, whose positions tie a Binary copy to a Binary source', async () => {
      await goneFile();
      await insertRaw('common_replies', { _id: uuid(RECORD), tenantId: uuid(TENANT), bodyFormat: 'MARKDOWN', attachmentIds: [uuid(KEPT)], tickets: [{ ticketId: uuid(TICKET), attachmentIds: [uuid(GONE)] }], pii: { body: `Va [contrato-juan.pdf](attachment:${KEPT.toUpperCase()}) firmado` } });

      await expiredAttachmentReferences.up(db, context);

      expect((await rawOf('common_replies', RECORD))?.['pii']).toEqual({ body: 'Va firmado' });
    });
  });

  it('reads «(sin texto)» in an excerpt whose body the rewrite left with nothing but blanks', async () => {
    await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
    const body = '[image: contrato-juan.png]\n\n\n[image: contrato-juan.png]';
    await messages().insertOne(message('m1', 't1', { body }, { bodyFormat: 'PLAIN', email: { quoteStart: null, signatureStart: null, inlineImages: [{ start: 0, length: 26, attachmentId: GONE }] } }));
    await tickets().insertOne({ _id: 't1', tenantId: ACME, pii: { excerpt: '[image: contrato-juan.png] [image: contrato-juan.png]' } });

    await expiredAttachmentReferences.up(db, context);

    expect(((await stored('m1'))?.['pii'] as { body: string }).body.trim()).toBe('');
    expect(((await tickets().findOne({ _id: 't1' }))?.['pii'] as { excerpt: string }).excerpt).toBe('(sin texto)');
  });

  it('takes out the whole marker of a registered label with a closing bracket in it, and leaves a remote image\'s', async () => {
    await attachments().insertOne(attachment(GONE, 't1', 'EXPIRED'));
    const body = '[image: foto [1].png] ya\n> [image: foto [1].png]\n> [image: logo [1].png]';
    await messages().insertOne(message('m1', 't1', { body }, { bodyFormat: 'PLAIN', email: { quoteStart: null, signatureStart: null, inlineImages: [{ start: 0, length: 21, attachmentId: GONE }] } }));

    await expiredAttachmentReferences.up(db, context);

    expect((await stored('m1'))?.['pii']).toEqual({ body: ' ya\n> [image: logo [1].png]' });
  });

  it('does nothing on a database without expired files', async () => {
    await messages().insertOne(message('m1', 't1', { body: 'x', markdown: NAMING }));
    await expiredAttachmentReferences.up(db, context);
    expect(((await stored('m1'))?.['pii'] as { markdown: string }).markdown).toBe(NAMING);
  });
});
