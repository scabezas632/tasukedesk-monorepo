import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import type { SeedExampleRules } from '../../application/seed-example-rules.js';

const PRODUCT_CREATED = 'products.product-created';

/** ADR-0085 §8: a new product gets the example rules (`SeedExampleRules`), inside the inbox of its consumer: the rule and its mark commit with the inbox row. */
export class AutomationExamplesHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'automations-examples';
  readonly eventTypes = [PRODUCT_CREATED];

  constructor(private readonly seed: Pick<SeedExampleRules, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type !== PRODUCT_CREATED) return;
    await this.seed.execute({ tenantId: event.tenantId, productId: event.aggregateId });
  }
}
