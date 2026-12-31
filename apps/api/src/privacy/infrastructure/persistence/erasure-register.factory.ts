import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { attachmentStoreOf } from '../../../ticketing/infrastructure/attachments/attachment-store.factory.js';
import type { AttachmentsConfig } from '../../../ticketing/infrastructure/attachments/attachments.config.js';
import { ErasureRegisterSchema } from './erasure-register.schema.js';
import type { ErasureRegisterDoc } from './erasure-register.schema.js';
import { MongoErasureRegister } from './mongo-erasure-register.js';

/** The register over the store the API uses, and the previous one too while it changes: the API, `privacy reapply` and `doctor` look at the same file. */
export const erasureRegisterOver = (config: AttachmentsConfig, models: TenantModels, tenants: TenantContext): MongoErasureRegister =>
  new MongoErasureRegister(new TenantScopedCollection(models.model<ErasureRegisterDoc>('ErasureRegister', ErasureRegisterSchema), tenants), attachmentStoreOf(config, models));
