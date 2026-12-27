import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { LinearAgentActor } from './linear-ticket-writer.js';

/** ADR-0126 §1: the actor of Linear's connection with one product, built in this context from the connection and the product's link only. */
export type LinearIntegrationActor = Extract<ActorRef, { readonly type: 'INTEGRATION'; readonly integration: 'LINEAR' }>;

/**
 * Why the ticketing context did not apply a change of status (a closed set): `OPEN_ESCALATIONS`, the edge asks for none (golden rule 6); `NOT_ALLOWED`, any
 * other refusal of the flow or of who moves (no edge, an archived status, a condition, open dependencies, a closed ticket, a ticket the actor does not work);
 * `CONFLICT`, the ticket changed meanwhile, which a retry may change.
 */
export type LinearTransitionRefusal = 'OPEN_ESCALATIONS' | 'NOT_ALLOWED' | 'CONFLICT';

export interface LinearTicketTransition {
  /** The agent a person of Linear is (golden rule 3), or the integration's actor for a change no person made (ADR-0126). */
  readonly actor: LinearAgentActor | LinearIntegrationActor;
  readonly ticketId: string;
  readonly toStatusId: string;
  readonly correlationId: string;
}

/** The fixed note of a refused change (ADR-0126 §2), by the integration's actor, once per id. Its body is Tasuke's own text, never a third party's. */
export interface LinearRefusalNote {
  readonly actor: LinearIntegrationActor;
  readonly ticketId: string;
  readonly noteId: string;
  readonly body: string;
  readonly correlationId: string;
}

/**
 * The ticketing use cases the status sync writes through (ADR-0124 §6), on the ticketing side: `TransitionTicket` and `AddInternalNote` authorize the actor
 * and keep every rule of the flow themselves (golden rules 5, 6, 9); the Linear context never writes a ticket's state. Each joins the caller's unit of work.
 */
export interface LinearTicketTransitions {
  transition(command: LinearTicketTransition): Promise<Result<void, LinearTransitionRefusal>>;
  /** `NOT_ALLOWED`: the ticket takes no note any more (closed, or out of the product). */
  addRefusalNote(note: LinearRefusalNote): Promise<Result<void, 'NOT_ALLOWED' | 'CONFLICT'>>;
}
