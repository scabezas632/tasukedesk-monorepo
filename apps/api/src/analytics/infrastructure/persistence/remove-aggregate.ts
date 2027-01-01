import type { AggregateWriter, VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AggregateRoot } from '../../../shared/kernel/aggregate-root.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';

/** The record of a deleted aggregate goes, conditional on the version it was loaded with, and its events are written in the same transaction. */
export async function removeAggregate<D extends VersionedDoc>(
  writer: AggregateWriter,
  collection: TenantScopedCollection<D>,
  aggregate: AggregateRoot<string>,
  aggregateType: string,
): Promise<Result<void, ConcurrencyError>> {
  const events = aggregate.peekEvents();
  const outcome = await writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
    const { deletedCount } = await collection.deleteOne({ _id: toBinary(aggregate.id), version: aggregate.version });
    if (deletedCount === 0) return Err(new ConcurrencyError(aggregateType, aggregate.id));
    await writer.record(events);
    return Ok(undefined);
  });
  if (outcome.isOk()) aggregate.acknowledgeEvents(events);
  return outcome;
}
