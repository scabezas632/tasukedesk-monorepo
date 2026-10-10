import type { Model } from 'mongoose';
import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { TenantSlugTakenError } from '../../domain/tenant.errors.js';
import { Tenant } from '../../domain/tenant.js';
import type { TenantLocation, TenantStatus } from '../../domain/tenant.js';
import type { TenantRepository } from '../../domain/tenant.repository.js';
import type { TenantDoc, TenantLocationDoc } from './tenant.schema.js';

/** A stored location the code cannot serve is a fault, never a guess: the data of the tenant would be looked for in the wrong place. */
const locationOf = (doc: TenantLocationDoc): TenantLocation => {
  if (doc.kind === 'SHARED') return { kind: 'SHARED' };
  if (doc.kind === 'DATABASE' && typeof doc.database === 'string') return { kind: 'DATABASE', database: doc.database };
  throw new Error('A tenant has a data location this code cannot serve');
};

const locationDocOf = (location: TenantLocation): TenantLocationDoc => (location.kind === 'SHARED' ? { kind: 'SHARED' } : { kind: 'DATABASE', database: location.database });

const toDomain = (doc: TenantDoc): Tenant =>
  Tenant.fromSnapshot({ id: TenantId(fromBinary(doc._id)), version: doc.version, slug: doc.slug, name: doc.name, status: doc.status as TenantStatus, location: locationOf(doc.location) });

export class MongoTenantRepository implements TenantRepository {
  constructor(
    private readonly model: Model<TenantDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: TenantId): Promise<Option<Tenant>> {
    const doc = await this.model.findById(toBinary(id)).lean<TenantDoc>().exec();
    return doc === null ? None : Some(toDomain(doc));
  }

  async findBySlug(slug: string): Promise<Option<Tenant>> {
    const doc = await this.model.findOne({ slug }).lean<TenantDoc>().exec();
    return doc === null ? None : Some(toDomain(doc));
  }

  async save(tenant: Tenant): Promise<Result<void, ConcurrencyError | TenantSlugTakenError>> {
    const s = tenant.toSnapshot();
    try {
      // No events: the writer still owns the version and the conditional write.
      return await this.writer.saveAggregate(this.model, tenant, { aggregateType: 'Tenant', document: { _id: toBinary(s.id), slug: s.slug, name: s.name, status: s.status, location: locationDocOf(s.location) } });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'slug')) return Err(new TenantSlugTakenError());
      throw error;
    }
  }
}
