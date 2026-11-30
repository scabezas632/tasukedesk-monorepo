import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isLinearId } from '../../domain/linear-ids.js';
import { LINEAR_TICKET_ISSUE_AGGREGATE, LINEAR_TICKET_ISSUE_STATUSES, LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import type { LinearTicketIssueSnapshot, LinearTicketIssueStatus } from '../../domain/linear-ticket-issue.js';
import type { LinearTicketIssueRepository } from '../../domain/linear-ticket-issue.repository.js';
import { LINEAR_TICKET_ISSUE_INDEX_KEY } from './linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from './linear-ticket-issue.schema.js';

function statusOf(doc: LinearTicketIssueDoc): LinearTicketIssueStatus {
  if (!(LINEAR_TICKET_ISSUE_STATUSES as readonly string[]).includes(doc.status)) throw new Error(`The stored Linear issue ${fromBinary(doc._id)} is corrupt: a status the model does not have`);
  return doc.status as LinearTicketIssueStatus;
}

const toAggregate = (doc: LinearTicketIssueDoc): LinearTicketIssue =>
  LinearTicketIssue.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    ticketId: fromBinary(doc.ticketId),
    productId: fromBinary(doc.productId),
    workspaceId: doc.workspaceId,
    teamId: doc.teamId,
    projectId: doc.projectId,
    linearIssueId: doc.linearIssueId,
    identifier: doc.identifier,
    url: doc.url,
    status: statusOf(doc),
    requestedAt: doc.requestedAt,
    requestedBy: doc.requestedBy === null ? null : fromBinary(doc.requestedBy),
    createdAt: doc.createdAt,
    detachedAt: doc.detachedAt ?? null,
  });

const toDocument = (s: LinearTicketIssueSnapshot): Omit<LinearTicketIssueDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  ticketId: toBinary(s.ticketId),
  productId: toBinary(s.productId),
  workspaceId: s.workspaceId,
  teamId: s.teamId,
  projectId: s.projectId,
  linearIssueId: s.linearIssueId,
  identifier: s.identifier,
  url: s.url,
  status: s.status,
  requestedAt: s.requestedAt,
  requestedBy: s.requestedBy === null ? null : toBinary(s.requestedBy),
  createdAt: s.createdAt,
  detachedAt: s.detachedAt,
});

/**
 * `linear_ticket_issues` (ADR-0124 §2) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique index on the organization and the ticket keeps one issue per ticket, so two requests that reserve at once leave one reservation.
 */
export class MongoLinearTicketIssueRepository implements LinearTicketIssueRepository {
  constructor(
    private readonly issues: TenantScopedCollection<LinearTicketIssueDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByTicket(ticketId: string): Promise<Option<LinearTicketIssue>> {
    // A value that is no id never reaches a store of BSON UUIDs (the conversion would throw): no issue.
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None;
    const doc = await this.issues.findOne({ ticketId: toBinary(id) }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByLinearIssue(linearIssueId: string): Promise<Option<LinearTicketIssue>> {
    if (!isLinearId(linearIssueId)) return None;
    const doc = await this.issues.findOne({ linearIssueId: linearIssueId.toLowerCase() }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(issue: LinearTicketIssue): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.issues, issue, { aggregateType: LINEAR_TICKET_ISSUE_AGGREGATE, document: toDocument(issue.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...(Object.keys(LINEAR_TICKET_ISSUE_INDEX_KEY) as [string, ...string[]]))) return Err(new ConcurrencyError(LINEAR_TICKET_ISSUE_AGGREGATE, issue.id));
      throw error;
    }
  }
}
