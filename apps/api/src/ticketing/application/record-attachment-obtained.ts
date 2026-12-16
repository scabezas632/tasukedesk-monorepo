import type { McpOAuthClientId } from '@tasuke/contracts';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AttachmentState } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentNotFoundError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import { plainFileNameOf } from './integration-custom-fields.js';
import { loadTicket } from './load-ticket.js';

export const ATTACHMENT_OBTAINED = 'ticketing.attachment-obtained';

/** The agent an MCP client acts for (ADR-0156 §11): the gate of the OAuth MCP sets `viaMcpClient`, so a call without a client is no call of this use case. */
export type McpAgentActor = Extract<ActorRef, { type: 'AGENT' }> & { readonly viaMcpClient: McpOAuthClientId };

export interface RecordAttachmentObtainedCommand {
  readonly actor: McpAgentActor;
  readonly ticketId: string;
  readonly attachmentId: string;
  readonly correlationId?: string;
}

export interface RecordAttachmentObtainedDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly attachments: AttachmentRepository;
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

export type RecordAttachmentObtainedError = TicketNotFoundError | AttachmentNotFoundError;

/**
 * ADR-0157 §6: the call of an MCP client that hands over a file of a ticket (the first page of `get_attachment`) leaves ONE fact in the ticket's history, «{agente}
 * obtuvo el adjunto «{archivo}» vía {cliente}»: the file by id and its name at that moment, the agent and the client in the actor of the event (ADR-0156 §11, the
 * same path as every other marked fact). The caller has already decided that the agent may read the file (ADR-0157 §2: the rule of its message, the two keys);
 * this use case only keeps the record true: the file must be one of THIS ticket and be in a message (a file in no message, pending or expired, is not one the
 * client can obtain), otherwise it is "not found" and nothing is recorded. The name is the text an assistant reads (`plainFileNameOf`, as in
 * `get_ticket_conversation`). It is personal data: it travels to the history only (the audit trail has no key for it, golden rule 7) and never to a log.
 */
export class RecordAttachmentObtained {
  constructor(private readonly deps: RecordAttachmentObtainedDeps) {}

  async execute(command: RecordAttachmentObtainedCommand): Promise<Result<void, RecordAttachmentObtainedError>> {
    const { actor } = command;
    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, RecordAttachmentObtainedError>> => {
      const loaded = await loadTicket(this.deps.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const { productId } = ticket;
      if (productId === null) return Err(new TicketNotFoundError()); // a ticket in triage has no product: no MCP content kind is on for it

      const found = await this.deps.attachments.findById(command.attachmentId);
      if (found.isNone()) return Err(new AttachmentNotFoundError());
      const file = found.unwrap().toSnapshot();
      if (file.ticketId !== ticket.id || file.state !== AttachmentState.LINKED || file.messageId === null) return Err(new AttachmentNotFoundError());
      const message = await this.deps.messages.findById(file.messageId);
      if (message.isNone() || message.unwrap().ticketId !== ticket.id) return Err(new AttachmentNotFoundError());
      const fileName = plainFileNameOf(file.filename);
      if (fileName === '') return Err(new AttachmentNotFoundError()); // the conversation does not list a file with no name either

      await this.deps.events.record([
        eventOf(ATTACHMENT_OBTAINED, { type: 'Ticket', id: ticket.id, productId }, { ticketId: ticket.id, productId, attachmentId: file.id, fileName }, ctx),
      ]);
      return Ok(undefined);
    });
  }
}
