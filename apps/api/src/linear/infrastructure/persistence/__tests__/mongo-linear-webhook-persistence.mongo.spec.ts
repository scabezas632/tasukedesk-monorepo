import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, testTenants } from '../../../../../test/support/tenant.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { LINEAR_WORKSPACE_TENANT_MODEL, LINEAR_WORKSPACE_TENANTS_COLLECTION, LinearWorkspaceTenantSchema, MongoLinearWorkspaceTenants } from '../mongo-linear-workspace-tenants.js';
import type { LinearWorkspaceTenantDoc } from '../mongo-linear-workspace-tenants.js';
import { LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS } from '../../../application/ports/linear-webhook-deliveries.js';
import { LINEAR_WEBHOOK_DELIVERIES_COLLECTION, LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema, MongoLinearWebhookDeliveries } from '../mongo-linear-webhook-deliveries.js';
import type { LinearWebhookDeliveryDoc } from '../mongo-linear-webhook-deliveries.js';
import { linearWebhookDeliveriesContract } from './linear-webhook-deliveries.contract.js';
import { linearWorkspaceTenantsContract } from './linear-workspace-tenants.contract.js';

const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';

/** ADR-0124 §7 on the real store: the lookups the webhooks of Linear need, before and after their tenant is known. */
describe('Mongo Linear webhook persistence', () => {
  let db: TestDatabase;
  let workspaceTenants: Model<LinearWorkspaceTenantDoc>;
  let workspaces: MongoLinearWorkspaceTenants;
  let deliveryDocs: Model<LinearWebhookDeliveryDoc>;
  let deliveries: MongoLinearWebhookDeliveries;

  beforeAll(async () => {
    db = await openTestDatabase();
    workspaceTenants = db.connection.model<LinearWorkspaceTenantDoc>(LINEAR_WORKSPACE_TENANT_MODEL, LinearWorkspaceTenantSchema);
    await workspaceTenants.init();
    workspaces = new MongoLinearWorkspaceTenants(workspaceTenants, testTenants);
    deliveryDocs = db.connection.model<LinearWebhookDeliveryDoc>(LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema);
    await deliveryDocs.init();
    deliveries = new MongoLinearWebhookDeliveries(scoped(deliveryDocs));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('MongoLinearWorkspaceTenants', () => {
    linearWorkspaceTenantsContract(() => Promise.resolve({ workspaces, reset: async () => void (await workspaceTenants.deleteMany({})) }));

    it('keeps ids only, keyed by the workspace, in its own collection', async () => {
      await workspaceTenants.deleteMany({});
      await workspaces.record(WORKSPACE);

      expect(workspaceTenants.collection.collectionName).toBe(LINEAR_WORKSPACE_TENANTS_COLLECTION);
      const [doc] = await workspaceTenants.collection.find({}).toArray();
      expect(Object.keys(doc ?? {}).sort()).toEqual(['_id', 'tenantId']);
      expect(doc?._id).toBe(WORKSPACE);
    });

    it('joins the unit of work it is called in: an entry of work that rolls back is not there', async () => {
      await workspaceTenants.deleteMany({});
      const unitOfWork = new MongoTransactionRunner(db.connection);

      await unitOfWork.run(async () => {
        await workspaces.record(WORKSPACE);
        return Err('rolled back');
      });
      expect((await workspaces.tenantOf(WORKSPACE)).isNone()).toBe(true);

      await unitOfWork.run(async () => Ok(await workspaces.record(WORKSPACE)));
      expect((await workspaces.tenantOf(WORKSPACE)).isSome()).toBe(true);
    });
  });

  describe('MongoLinearWebhookDeliveries', () => {
    linearWebhookDeliveriesContract(() => Promise.resolve({ deliveries, reset: async () => void (await deliveryDocs.deleteMany({})) }));

    it('is unique per organization and delivery, and forgets a delivery a week after it arrived', async () => {
      expect(deliveryDocs.collection.collectionName).toBe(LINEAR_WEBHOOK_DELIVERIES_COLLECTION);
      const indexes = await deliveryDocs.collection.indexes();
      expect(indexes.find((index) => index.unique === true && index.key['deliveryId'] === 1)).toMatchObject({ key: { tenantId: 1, deliveryId: 1 } });
      expect(indexes.find((index) => index.key['receivedAt'] === 1)).toMatchObject({ expireAfterSeconds: LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS });
      expect(LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS).toBe(604_800);
    });

    it('refuses to read a stored event that is not one of its kinds', async () => {
      await deliveryDocs.deleteMany({});
      await deliveries.record({ deliveryId: '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f', workspaceId: 'w1', receivedAt: new Date(), event: { kind: 'APP_REVOKED' } });
      await deliveryDocs.collection.updateOne({}, { $set: { event: { kind: 'SOMETHING_ELSE' } } });

      await expect(deliveries.find('3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f')).rejects.toThrow(/corrupt/);
    });
  });
});
