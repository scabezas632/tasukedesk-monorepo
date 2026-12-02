import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoPersonalAccessTokenReader, PERSONAL_ACCESS_TOKEN_LIST_PROJECTION, PERSONAL_ACCESS_TOKEN_LIST_SORT, personalAccessTokenListFilter } from '../mongo-personal-access-token.reader.js';
import { MongoPersonalAccessTokenRepository } from '../mongo-personal-access-token.repository.js';
import { PersonalAccessTokenSchema } from '../personal-access-token.schema.js';
import type { PersonalAccessTokenDoc } from '../personal-access-token.schema.js';
import { personalAccessTokenReaderContract } from './personal-access-token.reader.contract.js';

describe('MongoPersonalAccessTokenReader', () => {
  let db: TestDatabase;
  let tokens: Model<PersonalAccessTokenDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoPersonalAccessTokenRepository;
  let resetDirectory: () => Promise<void>;
  let reader: MongoPersonalAccessTokenReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    tokens = db.connection.model<PersonalAccessTokenDoc>('PersonalAccessToken', PersonalAccessTokenSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tokens.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    schemas.register('identity.personal-access-token-created', z.object({}).passthrough()); // the payload is not what this spec is about
    schemas.register('identity.personal-access-token-revoked', z.object({}).passthrough());
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    repository = new MongoPersonalAccessTokenRepository(scoped(tokens), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), built.directory);
    reader = new MongoPersonalAccessTokenReader(scoped(tokens));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tokens.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  personalAccessTokenReaderContract(() => Promise.resolve({ reader, repository, reset }));

  describe('what it asks the store', () => {
    it('does not read the hash of the secret: the projection leaves it out (golden rule 10)', () => {
      expect(Object.keys(PERSONAL_ACCESS_TOKEN_LIST_PROJECTION)).not.toContain('secretHash');
      expect(PERSONAL_ACCESS_TOKEN_LIST_SORT).toEqual({ _id: -1 });
    });

    it('builds the keyset filter from canonical ids, and nothing at all for an id that is not one', () => {
      const agent = '00000000-0000-7000-8000-00000000A901';
      const after = '00000000-0000-7000-8000-0000000000ff';
      expect(personalAccessTokenListFilter({ limit: 5 })).toEqual({});
      expect(personalAccessTokenListFilter({ agentId: agent, after, limit: 5 })).toEqual({ agentId: toBinary(agent.toLowerCase()), _id: { $lt: toBinary(after) } });
      expect(personalAccessTokenListFilter({ agentId: 'someone', limit: 5 })).toBeUndefined();
      expect(personalAccessTokenListFilter({ after: 'x', limit: 5 })).toBeUndefined();
    });
  });
});
