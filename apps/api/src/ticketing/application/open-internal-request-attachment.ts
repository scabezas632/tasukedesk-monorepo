import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AttachmentState } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { PREVIEWABLE_ATTACHMENT_TYPES } from '../domain/attachment-type.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { isRequesterFile, isRequesterMessage } from './internal-request-files.js';
import { loadTicket } from './load-ticket.js';
import type { AttachmentDownload, OpenAttachmentError } from './open-attachment.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface OpenInternalRequestAttachmentQuery {
  readonly actor: ActorRef;
  readonly originTicketId: string;
  readonly dependentTicketId: string;
  readonly attachmentId: string;
}

export interface OpenInternalRequestAttachmentDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly dependencies: TicketDependencyRepository;
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly access: TicketAccessPolicy;
}

/**
 * ADR-0110 §5: a file of the conversation of an internal request, for every agent who READS the origin ticket, with or without a role in the other product:
 * reading the origin is the authorization, as for the conversation itself (`ListTicketDependencies`). Only a file the tab may show: one of a message of the
 * dependent ticket its requester reads (`isRequesterMessage`), never a derived one nor a pending upload. Whoever does not read the origin, or names a ticket
 * that is not a dependency of it, is told the ticket does not exist; any other file is "not found" (nobody learns it exists). Like `OpenAttachment`: 409 while
 * the scanner holds it back, 410 once its retention ran out, decided before the store is opened. The bytes come from the store of the organization.
 */
export class OpenInternalRequestAttachment {
  constructor(private readonly deps: OpenInternalRequestAttachmentDeps) {}

  async execute(query: OpenInternalRequestAttachmentQuery): Promise<Result<AttachmentDownload, OpenAttachmentError>> {
    const { tickets, messages, dependencies, attachments, store, access } = this.deps;
    const loaded = await loadTicket(tickets, query.originTicketId);
    if (loaded.isErr()) return loaded;
    const origin = loaded.unwrap();
    if (!access.canRead(query.actor, origin)) return Err(new TicketNotFoundError());
    const dependentTicketId = canonicalUuid(query.dependentTicketId);
    if (dependentTicketId === undefined) return Err(new TicketNotFoundError());
    const dependency = await dependencies.findByDependentTicket(dependentTicketId);
    if (dependency.isNone() || dependency.unwrap().toSnapshot().originTicketId !== origin.id) return Err(new TicketNotFoundError());
    const dependent = await tickets.findById(dependentTicketId);
    // ADR-0191 §5: what is said in a request is of the customer of the ticket it came from too.
    if (isWithheldFrom(query.actor, origin.toSnapshot()) || (dependent.isSome() && isWithheldFrom(query.actor, dependent.unwrap().toSnapshot()))) return Err(new AttachmentNotFoundError());

    const found = await attachments.findById(query.attachmentId);
    if (found.isNone()) return Err(new AttachmentNotFoundError());
    const attachment = found.unwrap();
    const file = attachment.toSnapshot();
    const linked = file.state === AttachmentState.LINKED || file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED;
    if (file.ticketId !== dependentTicketId || !linked || file.messageId === null || attachment.isDerived) return Err(new AttachmentNotFoundError());
    const message = await messages.findById(file.messageId);
    if (message.isNone() || !isRequesterMessage(message.unwrap(), dependentTicketId) || !message.unwrap().attachmentIds.includes(file.id)) return Err(new AttachmentNotFoundError());

    // Only now that the reader may read its message: an expired file is the same answer for every such reader, and nothing for anybody else.
    if (file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED) return Err(new AttachmentExpiredError());
    if (!isRequesterFile(attachment, message.unwrap())) return Err(new AttachmentNotAvailableError());

    const content = await store.open({ tenantId: query.actor.tenantId, attachmentId: file.id });
    if (content.isNone()) throw new Error('The store has no content for an attachment it should hold'); // a lost object, not an outcome: 500
    return Ok({ filename: file.filename, contentType: attachment.contentType, size: file.size, inlinable: PREVIEWABLE_ATTACHMENT_TYPES.includes(file.type), content: content.unwrap() });
  }
}
