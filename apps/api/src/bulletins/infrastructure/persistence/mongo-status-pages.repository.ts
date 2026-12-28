import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { TenantIsolationError } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { StatusPagesRepository } from '../../domain/status-pages.repository.js';
import { StatusPages } from '../../domain/status-pages.js';
import type { StatusPagesDoc } from './status-pages.schema.js';

export class MongoStatusPagesRepository implements StatusPagesRepository {
  constructor(
    private readonly pages: TenantScopedCollection<StatusPagesDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByTenant(tenantId: string): Promise<Option<StatusPages>> {
    const doc = await this.pages.findOne({ _id: toBinary(tenantId) });
    if (doc === null) return None;
    return Some(
      StatusPages.fromSnapshot({
        id: fromBinary(doc._id),
        version: doc.version,
        timeZone: doc.timeZone,
        showsUngrouped: doc.showsUngrouped,
        history: doc.history,
        pages: doc.pages.map(({ groupId, on, slug, domain, alone, formerAddresses }) => ({ groupId: groupId === null ? null : fromBinary(groupId), on, slug, domain, alone, formerAddresses })),
      }),
    );
  }

  /** Throws `TenantIsolationError` for the pages of another organization (their id is the tenant's): a bug of the caller, refused before any write. */
  async save(pages: StatusPages): Promise<Result<void, ConcurrencyError>> {
    const { id, timeZone, showsUngrouped, history, pages: all } = pages.toSnapshot();
    if (id !== this.pages.tenantId()) throw new TenantIsolationError('The status pages are saved in their own tenant only');
    const document = {
      _id: toBinary(id),
      timeZone,
      showsUngrouped,
      history,
      pages: all.map(({ groupId, on, slug, domain, alone, formerAddresses }) => ({ groupId: groupId === null ? null : toBinary(groupId), on, slug, domain, alone, formerAddresses: [...formerAddresses] })),
    };
    return await this.writer.saveAggregate(this.pages, pages, { aggregateType: 'StatusPages', document });
  }
}
