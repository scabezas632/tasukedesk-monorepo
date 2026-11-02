import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { inlineReferencesOf } from '../../shared/kernel/message-body.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AttachmentState, checkMessageAttachments } from '../domain/attachment.js';
import type { Attachment, AttachmentLimitsConfig } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { CommonReply } from '../domain/common-reply.js';
import type { CommonReplyGroup } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRelationRepository } from '../domain/ticket-relation.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import {
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  CommonReplyGroupNotFoundError,
  CommonReplyNotAllowedError,
  CommonReplyTicketsRefusedError,
  TicketNotFoundError,
  TooManyAttachmentsError,
} from '../domain/ticketing.errors.js';
import type { AttachmentTooLargeError, CommonReplyTicketsRefusal, InvalidMessageDataError, InvalidMessageMarkdownError } from '../domain/ticketing.errors.js';
import { commonReplyTaskOf } from './common-reply-task.js';
import { attachmentIdsOf, checkInlineImages } from './link-attachments.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { EscalationGroupReader } from './ports/escalation-group.reader.js';
import type { ReplySettingsDirectory } from './ports/reply-settings.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface SendCommonReplyCommand {
  /** An agent of the help desk that owns the tickets (golden rules 1 and 3). */
  readonly actor: ActorRef;
  readonly group: CommonReplyGroup;
  /** EXACTLY the tickets that get the reply, as the panel listed them: a subset of the group, read again now. */
  readonly ticketIds: readonly string[];
  /** PUBLIC text (golden rule 2). Personal data: it reaches the replies only. */
  readonly body: string;
  /**
   * ADR-0087 §1-§3: `MARKDOWN` for what an agent writes through the API: the closed subset, its `attachment:` references naming files of `attachmentIds`, its
   * inline images raster ones; every ticket's reply takes it. Required, so no writer forgets it.
   */
  readonly bodyFormat: MessageBodyFormat;
  /** Pending uploads of the author on the origin ticket of the group, copied to each ticket. */
  readonly attachmentIds?: readonly string[];
  readonly correlationId?: string;
}

export interface SendCommonReplyDeps {
  readonly tickets: TicketRepository;
  readonly relations: TicketRelationRepository;
  readonly escalationGroups: EscalationGroupReader;
  readonly statuses: StatusDirectory;
  readonly access: TicketAccessPolicy;
  readonly attachments: AttachmentRepository;
  /** Where the images of the product's signature come from: they leave with the reply, so they count toward its total. */
  readonly settings: ReplySettingsDirectory;
  readonly limits: AttachmentLimitsConfig;
  readonly replies: CommonReplyRepository;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export type SendCommonReplyError =
  | TicketNotFoundError
  | CommonReplyGroupNotFoundError
  | CommonReplyNotAllowedError
  | CommonReplyTicketsRefusedError
  | InvalidMessageDataError
  | InvalidMessageMarkdownError
  | AttachmentNotFoundError
  | AttachmentNotAvailableError
  | TooManyAttachmentsError
  | AttachmentTooLargeError
  | ConcurrencyError;

/** The origin ticket of the group and every ticket the group holds now. */
interface ResolvedGroup {
  readonly origin: Ticket;
  readonly ticketIds: ReadonlySet<string>;
}

/** Why a chosen ticket can never take a reply (ADR-0035, ADR-0076 §3): in triage, discarded or CLOSED. A SOLVED one takes it, when chosen. */
async function neverRepliableReasonOf(statuses: StatusDirectory, ticket: Ticket): Promise<CommonReplyTicketsRefusal | undefined> {
  const state = ticket.ticketState;
  if (state.type === 'PENDING_TRIAGE') return 'PENDING_TRIAGE';
  if (state.type === 'DISCARDED') return 'DISCARDED';
  return (await categoryOfTicket(statuses, ticket)) === StatusCategory.CLOSED ? 'CLOSED' : undefined;
}

/**
 * «Responder a los relacionados» / «Responder a todos los tickets» (ADR-0076 §3-4): an agent of the help desk writes one PUBLIC reply for a group of tickets.
 * This only checks and records the request; the scheduler task `ticketing.send-common-reply` then writes one `ReplyToCustomer` per ticket, so nothing here
 * reaches a customer (golden rule 1).
 *
 * - The group is read now: a ticket and its DIRECT relations, or the tickets linked to an escalation. Whoever does not see its origin ticket is told it does not
 *   exist (404); whoever sees it without being of its owner help desk is refused (403). The chosen tickets must be in the group, of its product and help desk.
 * - A chosen ticket that can never take a reply (in triage, discarded, CLOSED) refuses the request as a whole: the panel offers none of them. A SOLVED one is
 *   taken (the panel leaves it unchecked by default). At most 200, each once.
 * - The files are pending uploads of the author on the origin ticket, within the limits of one reply (ADR-0049 §2) with the images of the signature, so an
 *   oversized one is refused here and not skipped ticket by ticket at the fan-out; each ticket gets its own copies.
 * - The text is markdown of the closed subset (ADR-0087 §1-§3), checked now with its references and inline images, so it is never refused first at the fan-out.
 * - Every reply goes to its own ticket's customer alone: the request takes no other recipient (golden rule 7).
 * - The record, its event (ids only) and the fan-out task are written in one unit of work.
 */
export class SendCommonReply {
  constructor(private readonly deps: SendCommonReplyDeps) {}

