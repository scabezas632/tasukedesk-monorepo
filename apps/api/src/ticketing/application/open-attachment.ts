import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AttachmentState } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { PREVIEWABLE_ATTACHMENT_TYPES } from '../domain/attachment-type.js';
import { DeliveryStatus } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { customerVisibleCustomFields, customFieldValuesAfter } from '../domain/ticket-custom-fields.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { Attachment } from '../domain/attachment.js';
import type { Ticket } from '../domain/ticket.js';
import { loadTicket } from './load-ticket.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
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
  /** ADR-0143 §7: the custom field form of the ticket's product, to know which `FILE` fields the customer sees now; without it, a customer reads no file through a field. */
  readonly forms?: CustomFieldFormDirectory;
}

export type OpenAttachmentError = TicketNotFoundError | AttachmentNotFoundError | AttachmentNotAvailableError | AttachmentExpiredError;

/**
 * Hands a file of a ticket to whoever may read the message it belongs to (ADR-0049 §4: the same policy as reading the message, ADR-0034 §6-7):
 * - an agent who sees the ticket: every file of its messages, internal notes included, and their own uploads still pending (a preview before sending);
 * - the customer who owns the ticket: only the files of its PUBLIC messages, and of the agents' replies only those that were SENT (golden rules 2 and 4), and,
 *   ADR-0143 §7, the files that are in a `FILE` field of the ticket they see now (visible to the customer, not hidden for the topic), whatever message they are in or
 *   none;
 * - a file that is in no message (one given to a field after opening, or taken out of its field) is the agents' to download; once it leaves its field the
 *   customer no longer has it.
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
    if (viewer.unwrap() !== 'CONTACT' && isWithheldFrom(query.actor, ticket.toSnapshot())) return Err(new AttachmentNotFoundError()); // ADR-0191 §5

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
      if (!linked) return Err(new AttachmentNotFoundError()); // being deleted
      const customer = viewer.unwrap() === 'CONTACT';
      if (customer && attachment.isDerived) return Err(new AttachmentNotFoundError()); // ADR-0049 §4: never a derived file
      if (file.messageId === null) {
        // ADR-0143 §7: in no message, a file is the agents' (one who sees the ticket reads it); the customer's only while it is in a field they see.
        if (customer && !(await this.isInCustomerField(ticket, attachment))) return Err(new AttachmentNotFoundError());
      } else {
        const message = await messages.findById(file.messageId);
        if (message.isNone() || message.unwrap().ticketId !== ticket.id) return Err(new AttachmentNotFoundError());
        if (customer) {
          const read = message.unwrap();
          const delivered = read.deliveryStatus === undefined || read.deliveryStatus === DeliveryStatus.SENT;
          const ofMessage = read.visibility === MessageVisibility.PUBLIC && delivered;
          if (!ofMessage && !(await this.isInCustomerField(ticket, attachment))) return Err(new AttachmentNotFoundError());
        }
      }
    }
    // Only now that the reader may read its message: an expired file is the same answer for every such reader, and nothing for anybody else.
    if (file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED) return Err(new AttachmentExpiredError());
    if (!attachment.isAvailable) return Err(new AttachmentNotAvailableError());

    const content = await store.open({ tenantId: query.actor.tenantId, attachmentId: file.id });
    if (content.isNone()) throw new Error('The store has no content for an attachment it should hold'); // a lost object, not an outcome: 500
    return Ok({ filename: file.filename, contentType: attachment.contentType, size: file.size, inlinable: PREVIEWABLE_ATTACHMENT_TYPES.includes(file.type), content: content.unwrap() });
  }

  /**
   * ADR-0143 §7: whether the file is, now, in a `FILE` field of the ticket that its customer sees: the ticket's value of that field names it, and the field is
   * active, visible to the customer and not hidden for the ticket's topic (the same rule as the values they read, `customerVisibleCustomFields`). Without the form,
   * no field is known to be visible.
   */
  private async isInCustomerField(ticket: Ticket, attachment: Attachment): Promise<boolean> {
    const fieldId = attachment.customFieldId;
    const { forms } = this.deps;
    if (fieldId === undefined || forms === undefined || ticket.productId === null) return false;
    const value = ticket.customFields.find((v) => v.fieldId === fieldId && v.type === 'FILE' && Array.isArray(v.value) && v.value.includes(attachment.id));
    if (value === undefined) return false;
    const form = await forms.formOf({ productId: ticket.productId, topicId: ticket.toSnapshot().topicId, values: customFieldValuesAfter(ticket.customFields, {}), hostOptions: {} });
    return customerVisibleCustomFields([value], form).length === 1;
  }
}
