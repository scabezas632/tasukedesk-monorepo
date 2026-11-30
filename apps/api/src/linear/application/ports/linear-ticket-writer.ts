import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option, Result } from '../../../shared/kernel/result.js';

/** An agent of the organization as Tasuke knows it: its roles and teams loaded from Tasuke, never from Linear (golden rule 9). */
export type LinearAgentActor = Extract<ActorRef, { readonly type: 'AGENT' }>;

/** Who wrote a comment in Linear, on the identity side (ADR-0124 §3): the ACTIVE agent of the organization with that e-mail, or nobody (golden rule 3). */
export interface LinearAgentDirectory {
  /** `None` for no active agent with that address, or for two (an ambiguous address names nobody). The address only reaches the lookup, never a log. */
  activeAgentByEmail(email: string): Promise<Option<LinearAgentActor>>;
}

/**
 * Why the ticketing context did not take a message (a closed set): `NOT_ALLOWED`, its use case refused it (the agent may not write it on that ticket, or the
 * ticket no longer takes it), a retry cannot change that; `CONFLICT`, a retry may: the ticket changed meanwhile, or what the use case reads of its product
 * (the reply settings) was not there to read.
 */
export type LinearWriteRefusal = 'NOT_ALLOWED' | 'CONFLICT';

/** A message an agent writes on a ticket from a comment of Linear: its body is the panel's MARKDOWN (ADR-0087). PERSONAL DATA in `body`. */
export interface LinearTicketWrite {
  readonly actor: LinearAgentActor;
  readonly ticketId: string;
  readonly body: string;
  readonly correlationId?: string;
}

/**
 * The ticketing use cases the comment sync writes through (ADR-0124 §3), on the ticketing side: they authorize the actor themselves, the Linear context never
 * does. Each joins the unit of work it is called in, so the message and its pair with the comment commit together or not at all.
 */
export interface LinearTicketWriter {
  /** `AddInternalNote`: an internal note of the agent. */
  addInternalNote(write: LinearTicketWrite): Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>>;
  /** `ReplyToCustomer` (golden rule 1), the only way to the customer: scheduled with the product's undo window, its effects on `ReplyDelivered` (golden rule 4). */
  replyToCustomer(write: LinearTicketWrite): Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>>;
}
