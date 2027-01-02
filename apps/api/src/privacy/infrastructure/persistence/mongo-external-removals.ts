import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ExternalRemovals, RemovalEnd, StoppedOnes } from '../../application/ports/external-removals.js';
import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalDestination } from '../../domain/external-erasure.js';
import { REMOVAL_STOPS } from '../../domain/external-removal.js';
import type { ExternalRemoval, RemovalStop, StoppedCopies } from '../../domain/external-removal.js';
import type { ExternalRemovalDoc } from './external-removal.schema.js';

const removalOf = ({ _id, requestId, ticketId, destination, ticketNumber, place, url, trace, deleteIssue, state, reason, round, createdAt }: ExternalRemovalDoc): ExternalRemoval => ({
  id: fromBinary(_id),
  requestId: requestId === null ? null : fromBinary(requestId),
  destination,
  ticketId: fromBinary(ticketId),
  ticketNumber,
  place,
  url,
  trace,
  deleteIssue,
  state,
  reason,
  round,
  createdAt,
});

const STOPPED_OF_EXPIRED = { requestId: null, state: 'STOPPED' } as const;

/** Implements `ExternalRemovals` over `external_removals`. */
export class MongoExternalRemovals implements ExternalRemovals {
  constructor(private readonly removals: TenantScopedCollection<ExternalRemovalDoc>) {}

  async add(removals: readonly ExternalRemoval[]): Promise<void> {
    if (removals.length === 0) return;
    await this.removals.create(removals.map(({ id, requestId, ticketId, ...facts }) => ({ _id: toBinary(id), requestId: requestId === null ? null : toBinary(requestId), ticketId: toBinary(ticketId), ...facts })));
  }

  async findById(id: string): Promise<Option<ExternalRemoval>> {
    const doc = await this.removals.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(removalOf(doc));
  }

  async ofRequests(requestIds: readonly string[]): Promise<readonly ExternalRemoval[]> {
    return requestIds.length === 0 ? [] : this.read({ requestId: { $in: requestIds.map(toBinary) } });
  }

  ofExpired(ticketId: string): Promise<readonly ExternalRemoval[]> {
    return this.read({ ticketId: toBinary(ticketId), requestId: null });
  }

  async settle({ id, round }: Pick<ExternalRemoval, 'id' | 'round'>, end: RemovalEnd): Promise<void> {
    await this.removals.updateOne({ _id: toBinary(id), round, state: 'PENDING' }, { $set: { state: end.state, reason: end.state === 'STOPPED' ? end.reason : null } });
  }

  async again(which: StoppedOnes, limit: number): Promise<readonly ExternalRemoval[]> {
    const ones =
      which.requestId === null
        ? { ...STOPPED_OF_EXPIRED, destination: which.destination, $and: [{ reason: which.reason }, { reason: { $ne: 'NOT_KNOWN' } }] }
        : { requestId: toBinary(which.requestId), state: 'STOPPED', destination: which.destination, reason: { $ne: 'NOT_KNOWN' } };
    const stopped = await this.read(ones, limit);
    if (stopped.length === 0) return [];
    // Two officers at once: whoever writes second in MongoDB is refused and tries the whole unit of work again, where these are not stopped any more.
    await this.removals.updateMany({ _id: { $in: stopped.map(({ id }) => toBinary(id)) }, state: 'STOPPED' }, { $set: { state: 'PENDING', reason: null }, $inc: { round: 1 } });
    return stopped.map((one) => ({ ...one, state: 'PENDING', reason: null, round: one.round + 1 }));
  }

  async forget(ids: readonly string[]): Promise<void> {
    if (ids.length > 0) await this.removals.deleteMany({ _id: { $in: ids.map(toBinary) } });
  }

  async forgetExpired({ destination, reason, ids }: Pick<StoppedCopies, 'destination' | 'reason'> & { readonly ids: readonly string[] }): Promise<number> {
    return (await this.removals.deleteMany({ ...STOPPED_OF_EXPIRED, destination, reason, _id: { $in: ids.map(toBinary) } })).deletedCount;
  }

  async stoppedOfExpired(limit: number): Promise<readonly StoppedCopies[]> {
    const groups = await this.removals.driver.aggregate<{ _id: { destination: ExternalDestination; reason: RemovalStop }; count: number }>(STOPPED_OF_EXPIRED, [
      { $group: { _id: { destination: '$destination', reason: '$reason' }, count: { $sum: 1 } } },
    ]);
    const order = ({ _id }: (typeof groups)[number]): number => EXTERNAL_DESTINATIONS.indexOf(_id.destination) * REMOVAL_STOPS.length + REMOVAL_STOPS.indexOf(_id.reason);
    return Promise.all(
      [...groups].sort((a, b) => order(a) - order(b)).map(async ({ _id: { destination, reason }, count }) => ({ destination, reason, count, copies: await this.read({ ...STOPPED_OF_EXPIRED, destination, reason }, limit) })),
    );
  }

  /** In the order they were written: their ids are. */
  private async read(filter: Record<string, unknown>, limit?: number): Promise<readonly ExternalRemoval[]> {
    return (await this.removals.find(filter, { sort: { _id: 1 }, ...(limit === undefined ? {} : { limit }) })).map(removalOf);
  }
}
