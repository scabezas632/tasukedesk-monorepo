import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { SubscriptionTargetRef } from '../../domain/customer-subscription.js';

/** What a subscription shows of its target to someone who may read it: the contact's or the company's name, and the company of a contact. */
export interface SubscribableName extends SubscriptionTargetRef {
  readonly name: string;
  /** The company of a contact; `null` for a company and for a contact without one. */
  readonly companyName: string | null;
}

/**
 * ADR-0140 §1: the contacts and companies an agent may follow, which are the ones they read in the panel (ADR-0057 §2, ADR-0121 §2). The contacts context implements it with
 * its own read policies, so notifications never decides who reads a contact. No address and no phone ever leave through it (golden rule 7).
 */
export interface SubscribableCustomers {
  /** Whether the actor reads that contact or company. A target that does not exist, and a value that is not an id, are not readable. */
  canRead(actor: ActorRef, target: SubscriptionTargetRef): Promise<boolean>;
  /** The names of the targets the actor reads; the ones they cannot read (or that no longer exist) are left out. */
  namesOf(actor: ActorRef, targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscribableName[]>;
}

/**
 * ADR-0140 §1: which contacts and companies still exist, for the system to drop what follows a gone one (ADR-0115 §3). Apart from `SubscribableCustomers` because it answers for
 * nobody's read rights: it only tells existence, never a name or an address (golden rule 7).
 */
export interface ExistingCustomers {
  /** The targets that exist, in the order asked; a value that is not an id does not exist. */
  existingOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscriptionTargetRef[]>;
}
