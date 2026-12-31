import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import type { SeedInitialReportDashboard } from '../../application/seed-initial-report-dashboard.js';

const PRODUCT_CREATED = 'products.product-created';

/** ADR-0192 §7: a new product gets its dashboard «General», inside the inbox of its consumer: the dashboard and its mark commit with the inbox row. */
export class InitialReportDashboardHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'analytics-initial-report-dashboard';
  readonly eventTypes = [PRODUCT_CREATED];

  constructor(private readonly seed: Pick<SeedInitialReportDashboard, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (event.type !== PRODUCT_CREATED) return;
    await this.seed.execute({ tenantId: event.tenantId, productId: event.aggregateId });
  }
}
