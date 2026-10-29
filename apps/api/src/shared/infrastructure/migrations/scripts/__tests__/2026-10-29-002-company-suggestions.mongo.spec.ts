import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { fromBinary, toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { companySuggestions } from '../2026-10-29-002-company-suggestions.js';

const TENANT_A = toBinary('00000000-0000-7000-8000-0000000000a1');
const TENANT_B = toBinary('00000000-0000-7000-8000-0000000000b1');
const COMPANY = toBinary('00000000-0000-7000-8000-0000000000c1');
let next = 0;
const anId = (): Binary => toBinary(`00000000-0000-7000-8000-${(next += 1).toString(16).padStart(12, '0')}`);

/** A contact as it is stored once `2026-10-29-001` ran: the domain of its address under `pii`. Only the fields that matter. */
const aContact = (tenantId: Binary, emailDomain: string | null, companyId: Binary | null = null): Record<string, unknown> => ({
  _id: anId(), tenantId, companyId, pii: { email: emailDomain === null ? null : `someone@${emailDomain}`, displayName: 'Jane Doe', emailDomain },
});

interface SuggestionRow {
  _id: Binary;
  tenantId: Binary;
  domain: string;
  contactCount: number;
  dismissed: boolean;
}

/** ADR-0092 §3: the suggestions of companies of the contacts already stored, so that the list is not empty until each contact changes. */
describe('migration 2026-10-29-002-company-suggestions', () => {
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
    await Promise.all(['contacts', 'companies', 'company_suggestions'].map((name) => db.collection(name).deleteMany({})));
  });

  const rows = async (): Promise<Array<[string, string, number, boolean]>> =>
    (await db.collection<SuggestionRow>('company_suggestions').find({}).toArray())
      .map((row): [string, string, number, boolean] => [fromBinary(row.tenantId), row.domain, row.contactCount, row.dismissed])
      .sort((a, b) => `${a[0]}${a[1]}`.localeCompare(`${b[0]}${b[1]}`));

  it('is registered for every organization location, after the migration that stores the domains', () => {
    expect(MIGRATIONS).toContain(companySuggestions);
    expect(companySuggestions.target).toBe('organization');
    expect(companySuggestions.id > '2026-10-29-001-contact-email-domain').toBe(true);
  });

  it('counts the contacts without company of each domain, per tenant; never a free provider, a domain a company owns, or a contact with a company', async () => {
    await db.collection<{ _id: Binary; [field: string]: unknown }>('companies').insertOne({ _id: COMPANY, tenantId: TENANT_A, name: 'Owned', domains: ['owned.example.com'] });
    await db.collection('contacts').insertMany([
      aContact(TENANT_A, 'acme.example.com'), aContact(TENANT_A, 'acme.example.com'), aContact(TENANT_A, 'acme.example.com', COMPANY),
      aContact(TENANT_A, 'owned.example.com'), aContact(TENANT_A, 'gmail.com'), aContact(TENANT_A, 'GMAIL.com'), aContact(TENANT_A, null),
      aContact(TENANT_B, 'acme.example.com'), aContact(TENANT_B, 'owned.example.com'),
    ]);

    await companySuggestions.up(db, { tenantIds: [TENANT_A, TENANT_B] }, 2);

    expect(await rows()).toEqual([
      [fromBinary(TENANT_A), 'acme.example.com', 2, false],
      [fromBinary(TENANT_B), 'acme.example.com', 1, false],
      [fromBinary(TENANT_B), 'owned.example.com', 1, false], // the company owns it in tenant A only
    ]);
    const ids = (await db.collection('company_suggestions').find({}).toArray()).map((row) => row._id as unknown as Binary);
    expect(ids.every((id) => id.sub_type === 4)).toBe(true);
  });

  it('is idempotent and keeps what a row has: running again writes the same counts, the ids and a dismissal stay', async () => {
    await db.collection('contacts').insertMany([aContact(TENANT_A, 'acme.example.com'), aContact(TENANT_A, 'beta.example.com')]);
    await companySuggestions.up(db);
    await db.collection('company_suggestions').updateOne({ domain: 'beta.example.com' }, { $set: { dismissed: true } });
    const before = await db.collection('company_suggestions').find({}).sort({ domain: 1 }).toArray();

    await companySuggestions.up(db);

    expect(await db.collection('company_suggestions').find({}).sort({ domain: 1 }).toArray()).toEqual(before);
  });

  it('runs on a database with no contacts', async () => {
    await expect(companySuggestions.up(db)).resolves.toBeUndefined();
    expect(await db.collection('company_suggestions').countDocuments({})).toBe(0);
  });
});
