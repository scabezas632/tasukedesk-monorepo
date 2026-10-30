import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import type { MigrationDb } from '../migration.js';
import { messageSearchText } from '../scripts/2026-10-30-003-message-search-text.js';

/** The part of a stored message this spec reads and writes. */
interface MessageRow {
  _id: string;
  bodyFormat?: string;
  pii: Record<string, unknown>;
  [field: string]: unknown;
}

const FILE = '00000000-0000-7000-8000-0000000000f7';
const MARKDOWN = `La **factura** de [marzo](https://portal.example/facturas) y ![el recibo](attachment:${FILE})`;

/** A message as it is stored before its search form: a markdown body in `pii.body`, no `pii.markdown`. Only the fields that matter. */
const aMessageDoc = (id: string, pii: Record<string, unknown>, bodyFormat?: string): MessageRow => ({ _id: id, tenantId: 'tenant-a', visibility: 'INTERNAL', ...(bodyFormat === undefined ? {} : { bodyFormat }), pii });

/** ADR-0087 §9: a markdown message stored before its search form gets it in `pii.body`, which the text indexes read, and keeps its markdown in `pii.markdown`. */
describe('migration 2026-10-30-003-message-search-text', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  const warnings: string[] = [];
  const context = { tenantIds: [], log: { warn: (message: string) => warnings.push(message) } };
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection('messages').deleteMany({});
    warnings.length = 0;
  });

  const piiOf = async (id: string): Promise<Record<string, unknown> | undefined> => (await db.collection<MessageRow>('messages').findOne({ _id: id }))?.pii;

  it('runs on every organization location', () => {
    expect(messageSearchText.id).toBe('2026-10-30-003-message-search-text');
    expect(messageSearchText.target).toBe('organization');
  });

  it('moves the markdown of a markdown message to `pii.markdown` and writes its search form in `pii.body`, keeping the rest of `pii`', async () => {
    await db.collection<MessageRow>('messages').insertOne(aMessageDoc('note', { body: MARKDOWN, senderName: 'Ana' }, 'MARKDOWN'));
    await messageSearchText.up(db, context);
    expect(await piiOf('note')).toEqual({ body: 'La factura de marzo y el recibo', markdown: MARKDOWN, senderName: 'Ana' });
  });

  it('leaves a plain message, and one stored before the format (no `bodyFormat`), untouched: its body is its own search form', async () => {
    await db.collection<MessageRow>('messages').insertMany([aMessageDoc('plain', { body: 'Mi **factura**' }, 'PLAIN'), aMessageDoc('old', { body: 'Mi **factura**' })]);
    await messageSearchText.up(db, context);
    expect(await piiOf('plain')).toEqual({ body: 'Mi **factura**' });
    expect(await piiOf('old')).toEqual({ body: 'Mi **factura**' });
  });

  it('is idempotent: a second run, or a message already saved with its search form, keeps what it has', async () => {
    await db.collection<MessageRow>('messages').insertMany([
      aMessageDoc('note', { body: MARKDOWN }, 'MARKDOWN'),
      aMessageDoc('saved', { body: 'ya en forma de búsqueda', markdown: '**ya** en forma de búsqueda' }, 'MARKDOWN'),
    ]);
    await messageSearchText.up(db, context);
    await messageSearchText.up(db, context);
    expect(await piiOf('note')).toEqual({ body: 'La factura de marzo y el recibo', markdown: MARKDOWN });
    expect(await piiOf('saved')).toEqual({ body: 'ya en forma de búsqueda', markdown: '**ya** en forma de búsqueda' });
  });

  it('goes through more messages than a page, page after page', async () => {
    await db.collection<MessageRow>('messages').insertMany(Array.from({ length: 7 }, (_, n) => aMessageDoc(`note-${String(n)}`, { body: `**nota** ${String(n)}` }, 'MARKDOWN')));
    await messageSearchText.up(db, context, 3);
    const rows = await db.collection<MessageRow>('messages').find({}).toArray();
    expect(rows.map((row) => row.pii)).toEqual(Array.from({ length: 7 }, (_, n) => ({ body: `nota ${String(n)}`, markdown: `**nota** ${String(n)}` })));
  });

  it('leaves a body that does not parse as it is and warns with a count only, never its id or its text, and goes on with the rest', async () => {
    await db.collection<MessageRow>('messages').insertMany([aMessageDoc('broken', { body: '<b>factura</b>' }, 'MARKDOWN'), aMessageDoc('note', { body: '**nota**' }, 'MARKDOWN')]);
    await messageSearchText.up(db, context, 1);
    expect(await piiOf('broken')).toEqual({ body: '<b>factura</b>' });
    expect(await piiOf('note')).toEqual({ body: 'nota', markdown: '**nota**' });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toMatch(/broken|factura/);
    expect(warnings[0]).toMatch(/\b1\b/);
  });

  it('does nothing on a location without messages', async () => {
    await expect(messageSearchText.up(db, context)).resolves.toBeUndefined();
  });
});
