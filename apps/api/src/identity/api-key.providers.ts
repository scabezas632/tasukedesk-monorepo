import { Logger } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { safeErrorCode } from '../shared/infrastructure/safe-error-code.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { ApiKeyAdministrationPolicy } from './application/api-key-administration.policy.js';
import { AuthenticateApiKey } from './application/authenticate-api-key.js';
import { CreateApiKey } from './application/create-api-key.js';
import { ListApiKeys } from './application/list-api-keys.js';
import type { ApiKeyReader } from './application/ports/api-key.reader.js';
import type { ApiKeySecrets } from './application/ports/api-key-secrets.js';
import type { ProductExistenceQuery } from './application/ports/product-existence.query.js';
import { RevokeApiKey } from './application/revoke-api-key.js';
import type { ApiKeyRepository } from './domain/api-key.repository.js';
import { API_KEY_MODEL, API_KEY_READER, API_KEY_REPOSITORY, API_KEY_SECRETS } from './api-key.tokens.js';
import { PRODUCT_EXISTENCE_QUERY } from './identity.tokens.js';
import { CryptoApiKeySecrets } from './infrastructure/crypto-api-key-secrets.js';
import { ApiKeySchema } from './infrastructure/persistence/api-key.schema.js';
import type { ApiKeyDoc } from './infrastructure/persistence/api-key.schema.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { GLOBAL_DIRECTORY } from '../shared/infrastructure/directory/directory.tokens.js';
import type { GlobalDirectory } from '../shared/infrastructure/directory/global-directory.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { MongoApiKeyReader } from './infrastructure/persistence/mongo-api-key.reader.js';
import { ApiKeyProductEraser } from './infrastructure/persistence/api-key-product-eraser.js';
import { productEraserRegistration } from '../products/product-erasure.module.js';
import { MongoApiKeyRepository } from './infrastructure/persistence/mongo-api-key.repository.js';

/** What the identity module provides for service API keys, kept out of the module to keep it readable. */
export const API_KEY_PROVIDERS: readonly Provider[] = [
  { provide: API_KEY_MODEL, useFactory: (models: TenantModels) => models.model<ApiKeyDoc>('ApiKey', ApiKeySchema), inject: [TENANT_MODELS] },
  {
    provide: API_KEY_REPOSITORY,
    // The key and its entry in the global directory (ADR-0030 §3), written in one unit of work.
    useFactory: (model: Model<ApiKeyDoc>, writer: AggregateWriter, tenants: TenantContext, directory: GlobalDirectory) => new MongoApiKeyRepository(new TenantScopedCollection(model, tenants), writer, directory),
    inject: [API_KEY_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
  },
  { provide: API_KEY_SECRETS, useFactory: () => new CryptoApiKeySecrets() },
  // ADR-0114 §3: a deleted product takes its keys with it, and their directory entries.
  productEraserRegistration(
    'identity.api-keys',
    (model: Model<ApiKeyDoc>, tenants: TenantContext, directory: GlobalDirectory) => new ApiKeyProductEraser(new TenantScopedCollection(model, tenants), directory),
    [API_KEY_MODEL, TENANT_CONTEXT, GLOBAL_DIRECTORY],
  ),
  { provide: ApiKeyAdministrationPolicy, useFactory: () => new ApiKeyAdministrationPolicy() },
  {
    provide: CreateApiKey,
    useFactory: (keys: ApiKeyRepository, secrets: ApiKeySecrets, products: ProductExistenceQuery, policy: ApiKeyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
      new CreateApiKey(keys, secrets, products, policy, uow, contexts),
    inject: [API_KEY_REPOSITORY, API_KEY_SECRETS, PRODUCT_EXISTENCE_QUERY, ApiKeyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  // The read side: the list of the tenant admins (the policy of the use case decides who reads; the hash of a secret is not read).
  { provide: API_KEY_READER, useFactory: (model: Model<ApiKeyDoc>, tenants: TenantContext) => new MongoApiKeyReader(new TenantScopedCollection(model, tenants)), inject: [API_KEY_MODEL, TENANT_CONTEXT] },
  {
    provide: ListApiKeys,
    useFactory: (reader: ApiKeyReader, policy: ApiKeyAdministrationPolicy) => new ListApiKeys(reader, policy),
    inject: [API_KEY_READER, ApiKeyAdministrationPolicy],
  },
  {
    provide: RevokeApiKey,
    useFactory: (keys: ApiKeyRepository, policy: ApiKeyAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RevokeApiKey(keys, policy, uow, contexts),
    inject: [API_KEY_REPOSITORY, ApiKeyAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: AuthenticateApiKey,
    useFactory: (keys: ApiKeyRepository, secrets: ApiKeySecrets, clock: Clock) => {
      const logger = new Logger(AuthenticateApiKey.name);
      // The error code only: a driver message can echo the query, which holds the key's prefix.
      return new AuthenticateApiKey(keys, secrets, clock, (error) => logger.warn(`api_key_last_used_failed errorCode=${safeErrorCode(error) ?? 'unknown'}`));
    },
    inject: [API_KEY_REPOSITORY, API_KEY_SECRETS, CLOCK],
  },
];

/** Exported for the modules whose controllers use `ApiKeyGuard`, and for the admin endpoints of a later slice. */
export const API_KEY_EXPORTS = [CreateApiKey, RevokeApiKey, ListApiKeys, AuthenticateApiKey, API_KEY_REPOSITORY, API_KEY_SECRETS];
