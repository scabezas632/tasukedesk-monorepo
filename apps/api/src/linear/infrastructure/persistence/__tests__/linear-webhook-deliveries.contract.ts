import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { LinearCommentChange } from '../../../application/linear-webhook-events.js';
import type { LinearWebhookDeliveries } from '../../../application/ports/linear-webhook-deliveries.js';

export interface LinearWebhookDeliveriesWorld {
  readonly deliveries: LinearWebhookDeliveries;
  reset(): Promise<void>;
}

const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const RECEIVED = new Date('2026-11-27T12:00:00.000Z');
const COMMENT: LinearCommentChange = {
  kind: 'COMMENT',
  action: 'create',
  commentId: '5d6e7f80-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  issueId: '9a8b7c6d-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  body: 'It works now',
  userId: '0f1e2d3c-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  userEmail: 'grace@example.com',
};

/** The suite both the in-memory and the Mongo inbox of Linear's webhooks must pass (ADR-0124 §7). */
export function linearWebhookDeliveriesContract(make: () => Promise<LinearWebhookDeliveriesWorld>): void {
  let world: LinearWebhookDeliveriesWorld;

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('finds a recorded delivery with its event, and nothing for one never recorded', async () => {
    await world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: COMMENT });

    expect((await world.deliveries.find(DELIVERY)).unwrap()).toEqual({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: COMMENT });
    expect((await world.deliveries.find('7c6b5a49-1a2b-4c3d-8e9f-0a1b2c3d4e5f')).isNone()).toBe(true);
  });

  it('refuses to record the same delivery twice in one organization', async () => {
    await world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: COMMENT });

    await expect(world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: { kind: 'APP_REVOKED' } })).rejects.toThrow();
    expect((await world.deliveries.find(DELIVERY)).unwrap().event).toEqual(COMMENT);
  });

  it("keeps each organization's deliveries apart", async () => {
    await world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: COMMENT });

    expect((await inTenant(OTHER_TENANT_ID, () => world.deliveries.find(DELIVERY))).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, () => world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: { kind: 'APP_REVOKED' } }));
    expect((await world.deliveries.find(DELIVERY)).unwrap().event).toEqual(COMMENT);
  });

  it('drops the event of a processed delivery and keeps the record', async () => {
    await world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: COMMENT });

    await world.deliveries.markProcessed(DELIVERY, new Date('2026-11-27T12:00:05.000Z'));
    await world.deliveries.markProcessed('7c6b5a49-1a2b-4c3d-8e9f-0a1b2c3d4e5f', new Date('2026-11-27T12:00:05.000Z')); // unknown: nothing

    expect((await world.deliveries.find(DELIVERY)).unwrap()).toEqual({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event: null });
  });

  it.each([
    ['an app revocation', { kind: 'APP_REVOKED' } as const],
    ['an issue change', { kind: 'ISSUE', action: 'update', issueId: '9a8b7c6d-1a2b-4c3d-8e9f-0a1b2c3d4e5f', teamId: 't1', stateId: 's1', stateType: 'started', previousStateId: null, updatedAt: null, changedAt: null, actor: { kind: 'NONE' } } as const],
    ['an issue change without a state type', { kind: 'ISSUE', action: 'remove', issueId: '9a8b7c6d-1a2b-4c3d-8e9f-0a1b2c3d4e5f', teamId: 't1', stateId: 's1', stateType: null, previousStateId: null, updatedAt: null, changedAt: null, actor: { kind: 'NONE' } } as const],
    ['a comment of no issue and no user', { ...COMMENT, issueId: null, userId: null, userEmail: null }],
  ])('keeps %s as it was recorded', async (_, event) => {
    await world.deliveries.record({ deliveryId: DELIVERY, workspaceId: WORKSPACE, receivedAt: RECEIVED, event });

    expect((await world.deliveries.find(DELIVERY)).unwrap().event).toEqual(event);
  });
}
