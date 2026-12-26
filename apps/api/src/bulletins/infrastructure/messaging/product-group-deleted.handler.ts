import { productsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ForgetWidget } from '../../application/forget-widget.js';

const PRODUCT_GROUP_DELETED = 'products.product-group-deleted';

/** ADR-0173 §3: a deleted product group takes its widget out of every visibility. Idempotent, so a redelivery changes nothing. */
export class ProductGroupDeletedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'bulletins-product-group-deleted';
  readonly eventTypes = [PRODUCT_GROUP_DELETED] as const;

  constructor(private readonly forget: Pick<ForgetWidget, 'execute'>) {}

  async handle({ id, tenantId, correlationId, payload }: EventEnvelope): Promise<void> {
    const parsed = productsEventSchemas[PRODUCT_GROUP_DELETED].safeParse(payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${PRODUCT_GROUP_DELETED} breaks its contract`, 'INVALID_PAYLOAD');
    const forgotten = await this.forget.execute({ tenantId, widget: { kind: 'PRODUCT_GROUP', id: parsed.data.groupId }, reason: 'product-group-deletion', correlationId, causationId: id });
    if (forgotten.isErr()) throw forgotten.unwrapErr(); // retried: the other writer won the version
  }
}
