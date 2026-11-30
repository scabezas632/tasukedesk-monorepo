import type { Provider } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { DIRECTORY_CONNECTION } from '../../../shared/infrastructure/persistence/persistence.tokens.js';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { LinearWorkspaceTenants } from '../../application/ports/linear-workspace-tenants.js';
import { LINEAR_WORKSPACE_TENANTS } from '../../linear.tokens.js';
import { LINEAR_WORKSPACE_TENANT_MODEL, LinearWorkspaceTenantSchema, MongoLinearWorkspaceTenants } from './mongo-linear-workspace-tenants.js';
import type { LinearWorkspaceTenantDoc } from './mongo-linear-workspace-tenants.js';

/**
 * ADR-0124 §7: the workspace lookup, asked before any tenant is known, so in the global directory's database (ADR-0030 §3), never behind the tenant
 * chokepoint. Its own file, so the tenant chokepoint's exception names this wiring alone and never the rest of the Linear module.
 */
export const linearWorkspaceTenantsProvider: Provider = {
  provide: LINEAR_WORKSPACE_TENANTS,
  useFactory: (directory: Connection, tenants: TenantContext): LinearWorkspaceTenants =>
    new MongoLinearWorkspaceTenants(directory.models[LINEAR_WORKSPACE_TENANT_MODEL] ?? directory.model<LinearWorkspaceTenantDoc>(LINEAR_WORKSPACE_TENANT_MODEL, LinearWorkspaceTenantSchema), tenants),
  inject: [DIRECTORY_CONNECTION, TENANT_CONTEXT],
};
