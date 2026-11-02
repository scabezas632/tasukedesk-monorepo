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
  const stored = (id: string) => messages().findOne({ _id: id });

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all([messages().deleteMany({}), attachments().deleteMany({})]);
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

  it('does nothing on a database without expired files', async () => {
    await messages().insertOne(message('m1', 't1', { body: 'x', markdown: NAMING }));
    await expiredAttachmentReferences.up(db, context);
    expect(((await stored('m1'))?.['pii'] as { markdown: string }).markdown).toBe(NAMING);
  });
});
