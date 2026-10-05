import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { isStatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import type { ExternalTicketKey, TicketRepository } from '../../domain/ticket.repository.js';
import { TicketAlreadyExistsError } from '../../domain/ticketing.errors.js';
import type { TicketPriority, TicketSource, TicketState } from '../../domain/ticket-vocabulary.js';
import { isDiscardReason, TicketStateType } from '../../domain/ticket-vocabulary.js';
import { TICKET_EXTERNAL_ID_INDEX_KEY } from './ticket.schema.js';
import type { TicketDoc } from './ticket.schema.js';

const optionalId = (binary: TicketDoc['productId']): string | null => (binary === null ? null : fromBinary(binary));
const optionalBinary = (id: string | null): TicketDoc['productId'] => (id === null ? null : toBinary(id));

function stateOf(doc: TicketDoc): TicketState {
  if (doc.state === TicketStateType.PRODUCT && doc.statusId !== null && doc.statusCategory !== null && isStatusCategory(doc.statusCategory) && doc.workflowVersion !== null) {
    return { type: TicketStateType.PRODUCT, statusId: fromBinary(doc.statusId), statusCategory: doc.statusCategory, workflowVersion: doc.workflowVersion };
  }
  if (doc.state === TicketStateType.PENDING_TRIAGE) return { type: TicketStateType.PENDING_TRIAGE };
  const discard = doc.discard ?? null; // a ticket of before a discard could be stored has no such field
  if (doc.state === TicketStateType.DISCARDED && discard !== null && isDiscardReason(discard.reason) && isStatusCategory(discard.previous.statusCategory)) {
    return {
      type: TicketStateType.DISCARDED,
      reason: discard.reason,
      discardedAt: discard.discardedAt,
      previous: { statusId: fromBinary(discard.previous.statusId), statusCategory: discard.previous.statusCategory, workflowVersion: discard.previous.workflowVersion },
    };
  }
  throw new Error(`The ticket ${fromBinary(doc._id)} is in a state that is not one of the model's: ${doc.state}`); // storage we did not write: a fault, never an outcome
}

const toAggregate = (doc: TicketDoc): Ticket =>
  Ticket.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    number: doc.number,
    productId: optionalId(doc.productId),
    ownerTeamId: optionalId(doc.ownerTeamId),
    assigneeId: optionalId(doc.assigneeId),
    state: stateOf(doc),
    priority: doc.priority as TicketPriority,
    topicId: optionalId(doc.topicId),
    source: doc.source as TicketSource,
    externalId: doc.externalId,
    contactId: fromBinary(doc.contactId),
    contact: { companyId: optionalId(doc.contact.companyId), displayName: doc.contact.pii.displayName, email: doc.contact.pii.email },
    createdAt: doc.createdAt,
    firstResponseAt: doc.firstResponseAt,
    lastMessageAt: doc.lastMessageAt,
    messageCount: doc.messageCount,
  });

function toDocument(s: TicketSnapshot): Omit<TicketDoc, 'version'> {
  const product = s.state.type === TicketStateType.PRODUCT ? s.state : undefined;
  return {
    _id: toBinary(s.id),
    number: s.number,
    productId: optionalBinary(s.productId),
    ownerTeamId: optionalBinary(s.ownerTeamId),
    assigneeId: optionalBinary(s.assigneeId),
    state: s.state.type,
    statusId: product === undefined ? null : toBinary(product.statusId),
    statusCategory: product === undefined ? null : product.statusCategory,
    workflowVersion: product === undefined ? null : product.workflowVersion,
    // Null, never absent, when there is no discard: a restore is an update of the document, and an update that left the field out would keep it.
    discard:
      s.state.type === TicketStateType.DISCARDED
        ? { reason: s.state.reason, discardedAt: s.state.discardedAt, previous: { statusId: toBinary(s.state.previous.statusId), statusCategory: s.state.previous.statusCategory, workflowVersion: s.state.previous.workflowVersion } }
        : null,
    priority: s.priority,
    topicId: optionalBinary(s.topicId),
    source: s.source,
    externalId: s.externalId,
    contactId: toBinary(s.contactId),
    contact: { companyId: optionalBinary(s.contact.companyId), pii: { displayName: s.contact.displayName, email: s.contact.email } },
    createdAt: s.createdAt,
    firstResponseAt: s.firstResponseAt,
    lastMessageAt: s.lastMessageAt,
    messageCount: s.messageCount,
  };
}

/** The filter repeats the one of the partial unique index that serves it: without it the planner cannot prove the index covers the query and scans (checked with explain). */
export const externalIdFilter = (key: ExternalTicketKey) => ({
  productId: toBinary(key.productId),
  source: key.source,
  externalId: { $eq: key.externalId, $type: 'string' as const },
});

export class MongoTicketRepository implements TicketRepository {
  constructor(
    private readonly model: Model<TicketDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Ticket>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.model.findById(toBinary(canonical)).lean<TicketDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByExternalId(key: ExternalTicketKey): Promise<Option<Ticket>> {
    const productId = canonicalUuid(key.productId);
    if (productId === undefined) return None;
    const doc = await this.model.findOne(externalIdFilter({ ...key, productId })).lean<TicketDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    try {
      return await this.writer.saveAggregate(this.model, ticket, { aggregateType: 'Ticket', document: toDocument(ticket.toSnapshot()) });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the key of intake means. A repeated
      // number is not translated: the counter never repeats one, so it is a bug, and no caller could do better than fail.
      if (isDuplicateKeyOn(error, ...(Object.keys(TICKET_EXTERNAL_ID_INDEX_KEY) as [string, string, string]))) return Err(new TicketAlreadyExistsError('EXTERNAL_ID'));
      throw error;
    }
  }
}
