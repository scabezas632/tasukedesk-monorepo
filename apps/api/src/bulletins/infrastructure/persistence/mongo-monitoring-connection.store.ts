import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { LISTED_REVOKED_CONNECTIONS } from '../../application/ports/monitoring-connection.reader.js';
import type { MonitoringConnectionReader, MonitoringConnectionRow } from '../../application/ports/monitoring-connection.reader.js';
import { MonitoringConnection } from '../../domain/monitoring-connection.js';
import type { MonitoringConnectionRepository } from '../../domain/monitoring-connection.repository.js';
import type { MonitoringConnectionDoc } from './monitoring-connection.schema.js';

const toAggregate = (doc: MonitoringConnectionDoc): MonitoringConnection =>
  MonitoringConnection.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    tool: doc.tool,
    name: doc.name,
    serviceLabel: doc.serviceLabel,
    key: { prefix: doc.key.prefix, secretHash: doc.key.secretHash, createdAt: doc.key.createdAt },
    previousKey: doc.previousKey === null ? null : { prefix: doc.previousKey.prefix, secretHash: doc.previousKey.secretHash, validUntil: doc.previousKey.validUntil },
    createdBy: fromBinary(doc.createdBy),
    createdAt: doc.createdAt,
    revokedAt: doc.revokedAt,
  });

/** What is read to show a connection: the hashes are not even asked for (golden rule 10). */
const SHOWN = { tool: 1, name: 1, serviceLabel: 1, 'key.prefix': 1, 'key.createdAt': 1, 'previousKey.validUntil': 1, createdBy: 1, createdAt: 1, revokedAt: 1, lastSignalAt: 1 } as const;
const NEWEST_FIRST = { _id: -1 } as const;

const rowOf = (doc: MonitoringConnectionDoc): MonitoringConnectionRow => ({
  id: fromBinary(doc._id),
  tool: doc.tool,
  name: doc.name,
  serviceLabel: doc.serviceLabel,
  keyPrefix: doc.key.prefix,
  keyCreatedAt: doc.key.createdAt,
  previousKeyValidUntil: doc.previousKey?.validUntil ?? null,
  createdBy: fromBinary(doc.createdBy),
  createdAt: doc.createdAt,
  lastSignalAt: doc.lastSignalAt ?? null,
  revokedAt: doc.revokedAt,
});

/** The connections with the monitoring (ADR-0173 §6): the aggregate, and what is read of it to show it. */
export class MongoMonitoringConnectionStore implements MonitoringConnectionRepository, MonitoringConnectionReader {
  constructor(
    private readonly connections: TenantScopedCollection<MonitoringConnectionDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the tenant of a key by the hash of its secret, so the guard finds it before any tenant is known. */
    private readonly directory: Pick<DirectoryWriter, 'recordMonitoringKey'>,
  ) {}

  async findById(id: string): Promise<Option<MonitoringConnection>> {
    const doc = await this.connections.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByKeyPrefix(prefix: string): Promise<Option<MonitoringConnection>> {
    const doc = await this.connections.findOne({ $or: [{ 'key.prefix': prefix }, { 'previousKey.prefix': prefix }] });
    return doc === null ? None : Some(toAggregate(doc));
  }

  countInUse(): Promise<number> {
    return this.connections.countDocuments({ revokedAt: null });
  }

  save(connection: MonitoringConnection): Promise<Result<void, ConcurrencyError>> {
    const s = connection.toSnapshot();
    // `lastSignalAt` is left out: the arrival of a signal writes it.
    const document = {
      _id: toBinary(s.id),
      tool: s.tool,
      name: s.name,
      serviceLabel: s.serviceLabel,
      key: s.key,
      previousKey: s.previousKey,
      createdBy: toBinary(s.createdBy),
      createdAt: s.createdAt,
      revokedAt: s.revokedAt,
    };
    // The key it has is recorded with every save, a new one or not: writing it again changes nothing. No entry is taken out: whether a key works, its connection says.
    return this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const saved = await this.writer.saveAggregate(this.connections, connection, { aggregateType: 'MonitoringConnection', document });
      if (saved.isErr()) return saved;
      await this.directory.recordMonitoringKey({ connectionId: s.id, secretHash: s.key.secretHash });
      return Ok(undefined);
    });
  }

  async list(): Promise<readonly MonitoringConnectionRow[]> {
    const [inUse, revoked] = await Promise.all([
      this.connections.find({ revokedAt: null }, { projection: SHOWN, sort: NEWEST_FIRST }),
      this.connections.find({ revokedAt: { $ne: null } }, { projection: SHOWN, sort: NEWEST_FIRST, limit: LISTED_REVOKED_CONNECTIONS }),
    ]);
    return [...inUse, ...revoked].map(rowOf);
  }

  async find(id: string): Promise<Option<MonitoringConnectionRow>> {
    const doc = await this.connections.findOne({ _id: toBinary(id) }, { projection: SHOWN });
    return doc === null ? None : Some(rowOf(doc));
  }

  async namesOf(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const docs = ids.length === 0 ? [] : await this.connections.find({ _id: { $in: ids.map(toBinary) } }, { projection: { name: 1 } });
    return new Map(docs.map(({ _id, name }) => [fromBinary(_id), name]));
  }
}
