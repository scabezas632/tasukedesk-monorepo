import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { ZendeskImportSetup } from '../../domain/zendesk-import-setup.js';
import type { ZendeskImportSetupSnapshot } from '../../domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../../domain/zendesk-import-setup.repository.js';
import { ZENDESK_IMPORT_SETUP_INDEX_KEY } from './zendesk-import-setup.schema.js';
import type { ZendeskImportSetupDoc } from './zendesk-import-setup.schema.js';

const AGGREGATE_TYPE = 'ZendeskImportSetup';

const toAggregate = (doc: ZendeskImportSetupDoc): ZendeskImportSetup =>
  ZendeskImportSetup.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    mapping: {
      brands: Object.fromEntries(doc.brands.map((brand) => [brand.zendeskId, { productId: fromBinary(brand.productId), mailboxAddress: brand.mailboxAddress }])),
      groups: Object.fromEntries(doc.groups.map((group) => [group.zendeskId, fromBinary(group.teamId)])),
      customStatuses: Object.fromEntries(doc.customStatuses.map((status) => [status.zendeskId, fromBinary(status.statusId)])),
      priorities: { ...doc.priorities },
    },
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy === null ? null : fromBinary(doc.updatedBy),
    finishedAt: doc.finishedAt,
  });

const toDocument = (s: ZendeskImportSetupSnapshot): Omit<ZendeskImportSetupDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  brands: Object.entries(s.mapping.brands).map(([zendeskId, brand]) => ({ zendeskId, productId: toBinary(brand.productId), mailboxAddress: brand.mailboxAddress })),
  groups: Object.entries(s.mapping.groups).map(([zendeskId, teamId]) => ({ zendeskId, teamId: toBinary(teamId) })),
  customStatuses: Object.entries(s.mapping.customStatuses).map(([zendeskId, statusId]) => ({ zendeskId, statusId: toBinary(statusId) })),
  priorities: { ...s.mapping.priorities },
  updatedAt: s.updatedAt,
  updatedBy: s.updatedBy === null ? null : toBinary(s.updatedBy),
  finishedAt: s.finishedAt,
});

/**
 * `zendesk_import_setups` (ADR-0079 §3) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique index on the tenant keeps one setup per organization: two first saves at once leave one, the other is a ConcurrencyError.
 */
export class MongoZendeskImportSetupRepository implements ZendeskImportSetupRepository {
  constructor(
    private readonly setups: TenantScopedCollection<ZendeskImportSetupDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async find(): Promise<Option<ZendeskImportSetup>> {
    const doc = await this.setups.findOne({});
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(setup: ZendeskImportSetup): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.setups, setup, { aggregateType: AGGREGATE_TYPE, document: toDocument(setup.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...(Object.keys(ZENDESK_IMPORT_SETUP_INDEX_KEY) as [string]))) return Err(new ConcurrencyError(AGGREGATE_TYPE, setup.id));
      throw error;
    }
  }
}
