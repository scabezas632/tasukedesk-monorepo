import { parseMessageMarkdown, toPlainText } from '@tasuke/contracts/message-markdown';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { checkCannedResponseMarkdown, parseCannedResponseTemplate, renderCannedResponse } from '../../../kernel/canned-response-template.js';
import type { MigrationDb } from '../migration.js';
import { quickRepliesMarkdown } from '../scripts/2026-10-30-002-quick-replies-markdown.js';

/** The part of a stored quick reply this spec reads and writes. */
interface ReplyRow {
  _id: string;
  text: string;
  [field: string]: unknown;
}

/** A quick reply as it was stored before ADR-0087: a plain text, no `textFormat`. Only the fields that matter. */
const aReplyDoc = (id: string, text: string, extra: Record<string, unknown> = {}): ReplyRow => ({ _id: id, tenantId: 'tenant-a', title: `Respuesta ${id}`, titleKey: `respuesta ${id}`, status: 'ACTIVE', attachments: [], text, ...extra });

/** What the migration writes for the indentation of a line, so that it stays visible. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

const PLAIN_TEXTS = [
  'Hola {{contact.firstName}}, tu ticket {{ ticket.number }} quedó *resuelto* (50% de descuento).',
  '# no es un título\n- ni una lista\n1. ni una enumerada\n> ni una cita\n  con sangría',
  'Escribinos a <soporte@acme.example> & [mirá esto](https://acme.example) `sin código` ~~ni tachado~~ ++ni subrayado++ \\ barra',
  'Línea con espacios al final   \n\nOtro párrafo',
];

/** ADR-0087 §1, §6: the quick replies stored as plain text become markdown that reads exactly as before. */
describe('migration 2026-10-30-002-quick-replies-markdown', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection('canned_responses').deleteMany({});
  });

  const rows = async (): Promise<ReplyRow[]> => db.collection<ReplyRow>('canned_responses').find({}).sort({ _id: 1 }).toArray();

  it('runs on every organization location', () => {
    expect(quickRepliesMarkdown.id).toBe('2026-10-30-002-quick-replies-markdown');
    expect(quickRepliesMarkdown.target).toBe('organization');
  });

  it('escapes each plain text into markdown of the subset that reads as the same text, keeps its fields and marks it', async () => {
    await db.collection<ReplyRow>('canned_responses').insertMany(PLAIN_TEXTS.map((text, n) => aReplyDoc(`r${String(n)}`, text)));
    await quickRepliesMarkdown.up(db);
    const migrated = await rows();
    expect(migrated.map((row) => row['textFormat'])).toEqual(PLAIN_TEXTS.map(() => 'MARKDOWN'));
    migrated.forEach((row, n) => {
      const original = PLAIN_TEXTS[n] ?? '';
      const parsed = parseMessageMarkdown(row.text);
      expect(parsed.ok).toBe(true);
      // What a reader sees is the plain text of before, but for the blanks a line ended with.
      if (parsed.ok) expect(toPlainText(parsed.document).replaceAll(NO_BREAK_SPACE, ' ')).toBe(original.replace(/[ \t]+$/gm, ''));
      // It is a quick reply text this build saves: the subset, its fields and its limit.
      expect(parseCannedResponseTemplate(row.text).isOk()).toBe(true);
      expect(checkCannedResponseMarkdown(row.text, []).isOk()).toBe(true);
    });
    expect(migrated[0]?.text).toBe('Hola {{contact.firstName}}, tu ticket {{ ticket.number }} quedó \\*resuelto\\* (50% de descuento).');
    expect(renderCannedResponse(migrated[0]?.text ?? '', { contactFirstName: 'Ana', ticketNumber: 'IBU-1', productName: 'P', agentDisplayName: 'Ada' })).toBe('Hola Ana, tu ticket IBU-1 quedó \\*resuelto\\* (50% de descuento).');
  });

  it('keeps everything else of the reply', async () => {
    await db.collection<ReplyRow>('canned_responses').insertOne(aReplyDoc('kept', 'Hola', { shortcut: 'hola', topicIds: ['t1'], version: 3 }));
    await quickRepliesMarkdown.up(db);
    expect(await rows()).toEqual([{ ...aReplyDoc('kept', 'Hola', { shortcut: 'hola', topicIds: ['t1'], version: 3 }), textFormat: 'MARKDOWN' }]);
  });

  it('never escapes a reply already marked (migrated, or saved by this build), and running again changes nothing', async () => {
    await db.collection<ReplyRow>('canned_responses').insertMany([aReplyDoc('saved', '**Ya en markdown**', { textFormat: 'MARKDOWN' }), aReplyDoc('old', 'Con *asteriscos*')]);
    await quickRepliesMarkdown.up(db);
    const once = await rows();
    await quickRepliesMarkdown.up(db);
    expect(await rows()).toEqual(once);
    expect(once.map((row) => row.text)).toEqual(['Con \\*asteriscos\\*', '**Ya en markdown**']);
  });

  it('marks an empty text (a reply that carries files only) and runs on a location with no replies', async () => {
    await quickRepliesMarkdown.up(db);
    expect(await rows()).toEqual([]);
    await db.collection<ReplyRow>('canned_responses').insertOne(aReplyDoc('files-only', ''));
    await quickRepliesMarkdown.up(db);
    expect(await rows()).toMatchObject([{ text: '', textFormat: 'MARKDOWN' }]);
  });
});