  async execute(command: SendCommonReplyCommand): Promise<Result<{ commonReplyId: string }, SendCommonReplyError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT') return Err(new CommonReplyNotAllowedError());
    const resolved = await this.groupOf(actor, command.group);
    if (resolved.isErr()) return resolved;
    const { origin, ticketIds: group } = resolved.unwrap();

    const chosen = await this.chosenTickets(command.ticketIds, origin, group);
    if (chosen.isErr()) return chosen;
    const sources = await this.sourcesOf(command.attachmentIds, origin, actor.agentId, command.bodyFormat);
    if (sources.isErr()) return sources;

    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    const made = CommonReply.request(
      {
        productId: origin.productId as string, // a ticket its help desk replies on is a product ticket
        ownerTeamId: origin.ownerTeamId as string,
        group: command.group.kind === 'RELATED' ? { kind: 'RELATED', ticketId: origin.id } : { kind: 'ESCALATION', escalationId: canonicalUuid(command.group.escalationId) as string },
        sourceTicketId: origin.id,
        authorId: actor.agentId,
        body: command.body,
        bodyFormat: command.bodyFormat,
        attachmentIds: sources.unwrap(),
        ticketIds: chosen.unwrap(),
      },
      ctx,
    );
    if (made.isErr()) return made;
    const reply = made.unwrap();
    // ADR-0087 §2: an inline image is one a browser draws; checked here, before anything is written, so no ticket's reply is refused for it later
    const images = await checkInlineImages(this.deps.attachments, reply.inlineImageIds, { ticketId: origin.id, agentId: actor.agentId });
    if (images.isErr()) return images;
    return this.deps.unitOfWork.run(async (): Promise<Result<{ commonReplyId: string }, SendCommonReplyError>> => {
      const saved = await this.deps.replies.save(reply);
      if (saved.isErr()) return saved;
      await this.deps.scheduler.schedule(commonReplyTaskOf(reply.id, ctx.now));
      return Ok({ commonReplyId: reply.id });
    });
  }

  /** The origin ticket (the actor must be of its owner help desk) and the tickets of the group, read now. */
  private async groupOf(actor: ActorRef, group: CommonReplyGroup): Promise<Result<ResolvedGroup, TicketNotFoundError | CommonReplyGroupNotFoundError | CommonReplyNotAllowedError>> {
    const { tickets, access, relations, escalationGroups } = this.deps;
    if (group.kind === 'RELATED') {
      const loaded = await loadTicket(tickets, group.ticketId);
      if (loaded.isErr()) return loaded;
      const origin = loaded.unwrap();
      if (!access.canRead(actor, origin)) return Err(new TicketNotFoundError());
      if (!access.canReplyToCustomer(actor, origin)) return Err(new CommonReplyNotAllowedError());
      const related = await relations.relatedOf(origin.id);
      return Ok({ origin, ticketIds: new Set([origin.id, ...related.map((relation) => relation.otherThan(origin.id))]) });
    }
    const escalationId = canonicalUuid(group.escalationId);
    const found = escalationId === undefined ? undefined : await escalationGroups.groupOf(escalationId);
    if (found === undefined || found.isNone()) return Err(new CommonReplyGroupNotFoundError());
    const linked = found.unwrap();
    const loaded = await loadTicket(tickets, linked.originTicketId);
    if (loaded.isErr() || !access.canRead(actor, loaded.unwrap())) return Err(new CommonReplyGroupNotFoundError());
    const origin = loaded.unwrap();
    if (!access.canReplyToCustomer(actor, origin)) return Err(new CommonReplyNotAllowedError());
    return Ok({ origin, ticketIds: new Set(linked.ticketIds) });
  }

