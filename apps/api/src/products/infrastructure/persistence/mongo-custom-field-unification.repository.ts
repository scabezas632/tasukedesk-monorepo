import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { CustomFieldUnification, CustomFieldUnificationStatus } from '../../domain/custom-field-unification.js';
import type { CustomFieldUnificationStatus as Status, CustomFieldUnificationStep as Step } from '../../domain/custom-field-unification.js';
import type { CustomFieldUnificationRepository } from '../../domain/custom-field-unification.repository.js';
import type { CustomFieldUnificationDoc } from './custom-field-unification.schema.js';

// The enums come back as the strings the schema's `enum` let in, and `fromSnapshot` checks them again.
const toAggregate = (doc: CustomFieldUnificationDoc): CustomFieldUnification =>
  CustomFieldUnification.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    localFieldId: fromBinary(doc.localFieldId),
    organizationFieldId: fromBinary(doc.organizationFieldId),
    key: doc.key,
    status: doc.status as Status,
    step: doc.step as Step,
    ticketsAtStart: doc.ticketsAtStart,
    rewritten: { tickets: doc.rewritten.tickets, topicRules: doc.rewritten.topicRules, conditions: doc.rewritten.conditions, automationRules: doc.rewritten.automationRules },
    startedAt: doc.startedAt,
    completedAt: doc.completedAt ?? null,
  });

export class MongoCustomFieldUnificationRepository implements CustomFieldUnificationRepository {
  constructor(
    private readonly unifications: TenantScopedCollection<CustomFieldUnificationDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<CustomFieldUnification>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.unifications.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findRunningOf(localFieldId: string): Promise<Option<CustomFieldUnification>> {
    const canonical = canonicalUuid(localFieldId);
    if (canonical === undefined) return None;
    const doc = await this.unifications.findOne({ localFieldId: toBinary(canonical), status: CustomFieldUnificationStatus.RUNNING });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async listInto(organizationFieldId: string): Promise<CustomFieldUnification[]> {
    const canonical = canonicalUuid(organizationFieldId);
    if (canonical === undefined) return [];
    return (await this.unifications.find({ organizationFieldId: toBinary(canonical) }, { sort: { _id: -1 } })).map(toAggregate);
  }

  save(unification: CustomFieldUnification): Promise<Result<void, ConcurrencyError>> {
    const s = unification.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      productId: toBinary(s.productId),
      localFieldId: toBinary(s.localFieldId),
      organizationFieldId: toBinary(s.organizationFieldId),
      key: s.key,
      status: s.status,
      step: s.step,
      ticketsAtStart: s.ticketsAtStart,
      rewritten: { ...s.rewritten },
      startedAt: s.startedAt,
      completedAt: s.completedAt,
    };
    return this.writer.saveAggregate(this.unifications, unification, { aggregateType: 'CustomFieldUnification', document });
  }
}
