import { parseMessageMarkdown, toPlainText } from '@tasuke/contracts/message-markdown';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { parseSignatureTemplate } from '../../../kernel/reply-signature.js';
import type { MigrationDb } from '../migration.js';
import { signatureMarkdown } from '../scripts/2026-10-30-001-signature-markdown.js';

/** The part of a stored product this spec reads and writes. */
interface ProductRow {
  _id: string;
  replySettings?: { signature?: string | null; signatureFormat?: string; [field: string]: unknown } | null;
  [field: string]: unknown;
}

const PLAIN = '**Ada** <ada@acme.example> & {{agent.displayName}}\n# Soporte {{team.name}}\n1. [Acme](https://acme.example) `x` ~~y~~ ++z++ _w_ \\ |';
const replySettingsOf = (signature: string | null, extra: Record<string, unknown> = {}) => ({ undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature, customerLanguage: 'es', quoteMode: 'NONE', ...extra });

/** ADR-0087 §1: the signatures stored as plain text become markdown that reads exactly as before, their smart fields intact; run twice, nothing changes. */
describe('migration 2026-10-30-001-signature-markdown', () => {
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
    await db.collection('products').deleteMany({});
  });

  const products = () => db.collection<ProductRow>('products');
  const signatureOf = async (id: string) => (await products().findOne({ _id: id }))?.replySettings?.signature;

  it('runs in every organization location, with its id', () => {
    expect([signatureMarkdown.id, signatureMarkdown.target]).toEqual(['2026-10-30-001-signature-markdown', 'organization']);
  });

  it('escapes a plain signature so it reads exactly as before, keeps its smart fields, and marks it as markdown', async () => {
    await products().insertOne({ _id: 'plain', tenantId: 't', replySettings: replySettingsOf(PLAIN) });
    await signatureMarkdown.up(db);

    const stored = await products().findOne({ _id: 'plain' });
    const signature = stored?.replySettings?.signature as string;
    expect(stored?.replySettings?.signatureFormat).toBe('MARKDOWN');
    expect(signature).toContain('{{agent.displayName}}');
    expect(signature).toContain('{{team.name}}');
    const parsed = parseMessageMarkdown(signature);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(toPlainText(parsed.document)).toBe(PLAIN.replace(/ +$/gm, ''));
    expect(parseSignatureTemplate(signature).isOk()).toBe(true); // what the domain accepts now, within the new limit
    expect(stored?.replySettings).toMatchObject({ undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', customerLanguage: 'es', quoteMode: 'NONE' });
  });

  it('fits a plain signature at the old limit of 1,000 characters into the new one of 2,000, however many marks it has', async () => {
    const worst = '*'.repeat(1000);
    await products().insertOne({ _id: 'worst', replySettings: replySettingsOf(worst) });
    await signatureMarkdown.up(db);
    expect(parseSignatureTemplate((await signatureOf('worst')) as string).isOk()).toBe(true);
  });

  it('is idempotent: a second run escapes nothing again', async () => {
    await products().insertOne({ _id: 'plain', replySettings: replySettingsOf(PLAIN) });
    await signatureMarkdown.up(db);
    const once = await signatureOf('plain');
    await signatureMarkdown.up(db);
    expect(await signatureOf('plain')).toBe(once);
  });

  it('leaves alone a signature already written as markdown, a product without a signature and one without reply settings', async () => {
    await products().insertMany([
      { _id: 'markdown', replySettings: replySettingsOf('**{{agent.displayName}}**', { signatureFormat: 'MARKDOWN' }) },
      { _id: 'none', replySettings: replySettingsOf(null) },
      { _id: 'unset', replySettings: null },
      { _id: 'absent' },
    ]);
    await signatureMarkdown.up(db);
    expect(await signatureOf('markdown')).toBe('**{{agent.displayName}}**');
    expect((await products().findOne({ _id: 'none' }))?.replySettings).toEqual(replySettingsOf(null));
    expect((await products().findOne({ _id: 'unset' }))?.replySettings).toBeNull();
    expect(await products().findOne({ _id: 'absent' })).toEqual({ _id: 'absent' });
  });

  it('does nothing on a database with no products', async () => {
    await expect(signatureMarkdown.up(db)).resolves.toBeUndefined();
  });
});
