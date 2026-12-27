import type { Connection } from 'mongoose';
import { DIRECTORY_COLLECTIONS, directoryModelsOf } from '../../src/shared/infrastructure/directory/directory.schema.js';
import { DIRECTORY_CONNECTION } from '../../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { TestApp } from './app.js';
import type { DirectoryModels } from '../../src/shared/infrastructure/directory/directory.schema.js';
import { MongoGlobalDirectory } from '../../src/shared/infrastructure/directory/mongo-global-directory.js';
import type { TestDatabase } from './mongo.js';
import { testTenants } from './tenant.js';

/** The global directory of a contract test's database (ADR-0030 §3), in the tenant of the test context, with its collections and indexes created. */
export async function testDirectory(db: TestDatabase): Promise<{ directory: MongoGlobalDirectory; models: DirectoryModels; reset: () => Promise<void> }> {
  const models = directoryModelsOf(db.directory);
  await Promise.all([models.products.init(), models.productGroups.init(), models.customerIssuers.init(), models.apiKeys.init(), models.personalAccessTokens.init(), models.monitoringKeys.init(), models.agentIdentities.init()]);
  return {
    directory: new MongoGlobalDirectory(models, db.directory, testTenants),
    models,
    reset: async () => {
      await Promise.all([models.products.deleteMany({}), models.productGroups.deleteMany({}), models.customerIssuers.deleteMany({}), models.apiKeys.deleteMany({}), models.personalAccessTokens.deleteMany({}), models.monitoringKeys.deleteMany({}), models.agentIdentities.deleteMany({})]);
    },
  };
}

/**
 * Empties the global directory of a test app (ADR-0030 §3) but its tenants: what a test that empties the tenants' collections between cases must do too, or the
 * entries of the products, groups, keys and agents it deleted would outlive them (an issuer would stay taken by a product that is gone).
 */
export async function clearDirectory(app: TestApp): Promise<void> {
  const directory = app.get<Connection>(DIRECTORY_CONNECTION);
  await Promise.all(
    [DIRECTORY_COLLECTIONS.products, DIRECTORY_COLLECTIONS.productGroups, DIRECTORY_COLLECTIONS.customerIssuers, DIRECTORY_COLLECTIONS.apiKeys, DIRECTORY_COLLECTIONS.personalAccessTokens, DIRECTORY_COLLECTIONS.monitoringKeys, DIRECTORY_COLLECTIONS.agentIdentities].map((name) => directory.collection(name).deleteMany({})),
  );
}
