import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { DIRECTORY_COLLECTIONS } from '../../../directory/directory.schema.js';
import { PERSONAL_ACCESS_TOKENS_COLLECTION, PersonalAccessTokenSchema } from '../../../../../identity/infrastructure/persistence/personal-access-token.schema.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { personalAccessTokens } from '../2026-12-02-001-personal-access-tokens.js';
import { directoryPersonalAccessTokens } from '../2026-12-02-002-directory-personal-access-tokens.js';

/** ADR-0131 §2: the collection of the personal access tokens and its indexes exist on every location of the organizations' data, and the directory's collection of their hashes in the directory database. */
describe('migration 2026-12-02-001-personal-access-tokens', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  let directoryDb: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
    directoryDb = database.directory.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection(PERSONAL_ACCESS_TOKENS_COLLECTION).drop().catch(() => undefined);
    await directoryDb.collection(DIRECTORY_COLLECTIONS.personalAccessTokens).drop().catch(() => undefined);
  });

  const collectionNames = async (target: MigrationDb): Promise<string[]> => (await target.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);

  it('are in the registry of this build, each for its own database', () => {
    expect(MIGRATIONS).toContain(personalAccessTokens);
    expect(MIGRATIONS).toContain(directoryPersonalAccessTokens);
    expect([personalAccessTokens.target, directoryPersonalAccessTokens.target]).toEqual(['organization', 'directory']);
  });

  it('builds the indexes the schema declares, under the same names, and runs again as a no-op', async () => {
    await personalAccessTokens.up(db, { tenantIds: [] });
    await personalAccessTokens.up(db, { tenantIds: [] });
    const built = (await db.collection(PERSONAL_ACCESS_TOKENS_COLLECTION).indexes()).filter((index) => index.name !== '_id_');
    const declared = PersonalAccessTokenSchema.indexes().map(([key, options]) => ({ name: options?.name, key, unique: options?.unique === true }));
    expect(built.map((index) => ({ name: index.name, key: index.key, unique: index.unique === true })).sort((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual(
      declared.sort((a, b) => String(a.name).localeCompare(String(b.name))),
    );
  });

  it('leaves a token already stored as it was', async () => {
    await db.collection(PERSONAL_ACCESS_TOKENS_COLLECTION).insertOne({ _id: 't1' as never, tenantId: 'tenant-a', prefix: '0123456789abcdef', secretHash: 'h' });
    await personalAccessTokens.up(db, { tenantIds: [] });
    expect(await db.collection(PERSONAL_ACCESS_TOKENS_COLLECTION).find().toArray()).toEqual([{ _id: 't1', tenantId: 'tenant-a', prefix: '0123456789abcdef', secretHash: 'h' }]);
  });

  it('creates the directory collection of the hashes, and runs again as a no-op', async () => {
    await directoryPersonalAccessTokens.up(directoryDb);
    await directoryPersonalAccessTokens.up(directoryDb);
    expect(await collectionNames(directoryDb)).toContain(DIRECTORY_COLLECTIONS.personalAccessTokens);
    expect((await directoryDb.collection(DIRECTORY_COLLECTIONS.personalAccessTokens).indexes()).map((i) => i.name)).toEqual(['_id_']);
  });
});
