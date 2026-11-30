import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LINEAR_CONNECTION_AGGREGATE, LinearConnection } from '../../domain/linear-connection.js';
import type { LinearConnectionSnapshot, LinearConnectionStatus } from '../../domain/linear-connection.js';
import type { LinearConnectionRepository } from '../../domain/linear-connection.repository.js';
import { LINEAR_CONNECTION_INDEX_KEY } from './linear-connection.schema.js';
import type { LinearConnectionDoc } from './linear-connection.schema.js';

const STATUSES: readonly LinearConnectionStatus[] = ['CONNECTED', 'REVOKED'];

function statusOf(doc: LinearConnectionDoc): LinearConnectionStatus {
  if (!(STATUSES as readonly string[]).includes(doc.status)) throw new Error(`The stored Linear connection ${fromBinary(doc._id)} is corrupt: a status the model does not have`);
  return doc.status as LinearConnectionStatus;
}

const toAggregate = (doc: LinearConnectionDoc): LinearConnection =>
  LinearConnection.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    workspace: { id: doc.workspace.id, name: doc.workspace.name, urlKey: doc.workspace.urlKey },
    appActorId: doc.appActorId,
    tokens: { accessToken: doc.accessToken as SealedSecret, refreshToken: doc.refreshToken as SealedSecret, accessExpiresAt: doc.accessExpiresAt },
    status: statusOf(doc),
    connectedBy: doc.connectedBy === null ? null : fromBinary(doc.connectedBy),
    connectedAt: doc.connectedAt,
    revokedAt: doc.revokedAt,
  });

const toDocument = (s: LinearConnectionSnapshot): Omit<LinearConnectionDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  workspace: { ...s.workspace },
  appActorId: s.appActorId,
  accessToken: s.tokens.accessToken,
  refreshToken: s.tokens.refreshToken,
  accessExpiresAt: s.tokens.accessExpiresAt,
  status: s.status,
  connectedBy: s.connectedBy === null ? null : toBinary(s.connectedBy),
  connectedAt: s.connectedAt,
  revokedAt: s.revokedAt,
});

/**
 * `linear_connections` (ADR-0124 §1) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version.
 * The unique index on the tenant keeps one connection per organization. A delete is conditional on the version too, and writes the disconnection event in the
 * same transaction.
 */
export class MongoLinearConnectionRepository implements LinearConnectionRepository {
  constructor(
    private readonly connections: TenantScopedCollection<LinearConnectionDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async find(): Promise<Option<LinearConnection>> {
    const doc = await this.connections.findOne({}, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.connections, connection, { aggregateType: LINEAR_CONNECTION_AGGREGATE, document: toDocument(connection.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...(Object.keys(LINEAR_CONNECTION_INDEX_KEY) as [string]))) return Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, connection.id));
      throw error;
    }
  }

  async delete(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    const events = connection.peekEvents();
    const deleted = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.connections.deleteOne({ _id: toBinary(connection.id), version: connection.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, connection.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (deleted.isOk()) connection.acknowledgeEvents(events);
    return deleted;
  }
}
