import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { InitialReportDashboardHandler } from '../initial-report-dashboard.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('InitialReportDashboardHandler (ADR-0192 §7)', () => {
  it('seeds the product of the event, and answers to nothing else', async () => {
    const seeded: unknown[] = [];
    const handler = new InitialReportDashboardHandler({ execute: (command) => Promise.resolve(void seeded.push(command)) });
    const event = (type: string) => ({ type, tenantId: TEST_TENANT_ID, aggregateId: PRODUCT }) as unknown as EventEnvelope;
    await handler.handle(event('products.product-created'));
    await handler.handle(event('products.product-renamed'));
    expect(seeded).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT }]);
    expect(handler.eventTypes).toEqual(['products.product-created']);
    // Part of the inbox key: renaming it would seed again.
    expect(handler.consumer).toBe('analytics-initial-report-dashboard');
  });
});
