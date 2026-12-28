import { productsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { AcademyPortalRepository } from '../../domain/academy-portal.repository.js';

const PRODUCT_GROUP_DELETED = 'products.product-group-deleted';

/** ADR-0176 §1: the portal of a group goes with it, and leaves its domain free. Idempotent, so a redelivery changes nothing. That of a product goes with its other data (`KnowledgeProductEraser`). */
export class ProductGroupDeletedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'knowledge-product-group-deleted';
  readonly eventTypes = [PRODUCT_GROUP_DELETED] as const;

  constructor(private readonly portals: Pick<AcademyPortalRepository, 'forget'>) {}

  async handle({ payload }: EventEnvelope): Promise<void> {
    const parsed = productsEventSchemas[PRODUCT_GROUP_DELETED].safeParse(payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${PRODUCT_GROUP_DELETED} breaks its contract`, 'INVALID_PAYLOAD');
    await this.portals.forget({ groupId: parsed.data.groupId });
  }
}
