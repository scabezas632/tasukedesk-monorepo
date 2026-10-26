import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import type { SeedExampleRulesCommand } from '../../../application/seed-example-rules.js';
import { AutomationExamplesHandler } from '../automation-examples.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const envelope = (type: string): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000a9',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-25T12:00:00.000Z'),
  aggregateType: 'Product',
  aggregateId: PRODUCT,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e9' },
  correlationId: 'c',
  causationId: 'c',
  payload: { productId: PRODUCT, prefix: 'IBU' },
});

describe('AutomationExamplesHandler (ADR-0085 §8: a new product gets the example rules)', () => {
  it('seeds the example rules of a product when it is created, in its organization', async () => {
    const calls: SeedExampleRulesCommand[] = [];
    const handler = new AutomationExamplesHandler({ execute: (command) => Promise.resolve(void calls.push(command)) });
    expect(handler.consumer).toBe('automations-examples');
    expect(handler.eventTypes).toEqual(['products.product-created']);
    await handler.handle(envelope('products.product-created'));
    await handler.handle(envelope('products.product-renamed'));
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT }]);
  });
});
