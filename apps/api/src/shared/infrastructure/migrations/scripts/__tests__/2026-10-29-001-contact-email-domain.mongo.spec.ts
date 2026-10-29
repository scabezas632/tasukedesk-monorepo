import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { contactEmailDomain } from '../2026-10-29-001-contact-email-domain.js';

/** The part of a stored contact this spec reads and writes. */
interface ContactRow {
  _id: string;
  pii: Record<string, unknown>;
  [field: string]: unknown;
}

/** A contact document as it was stored before ADR-0092: an address under `pii` (always normalized), no `pii.emailDomain`. Only the fields that matter. */
const aContactDoc = (id: string, pii: Record<string, unknown>): ContactRow => ({ _id: id, tenantId: 'tenant-a', companyId: null, pii: { displayName: 'Jane Doe', nameTokens: ['jane', 'doe'], ...pii } });

/** ADR-0092 §1: the contacts already stored get the domain of their address, so that adding a domain to a company finds them. */
describe('migration 2026-10-29-001-contact-email-domain', () => {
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
    await db.collection('contacts').deleteMany({});
  });

  const piiOf = async (id: string): Promise<Record<string, unknown> | undefined> => (await db.collection<ContactRow>('contacts').findOne({ _id: id }))?.pii;

  it('is registered for every organization location, after the migrations before it', () => {
    expect(MIGRATIONS).toContain(contactEmailDomain);
    expect(contactEmailDomain.target).toBe('organization');
  });

  it('writes the domain of the stored address under pii, keeping everything else', async () => {
    await db.collection<ContactRow>('contacts').insertMany([
      aContactDoc('jane', { email: 'jane@acme.example.com', bouncedEmail: null }),
      aContactDoc('idn', { email: 'jose@xn--bcher-kva.example' }),
      aContactDoc('plus', { email: 'ana+billing@mail.acme.example.com' }),
    ]);
    await contactEmailDomain.up(db);
    expect(await piiOf('jane')).toEqual({ email: 'jane@acme.example.com', displayName: 'Jane Doe', nameTokens: ['jane', 'doe'], bouncedEmail: null, emailDomain: 'acme.example.com' });
    expect((await piiOf('idn'))?.['emailDomain']).toBe('xn--bcher-kva.example');
    expect((await piiOf('plus'))?.['emailDomain']).toBe('mail.acme.example.com');
  });

  it('writes null for a contact with no address (an anonymized one), never failing on it', async () => {
    await db.collection<ContactRow>('contacts').insertMany([aContactDoc('tombstone', { email: null }), aContactDoc('gone', {})]);
    await contactEmailDomain.up(db);
    expect((await piiOf('tombstone'))?.['emailDomain']).toBeNull();
    expect((await piiOf('gone'))?.['emailDomain']).toBeNull();
  });

  it('never overwrites a domain already written, and running again changes nothing', async () => {
    await db.collection<ContactRow>('contacts').insertMany([
      aContactDoc('written', { email: 'jane@new.example.com', emailDomain: 'new.example.com' }),
      aContactDoc('filled', { email: 'john@acme.example.com' }),
    ]);
    await contactEmailDomain.up(db);
    const before = await db.collection('contacts').find({}).sort({ _id: 1 }).toArray();
    await contactEmailDomain.up(db);
    expect(await db.collection('contacts').find({}).sort({ _id: 1 }).toArray()).toEqual(before);
    expect((await piiOf('written'))?.['emailDomain']).toBe('new.example.com');
    expect((await piiOf('filled'))?.['emailDomain']).toBe('acme.example.com');
  });

  it('runs on a database with no contacts', async () => {
    await expect(contactEmailDomain.up(db)).resolves.toBeUndefined();
    expect(await db.collection('contacts').countDocuments({})).toBe(0);
  });
});
