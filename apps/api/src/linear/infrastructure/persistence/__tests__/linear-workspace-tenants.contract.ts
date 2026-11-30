import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { LinearWorkspaceTenants } from '../../../application/ports/linear-workspace-tenants.js';

export interface LinearWorkspaceTenantsWorld {
  readonly workspaces: LinearWorkspaceTenants;
  reset(): Promise<void>;
}

const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '1a2b3c4d-0d5b-4c43-9a4e-6f1f2c3d4e5f';

/** The suite both the in-memory and the Mongo lookup must pass (ADR-0124 §7): which organization a Linear workspace's webhooks belong to. */
export function linearWorkspaceTenantsContract(make: () => Promise<LinearWorkspaceTenantsWorld>): void {
  let world: LinearWorkspaceTenantsWorld;

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('knows no organization for a workspace nobody connected', async () => {
    expect((await world.workspaces.tenantOf(WORKSPACE)).isNone()).toBe(true);
  });

  it('answers the organization that recorded the workspace, asked from any tenant', async () => {
    expect(await world.workspaces.record(WORKSPACE)).toBe('RECORDED');

    expect((await world.workspaces.tenantOf(WORKSPACE)).unwrap()).toBe(TEST_TENANT_ID);
    expect((await inTenant(OTHER_TENANT_ID, () => world.workspaces.tenantOf(WORKSPACE))).unwrap()).toBe(TEST_TENANT_ID);
    expect((await world.workspaces.tenantOf(OTHER_WORKSPACE)).isNone()).toBe(true);
  });

  it('records the same workspace again for the same organization', async () => {
    await world.workspaces.record(WORKSPACE);

    expect(await world.workspaces.record(WORKSPACE)).toBe('RECORDED');
    expect((await world.workspaces.tenantOf(WORKSPACE)).unwrap()).toBe(TEST_TENANT_ID);
  });

  it("refuses another organization's workspace, which keeps its owner", async () => {
    await world.workspaces.record(WORKSPACE);

    expect(await inTenant(OTHER_TENANT_ID, () => world.workspaces.record(WORKSPACE))).toBe('TAKEN');
    expect((await world.workspaces.tenantOf(WORKSPACE)).unwrap()).toBe(TEST_TENANT_ID);
  });

  it('forgets only its own entry: another organization forgetting the workspace changes nothing', async () => {
    await world.workspaces.record(WORKSPACE);

    await inTenant(OTHER_TENANT_ID, () => world.workspaces.forget(WORKSPACE));
    expect((await world.workspaces.tenantOf(WORKSPACE)).unwrap()).toBe(TEST_TENANT_ID);

    await world.workspaces.forget(WORKSPACE);
    expect((await world.workspaces.tenantOf(WORKSPACE)).isNone()).toBe(true);
    await world.workspaces.forget(WORKSPACE); // nothing there: fine
    expect(await inTenant(OTHER_TENANT_ID, () => world.workspaces.record(WORKSPACE))).toBe('RECORDED'); // free again
  });
}
