import { beforeEach, describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { CustomerIdentityOwner } from '../../../application/ports/customer-token.verifier.js';
import { PortalIdentityChangedHandler } from '../portal-identity-changed.handler.js';

const [PRODUCT, GROUP, ID] = ['aa', 'ba', 'e1'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];
const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type, schemaVersion: 1, occurredAt: new Date('2026-12-28T12:00:00.000Z'), aggregateType: 'Product', aggregateId: PRODUCT,
  aggregateVersion: 2, tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'AGENT', id: ID }, correlationId: 'corr', causationId: 'cause', payload,
});

// ADR-0176 §5: whoever entered with other keys has to enter again, also when the old ones are put back.
describe('PortalIdentityChangedHandler', () => {
  let ended: CustomerIdentityOwner[];
  let handler: PortalIdentityChangedHandler;
  beforeEach(() => {
    ended = [];
    handler = new PortalIdentityChangedHandler({ endOutdated: (owner) => (ended.push(owner), Promise.resolve()) });
  });

  it('ends the outdated sessions of whose identity changed, or was turned off', async () => {
    await handler.handle(envelope('products.customer-identity-configured', { productId: PRODUCT }));
    await handler.handle(envelope('products.product-deactivated', { productId: PRODUCT }));
    await handler.handle(envelope('products.product-group-customer-identity-configured', { groupId: GROUP }));
    expect(ended).toEqual([{ productId: PRODUCT }, { productId: PRODUCT }, { groupId: GROUP }]);
    expect([handler.consumer, [...handler.eventTypes].sort()]).toEqual([
      'contacts-portal-identity-changed',
      ['products.customer-identity-configured', 'products.product-deactivated', 'products.product-group-customer-identity-configured'],
    ]);
  });

  it('fails for good on a payload that breaks its contract', async () => {
    await expect(handler.handle(envelope('products.customer-identity-configured', { groupId: GROUP }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(ended).toEqual([]);
  });
});
