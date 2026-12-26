import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { ProductGroupDeletedHandler } from '../messaging/product-group-deleted.handler.js';

const GROUP = '00000000-0000-7000-8000-0000000000bb';
const envelope = (payload: Record<string, unknown>): EventEnvelope => ({
  id: 'e-1', type: 'products.product-group-deleted', schemaVersion: 1, occurredAt: new Date(0), aggregateType: 'ProductGroup', aggregateId: GROUP, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'AGENT', id: 'a' }, correlationId: 'c-1', causationId: 'z', payload,
});

describe('the components of Shirase when a product group is deleted (ADR-0173 §3)', () => {
  it('takes its widget out of every visibility, in the organization of the event', async () => {
    const execute = vi.fn().mockResolvedValue(Ok(undefined));
    await new ProductGroupDeletedHandler({ execute }).handle(envelope({ groupId: GROUP }));
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, widget: { kind: 'PRODUCT_GROUP', id: GROUP }, reason: 'product-group-deletion', correlationId: 'c-1', causationId: 'e-1' });
  });

  it('refuses for good a payload that breaks its contract, and retries a conflict', async () => {
    await expect(new ProductGroupDeletedHandler({ execute: vi.fn() }).handle(envelope({}))).rejects.toBeInstanceOf(PermanentHandlerError);
    const busy = new ProductGroupDeletedHandler({ execute: () => Promise.resolve(Err(new ConcurrencyError('ServiceCatalog', 'x'))) });
    await expect(busy.handle(envelope({ groupId: GROUP }))).rejects.toBeInstanceOf(ConcurrencyError);
  });
});
