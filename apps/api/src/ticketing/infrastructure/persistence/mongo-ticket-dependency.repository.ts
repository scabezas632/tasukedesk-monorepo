import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../../domain/ticket-dependency.repository.js';
import { TICKET_DEPENDENCY_DEPENDENT_INDEX_KEY } from './ticket-dependency.schema.js';
import type { TicketDependencyDoc } from './ticket-dependency.schema.js';

const AGGREGATE_TYPE = 'TicketDependency';

const toAggregate = (doc: TicketDependencyDoc): TicketDependency =>
  TicketDependency.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    tenantId: TenantId(fromBinary(doc.tenantId)),
    originTicketId: fromBinary(doc.originTicketId),
    originProductId: fromBinary(doc.originProductId),
    dependentTicketId: fromBinary(doc.dependentTicketId),
    dependentProductId: fromBinary(doc.dependentProductId),
    openedBy: fromBinary(doc.openedBy),
    openedAt: doc.openedAt,
    resolvedAt: doc.resolvedAt ?? null,
    originEnded: doc.originEnded == null ? null : { state: doc.originEnded.state, at: doc.originEnded.at },
  });

/** A duplicate key on the dependent ticket index (and no other): that ticket has its dependency already. */
const isDependentConflict = (error: unknown): boolean => isDuplicateKeyOn(error, ...(Object.keys(TICKET_DEPENDENCY_DEPENDENT_INDEX_KEY) as [string, ...string[]]));

/** `ticket_dependencies` (ADR-0110 §3) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoTicketDependencyRepository implements TicketDependencyRepository {
  constructor(
    private readonly dependencies: TenantScopedCollection<TicketDependencyDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async save(dependency: TicketDependency): Promise<Result<void, ConcurrencyError>> {
    const s = dependency.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      originTicketId: toBinary(s.originTicketId),
      originProductId: toBinary(s.originProductId),
      dependentTicketId: toBinary(s.dependentTicketId),
      dependentProductId: toBinary(s.dependentProductId),
      openedBy: toBinary(s.openedBy),
      openedAt: s.openedAt,
      resolvedAt: s.resolvedAt,
      originEnded: s.originEnded,
    };
    try {
      return await this.writer.saveAggregate(this.dependencies, dependency, { aggregateType: AGGREGATE_TYPE, document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows the dependent index means "that ticket has one already".
      if (isDependentConflict(error)) return Err(new ConcurrencyError(AGGREGATE_TYPE, s.id));
      throw error;
    }
  }

  async findByDependentTicket(dependentTicketId: string): Promise<Option<TicketDependency>> {
    const doc = await this.dependencies.findOne({ dependentTicketId: toBinary(dependentTicketId) }); // joins the unit of work: it reads what that work wrote
    return doc === null ? None : Some(toAggregate(doc));
  }

  async listByOriginTicket(originTicketId: string): Promise<readonly TicketDependency[]> {
    const docs = await this.dependencies.find({ originTicketId: toBinary(originTicketId) }, { sort: { openedAt: 1, _id: 1 } });
    return docs.map(toAggregate);
  }
}
