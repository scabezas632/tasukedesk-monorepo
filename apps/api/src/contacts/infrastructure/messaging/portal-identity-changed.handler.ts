import { productsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { PortalSessions } from '../../application/portal-sessions.js';

const OF_PRODUCT = 'products.customer-identity-configured';
const OF_GROUP = 'products.product-group-customer-identity-configured';
const PRODUCT_OFF = 'products.product-deactivated';

/**
 * ADR-0176 §5: a session of a portal is refused from the moment the keys that opened it are no longer those of its product or its group. This removes it besides, so that putting the old keys back,
 * or turning the product on again, does not bring back whoever was in. Idempotent: it compares with the keys of now.
 */
export class PortalIdentityChangedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'contacts-portal-identity-changed';
  readonly eventTypes = [OF_PRODUCT, OF_GROUP, PRODUCT_OFF] as const;

  constructor(private readonly sessions: Pick<PortalSessions, 'endOutdated'>) {}

  async handle({ type, payload }: EventEnvelope): Promise<void> {
    if (type === OF_GROUP) {
      const parsed = productsEventSchemas[OF_GROUP].safeParse(payload);
      if (!parsed.success) throw invalid(type);
      return this.sessions.endOutdated({ groupId: parsed.data.groupId });
    }
    const parsed = productsEventSchemas[type === PRODUCT_OFF ? PRODUCT_OFF : OF_PRODUCT].safeParse(payload);
    if (!parsed.success) throw invalid(type);
    return this.sessions.endOutdated({ productId: parsed.data.productId });
  }
}

const invalid = (type: string): PermanentHandlerError => new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD');
