import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AttachmentState } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { INLINE_ATTACHMENT_TYPES } from '../domain/attachment-type.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import { withGroupMembers } from './group-reach.js';
import type { GroupMembers } from './group-reach.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface OpenAttachmentQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly attachmentId: string;
}

/** A file to send to whoever may read it: its facts and its bytes, as a stream. */
export interface AttachmentDownload {
  /** PERSONAL DATA: the name the person gave it, for the `Content-Disposition` of the answer only. */
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  /** A raster image a browser shows: the only kind the panel may preview inline (ADR-0049 §4). */
  readonly inlinable: boolean;
  readonly content: AsyncIterable<Uint8Array>;
}

export interface OpenAttachmentDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly access: TicketAccessPolicy;
  /** The teams the escalations of a ticket are at (ADR-0055 §6): their members read its files, read-only. Without it, nobody reads them through an escalation. */
  readonly escalatedTeams?: EscalatedTeamsReader;
  /** ADR-0116 §9: the members of a group, read now, for the tickets its customer reads; without it, only the ones that entered through the group. */
  readonly groups?: GroupMembers;
}

export type OpenAttachmentError = TicketNotFoundError | AttachmentNotFoundError | AttachmentNotAvailableError | AttachmentExpiredError;

/**
 * Hands a file of a ticket to whoever may read the message it belongs to (ADR-0049 §4: the same policy as reading the message, ADR-0034 §6-7):
 * - an agent who sees the ticket: every file of its messages, internal notes included, and their own uploads still pending (a preview before sending);
 * - the customer who owns the ticket: only the files of its PUBLIC messages, and of the agents' replies only those that were SENT (golden rules 2 and 4).
 *
 * Whoever does not see the ticket is told it does not exist; a file that is not one of its messages, or that this reader may not see, is "not found" (never
 * "forbidden": nobody learns it exists). A file the scanner holds back is 409 (ADR-0049 §5). A file whose retention ran out, or is running out, is 410 for
 * whoever may read its message, decided before the store is opened (ADR-0072 §8): an expired file never ends in a 500. The bytes come from the store of the
 * organization, never from a URL.
 */
export class OpenAttachment {
  constructor(private readonly deps: OpenAttachmentDeps) {}

  async execute(query: OpenAttachmentQuery): Promise<Result<AttachmentDownload, OpenAttachmentError>> {
    const { tickets, messages, attachments, store, access } = this.deps;
    const loaded = await loadTicket(tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const actor = await withGroupMembers(this.deps.groups, query.actor);
    const direct = access.workerOf(actor, ticket); // ADR-0063 §7: its current assignee uploads too, so they preview their own pending upload
    const escalatedTeams = direct.isNone() && this.deps.escalatedTeams !== undefined ? await this.deps.escalatedTeams.teamsOf(ticket.id) : [];
    // A specialist of an escalated team reads like an agent (every message), but never somebody's pending upload: they have none of their own here.
    const viewer = direct.isSome() ? direct : access.readerOf(actor, ticket, escalatedTeams);
    if (viewer.isNone()) return Err(new TicketNotFoundError());

    const found = await attachments.findById(query.attachmentId);
    if (found.isNone()) return Err(new AttachmentNotFoundError());
    const attachment = found.unwrap();
    const file = attachment.toSnapshot();
    if (file.ticketId !== ticket.id) return Err(new AttachmentNotFoundError());

    if (file.state === AttachmentState.PENDING) {
      const ownUpload = viewer.unwrap() === 'AGENT' && query.actor.type === 'AGENT' && query.actor.agentId === file.uploadedBy;
      if (!ownUpload) return Err(new AttachmentNotFoundError());
    } else {
      const linked = file.state === AttachmentState.LINKED || file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED;
      if (!linked || file.messageId === null) return Err(new AttachmentNotFoundError()); // being deleted
      const message = await messages.findById(file.messageId);
      if (message.isNone() || message.unwrap().ticketId !== ticket.id) return Err(new AttachmentNotFoundError());
      if (viewer.unwrap() === 'CONTACT') {
        if (attachment.isDerived) return Err(new AttachmentNotFoundError()); // ADR-0049 §4: never a derived file
        const read = message.unwrap();
        const delivered = read.deliveryStatus === undefined || read.deliveryStatus === DeliveryStatus.SENT;
        if (read.visibility !== MessageVisibility.PUBLIC || !delivered) return Err(new AttachmentNotFoundError());
      }
    }
    // Only now that the reader may read its message: an expired file is the same answer for every such reader, and nothing for anybody else.
    if (file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED) return Err(new AttachmentExpiredError());
    if (!attachment.isAvailable) return Err(new AttachmentNotAvailableError());

    const content = await store.open({ tenantId: query.actor.tenantId, attachmentId: file.id });
    if (content.isNone()) throw new Error('The store has no content for an attachment it should hold'); // a lost object, not an outcome: 500
    return Ok({ filename: file.filename, contentType: attachment.contentType, size: file.size, inlinable: INLINE_ATTACHMENT_TYPES.includes(file.type), content: content.unwrap() });
  }
}
