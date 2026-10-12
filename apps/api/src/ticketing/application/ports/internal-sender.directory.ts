import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/**
 * Asked of the identity context (ADR-0048 §4, the internal sender rule): the ACTIVE agent of the organization whose address is `address` (normalized), as the
 * actor its own requests would carry (roles and teams from Tasuke, golden rule 9), or `None`. An e-mail from them inside a customer thread is an internal
 * note of theirs, never a customer message.
 */
export interface InternalSenderDirectory {
  activeAgentByEmail(address: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>>;
}
