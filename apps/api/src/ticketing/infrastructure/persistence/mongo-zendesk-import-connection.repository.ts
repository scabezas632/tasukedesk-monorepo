import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { ZENDESK_CONNECTION_TEST_OUTCOMES, ZendeskImportConnection } from '../../domain/zendesk-import-connection.js';
import type { ZendeskConnectionTestOutcome, ZendeskImportConnectionSnapshot } from '../../domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../../domain/zendesk-import-connection.repository.js';
import { ZENDESK_IMPORT_CONNECTION_INDEX_KEY } from './zendesk-import-connection.schema.js';
import type { ZendeskImportConnectionDoc } from './zendesk-import-connection.schema.js';

const AGGREGATE_TYPE = 'ZendeskImportConnection';

function outcomeOf(doc: ZendeskImportConnectionDoc, outcome: string): ZendeskConnectionTestOutcome {
  if (!(ZENDESK_CONNECTION_TEST_OUTCOMES as readonly string[]).includes(outcome)) {
    throw new Error(`The stored Zendesk connection ${fromBinary(doc._id)} is corrupt: a test outcome the model does not have`);
  }
  return outcome as ZendeskConnectionTestOutcome;
}

const toAggregate = (doc: ZendeskImportConnectionDoc): ZendeskImportConnection =>
  ZendeskImportConnection.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    subdomain: doc.subdomain,
    email: doc.email,
    token: doc.token as SealedSecret | null,
    requestsPerMinute: doc.requestsPerMinute,
    connectedAt: doc.connectedAt,
    connectedBy: doc.connectedBy === null ? null : fromBinary(doc.connectedBy),
    lastTest: doc.lastTest === null ? null : { at: doc.lastTest.at, outcome: outcomeOf(doc, doc.lastTest.outcome) },
  });

const toDocument = (s: ZendeskImportConnectionSnapshot): Omit<ZendeskImportConnectionDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  subdomain: s.subdomain,
  email: s.email,
  token: s.token,
  requestsPerMinute: s.requestsPerMinute,
  connectedAt: s.connectedAt,
  connectedBy: s.connectedBy === null ? null : toBinary(s.connectedBy),
  lastTest: s.lastTest === null ? null : { at: s.lastTest.at, outcome: s.lastTest.outcome },
});

/**
 * `zendesk_import_connections` (ADR-0079 §2) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique index on the tenant keeps one connection per organization: two first connections at once leave one, the other is a ConcurrencyError.
 */
export class MongoZendeskImportConnectionRepository implements ZendeskImportConnectionRepository {
  constructor(
    private readonly connections: TenantScopedCollection<ZendeskImportConnectionDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async find(): Promise<Option<ZendeskImportConnection>> {
    const doc = await this.connections.findOne({});
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(connection: ZendeskImportConnection): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.connections, connection, { aggregateType: AGGREGATE_TYPE, document: toDocument(connection.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...(Object.keys(ZENDESK_IMPORT_CONNECTION_INDEX_KEY) as [string]))) return Err(new ConcurrencyError(AGGREGATE_TYPE, connection.id));
      throw error;
    }
  }
}
