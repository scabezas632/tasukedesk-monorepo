import type { Scheduler } from '../../shared/application/scheduler.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { ReplyCopyChange } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { ReplyCancelNotAllowedError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { MessageNotFoundError, ReplyDeliveryStateError, ReplyInCommonReplyError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { loadReplyOf, moveReply } from './load-reply.js';
import type { AttachmentView } from './get-ticket.js';
import { deliveryKeyOf } from './reply-delivery-task.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface CancelReplyDeliveryCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly messageId: string;
  readonly correlationId?: string;
}

export interface CancelReplyDeliveryDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly access: TicketAccessPolicy;
  readonly scheduler: Scheduler;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The files of the replies (ADR-0049): needed to undo a reply that carries any. */
  readonly attachments?: AttachmentRepository;
}

/** What the undo hands back: the text, in the format it was written in, the files given back pending (ADR-0087) and what it asked of the ticket's copy (ADR-0141 §3). */
export interface CancelledReply {
  readonly messageId: string;
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly attachments: readonly AttachmentView[];
  /** ADR-0141 §3, §5: the copy changes and the conversation mark the reply carried (empty and `false` when it had none), so that the composer restores them; never applied to the ticket. PERSONAL DATA. */
  readonly copyChange: ReplyCopyChange;
  readonly includeConversation: boolean;
  /** ADR-0145 §8: whether the reply asked the customer for the missing fields. Nobody was asked: the request is made when the e-mail leaves. */
  readonly requestMissingFields: boolean;
}

export type CancelReplyDeliveryError = TicketNotFoundError | TicketNotModifiableError | MessageNotFoundError | ReplyCancelNotAllowedError | ReplyInCommonReplyError | ReplyDeliveryStateError | ConcurrencyError;

/**
 * The undo (ADR-0008, docs/04): the author of a reply cancels it while it is `SCHEDULED`. Cancel and send race on the same conditional update (the message
 * version): the scheduler's claim and this cancel cannot both win, and the loser decides again on what the winner left. The pending delivery task is
 * cancelled in the same unit of work (the handler would find the reply CANCELLED anyway). The text comes back for the author to edit and send again, and its
 * files come back pending in the same unit of work (ADR-0087), so that the `attachment:<id>` references of the text still name files the author may send;
 * an undo that lost its race changes no file. A reply a common reply holds is refused (`ReplyInCommonReplyError`, ADR-0076 §5): its undo is the common reply's.
 */
export class CancelReplyDelivery {
  constructor(private readonly deps: CancelReplyDeliveryDeps) {}

  async execute(command: CancelReplyDeliveryCommand): Promise<Result<CancelledReply, CancelReplyDeliveryError>> {
    const { messages, scheduler, unitOfWork, contexts } = this.deps;
    const found = await loadReplyOf(this.deps, command.actor, command.ticketId, command.messageId);
    if (found.isErr()) return found;
    const { ticket, message: reply } = found.unwrap();
    if (command.actor.type !== 'AGENT') return Err(new ReplyCancelNotAllowedError());
    if (ticket.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5: the undo hands the text back, and its delivery fails it anyway
    const agentId = command.actor.agentId;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<CancelledReply, CancelReplyDeliveryError>> => {
      let carried: readonly string[] = []; // of the read that won: the cancel lets go of them
      const cancelled = await moveReply(messages, reply.id, (message) => {
        carried = message.attachmentIds;
        return Promise.resolve(message.cancelDelivery(agentId, ctx));
      });
      if (cancelled.isErr()) return cancelled;
      await scheduler.cancelByKey(deliveryKeyOf(reply.id));
      const { body, bodyFormat } = cancelled.unwrap().toSnapshot();
      const attachments = await this.giveBack(reply.id, carried);
      return Ok({ messageId: reply.id, body, bodyFormat, attachments, copyChange: cancelled.unwrap().copyChange, includeConversation: cancelled.unwrap().includesConversation, requestMissingFields: cancelled.unwrap().fieldRequestId !== undefined }); // ADR-0087 §4: the author edits it again in the format it was written in
    });
  }

  /**
   * `LINKED → PENDING` for each file of the cancelled reply, in the order it carried them. A file the expiry of the retention claimed meanwhile (ADR-0072 §7)
   * is not given back: it is gone, and the author learns it when it is not among the files.
   */
  private async giveBack(messageId: string, attachmentIds: readonly string[]): Promise<AttachmentView[]> {
    if (attachmentIds.length === 0) return [];
    const { attachments } = this.deps;
    if (attachments === undefined) throw new Error('CancelReplyDelivery was wired without attachments');
    const rows = await attachments.findByMessages([messageId]);
    const given: AttachmentView[] = [];
    for (const id of attachmentIds) {
      const attachment = rows.find((row) => row.id === id);
      if (attachment === undefined || attachment.unlinkFrom(messageId).isErr() || !(await attachments.unlink(id, messageId))) continue;
      const { filename, size, scanStatus, expiredAt } = attachment.toSnapshot();
      given.push({ id, filename, expiredAt, contentType: attachment.contentType, size, scanStatus });
    }
    return given;
  }
}