  /** The chosen ids, canonical and in order, once each is known to be a ticket of the group, of its help desk, that can take a reply. */
  private async chosenTickets(values: readonly string[], origin: Ticket, group: ReadonlySet<string>): Promise<Result<string[], CommonReplyTicketsRefusedError>> {
    const ids = values.map((value) => canonicalUuid(value));
    if (ids.some((id) => id === undefined || !group.has(id))) return Err(new CommonReplyTicketsRefusedError('NOT_IN_GROUP'));
    const chosen = ids as string[];
    const found = new Map((await this.deps.tickets.findByIds([...new Set(chosen)])).map((ticket) => [ticket.id, ticket]));
    for (const id of chosen) {
      const ticket = found.get(id);
      if (ticket === undefined || ticket.productId !== origin.productId || ticket.ownerTeamId !== origin.ownerTeamId) return Err(new CommonReplyTicketsRefusedError('NOT_IN_GROUP'));
      const refusal = await neverRepliableReasonOf(this.deps.statuses, ticket);
      if (refusal !== undefined) return Err(new CommonReplyTicketsRefusedError(refusal));
    }
    return Ok(chosen);
  }

  /**
   * The files to copy: pending uploads of the author on the origin ticket that the scanner did not hold back (the rule of `linkTo`), within the count and the
   * total of one reply (ADR-0049 §2). One answer, "not available", for any other file, so nobody learns what another agent uploaded.
   */
  private async sourcesOf(
    values: readonly string[] | undefined,
    origin: Ticket,
    agentId: string,
    bodyFormat: MessageBodyFormat,
  ): Promise<Result<string[], AttachmentNotFoundError | AttachmentNotAvailableError | TooManyAttachmentsError | AttachmentTooLargeError>> {
    const ids = attachmentIdsOf(values);
    if (ids === undefined) return Err(new AttachmentNotFoundError());
    if (ids.length === 0) return Ok([]);
    const { attachments, limits } = this.deps;
    if (ids.length > limits.maxFilesPerMessage) return Err(new TooManyAttachmentsError());
    const found = await attachments.findByIds(ids);
    const ordered = ids.map((id) => found.find((attachment) => attachment.id === id));
    if (ordered.some((attachment) => attachment === undefined)) return Err(new AttachmentNotFoundError());
    const files = ordered as Attachment[];
    for (const file of files) {
      const s = file.toSnapshot();
      if (s.state !== AttachmentState.PENDING || s.ticketId !== origin.id || s.uploadedBy !== agentId || !file.isAvailable) return Err(new AttachmentNotAvailableError());
    }
    const total = checkMessageAttachments(files, 'OUTBOUND', limits, await this.signatureImagesBytes(origin, bodyFormat));
    if (total.isErr()) return total;
    return Ok(ids);
  }

  /**
   * ADR-0087 §7, the rule of `ReplyToCustomer`: the bytes of the images the signature shows, which leave with a MARKDOWN reply only. The fields of the template
   * fill text and never change a reference, so the template answers without rendering it per ticket. A product without settings is the fan-out's to refuse.
   */
  private async signatureImagesBytes(origin: Ticket, format: MessageBodyFormat): Promise<number> {
    if (format !== 'MARKDOWN') return 0;
    const found = await this.deps.settings.replySettingsFor(origin.productId as string);
    if (found.isNone()) return 0;
    const { signature, signatureFiles } = found.unwrap();
    if (signature === null) return 0;
    const shown = new Set(inlineReferencesOf(signature, 'MARKDOWN').images);
    return signatureFiles.reduce((sum, file) => (shown.has(file.id) ? sum + file.size : sum), 0);
  }
}
