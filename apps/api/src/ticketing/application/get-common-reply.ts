import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CommonReply, CommonReplyGroup, CommonReplyStatus, CommonReplyTicketResult } from '../domain/common-reply.js';
import type { CommonReplyRepository } from '../domain/common-reply.repository.js';
import type { DeliveryStatus } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { CommonReplyNotFoundError } from '../domain/ticketing.errors.js';

/** What one ticket got: the record's result and, when a reply was written, its live delivery state. */
export interface CommonReplyTicketView {
  readonly ticketId: string;
  readonly status: CommonReplyTicketResult['status'];
  readonly messageId: string | null;
  readonly code: string | null;
  readonly deliveryStatus: DeliveryStatus | null;
}

export interface CommonReplyView {
  readonly id: string;
  readonly status: CommonReplyStatus;
  readonly group: CommonReplyGroup;
  readonly authorId: string;
  readonly body: string;
  /** How to read `body` (ADR-0087 §1): `PLAIN` for a common reply stored before the format. */
  readonly bodyFormat: MessageBodyFormat;
  readonly attachmentIds: readonly string[];
  readonly requestedAt: Date;
  readonly sendAt: Date | null;
  readonly tickets: readonly CommonReplyTicketView[];
}

export interface CommonReplyReadDeps {
  readonly replies: CommonReplyRepository;
  readonly messages: MessageRepository;
}

/**
 * Loads a common reply for one of the help desk that sent it (ADR-0076 §3): whoever is not a member of that team is told it does not exist, as is a value that
 * is not an id.
 */
export async function loadCommonReplyOf(replies: CommonReplyRepository, actor: ActorRef, commonReplyId: string): Promise<Result<CommonReply, CommonReplyNotFoundError>> {
  const id = canonicalUuid(commonReplyId);
  const found = id === undefined ? undefined : await replies.findById(id);
  if (found === undefined || found.isNone()) return Err(new CommonReplyNotFoundError());
  const reply = found.unwrap();
  if (actor.type !== 'AGENT' || !actor.teamIds.includes(reply.ownerTeamId)) return Err(new CommonReplyNotFoundError());
  return Ok(reply);
}

/** The view of a record: each ticket's result, with the delivery state of its reply read now (SCHEDULED until the shared `sendAt`, then SENT, ...). */
export async function viewOf(messages: MessageRepository, reply: CommonReply): Promise<CommonReplyView> {
  const s = reply.toSnapshot();
  const tickets = await Promise.all(
    s.tickets.map(async (ticket): Promise<CommonReplyTicketView> => {
      const result = ticket.result;
      const messageId = 'messageId' in result ? result.messageId : null;
      const message = messageId === null ? undefined : await messages.findById(messageId);
      const deliveryStatus = message === undefined || message.isNone() ? null : (message.unwrap().deliveryStatus ?? null);
      return { ticketId: ticket.ticketId, status: result.status, messageId, code: result.status === 'SKIPPED' ? result.code : null, deliveryStatus };
    }),
  );
  return { id: s.id, status: s.status, group: s.group, authorId: s.authorId, body: s.body, bodyFormat: s.bodyFormat, attachmentIds: s.attachmentIds, requestedAt: s.requestedAt, sendAt: s.sendAt, tickets };
}

export interface GetCommonReplyQuery {
  readonly actor: ActorRef;
  readonly commonReplyId: string;
}

/** `GET /v1/common-replies/:id` (ADR-0076 §7): the progress of a common reply and the result of each ticket, for the help desk that sent it. */
export class GetCommonReply {
  constructor(private readonly deps: CommonReplyReadDeps) {}

  async execute(query: GetCommonReplyQuery): Promise<Result<CommonReplyView, CommonReplyNotFoundError>> {
    const loaded = await loadCommonReplyOf(this.deps.replies, query.actor, query.commonReplyId);
    if (loaded.isErr()) return loaded;
    return Ok(await viewOf(this.deps.messages, loaded.unwrap()));
  }
}
