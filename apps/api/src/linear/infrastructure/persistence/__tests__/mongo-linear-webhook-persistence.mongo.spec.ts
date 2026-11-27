import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { testTenants } from '../../../../../test/support/tenant.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { LINEAR_WORKSPACE_TENANTS_COLLECTION, LinearWorkspaceTenantSchema, MongoLinearWorkspaceTenants } from '../mongo-linear-workspace-tenants.js';
import type { LinearWorkspaceTenantDoc } from '../mongo-linear-workspace-tenants.js';
import { linearWorkspaceTenantsContract } from './linear-workspace-tenants.contract.js';

const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';

/** ADR-0124 §7 on the real store: the lookups the webhooks of Linear need, before and after their tenant is known. */
describe('Mongo Linear webhook persistence', () => {
  let db: TestDatabase;
  let workspaceTenants: Model<LinearWorkspaceTenantDoc>;
  let workspaces: MongoLinearWorkspaceTenants;

  beforeAll(async () => {
    db = await openTestDatabase();
    workspaceTenants = db.connection.model<LinearWorkspaceTenantDoc>('LinearWorkspaceTenant', LinearWorkspaceTenantSchema);
    await workspaceTenants.init();
    workspaces = new MongoLinearWorkspaceTenants(workspaceTenants, testTenants);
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
});
