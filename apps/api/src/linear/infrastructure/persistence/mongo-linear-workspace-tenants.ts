import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { LinearWorkspaceRecording, LinearWorkspaceTenants } from '../../application/ports/linear-workspace-tenants.js';

export const LINEAR_WORKSPACE_TENANTS_COLLECTION = 'linear_workspace_tenants';
/** The Mongoose model name of the collection, one spelling for its registration and its lookup. */
export const LINEAR_WORKSPACE_TENANT_MODEL = 'LinearWorkspaceTenant';

/** One Linear workspace and the organization connected to it: ids only. The key is the workspace (Linear's organization id), so it has one owner. */
export interface LinearWorkspaceTenantDoc {
  _id: string;
  tenantId: Binary;
}

export const LinearWorkspaceTenantSchema = new Schema<LinearWorkspaceTenantDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
  },
  { collection: LINEAR_WORKSPACE_TENANTS_COLLECTION, versionKey: false, timestamps: false },
);

/**
 * `LinearWorkspaceTenants` over an UNSCOPED collection (ADR-0124 §7): it is asked before any tenant is known, so it is not behind the tenant chokepoint, and
 * it lives in the global directory's database, beside the other keys that are unique in the whole installation (ADR-0030 §3). Writes name the tenant of the
 * context only, and join the ambient transaction (Mongoose's AsyncLocalStorage), so an entry commits or rolls back with its connection. Reads are of the
 * committed entry (outside any transaction).
 */
export class MongoLinearWorkspaceTenants implements LinearWorkspaceTenants {
  constructor(
    private readonly model: Model<LinearWorkspaceTenantDoc>,
    private readonly tenants: Pick<TenantContext, 'current'>,
  ) {}

  async tenantOf(workspaceId: string): Promise<Option<TenantId>> {
    const owner = await this.committedOwner(workspaceId);
    return owner === undefined ? None : Some(TenantId(owner));
  }

  async record(workspaceId: string): Promise<LinearWorkspaceRecording> {
    const tenant = this.tenants.current();
    const owner = await this.committedOwner(workspaceId);
    if (owner !== undefined && owner !== tenant) return 'TAKEN';
    const tenantId = toBinary(tenant);
    try {
      // Matching on the tenant too: an upsert never takes over another organization's entry, it collides with it on `_id`.
      await this.model.updateOne({ _id: workspaceId, tenantId }, { $set: { tenantId } }, { upsert: true }).exec();
      return 'RECORDED';
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Another writer won since the check. Another organization: refused (the caller rolls back). This organization: a transient race, thrown.
      const holder = await this.committedOwner(workspaceId);
      if (holder !== undefined && holder !== tenant) return 'TAKEN';
      throw error;
    }
  }

  async forget(workspaceId: string): Promise<void> {
    await this.model.deleteOne({ _id: workspaceId, tenantId: toBinary(this.tenants.current()) }).exec();
  }

  private async committedOwner(workspaceId: string): Promise<string | undefined> {
    const doc = await this.model.findById(workspaceId, { tenantId: 1 }).session(null).lean<{ tenantId: Binary }>().exec();
    return doc === null ? undefined : fromBinary(doc.tenantId);
  }
}
