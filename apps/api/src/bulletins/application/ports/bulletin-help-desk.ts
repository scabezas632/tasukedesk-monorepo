import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/** Implemented by the contacts context: where somebody is help desk, which is a matter of teams and never of a role (ADR-0025, ADR-0057). */
export interface BulletinHelpDesk {
  /** The products whose customers the actor knows as their help desk; none for anybody else. */
  productsOf(actor: ActorRef): Promise<readonly string[]>;
}
