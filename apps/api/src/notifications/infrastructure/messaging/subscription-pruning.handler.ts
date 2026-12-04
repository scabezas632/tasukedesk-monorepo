import { productsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { PruneGoneSubscriptions } from '../../application/prune-gone-subscriptions.js';

const PRODUCT_DELETED = 'products.product-deleted';
const REASON = 'subscription-pruning';

/**
 * ADR-0140 §1, ADR-0115 §3: deleting a product deletes the contacts known only by it, so the subscriptions to those contacts go. It only translates the event into a command of
 * the system (golden rule 3); `PruneGoneSubscriptions` decides what is gone. Its own consumer, so its inbox is apart from the other notices'. A payload that breaks its contract
 * fails for good; anything the store throws is retried, and a replay finds nothing left to drop.
 */
export class SubscriptionPruningHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'notifications-subscription-pruning';
  readonly eventTypes = [PRODUCT_DELETED] as const;

  constructor(private readonly prune: PruneGoneSubscriptions) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!productsEventSchemas[PRODUCT_DELETED].safeParse(event.payload).success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.prune.execute({ actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON }, correlationId: event.correlationId });
    if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
  }
}
